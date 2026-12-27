/**
 * The five pipeline steps. Each handler does as much work as fits before
 * `ctx.deadline` and saves results row by row, so a crash or timeout loses at
 * most the batch in flight. Calling a handler again continues where it left
 * off: it only picks up lines that don't have a result yet.
 */
import { detectScript, languages } from "@/config/languages";
import { config, type StepName } from "@/config/pipeline";
import { PipelineError } from "@/lib/errors";
import { remapSegment } from "@/lib/comments";
import { llmJson } from "@/lib/providers/llm";
import { speak, transcribe } from "@/lib/providers/elevenlabs";
import { buildSegments } from "@/lib/pipeline/segment";
import type { Glossary, SegmentRow, StepContext, StepResult } from "@/lib/pipeline/types";
import { bucket, db, must } from "@/lib/supabase";
import { pcmToMp3 } from "@/lib/mp3";
import { pcmSeconds, pcmToWav, wavPcm } from "@/lib/wav";
import { fetchYoutubeAudio, youtubeId } from "@/lib/youtube";

const sec = (n: number | string | null) => Number(n ?? 0);
const now = () => new Date().toISOString();

async function allSegments(jobId: string): Promise<SegmentRow[]> {
  const rows: SegmentRow[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db()
        .from("dub_segments")
        .select("*")
        .eq("job_id", jobId)
        .order("idx")
        .range(from, from + 999),
    ) as SegmentRow[];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

function transcriptContext(segs: SegmentRow[]) {
  return (
    "Full source transcript, for context (id: [start-end seconds] text):\n" +
    segs.map((s) => `${s.idx}: [${sec(s.start_s).toFixed(1)}-${sec(s.end_s).toFixed(1)}] ${s.source_text}`).join("\n")
  );
}

function maxChars(seg: SegmentRow, target: keyof typeof languages) {
  const seconds = Math.max(0.5, sec(seg.end_s) - sec(seg.start_s));
  return Math.max(4, Math.round(seconds * languages[target].charsPerSecond));
}

function hasTime(ctx: StepContext, neededMs: number) {
  return Date.now() + neededMs < ctx.deadline;
}

/* ------------------------------------------------------------------ */
/* 1. Transcribe                                                        */
/* ------------------------------------------------------------------ */

const MAX_SOURCE_BYTES = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50) * 1024 * 1024;

/** First part of Transcribe for a YouTube job: download the audio into storage. */
async function fetchSource(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  const id = youtubeId(job.source_url ?? "");
  if (!id) throw new PipelineError("This job's video link isn't a YouTube video link.");
  const audio = await fetchYoutubeAudio(id, {
    token: (process.env.APIFY_TOKEN ?? "").trim(),
    maxBytes: MAX_SOURCE_BYTES,
    maxSeconds: config.maxDurationMin * 60,
    deadline: ctx.deadline - 30_000,
  });
  const path = `jobs/${job.id}/original.${audio.ext}`;
  must(await bucket().upload(path, audio.bytes, { contentType: audio.contentType, upsert: true }));
  must(
    await db()
      .from("dub_jobs")
      .update({
        original_path: path,
        original_name: audio.fileName,
        original_mime: audio.contentType,
        original_bytes: audio.bytes.byteLength,
        duration_s: audio.durationS,
      })
      .eq("id", job.id),
  );
  return { done: false, meta: { source: "youtube", downloaded_bytes: audio.bytes.byteLength } };
}

