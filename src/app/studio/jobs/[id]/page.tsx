"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { languages } from "@/config/languages";
import { STEP_LABELS } from "@/config/pipeline";
import { Header, JobBadge, StepDot, btn, formatTime } from "@/components/ui";
import type { Glossary, Job, SegmentRow, Step } from "@/lib/pipeline/types";

type Data = { job: Job; steps: Step[]; segments: SegmentRow[] };
type Filter = "all" | "flagged" | "fixed" | "long" | "edited";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (v: unknown) => Number(v ?? 0);

function stepSummary(step: Step): string {
  const m = step.meta as Record<string, number | string | undefined>;
  if (step.status === "pending" && m.remaining) return `${m.remaining} lines left`;
  if (step.status !== "done") return "";
  switch (step.step) {
    case "transcribe":
      return `${m.lines} lines${m.duration_s ? ` · ${formatTime(m.duration_s as number)}` : ""}`;
    case "translate":
      return `${m.lines} lines${m.terms ? ` · ${m.terms} glossary terms` : ""}`;
    case "review":
      return `${m.ok ?? 0} ok · ${m.fixed ?? 0} fixed · ${m.flagged ?? 0} flagged`;
    case "synthesize":
      return `${m.lines} lines voiced${m.too_long ? ` · ${m.too_long} run long` : ""}`;
    case "assemble":
      return `${m.length_s}s track${m.max_delay_s ? ` · up to ${m.max_delay_s}s behind` : ""}`;
  }
}

