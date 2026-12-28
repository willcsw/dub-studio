/**
 * Ask AI: a question about selected transcript text, answered by the cheapest
 * model as a comment from "PodBridge AI". The model sees only the selection's
 * lines (±2) in both languages and the thread so far, never the whole
 * transcript. Server only.
 */
import type { Side } from "@/lib/comments";

import { ASK_LIMIT_PER_DAY, PENDING_MS } from "@/lib/ask-ai-shared";

export { ASK_LIMIT_PER_DAY, MAX_QUESTION_CHARS, MAX_QUOTE_CHARS, PENDING_MS, aiState } from "@/lib/ask-ai-shared";
/** The whole model call, all fallbacks included. */
const ASK_DEADLINE_MS = 45_000;
const MAX_ANSWER_CHARS = 3900;
const HISTORY = 6;

/** Segment ids from two lines before the selection to two lines after. */
export function contextWindow(order: { id: string; idx: number }[], startSeg: string, endSeg: string, pad = 2): string[] {
  const ids = order.map((o) => o.id);
  const a = ids.indexOf(startSeg);
  const b = ids.indexOf(endSeg);
  if (a < 0 || b < 0) return [];
  return ids.slice(Math.max(0, Math.min(a, b) - pad), Math.max(a, b) + pad + 1);
}

export function checkAskLimit(countToday: number, limit = ASK_LIMIT_PER_DAY): string | null {
  return countToday >= limit ? `You've reached today's limit of ${limit} AI questions.` : null;
}

export function cleanAnswer(text: unknown): string | null {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return null;
  return t.length > MAX_ANSWER_CHARS ? `${t.slice(0, MAX_ANSWER_CHARS)}…` : t;
}

export type AskLine = { idx: number; source: string; translation: string };
export type AskTurn = { ai: boolean; text: string };

export function buildAskPrompt(input: {
  title: string;
  sourceLang: string;
  targetLang: string;
  side: Side;
  quote: string;
  question: string;
  lines: AskLine[];
  history: AskTurn[];
}): { system: string; context: string; prompt: string } {
  const system = `You help people check a podcast dub: a ${input.sourceLang} transcript translated into ${input.targetLang}, which a voice will speak line by line.
Answer the user's question about the selected text, using the surrounding lines.
- Reply in the language the question is written in.
- At most 150 words. Be concrete.
- Format: plain paragraphs, "- " bullet lines and **bold** only. No headings, links, tables or HTML.
- When you suggest new wording, put it on its own line as: **Suggested:** <text>
Return JSON: {"answer": "<your reply>"}.`;
  const context = `Episode: ${input.title}
Lines around the selection (idx, ${input.sourceLang} original, ${input.targetLang} translation):
${input.lines.map((l) => JSON.stringify({ idx: l.idx, source: l.source, translation: l.translation })).join("\n")}`;
  const history = input.history.length
    ? `\nConversation so far:\n${input.history.map((h) => `${h.ai ? "AI" : "User"}: ${h.text}`).join("\n")}\n`
    : "";
  const prompt = `Selected text (in the ${input.side === "source" ? input.sourceLang + " original" : input.targetLang + " translation"}): ${JSON.stringify(input.quote)}
${history}
Question: ${input.question}`;
  return { system, context, prompt };
}


/* ------------------------------------------------------------------ */
/* Answering                                                            */
/* ------------------------------------------------------------------ */

type SegRow = { id: string; idx: number; source_text: string; draft_text: string | null; final_text: string | null };

export type AskLoad = {
  requestedAt: string | null;
  jobTitle: string;
  sourceLang: string;
  targetLang: string;
  side: Side;
  quote: string;
  startSeg: string | null;
  endSeg: string | null;
  segments: SegRow[];
  /** Oldest first; the last one is the question being answered. */
  comments: AskTurn[];
};

export type AskDeps = {
  load(threadId: string): Promise<AskLoad | null>;
  ask(p: { system: string; context: string; prompt: string; signal: AbortSignal }): Promise<{ value: { answer?: unknown }; model: string }>;
  /** Posts the answer if the claim still holds; false when it expired meanwhile. */
  finish(threadId: string, claimedAt: string, answer: string, model: string, askId: number | null): Promise<boolean>;
  fail(threadId: string, claimedAt: string): Promise<void>;
};

/** Answer the thread's latest question. Never throws. */
export async function answerThread(threadId: string, claimedAt: string, askId: number | null, deps: AskDeps = liveDeps()): Promise<void> {
  try {
    const t = await deps.load(threadId);
    // Deleted, or a newer claim owns it. (Postgres and JS print timestamps differently.)
    if (!t || !t.requestedAt || Date.parse(t.requestedAt) !== Date.parse(claimedAt)) return;
    const { languages } = await import("@/config/languages");
    const label = (code: string) => (languages as Record<string, { label: string }>)[code]?.label ?? code;
    const ids = t.startSeg && t.endSeg ? contextWindow(t.segments, t.startSeg, t.endSeg) : [];
    const byId = new Map(t.segments.map((s) => [s.id, s]));
    const lines = ids.map((id) => byId.get(id)!).map((s) => ({ idx: s.idx, source: s.source_text, translation: s.final_text ?? s.draft_text ?? "" }));
    const turns = t.comments.slice(-HISTORY - 1);
    // The last comment must be a person's question, never the AI's own answer.
    if (!turns.length || turns.at(-1)!.ai) throw new Error("no question to answer");
    const question = turns.at(-1)!.text;
    const { system, context, prompt } = buildAskPrompt({
      title: t.jobTitle,
      sourceLang: label(t.sourceLang),
      targetLang: label(t.targetLang),
      side: t.side,
      quote: t.quote,
      question,
      lines: lines.length ? lines : [{ idx: 0, source: "", translation: "" }],
      history: turns.slice(0, -1),
    });
    const res = await deps.ask({ system, context, prompt, signal: AbortSignal.timeout(ASK_DEADLINE_MS) });
    const answer = cleanAnswer(res.value.answer);
    if (!answer) throw new Error("empty answer");
    await deps.finish(threadId, claimedAt, answer, res.model, askId);
  } catch (err) {
    console.error(`[ask-ai] thread ${threadId}: ${(err as Error).message}`);
    await deps.fail(threadId, claimedAt).catch(() => {});
  }
}

