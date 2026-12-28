"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { languages } from "@/config/languages";
import { STEP_LABELS } from "@/config/pipeline";
import { Header, JobBadge, StepDot, btn, formatTime } from "@/components/ui";
import { TranscriptDoc } from "./TranscriptDoc";
import type { Glossary, Job, SegmentRow, Step } from "@/lib/pipeline/types";
import { creditText, jobCredits, modelsLabel } from "@/lib/models";

type Data = { job: Job; steps: Step[]; segments: SegmentRow[] };


/** " · by <model>" when the step recorded which model did it. */
function by(step: Step): string {
  const m = step.meta as { model?: string; models?: string[] };
  const models = m.models ?? m.model;
  return models && models.length ? ` · by ${modelsLabel(models)}` : "";
}

function stepSummary(step: Step): string {
  const m = step.meta as Record<string, number | string | undefined>;
  if (step.status === "pending" && m.remaining) return `${m.remaining} lines left`;
  if (step.status !== "done") return "";
  switch (step.step) {
    case "transcribe":
      return `${m.lines} lines${m.duration_s ? ` · ${formatTime(m.duration_s as number)}` : ""}${by(step)}`;
    case "translate":
      return `${m.lines} lines${m.terms ? ` · ${m.terms} glossary terms` : ""}${by(step)}`;
    case "review":
      return `${m.ok ?? 0} ok · ${m.fixed ?? 0} fixed · ${m.flagged ?? 0} flagged${by(step)}`;
    case "synthesize":
      return `${m.lines} lines voiced${m.too_long ? ` · ${m.too_long} run long` : ""}${by(step)}`;
    case "assemble":
      return `${m.length_s}s track${m.max_delay_s ? ` · up to ${m.max_delay_s}s behind` : ""}`;
  }
}


export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const focusThreadId = useSearchParams().get("comment");
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/jobs/${id}`);
    if (res.status === 401) return void router.push("/login");
    const body = await res.json();
    if (!res.ok) return setLoadError(body.error ?? "Could not load the job.");
    setData(body);
    return body as Data;
  }, [id, router]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/jobs/${id}`)
      .then(async (res) => ({ res, body: await res.json().catch(() => ({})) }))
      .then(({ res, body }) => {
        if (cancelled) return;
        if (res.status === 401) return router.push("/login");
        if (!res.ok) return setLoadError(body.error ?? "Could not load the job.");
        setData(body);
      })
      .catch(() => !cancelled && setLoadError("Could not load the job."));
    return () => {
      cancelled = true;
    };
  }, [id, router]);

  // The job runs on the server; while it's running, keep this view fresh.
  const running = data?.job.status === "running";
  useEffect(() => {
    if (!running) return;
    const refresh = () => document.visibilityState === "visible" && void load();
    const timer = setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [running, load]);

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
    await load();
    return out;
  }

  if (loadError) return <><Header /><p className="mx-auto max-w-6xl px-4 py-8 text-red-600">{loadError}</p></>;
  if (!data) return <><Header /><p className="mx-auto max-w-6xl px-4 py-8 text-slate-500">Loading…</p></>;

  const { job, steps, segments } = data;
  const exportUrl = (format: string, lang: string) => `/api/jobs/${id}/export?format=${format}&lang=${lang}`;
  const src = languages[job.source_lang];
  const tgt = languages[job.target_lang];
  const glossary = steps.find((s) => s.step === "translate")?.meta.glossary as Glossary | undefined;
  const credits = jobCredits(Object.fromEntries(steps.map((s) => [s.step, s.meta])));

  return (
    <>
      <Header />
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <a href="/studio" className="text-sm text-slate-500 hover:text-slate-900">← All jobs</a>
            <h1 className="mt-1 text-2xl font-semibold">{job.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {src.label} → {tgt.label}
              {job.duration_s ? ` · ${formatTime(job.duration_s)}` : ""}
              {job.created_by ? ` · by ${job.created_by}` : ""}
              {job.source_url ? (
                <>
                  {" · "}
                  <a href={job.source_url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                    YouTube
                  </a>
                </>
              ) : null}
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
            Working… This keeps running on the server, so you can close this page and come back later.
          </p>
        )}
        {actionError && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{actionError}</p>}

        {/* Steps */}
        <details className="rounded-2xl bg-white px-5 py-4 shadow-sm ring-1 ring-slate-200">
          <summary className="cursor-pointer font-semibold">Workflow</summary>
          <ol className="mt-4 grid gap-4 md:grid-cols-5">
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
        </details>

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
            <p className="mt-2 text-xs text-slate-500">{creditText(credits, "target")}</p>
          </div>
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
        </section>

        <TranscriptDoc
          jobId={id}
          sourceLang={job.source_lang}
          targetLang={job.target_lang}
          segments={segments}
          focusThreadId={focusThreadId}
          onSaveLine={async (segId, text) => !!(await action(`/segments/${segId}`, { text }, "PATCH"))}
        />
      </main>
    </>
  );
}