function isLong(s: SegmentRow) {
  return s.tts_status === "done" && num(s.tts_duration_s) > num(s.end_s) - num(s.start_s) + 0.3;
}

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [working, setWorking] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const runner = useRef(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/jobs/${id}`);
    if (res.status === 401) return void router.push("/login");
    const body = await res.json();
    if (!res.ok) return setLoadError(body.error ?? "Could not load the job.");
    setData(body);
    return body as Data;
  }, [id, router]);

  // Drive the pipeline while this page is open and the job is running.
  const run = useCallback(async () => {
    if (runner.current) return;
    runner.current = true;
    setWorking(true);
    try {
      for (;;) {
        const res = await fetch(`/api/jobs/${id}/advance`, { method: "POST" });
        const r = await res.json().catch(() => ({ state: "error" }));
        await load();
        if (!res.ok) {
          setActionError(r.error ?? `Server error (${res.status}). Retrying in 10 seconds…`);
          await sleep(10_000);
          continue;
        }
        setActionError("");
        if (r.state === "idle") break;
        if (r.state === "failed" && !r.willRetry) break;
        if (r.state === "busy" || r.state === "waiting") await sleep(Math.min(r.waitMs ?? 5000, 30_000));
        if (r.state === "failed" && r.willRetry) await sleep(2000);
      }
    } finally {
      runner.current = false;
      setWorking(false);
    }
  }, [id, load]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/jobs/${id}`)
      .then(async (res) => ({ res, body: await res.json().catch(() => ({})) }))
      .then(({ res, body }) => {
        if (cancelled) return;
        if (res.status === 401) return router.push("/login");
        if (!res.ok) return setLoadError(body.error ?? "Could not load the job.");
        setData(body);
        if (body.job?.status === "running") void run();
      })
      .catch(() => !cancelled && setLoadError("Could not load the job."));
    return () => {
      cancelled = true;
    };
  }, [id, run, router]);

  async function action(path: string, body?: unknown, method = "POST") {
    setActionError("");
    const res = await fetch(`/api/jobs/${id}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      setActionError(out.error ?? "Something went wrong.");
      return null;
    }
    const d = await load();
    if (d?.job.status === "running") run();
    return out;
  }

  function play(idx: number) {
    if (!audio.current) audio.current = new Audio();
    const a = audio.current;
    if (playing === idx) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = `/api/jobs/${id}/audio?line=${idx}`;
    a.onended = () => setPlaying(null);
    a.play().then(() => setPlaying(idx)).catch(() => setPlaying(null));
  }

  if (loadError) return <><Header /><p className="mx-auto max-w-6xl px-4 py-8 text-red-600">{loadError}</p></>;
  if (!data) return <><Header /><p className="mx-auto max-w-6xl px-4 py-8 text-slate-500">Loading…</p></>;

  const { job, steps, segments } = data;
  const counts = {
    flagged: segments.filter((s) => s.review_status === "flagged").length,
    fixed: segments.filter((s) => s.review_status === "fixed").length,
    long: segments.filter(isLong).length,
    edited: segments.filter((s) => s.human_edited).length,
  };
  const shown = segments.filter((s) =>
    filter === "flagged" ? s.review_status === "flagged"
    : filter === "fixed" ? s.review_status === "fixed"
    : filter === "long" ? isLong(s)
    : filter === "edited" ? s.human_edited
    : true,
  );
  const exportUrl = (format: string, lang: string) => `/api/jobs/${id}/export?format=${format}&lang=${lang}`;
  const src = languages[job.source_lang];
  const tgt = languages[job.target_lang];
  const glossary = steps.find((s) => s.step === "translate")?.meta.glossary as Glossary | undefined;

  return (
    <>
      <Header />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <a href="/studio" className="text-sm text-slate-500 hover:text-slate-900">← All jobs</a>
            <h1 className="mt-1 text-2xl font-semibold">{job.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {src.label} → {tgt.label}
              {job.duration_s ? ` · ${formatTime(job.duration_s)}` : ""}
              {job.created_by ? ` · by ${job.created_by}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <JobBadge status={job.status} />
            <button
              className={btn.danger}
              onClick={async () => {
                if (!confirm("Delete this job, its transcript and all its audio?")) return;
                const res = await fetch(`/api/jobs/${id}`, { method: "DELETE" });
                if (res.ok) router.push("/studio");
              }}
            >
              Delete
            </button>
          </div>
        </div>

        {job.status === "running" && (
          <p className="rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
            {working ? "Working…" : "Waiting…"} Keep this page open: processing only runs while a page for this job is open. You can close it and come back later to continue from where it stopped.
          </p>
        )}
        {actionError && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{actionError}</p>}

        {/* Steps */}
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <ol className="grid gap-4 md:grid-cols-5">
            {steps.map((s, i) => (
              <li key={s.step} className="flex gap-3 md:flex-col">
                <div className="flex items-center gap-2">
                  <StepDot status={s.status} n={i + 1} />
                  <span className="font-medium">{STEP_LABELS[s.step]}</span>
                </div>
                <div className="min-w-0 flex-1 space-y-2 text-sm">
                  <p className="text-slate-500">{stepSummary(s) || (s.status === "running" ? "Running…" : s.status === "pending" ? "Waiting" : "")}</p>
                  {s.error && <p className={`break-words ${s.status === "failed" ? "text-red-700" : "text-amber-700"}`}>{s.error}</p>}
                  <div className="flex flex-wrap gap-2">
                    {s.status === "failed" && (
                      <button className={btn.secondary} onClick={() => action("/retry", { step: s.step, mode: "retry" })}>Retry</button>
                    )}
                    {(s.status === "done" || s.status === "failed") && job.status !== "running" && (
                      <button
                        className={btn.secondary}
                        onClick={() =>
                          confirm(`Redo "${STEP_LABELS[s.step]}" and every step after it?${s.step === "translate" ? " Your manual edits will be lost." : ""}`) &&
                          action("/retry", { step: s.step, mode: "redo" })
                        }
                      >
                        Redo
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          {job.status === "paused" && !steps.some((s) => s.status === "failed") && (
            <button className={`${btn.primary} mt-4`} onClick={() => action("/retry", { step: steps.find((s) => s.status !== "done")?.step ?? "assemble", mode: "retry" })}>
              Continue
            </button>
          )}
        </section>

        {glossary && (
          <details className="rounded-2xl bg-white px-5 py-4 shadow-sm ring-1 ring-slate-200">
            <summary className="cursor-pointer font-semibold">
              Summary and glossary <span className="font-normal text-slate-500">({glossary.terms.length} terms used in translation and review)</span>
            </summary>
            <p className="mt-3 text-sm text-slate-700">{glossary.summary}</p>
            {glossary.terms.length > 0 && (
              <table className="mt-3 w-full text-left text-sm">
                <thead className="text-slate-500">
                  <tr><th className="py-1 pr-4 font-medium">{src.label}</th><th className="py-1 pr-4 font-medium">{tgt.label}</th><th className="py-1 font-medium">Note</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {glossary.terms.map((t, i) => (
                    <tr key={i}>
                      <td className="py-1 pr-4" lang={job.source_lang}>{t.source}</td>
                      <td className="py-1 pr-4" lang={job.target_lang}>{t.target}</td>
                      <td className="py-1 text-slate-500">{t.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>
        )}

        {/* Output */}
        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <h2 className="font-semibold">Dubbed audio · {tgt.label}</h2>
            {job.output_path ? (
              <>
                <audio controls preload="none" className="mt-3 w-full" src={`/api/jobs/${id}/audio?kind=output&v=${encodeURIComponent(job.updated_at)}`} />
                <a className={`${btn.secondary} mt-3`} href={`/api/jobs/${id}/audio?kind=output&download=1`}>Download {job.output_path.endsWith(".wav") ? "WAV" : "MP3"}</a>
              </>
            ) : (
              <p className="mt-2 text-sm text-slate-500">Appears here when all steps are done.</p>
            )}
          </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <h2 className="font-semibold">Original · {src.label}</h2>
            <audio controls preload="none" className="mt-3 w-full" src={`/api/jobs/${id}/audio?kind=original`} />
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <span className="text-slate-500">Download transcript:</span>
              <a className="text-indigo-600 hover:underline" href={exportUrl("srt", "source")}>{src.label} SRT</a>
              <a className="text-indigo-600 hover:underline" href={exportUrl("srt", "target")}>{tgt.label} SRT</a>
              <a className="text-indigo-600 hover:underline" href={exportUrl("txt", "source")}>{src.label} TXT</a>
              <a className="text-indigo-600 hover:underline" href={exportUrl("txt", "target")}>{tgt.label} TXT</a>
              <a className="text-indigo-600 hover:underline" href={exportUrl("json", "source")}>JSON (both)</a>
            </div>
          </div>
        </section>

        {/* Lines */}
        <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
            <h2 className="font-semibold">Lines ({segments.length})</h2>
            <div className="flex flex-wrap gap-1 text-sm">
              {([
                ["all", "All"],
                ["flagged", `Flagged (${counts.flagged})`],
                ["fixed", `AI-fixed (${counts.fixed})`],
                ["long", `Too long (${counts.long})`],
                ["edited", `Edited (${counts.edited})`],
              ] as [Filter, string][]).map(([f, label]) => (
                <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 ${filter === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {segments.length === 0 ? (
            <p className="px-5 py-8 text-center text-slate-500">The transcript appears here after the first step.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {shown.map((s) => {
                const target = s.final_text ?? s.draft_text;
                return (
                  <li key={s.id} className="grid gap-3 px-5 py-4 md:grid-cols-[90px_1fr_1fr_auto]">
                    <div className="font-mono text-xs text-slate-500">
                      #{s.idx + 1}
                      <br />
                      {formatTime(s.start_s)}
                      <br />
                      {(num(s.end_s) - num(s.start_s)).toFixed(1)}s
                    </div>
                    <p className="text-slate-700" lang={job.source_lang}>{s.source_text}</p>
                    <div lang={job.target_lang}>
                      {editing?.id === s.id ? (
                        <div className="space-y-2">
                          <textarea
                            value={editing.text}
                            onChange={(e) => setEditing({ id: s.id, text: e.target.value })}
                            rows={3}
                            className="w-full rounded-lg p-2 ring-1 ring-slate-300 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
                          />
                          <div className="flex gap-2">
                            <button
                              className={btn.primary}
                              onClick={async () => {
                                const ok = await action(`/segments/${s.id}`, { text: editing.text }, "PATCH");
                                if (ok) setEditing(null);
                              }}
                            >
                              Save & re-voice
                            </button>
                            <button className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <p className={target === null ? "text-slate-400" : ""}>{target ?? "Not translated yet"}</p>
                      )}
                      <div className="mt-1 flex flex-wrap gap-2 text-xs">
                        {s.review_status === "flagged" && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Flagged</span>}
                        {s.review_status === "fixed" && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800">AI-fixed</span>}
                        {s.human_edited && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-800">Edited</span>}
                        {isLong(s) && <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-800">Runs {(num(s.tts_duration_s) - (num(s.end_s) - num(s.start_s))).toFixed(1)}s long</span>}
                        {s.tts_speed && num(s.tts_speed) > 1 && <span className="text-slate-500">spoken at {num(s.tts_speed)}×</span>}
                      </div>
                      {s.review_note && <p className="mt-1 text-xs text-slate-500">{s.review_note}</p>}
                      {s.review_status === "fixed" && s.draft_text && s.draft_text !== s.final_text && (
                        <details className="mt-1 text-xs text-slate-500">
                          <summary className="cursor-pointer">First draft</summary>
                          <p className="mt-1">{s.draft_text}</p>
                        </details>
                      )}
                    </div>
                    <div className="flex items-start gap-2 md:flex-col">
                      {s.tts_status === "done" && (
                        <button className={btn.secondary} onClick={() => play(s.idx)}>{playing === s.idx ? "■ Stop" : "▶ Play"}</button>
                      )}
                      {target !== null && editing?.id !== s.id && (
                        <button className={btn.secondary} onClick={() => setEditing({ id: s.id, text: target })}>Edit</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
