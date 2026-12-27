/**
 * YouTube links: read the video id, look up the title, and download the audio
 * through an Apify actor ("utils/youtube-link"), which runs the downloader on
 * Apify's servers and keeps the file in the run's key-value store.
 */
import { PipelineError, isRetryableStatus } from "@/lib/errors";
import { fakeYoutubeAudio, fakeYoutubeInfo } from "@/lib/providers/fakes";
import { isTestMode } from "@/lib/test-mode";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const ACTOR = "utils~youtube-link";
const API = "https://api.apify.com/v2";
const ID_RE = /^[A-Za-z0-9_-]{11}$/;

function parse(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function isYoutubeHost(host: string) {
  return /^((www|m|music)\.)?youtube\.com$/.test(host) || host === "youtu.be";
}

/** True for any link on a YouTube host (single video or not). */
export function isYoutubeLink(raw: string): boolean {
  const url = parse(raw);
  return !!url && isYoutubeHost(url.hostname.toLowerCase());
}

/** The 11-character video id of a single-video YouTube link, else null. */
export function youtubeId(raw: string): string | null {
  const url = parse(raw);
  if (!url || !isYoutubeHost(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const id =
    url.hostname.toLowerCase() === "youtu.be"
      ? parts[0]
      : parts[0] === "watch"
        ? url.searchParams.get("v")
        : ["shorts", "live", "embed"].includes(parts[0])
          ? parts[1]
          : null;
  return id && ID_RE.test(id) ? id : null;
}

export const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** Title and channel from YouTube's public oEmbed endpoint (no length). */
export async function youtubeInfo(id: string, fetchFn: FetchLike = fetch): Promise<{ title: string; channel: string | null }> {
  if (isTestMode()) return fakeYoutubeInfo();
  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", watchUrl(id));
  url.searchParams.set("format", "json");
  let res: Response;
  try {
    res = await fetchFn(url, { signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new PipelineError(`Could not reach YouTube: ${(err as Error).message}`, true);
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new PipelineError("This video is private or unavailable.");
  }
  if (!res.ok) throw new PipelineError(`YouTube returned an error (${res.status}).`, res.status >= 500);
  const data = (await res.json()) as { title?: string; author_name?: string };
  return { title: data.title?.trim() || "YouTube video", channel: data.author_name?.trim() || null };
}

type Run = { id: string; status: string; defaultDatasetId: string; defaultKeyValueStoreId: string };
type Item = { ok?: boolean; error?: string; message?: string; duration?: number; filename?: string; ext?: string };

/**
 * Download a video's audio. Polls the Apify run until it finishes or
 * `deadline` passes. Temporary problems throw retryable errors.
 */
export async function fetchYoutubeAudio(
  id: string,
  opts: { token: string; maxBytes: number; maxSeconds: number; deadline: number; fetchFn?: FetchLike },
) {
  if (isTestMode()) return fakeYoutubeAudio(id);
  const fetchFn = opts.fetchFn ?? fetch;
  if (!opts.token) throw new PipelineError("YouTube downloads aren't set up: APIFY_TOKEN is missing.");
  const headers = { authorization: `Bearer ${opts.token}`, "content-type": "application/json" };

  const call = async (path: string, init: RequestInit = {}) => {
    let res: Response;
    try {
      res = await fetchFn(`${API}${path}`, { ...init, headers, signal: AbortSignal.timeout(90_000) });
    } catch (err) {
      throw new PipelineError(`Could not reach the YouTube downloader: ${(err as Error).message}`, true);
    }
    if (res.ok) return res;
    if (res.status === 401) throw new PipelineError("The YouTube downloader rejected APIFY_TOKEN. Check the token in the settings.");
    if (res.status === 402) throw new PipelineError("The Apify account is out of credit. Add credit at apify.com, then press Retry.");
    throw new PipelineError(`The YouTube downloader returned an error (${res.status}).`, isRetryableStatus(res.status));
  };

  const wait = () => Math.max(0, Math.min(60, Math.floor((opts.deadline - Date.now()) / 1000)));
  const start = await call(`/acts/${ACTOR}/runs?maxTotalChargeUsd=1&waitForFinish=${wait()}`, {
    method: "POST",
    body: JSON.stringify({ videos: [{ url: watchUrl(id) }], audioQuality: "best" }),
  });
  let run = ((await start.json()) as { data: Run }).data;
  while (run.status === "READY" || run.status === "RUNNING") {
    if (Date.now() >= opts.deadline) {
      await fetchFn(`${API}/actor-runs/${run.id}/abort`, { method: "POST", headers }).catch(() => {});
      throw new PipelineError("Downloading the video is taking too long; trying again.", true);
    }
    run = ((await (await call(`/actor-runs/${run.id}?waitForFinish=${wait()}`)).json()) as { data: Run }).data;
  }
  if (run.status !== "SUCCEEDED") throw new PipelineError(`The YouTube download stopped (${run.status.toLowerCase()}).`, true);

  const items = (await (await call(`/datasets/${run.defaultDatasetId}/items?clean=1`)).json()) as Item[];
  const item = items[0];
  if (!item?.ok || !item.filename) {
    const why = item?.error || item?.message || "no file was returned";
    throw new PipelineError(`Couldn't download this video: ${why}. It may be private, age-restricted or removed.`);
  }
  if (item.duration && item.duration > opts.maxSeconds) {
    throw new PipelineError(
      `This video is ${Math.round(item.duration / 60)} minutes; the limit is ${Math.round(opts.maxSeconds / 60)}.`,
    );
  }

  const file = await call(`/key-value-stores/${run.defaultKeyValueStoreId}/records/${encodeURIComponent(item.filename)}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > opts.maxBytes) {
    throw new PipelineError(`This video's audio is over ${Math.round(opts.maxBytes / 1024 / 1024)} MB, the storage limit.`);
  }
  const ext = (item.ext ?? item.filename.match(/\.\w+$/)?.[0] ?? ".m4a").replace(/^\./, "").toLowerCase();
  const contentType = ext === "m4a" || ext === "mp4" ? "audio/mp4" : ext === "webm" ? "audio/webm" : ext === "opus" ? "audio/ogg" : "audio/mpeg";
  return { bytes, ext, contentType, durationS: item.duration ?? null, fileName: item.filename };
}