async function runTranscribe(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  if (!job.original_path) throw new PipelineError("No uploaded file for this job.");
  if (job.source_url && job.original_bytes == null) return fetchSource(ctx);

  const signed = must(await bucket().createSignedUrl(job.original_path, 3600)) as { signedUrl: string };
  const result = await transcribe(signed.signedUrl, languages[job.source_lang].sttCode);
  const segments = buildSegments(result.words ?? []);
  if (segments.length === 0) throw new PipelineError("No speech was found in this file.");

  // Stop before any translation or voice credit is spent if the audio is in
  // a different language than the job says.
  const heard = detectScript(segments.map((s) => s.text).join(""));
  if (heard && heard !== job.source_lang) {
    const said = `${languages[job.source_lang].label} → ${languages[job.target_lang].label}`;
    throw new PipelineError(
      `This recording is in ${languages[heard].label}, but the job is set to ${said}. ` +
        `Delete this job and create it again with "From" set to ${languages[heard].label}.`,
    );
  }

  // Replace any lines from an earlier attempt, then save the new ones.
  must(await db().from("dub_segments").delete().eq("job_id", job.id));
  for (let i = 0; i < segments.length; i += 500) {
    must(
      await db()
        .from("dub_segments")
        .insert(
          segments.slice(i, i + 500).map((s, j) => ({
            job_id: job.id,
            idx: i + j,
            start_s: s.start,
            end_s: s.end,
            speaker: s.speaker,
            source_text: s.text,
          })),
        ),
    );
  }

  const duration = result.audio_duration_secs ?? segments[segments.length - 1].end;
  must(await db().from("dub_jobs").update({ duration_s: duration }).eq("id", job.id));
  return {
    done: true,
    meta: {
      lines: segments.length,
      detected_language: result.language_code,
      duration_s: duration,
      model: config.sttModel,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 2. Translate                                                         */
/* ------------------------------------------------------------------ */

const translateSchema = {
  type: "object",
  additionalProperties: false,
  required: ["translations"],
  properties: {
    translations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text"],
        properties: { id: { type: "integer" }, text: { type: "string" } },
      },
    },
  },
};

const glossarySchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "terms"],
  properties: {
    summary: { type: "string" },
    terms: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["source", "target", "note"],
        properties: { source: { type: "string" }, target: { type: "string" }, note: { type: "string" } },
      },
    },
  },
};

/** One pass over the whole transcript: what it's about, and how to render every name and term. */
async function buildGlossary(job: StepContext["job"], segs: SegmentRow[]): Promise<{ value: Glossary; model: string }> {
  const src = languages[job.source_lang];
  const tgt = languages[job.target_lang];
  return llmJson<Glossary>({
    task: "translate",
    system: `You prepare ${src.promptName} transcripts for translation into ${tgt.promptName}. The transcript comes from speech recognition and may contain misheard words (for Chinese, wrong characters with the same sound).`,
    context: transcriptContext(segs),
    prompt: `Return:
1. summary: 3-6 sentences in English on what this recording is about, who the speakers seem to be (names, roles, how they address each other) and its tone.
2. terms: every name and recurring term a translator must render the same way each time: people, companies, products, places, titles of shows or books, slang, technical terms. For each: the ${src.promptName} form as it appears (if it is clearly misheard, give the correct form and say so in the note), the ${tgt.promptName} rendering (the standard one if it exists, otherwise a transliteration following ${tgt.promptName} conventions; keep Latin-script brand names as they are), and a short note in English. Skip ordinary words. Return an empty list if there are none.`,
    schema: glossarySchema,
  });
}

function glossaryText(g: Glossary | undefined) {
  if (!g) return "";
  const terms = g.terms.map((t) => `- ${t.source} → ${t.target}${t.note ? ` (${t.note})` : ""}`).join("\n");
  return `\n\nAbout this recording:\n${g.summary}\n\nGlossary: always use these renderings.\n${terms || "(no special terms)"}`;
}

/** The glossary saved by the translate step, for the review step. */
async function savedGlossary(jobId: string): Promise<Glossary | undefined> {
  const row = must(
    await db().from("dub_steps").select("meta").eq("job_id", jobId).eq("step", "translate").maybeSingle(),
  ) as { meta: { glossary?: Glossary } } | null;
  return row?.meta?.glossary;
}

