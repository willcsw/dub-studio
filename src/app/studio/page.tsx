"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { defaultDirection, languageCodes, languages, type LanguageCode } from "@/config/languages";
import { Header, JobBadge, btn, formatTime, input } from "@/components/ui";
import type { Job } from "@/lib/pipeline/types";
import type { ResolvedLink } from "@/lib/podcast";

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

/** Length of a remote audio file, read from its metadata (null if unknown within 15 s). */
function remoteDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const el = document.createElement("audio");
    const done = (v: number | null) => {
      clearTimeout(timer);
      el.removeAttribute("src");
      resolve(v);
    };
    const timer = setTimeout(() => done(null), 15_000);
    el.preload = "metadata";
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => done(null);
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
  const [source, setSource] = useState<LanguageCode>(defaultDirection.source);
  const [target, setTarget] = useState<LanguageCode>(defaultDirection.target);
  const [mode, setMode] = useState<"file" | "link">("file");
  const [link, setLink] = useState("");
  const [resolved, setResolved] = useState<ResolvedLink | null>(null);
  const [episodeIdx, setEpisodeIdx] = useState(0);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((d) => {
        setJobs(d.jobs ?? []);
        setMe(d.me ?? "");
      })
      .catch(() => setJobs([]));
  }, []);

  async function findEpisodes() {
    setError("");
    setResolved(null);
    if (!link.trim()) return setError("Paste a podcast link first.");
    setBusy("Looking up the link…");
    try {
      const res = await fetch("/api/jobs/link/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: link }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not read that link.");
      setResolved(body);
      setEpisodeIdx(0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function submitLink(form: FormData) {
    const episode = resolved?.episodes[episodeIdx];
    if (!episode) return setError("Find and choose an episode first.");
    if (episode.sizeBytes && episode.sizeBytes > MAX_UPLOAD_MB * 1024 * 1024) {
      return setError(`This episode's audio is ${Math.round(episode.sizeBytes / 1024 / 1024)} MB; the limit is ${MAX_UPLOAD_MB} MB.`);
    }
    setBusy("Checking the episode length…");
    const durationS = episode.durationS ?? (await remoteDuration(episode.audioUrl));
    if (durationS && durationS > MAX_DURATION_MIN * 60) {
      setBusy("");
      return setError(`This episode is ${Math.round(durationS / 60)} minutes; the limit is ${MAX_DURATION_MIN}.`);
    }
    setBusy("Downloading the episode… this can take a minute.");
    try {
      const res = await fetch("/api/jobs/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          audioUrl: episode.audioUrl,
          title: String(form.get("title") || episode.title),
          sourceLang: source,
          targetLang: target,
          durationS,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Could not import the episode (${res.status}).`);
      router.push(`/studio/jobs/${body.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = new FormData(e.currentTarget);
    if (mode === "link") return submitLink(form);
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
          <div className="mt-4 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm" role="tablist">
            {([["file", "Upload a file"], ["link", "Podcast link"]] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => { setMode(m); setError(""); }}
                className={`rounded-md py-1.5 ${mode === m ? "bg-white font-medium shadow-sm" : "text-slate-600"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            {mode === "file" ? (
              <div>
                <label htmlFor="file" className="text-sm font-medium">Audio or video file</label>
                <input id="file" name="file" type="file" accept="audio/*,video/*" required className="mt-1 block w-full text-sm" />
                <p className="mt-1 text-xs text-slate-500">Up to {MAX_UPLOAD_MB} MB and {MAX_DURATION_MIN} minutes.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label htmlFor="link" className="text-sm font-medium">RSS feed, Apple Podcasts or audio link</label>
                  <div className="mt-1 flex gap-2">
                    <input
                      id="link"
                      type="url"
                      value={link}
                      onChange={(e) => { setLink(e.target.value); setResolved(null); }}
                      placeholder="https://…"
                      className={input}
                    />
                    <button type="button" className={btn.secondary} onClick={findEpisodes} disabled={!!busy}>Find</button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    YouTube, Xiaoyuzhou and Spotify links can&apos;t be downloaded here; upload the audio file instead.
                  </p>
                </div>
                {resolved && (
                  <div>
                    <label htmlFor="episode" className="text-sm font-medium">
                      Episode{resolved.show ? <span className="font-normal text-slate-500"> · {resolved.show}</span> : null}
                    </label>
                    <select id="episode" value={episodeIdx} onChange={(e) => setEpisodeIdx(Number(e.target.value))} className={`mt-1 ${input}`}>
                      {resolved.episodes.map((ep, i) => (
                        <option key={i} value={i}>
                          {ep.title}{ep.durationS ? ` (${formatTime(ep.durationS)})` : ""}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-slate-500">Up to {MAX_UPLOAD_MB} MB and {MAX_DURATION_MIN} minutes.</p>
                  </div>
                )}
              </div>
            )}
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
            {busy ? (
              <p className="text-sm text-slate-600">{busy}</p>
            ) : mode === "link" ? (
              <button type="submit" className={`${btn.primary} w-full`} disabled={!resolved}>Download and start</button>
            ) : progress !== null ? (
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
