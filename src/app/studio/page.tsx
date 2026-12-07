"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { languageCodes, languages, type LanguageCode } from "@/config/languages";
import { Header, JobBadge, btn, formatTime, input } from "@/components/ui";
import type { Job } from "@/lib/pipeline/types";

const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50);
const MAX_DURATION_MIN = Number(process.env.NEXT_PUBLIC_MAX_DURATION_MIN ?? 30);

type JobSummary = Pick<Job, "id" | "created_at" | "created_by" | "title" | "source_lang" | "target_lang" | "status" | "duration_s">;

function mediaDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const el = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
    const url = URL.createObjectURL(file);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(el.duration) ? el.duration : null);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    el.src = url;
  });
}

function uploadWithProgress(url: string, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}): ${xhr.responseText.slice(0, 200)}`)));
    xhr.onerror = () => reject(new Error("Upload failed: network error"));
    xhr.send(file);
  });
}

export default function StudioPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<JobSummary[] | null>(null);
  const [me, setMe] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [source, setSource] = useState<LanguageCode>("ru");
  const [target, setTarget] = useState<LanguageCode>("zh");

  useEffect(() => {
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((d) => {
        setJobs(d.jobs ?? []);
        setMe(d.me ?? "");
      })
      .catch(() => setJobs([]));
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = new FormData(e.currentTarget);
    const file = form.get("file") as File | null;
    if (!file || !file.size) return setError("Choose an audio or video file.");
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return setError(`Files must be under ${MAX_UPLOAD_MB} MB.`);
    const durationS = await mediaDuration(file);
    if (durationS && durationS > MAX_DURATION_MIN * 60) return setError(`Files must be under ${MAX_DURATION_MIN} minutes.`);

    setProgress(0);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: String(form.get("title") || file.name.replace(/\.[^.]+$/, "")),
          sourceLang: source,
          targetLang: target,
          fileName: file.name,
          contentType: file.type,
          size: file.size,
          durationS,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not create the job.");
      await uploadWithProgress(body.uploadUrl, file, setProgress);
      const start = await fetch(`/api/jobs/${body.id}/start`, { method: "POST" });
      if (!start.ok) throw new Error((await start.json()).error ?? "Could not start the job.");
      router.push(`/studio/jobs/${body.id}`);
    } catch (err) {
      setError((err as Error).message);
      setProgress(null);
    }
  }

  return (
    <>
      <Header name={me} />
      <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[360px_1fr]">
        <section className="h-fit rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold">New dub</h2>
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="file" className="text-sm font-medium">Audio or video file</label>
              <input id="file" name="file" type="file" accept="audio/*,video/*" required className="mt-1 block w-full text-sm" />
              <p className="mt-1 text-xs text-slate-500">Up to {MAX_UPLOAD_MB} MB and {MAX_DURATION_MIN} minutes.</p>
            </div>
            <div>
              <label htmlFor="title" className="text-sm font-medium">Title <span className="font-normal text-slate-500">(optional)</span></label>
              <input id="title" name="title" maxLength={200} className={`mt-1 ${input}`} />
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
              <div>
                <label htmlFor="source" className="text-sm font-medium">From</label>
                <select id="source" value={source} onChange={(e) => {
                  const v = e.target.value as LanguageCode;
                  setSource(v);
                  if (v === target) setTarget(languageCodes.find((c) => c !== v)!);
                }} className={`mt-1 ${input}`}>
                  {languageCodes.map((c) => <option key={c} value={c}>{languages[c].label}</option>)}
                </select>
              </div>
              <button type="button" aria-label="Swap languages" className="mb-2 text-slate-500 hover:text-slate-900" onClick={() => { setSource(target); setTarget(source); }}>⇄</button>
              <div>
                <label htmlFor="target" className="text-sm font-medium">To</label>
                <select id="target" value={target} onChange={(e) => setTarget(e.target.value as LanguageCode)} className={`mt-1 ${input}`}>
                  {languageCodes.filter((c) => c !== source).map((c) => <option key={c} value={c}>{languages[c].label}</option>)}
                </select>
              </div>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            {progress !== null ? (
              <div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                  <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
                </div>
                <p className="mt-1 text-xs text-slate-500">Uploading… {progress}%</p>
              </div>
            ) : (
              <button type="submit" className={`${btn.primary} w-full`}>Upload and start</button>
            )}
          </form>
        </section>

        <section>
          <h2 className="text-lg font-semibold">Jobs</h2>
          {jobs === null ? (
            <p className="mt-4 text-slate-500">Loading…</p>
          ) : jobs.length === 0 ? (
            <p className="mt-4 text-slate-500">No jobs yet. Upload a file to start.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-200 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
              {jobs.map((j) => (
                <li key={j.id}>
                  <Link href={`/studio/jobs/${j.id}`} className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{j.title}</p>
                      <p className="mt-0.5 text-sm text-slate-500">
                        {languages[j.source_lang]?.label} → {languages[j.target_lang]?.label}
                        {j.duration_s ? ` · ${formatTime(j.duration_s)}` : ""}
                        {j.created_by ? ` · ${j.created_by}` : ""} · {new Date(j.created_at).toLocaleString()}
                      </p>
                    </div>
                    <JobBadge status={j.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