async function runTranslate(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  const segs = await allSegments(job.id);
  const src = languages[job.source_lang];
  const tgt = languages[job.target_lang];

  // First a glossary, saved as its own checkpoint before any line is translated.
  const models = new Set((ctx.meta.models as string[] | undefined) ?? []);
  const glossary = ctx.meta.glossary as Glossary | undefined;
  if (!glossary) {
    const built = await buildGlossary(job, segs);
    return { done: false, meta: { glossary: built.value, models: [...models.add(built.model)] } };
  }

  const system = `You translate transcripts for voice-over dubbing, from ${src.promptName} into ${tgt.promptName}.

The translation will be spoken by a text-to-speech voice over the original video, line by line, at the original timing. For every line:
- Translate the meaning, tone and register into natural, idiomatic spoken ${tgt.promptName}. It must sound like something a native speaker would actually say, not a word-for-word rendering.
- Keep it short enough to say within the line's time. Each line comes with max_chars, a rough length that fits; stay at or under it, shortening the wording if needed while keeping the meaning.
- Translate each line on its own id. Never merge, split, drop or reorder lines. A sentence may continue across lines; translate each part so the lines still read naturally in sequence.
- Use the full transcript (in the context) to resolve references and keep names and terms consistent.
- Write numbers, units and abbreviations the way they should be spoken.
- Transcripts come from speech recognition and may contain mistakes; translate what was most likely said.
- If a line is only a filler sound or hesitation, give a short natural equivalent, or an empty string if nothing should be spoken.
- Return only the translated text for each line: no notes, quotes or explanations.${glossaryText(glossary)}`;

  for (;;) {
    const todo = segs.filter((s) => s.draft_text === null);
    if (todo.length === 0) return { done: true, meta: { lines: segs.length, terms: glossary.terms.length, models: [...models] } };
    if (!hasTime(ctx, 120_000)) return { done: false, meta: { remaining: todo.length, models: [...models] } };

    const batch = todo.slice(0, config.batchSize);
    const before = segs.filter((s) => s.idx < batch[0].idx && s.draft_text).slice(-3);
    const prompt = JSON.stringify({
      already_translated_previous_lines: before.map((s) => ({ id: s.idx, text: s.draft_text })),
      lines_to_translate: batch.map((s) => ({
        id: s.idx,
        seconds: Number((sec(s.end_s) - sec(s.start_s)).toFixed(1)),
        max_chars: maxChars(s, job.target_lang),
        text: s.source_text,
      })),
    });

    const { value: out, model } = await llmJson<{ translations: { id: number; text: string }[] }>({
      task: "translate",
      system,
      context: transcriptContext(segs),
      prompt,
      schema: translateSchema,
    });
    models.add(model);

    const byId = new Map(out.translations.map((t) => [t.id, t.text.trim()]));
    const missing = batch.filter((s) => !byId.has(s.idx));
    if (missing.length === batch.length) throw new PipelineError("The model returned no translations for this batch.", true);

    for (const s of batch) {
      const text = byId.get(s.idx);
      if (text === undefined) continue; // picked up again next round
      must(await db().from("dub_segments").update({ draft_text: text, updated_at: now() }).eq("id", s.id));
      s.draft_text = text;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 3. AI review                                                         */
/* ------------------------------------------------------------------ */

const reviewSchema = {
  type: "object",
  additionalProperties: false,
  required: ["reviews"],
  properties: {
    reviews: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "verdict", "text", "note"],
        properties: {
          id: { type: "integer" },
          verdict: { type: "string", enum: ["ok", "fixed", "flagged"] },
          text: { type: "string" },
          note: { type: "string" },
        },
      },
    },
  },
};

