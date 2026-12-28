/**
 * Podcast links: turn an RSS feed, Apple Podcasts link or direct audio link
 * into a list of episodes, and copy an episode's audio into storage.
 *
 * YouTube videos are downloaded later, by the Transcribe step (lib/youtube.ts).
 * Other sites that need a special downloader (Xiaoyuzhou, Spotify) are not
 * supported: download the audio there and upload the file instead.
 */
import { XMLParser } from "fast-xml-parser";
import { PipelineError } from "@/lib/errors";
import { isYoutubeLink, watchUrl, youtubeId, youtubeInfo } from "@/lib/youtube";

export type Episode = {
  title: string;
  audioUrl: string;
  durationS: number | null;
  sizeBytes: number | null;
  published: string | null;
};

export type ResolvedLink = { show: string | null; episodes: Episode[] };

const MAX_FEED_BYTES = 15 * 1024 * 1024;
const MAX_EPISODES = 100;
const UA = "PodBridge/1.0 (+podcast import)";

/** Reject non-http(s) URLs and obvious private/local hosts. */
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new PipelineError("That doesn't look like a link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PipelineError("Links must start with http:// or https://.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privateHost =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^(0|10|127)\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "::1" ||
    /^(fc|fd|fe80)/.test(host);
  if (privateHost) throw new PipelineError("That link points to a private address.");
  return url;
}

function unsupportedSite(url: URL): string | null {
  const h = url.hostname;
  if (/(^|\.)spotify\.com$/.test(h)) {
    return "Spotify audio is copy-protected and can't be downloaded. Look for the same show's RSS feed or Apple Podcasts link.";
  }
  if (/(^|\.)(xiaoyuzhoufm\.com|ximalaya\.com|bilibili\.com)$/.test(h)) {
    return "This site needs a special downloader that can't run here. Save the audio on your computer and upload the file instead.";
  }
  return null;
}

async function get(url: URL | string, what: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new PipelineError(`Could not reach ${what}: ${(err as Error).message}`, true);
  }
  if (!res.ok) throw new PipelineError(`${what} returned an error (${res.status}).`, res.status >= 500);
  return res;
}

/** Read a response body, stopping with an error past `max` bytes. */
async function readCapped(res: Response, max: number, tooBig: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel();
    throw new PipelineError(tooBig);
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new PipelineError(tooBig);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

function text(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v).trim();
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object" && "#text" in (v as Record<string, unknown>)) return text((v as Record<string, unknown>)["#text"]);
  return "";
}

/** "1:02:03", "62:03" or "3723" → seconds. */
export function parseDuration(v: unknown): number | null {
  const s = text(v);
  if (!s) return null;
  const parts = s.split(":").map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return null;
  const secs = parts.reduce((acc, p) => acc * 60 + p, 0);
  return secs > 0 ? secs : null;
}

export function parseFeed(xml: string): ResolvedLink {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    isArray: (name) => name === "item",
    processEntities: true,
    htmlEntities: true,
  });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new PipelineError("That link isn't a readable podcast feed.");
  }
  const channel = (doc.rss as Record<string, unknown> | undefined)?.channel as Record<string, unknown> | undefined;
  if (!channel) throw new PipelineError("That link isn't a podcast RSS feed.");
  const items = (channel.item as Record<string, unknown>[] | undefined) ?? [];
  const episodes: Episode[] = [];
  for (const item of items) {
    const enclosure = (Array.isArray(item.enclosure) ? item.enclosure[0] : item.enclosure) as Record<string, string> | undefined;
    const audioUrl = enclosure?.["@_url"];
    if (!audioUrl) continue;
    const size = Number(enclosure?.["@_length"]);
    episodes.push({
      title: text(item.title) || "Untitled episode",
      audioUrl,
      durationS: parseDuration(item["itunes:duration"]),
      sizeBytes: Number.isFinite(size) && size > 0 ? size : null,
      published: text(item.pubDate) || null,
    });
    if (episodes.length >= MAX_EPISODES) break;
  }
  if (!episodes.length) throw new PipelineError("This feed has no episodes with audio.");
  return { show: text(channel.title) || null, episodes };
}