function liveDeps(): AskDeps {
  return {
    async load(threadId) {
      const { db, must } = await import("@/lib/supabase");
      const { plainBody } = await import("@/lib/notify");
      const t = must(
        await db().from("dub_comment_threads").select("job_id, side, quote, start_segment_id, end_segment_id, ai_requested_at").eq("id", threadId).maybeSingle(),
      ) as { job_id: string; side: Side; quote: string; start_segment_id: string | null; end_segment_id: string | null; ai_requested_at: string | null } | null;
      if (!t) return null;
      const [job, segs, comments] = await Promise.all([
        db().from("dub_jobs").select("title, source_lang, target_lang").eq("id", t.job_id).single(),
        db().from("dub_segments").select("id, idx, source_text, draft_text, final_text").eq("job_id", t.job_id).order("idx"),
        db().from("dub_comments").select("body, is_ai").eq("thread_id", threadId).order("created_at").order("id"),
      ]);
      const j = must(job) as { title: string; source_lang: string; target_lang: string };
      return {
        requestedAt: t.ai_requested_at,
        jobTitle: j.title,
        sourceLang: j.source_lang,
        targetLang: j.target_lang,
        side: t.side,
        quote: t.quote,
        startSeg: t.start_segment_id,
        endSeg: t.end_segment_id,
        segments: must(segs) as SegRow[],
        // Names and mention tokens stay out of the prompt.
        comments: (must(comments) as { body: string; is_ai: boolean }[]).map((c) => ({ ai: c.is_ai, text: c.is_ai ? c.body : plainBody(c.body) })),
      };
    },
    async ask(p) {
      const { llmAsk } = await import("@/lib/providers/llm");
      return llmAsk<{ answer?: unknown }>({
        ...p,
        schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false },
      });
    },
    async finish(threadId, claimedAt, answer, model, askId) {
      const { db, must } = await import("@/lib/supabase");
      // Clear the claim first: only the request that still owns it may post.
      const cleared = must(
        await db()
          .from("dub_comment_threads")
          .update({ ai_status: null, updated_at: new Date().toISOString() })
          .eq("id", threadId)
          .eq("ai_requested_at", claimedAt)
          .eq("ai_status", "pending")
          .select("id"),
      ) as { id: string }[];
      if (!cleared.length) return false;
      must(await db().from("dub_comments").insert({ thread_id: threadId, author_id: null, is_ai: true, ai_model: model, body: answer, mentions: [] }));
      if (askId !== null) must(await db().from("dub_ai_asks").update({ answer, model }).eq("id", askId));
      return true;
    },
    async fail(threadId, claimedAt) {
      const { db, must } = await import("@/lib/supabase");
      must(await db().from("dub_comment_threads").update({ ai_status: "failed" }).eq("id", threadId).eq("ai_requested_at", claimedAt));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Cap and claims (used by the routes)                                  */
/* ------------------------------------------------------------------ */

/**
 * Reserve one of today's asks (UTC). Inserts first, then counts rows up to
 * ours, so simultaneous requests can't all slip under the cap.
 */
export async function reserveAsk(memberId: string, threadId: string | null): Promise<{ error: string } | { id: number }> {
  const { db, must } = await import("@/lib/supabase");
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const row = must(await db().from("dub_ai_asks").insert({ member_id: memberId, thread_id: threadId }).select("id").single()) as { id: number };
  const { count, error } = await db()
    .from("dub_ai_asks")
    .select("id", { count: "exact", head: true })
    .eq("member_id", memberId)
    .gte("created_at", day.toISOString())
    .lt("id", row.id);
  if (error) {
    await releaseAsk(row.id);
    throw new Error(error.message);
  }
  const limited = checkAskLimit(count ?? 0);
  if (limited) {
    await releaseAsk(row.id);
    return { error: limited };
  }
  return row;
}

/** Give a reserved ask back (the request didn't reach the model). */
export async function releaseAsk(askId: number) {
  const { db, must } = await import("@/lib/supabase");
  must(await db().from("dub_ai_asks").delete().eq("id", askId));
}

export async function linkAsk(askId: number, threadId: string) {
  const { db, must } = await import("@/lib/supabase");
  must(await db().from("dub_ai_asks").update({ thread_id: threadId }).eq("id", askId));
}

/**
 * Start (or restart) an answer: only when none is pending, or the pending one
 * is stale; `retryOnly` also requires a failed or stuck one. Returns the new claim time, or null when an answer is underway.
 */
export async function claimThread(threadId: string, retryOnly = false): Promise<string | null> {
  const { db, must } = await import("@/lib/supabase");
  const now = new Date();
  const stale = new Date(now.getTime() - PENDING_MS).toISOString();
  const rows = must(
    await db()
      .from("dub_comment_threads")
      .update({ ai_status: "pending", ai_requested_at: now.toISOString() })
      .eq("id", threadId)
      // A retry needs a failed (or stuck) answer; a new question also works on an answered thread.
      .or(`${retryOnly ? "" : "ai_status.is.null,"}ai_status.eq.failed,and(ai_status.eq.pending,ai_requested_at.lt.${stale})`)
      .select("id"),
  ) as { id: string }[];
  return rows.length ? now.toISOString() : null;
}