async function runReview(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  const segs = await allSegments(job.id);
  const src = languages[job.source_lang];
  const tgt = languages[job.target_lang];
  const system = `You are a senior dubbing editor checking a ${src.promptName} → ${tgt.promptName} translation before it is voiced. Lines will be spoken by a text-to-speech voice at the original timing.

For each line, check:
1. Accuracy: the translation says what the source line means, with nothing important missing or added.
2. Sense and fluency: it reads as natural spoken ${tgt.promptName} and makes sense on its own and next to the lines around it.
3. Consistency: names, terms and forms of address match the rest of the transcript.
4. Length: it can be said within the line's time (max_chars is a rough limit).
5. Speakability: no symbols, brackets or notes that a voice would read out wrongly.

Then give one verdict per line:
- "ok": the translation is good as it is. Return it unchanged in "text" and leave "note" empty.
- "fixed": you corrected it. Put the corrected line in "text" and a short reason in "note" (in English).
- "flagged": there is a problem you cannot confidently fix, for example the source transcript looks garbled or the meaning is ambiguous. Put your best version in "text" and explain the problem for a human reviewer in "note" (in English).

Only change lines that need it. Return every line you were given, by id.${glossaryText(await savedGlossary(job.id))}`;

  const models = new Set((ctx.meta.models as string[] | undefined) ?? []);
  let flagged = 0;
  let fixed = 0;
  for (;;) {
    const todo = segs.filter((s) => s.review_status === null && s.draft_text !== null && !s.human_edited);
    if (todo.length === 0) {
      const all = segs.filter((s) => s.review_status);
      return {
        done: true,
        meta: {
          ok: all.filter((s) => s.review_status === "ok").length,
          fixed: all.filter((s) => s.review_status === "fixed").length,
          flagged: all.filter((s) => s.review_status === "flagged").length,
          models: [...models],
        },
      };
    }
    if (!hasTime(ctx, 150_000)) return { done: false, meta: { remaining: todo.length, fixed, flagged, models: [...models] } };

    const batch = todo.slice(0, config.batchSize);
    const neighbours = (s: SegmentRow, d: number) => segs.find((x) => x.idx === s.idx + d);
    const prompt = JSON.stringify({
      previous_line: (() => {
        const p = neighbours(batch[0], -1);
        return p ? { id: p.idx, source: p.source_text, translation: p.final_text ?? p.draft_text } : null;
      })(),
      lines_to_review: batch.map((s) => ({
        id: s.idx,
        seconds: Number((sec(s.end_s) - sec(s.start_s)).toFixed(1)),
        max_chars: maxChars(s, job.target_lang),
        source: s.source_text,
        translation: s.draft_text,
      })),
    });

    const { value: out, model } = await llmJson<{
      reviews: { id: number; verdict: "ok" | "fixed" | "flagged"; text: string; note: string }[];
    }>({ task: "review", system, context: transcriptContext(segs), prompt, schema: reviewSchema });
    models.add(model);

    const byId = new Map(out.reviews.map((r) => [r.id, r]));
    if (!batch.some((s) => byId.has(s.idx))) throw new PipelineError("The model returned no reviews for this batch.", true);

    for (const s of batch) {
      const r = byId.get(s.idx);
      if (!r) continue;
      const text = r.verdict === "ok" ? (s.draft_text ?? "") : r.text.trim();
      const update = {
        final_text: text,
        review_status: r.verdict,
        review_note: r.note.trim() || null,
        tts_status: null,
        tts_path: null,
        updated_at: now(),
      };
      // Skip lines a person edited while this batch was running.
      const written = must(
        await db().from("dub_segments").update(update).eq("id", s.id).eq("human_edited", false).select("id"),
      ) as unknown[];
      if (written.length && text !== s.draft_text) {
        await remapSegment(s.id, s.draft_text, text).catch((err) => console.error(`[review] remap ${s.id}:`, err));
      }
      Object.assign(s, update);
      if (r.verdict === "fixed") fixed++;
      if (r.verdict === "flagged") flagged++;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 4. Voice (text-to-speech per line)                                   */
/* ------------------------------------------------------------------ */

async function synthesizeOne(job: StepContext["job"], segs: SegmentRow[], s: SegmentRow) {
  const text = (s.final_text ?? "").trim();
  if (!text) {
    const update = { tts_status: "skipped", tts_path: null, tts_duration_s: 0, tts_speed: null, updated_at: now() };
    must(await db().from("dub_segments").update(update).eq("id", s.id));
    Object.assign(s, update);
    return;
  }
  const prev = segs.find((x) => x.idx === s.idx - 1)?.final_text ?? undefined;
  const next = segs.find((x) => x.idx === s.idx + 1)?.final_text ?? undefined;
  const voiceId = job.voice_id || config.defaultVoiceId;
  const slot = Math.max(0.3, sec(s.end_s) - sec(s.start_s));

  let speed = 1;
  let pcm = await speak({ text, voiceId, speed, previousText: prev, nextText: next });
  let seconds = pcmSeconds(pcm.byteLength, config.sampleRate);

  // Too long for its slot? Say it once more, a little faster (up to 1.2x).
  if (seconds > slot * 1.1 && slot > 0.6) {
    speed = Math.min(config.maxSpeed, Number((seconds / slot).toFixed(2)));
    pcm = await speak({ text, voiceId, speed, previousText: prev, nextText: next });
    seconds = pcmSeconds(pcm.byteLength, config.sampleRate);
  }

  const path = `jobs/${job.id}/lines/${String(s.idx).padStart(5, "0")}.wav`;
  must(
    await bucket().upload(path, pcmToWav(pcm, config.sampleRate), { contentType: "audio/wav", upsert: true }),
  );
  // If the line was edited while it was being voiced, leave it for the next round.
  const latest = must(await db().from("dub_segments").select("final_text").eq("id", s.id).single()) as {
    final_text: string | null;
  };
  if ((latest.final_text ?? "").trim() !== text) {
    s.final_text = latest.final_text;
    return;
  }
  const update = { tts_status: "done", tts_path: path, tts_duration_s: seconds, tts_speed: speed, updated_at: now() };
  must(await db().from("dub_segments").update(update).eq("id", s.id));
  Object.assign(s, update);
}

async function runSynthesize(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  const segs = await allSegments(job.id);
  const missingText = segs.filter((s) => s.final_text === null);
  if (missingText.length) {
    throw new PipelineError(`${missingText.length} line(s) have no reviewed text yet. Redo the review step.`);
  }

  for (;;) {
    const todo = segs.filter((s) => s.tts_status === null);
    if (todo.length === 0) {
      const voiced = segs.filter((s) => s.tts_status === "done");
      const overrun = voiced.filter((s) => sec(s.tts_duration_s) > sec(s.end_s) - sec(s.start_s) + 0.3);
      return { done: true, meta: { lines: voiced.length, too_long: overrun.length, model: config.ttsModel } };
    }
    if (!hasTime(ctx, 60_000)) return { done: false, meta: { remaining: todo.length } };
    const batch = todo.slice(0, Math.max(1, config.ttsConcurrency));
    const results = await Promise.allSettled(batch.map((s) => synthesizeOne(job, segs, s)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }
}

/* ------------------------------------------------------------------ */
/* 5. Combine into one timed track                                      */
/* ------------------------------------------------------------------ */

async function runAssemble(ctx: StepContext): Promise<StepResult> {
  const { job } = ctx;
  const all = await allSegments(job.id);
  const segs = all.filter((s) => s.tts_status === "done" && s.tts_path);
  const pending = all.filter((s) => s.tts_status === null);
  if (pending.length) throw new PipelineError(`${pending.length} line(s) have no audio yet. Redo the voice step.`);

  // Download every line's audio (a few at a time).
  const clips = new Map<number, Uint8Array>();
  for (let i = 0; i < segs.length; i += 8) {
    await Promise.all(
      segs.slice(i, i + 8).map(async (s) => {
        const blob = must(await bucket().download(s.tts_path!)) as Blob;
        clips.set(s.idx, wavPcm(new Uint8Array(await blob.arrayBuffer())));
      }),
    );
  }

  // Place each line at its original start time. If the previous line is
  // still playing, start right after it instead of overlapping.
  const rate = config.sampleRate;
  const placements: { idx: number; at: number; pcm: Uint8Array }[] = [];
  let cursor = 0;
  let maxLag = 0;
  for (const s of segs) {
    const pcm = clips.get(s.idx)!;
    const at = Math.max(Math.round(sec(s.start_s) * rate), cursor);
    maxLag = Math.max(maxLag, (at - sec(s.start_s) * rate) / rate);
    placements.push({ idx: s.idx, at, pcm });
    cursor = at + pcm.byteLength / 2;
  }
  const totalSamples = Math.max(cursor, Math.round(sec(job.duration_s) * rate));
  const out = new Uint8Array(totalSamples * 2);
  for (const p of placements) out.set(p.pcm, p.at * 2);

  // MP3 keeps long episodes under the storage file-size limit (see lib/mp3.ts).
  const path = `jobs/${job.id}/output.mp3`;
  must(await bucket().upload(path, await pcmToMp3(out, rate), { contentType: "audio/mpeg", upsert: true }));
  must(await db().from("dub_jobs").update({ output_path: path }).eq("id", job.id));
  return {
    done: true,
    meta: { lines: segs.length, length_s: Number((totalSamples / rate).toFixed(1)), max_delay_s: Number(maxLag.toFixed(1)) },
  };
}

export const handlers: Record<StepName, (ctx: StepContext) => Promise<StepResult>> = {
  transcribe: runTranscribe,
  translate: runTranslate,
  review: runReview,
  synthesize: runSynthesize,
  assemble: runAssemble,
};