async function resolveApple(url: URL): Promise<ResolvedLink> {
  const showId = url.pathname.match(/\/id(\d+)/)?.[1];
  if (!showId) throw new PipelineError("Couldn't find the show in this Apple Podcasts link.");
  const episodeId = url.searchParams.get("i");
  const lookup = new URL("https://itunes.apple.com/lookup");
  lookup.searchParams.set("id", showId);
  lookup.searchParams.set("entity", "podcastEpisode");
  lookup.searchParams.set("limit", "200");
  const data = (await (await get(lookup, "Apple Podcasts")).json()) as {
    results?: { wrapperType?: string; kind?: string; trackId?: number; trackName?: string; collectionName?: string; feedUrl?: string; episodeUrl?: string; trackTimeMillis?: number; releaseDate?: string }[];
  };
  const results = data.results ?? [];
  const show = results.find((r) => r.feedUrl)?.collectionName ?? null;
  const toEpisode = (r: (typeof results)[number]): Episode => ({
    title: r.trackName ?? "Untitled episode",
    audioUrl: r.episodeUrl!,
    durationS: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : null,
    sizeBytes: null,
    published: r.releaseDate ?? null,
  });
  if (episodeId) {
    const match = results.find((r) => String(r.trackId) === episodeId && r.episodeUrl);
    if (match) return { show, episodes: [toEpisode(match)] };
  }
  const feedUrl = results.find((r) => r.feedUrl)?.feedUrl;
  if (feedUrl) {
    const res = await get(checkUrl(feedUrl), "the podcast feed");
    const xml = new TextDecoder().decode(await readCapped(res, MAX_FEED_BYTES, "The podcast feed is too large."));
    return parseFeed(xml);
  }
  const eps = results.filter((r) => r.episodeUrl).map(toEpisode);
  if (!eps.length) throw new PipelineError("Apple Podcasts returned no episodes for this show.");
  return { show, episodes: eps.slice(0, MAX_EPISODES) };
}

/** Turn a link into a list of episodes (newest first, as the feed lists them). */
export async function resolveLink(raw: string): Promise<ResolvedLink> {
  const url = checkUrl(raw);
  if (isYoutubeLink(raw)) {
    const id = youtubeId(raw);
    if (!id) throw new PipelineError("Paste a link to a single video, not a YouTube playlist or channel.");
    const info = await youtubeInfo(id);
    return { show: info.channel, episodes: [{ title: info.title, audioUrl: watchUrl(id), durationS: null, sizeBytes: null, published: null }] };
  }
  const unsupported = unsupportedSite(url);
  if (unsupported) throw new PipelineError(unsupported);
  if (url.hostname === "podcasts.apple.com") return resolveApple(url);

  const res = await get(url, "that link");
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (type.startsWith("audio/") || type.startsWith("video/")) {
    await res.body?.cancel();
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.[^.]+$/, "");
    const size = Number(res.headers.get("content-length"));
    return {
      show: null,
      episodes: [{ title: name || "Audio", audioUrl: url.toString(), durationS: null, sizeBytes: size > 0 ? size : null, published: null }],
    };
  }
  if (/xml|rss|atom|text\/plain|octet-stream/.test(type) || type === "") {
    const xml = new TextDecoder().decode(await readCapped(res, MAX_FEED_BYTES, "That feed is too large."));
    return parseFeed(xml);
  }
  await res.body?.cancel();
  throw new PipelineError(
    "That link is a web page, not a podcast feed or audio file. Use the show's RSS feed, an Apple Podcasts link, or upload the audio.",
  );
}

/** Download an episode's audio (up to `maxBytes`). */
export async function downloadAudio(raw: string, maxBytes: number) {
  const url = checkUrl(raw);
  const res = await get(url, "the episode audio");
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const mb = Math.round(maxBytes / 1024 / 1024);
  const bytes = await readCapped(res, maxBytes, `This episode's audio is over ${mb} MB, the storage limit.`);
  const finalUrl = new URL(res.url || url.toString());
  const ext = finalUrl.pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? (type.includes("mp4") ? "m4a" : "mp3");
  const contentType = type.startsWith("audio/") || type.startsWith("video/") ? type : ext === "m4a" ? "audio/mp4" : "audio/mpeg";
  return { bytes, contentType, ext, fileName: decodeURIComponent(finalUrl.pathname.split("/").pop() ?? `episode.${ext}`) };
}
