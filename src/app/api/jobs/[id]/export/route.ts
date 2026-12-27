import { withSession } from "@/lib/api";
import { creditText, jobCredits } from "@/lib/models";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

type Row = { idx: number; start_s: number; end_s: number; source_text: string; draft_text: string | null; final_text: string | null };

function srtTime(s: number) {
  const ms = Math.round(Number(s) * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const sec = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms % 1000, 3)}`;
}

/** Download the transcript: ?format=srt|txt|json&lang=source|target */
export const GET = withSession<Ctx>(async (request, { params }) => {
  const { id } = await params;
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "srt";
  const lang = url.searchParams.get("lang") === "target" ? "target" : "source";

  const job = must(await db().from("dub_jobs").select("title, source_lang, target_lang").eq("id", id).single()) as {
    title: string;
    source_lang: string;
    target_lang: string;
  };
  const steps = must(await db().from("dub_steps").select("step, meta").eq("job_id", id)) as { step: string; meta: Record<string, unknown> }[];
  const credits = jobCredits(Object.fromEntries(steps.map((s) => [s.step, s.meta])));
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db()
        .from("dub_segments")
        .select("idx, start_s, end_s, source_text, draft_text, final_text")
        .eq("job_id", id)
        .order("idx")
        .range(from, from + 999),
    ) as Row[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const text = (r: Row) => (lang === "source" ? r.source_text : (r.final_text ?? r.draft_text ?? ""));
  const code = lang === "source" ? job.source_lang : job.target_lang;
  const base = `${job.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "transcript"}.${code}`;

  let body: string;
  let type: string;
  let ext: string;
  if (format === "json") {
    body = JSON.stringify(
      {
        title: job.title,
        source_lang: job.source_lang,
        target_lang: job.target_lang,
        models: credits,
        lines: rows.map((r) => ({
          id: r.idx,
          start: Number(r.start_s),
          end: Number(r.end_s),
          source: r.source_text,
          translation: r.final_text ?? r.draft_text,
        })),
      },
      null,
      2,
    );
    type = "application/json";
    ext = "json";
  } else if (format === "txt") {
    body = `${creditText(credits, lang)}\n\n${rows.map(text).join("\n")}`;
    type = "text/plain; charset=utf-8";
    ext = "txt";
  } else {
    body = rows
      .map((r, i) => `${i + 1}\n${srtTime(r.start_s)} --> ${srtTime(r.end_s)}\n${text(r)}\n`)
      .join("\n");
    type = "application/x-subrip; charset=utf-8";
    ext = "srt";
  }
  const filename = format === "json" ? `${base.replace(/\.\w+$/, "")}.json` : `${base}.${ext}`;
  return new Response(body, {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
});
