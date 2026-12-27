import assert from "node:assert/strict";
import { test } from "node:test";
import { PipelineError } from "./errors";
import { fetchYoutubeAudio, isYoutubeLink, youtubeId, youtubeInfo, type FetchLike } from "./youtube";

test("youtubeId reads every single-video link format", () => {
  const id = "tvSoT0YkIWE";
  for (const url of [
    `https://www.youtube.com/shorts/${id}`,
    `https://youtube.com/shorts/${id}?si=abc`,
    `https://www.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&list=PL123&t=42s`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?t=10`,
    `https://www.youtube.com/live/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `  https://youtu.be/${id}  `,
  ]) {
    assert.equal(youtubeId(url), id, url);
  }
});

test("youtubeId rejects playlists, channels, look-alike hosts and bad ids", () => {
  for (const url of [
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/@somechannel",
    "https://www.youtube.com/watch?v=short",
    "https://youtube.com.evil.com/watch?v=tvSoT0YkIWE",
    "https://notyoutube.com/watch?v=tvSoT0YkIWE",
    "https://example.com/audio.mp3",
    "not a link",
    "javascript://youtube.com/watch?v=tvSoT0YkIWE",
    "ftp://youtu.be/tvSoT0YkIWE",
  ]) {
    assert.equal(youtubeId(url), null, url);
  }
});

test("isYoutubeLink is true for any YouTube host, even a playlist", () => {
  assert.equal(isYoutubeLink("https://www.youtube.com/playlist?list=PL123"), true);
  assert.equal(isYoutubeLink("https://youtu.be/tvSoT0YkIWE"), true);
  assert.equal(isYoutubeLink("https://youtube.com.evil.com/x"), false);
});

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("youtubeInfo returns the title and channel from oEmbed", async () => {
  const fetchFn: FetchLike = async (url) => {
    assert.match(String(url), /youtube\.com\/oembed\?.*watch%3Fv%3DtvSoT0YkIWE/);
    return ok({ title: "A short", author_name: "Some channel" });
  };
  assert.deepEqual(await youtubeInfo("tvSoT0YkIWE", fetchFn), { title: "A short", channel: "Some channel" });
});

test("youtubeInfo explains private or removed videos", async () => {
  await assert.rejects(youtubeInfo("tvSoT0YkIWE", async () => new Response("Unauthorized", { status: 401 })), (e: Error) =>
    e instanceof PipelineError && /private|unavailable/i.test(e.message),
  );
});

/** A fake Apify API: one run that finishes after `polls` checks. */
function apify(opts: { item?: Record<string, unknown>; startStatus?: number; polls?: number; status?: string; audio?: number[] } = {}) {
  const calls: string[] = [];
  let polled = 0;
  const run = (status: string) => ({ data: { id: "run1", status, defaultDatasetId: "ds1", defaultKeyValueStoreId: "kv1" } });
  const fetchFn: FetchLike = async (input, init) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-token");
    if (url.pathname.endsWith("/runs")) {
      if (opts.startStatus) return ok({ error: { type: "x", message: "nope" } }, opts.startStatus);
      assert.equal(url.searchParams.get("maxTotalChargeUsd"), "1");
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(body.videos, [{ url: "https://www.youtube.com/watch?v=tvSoT0YkIWE" }]);
      return ok(run("RUNNING"));
    }
    if (url.pathname === "/v2/actor-runs/run1") return ok(run(++polled >= (opts.polls ?? 1) ? (opts.status ?? "SUCCEEDED") : "RUNNING"));
    if (url.pathname === "/v2/datasets/ds1/items") {
      return ok([opts.item ?? { ok: true, title: "A short", duration: 58, filename: "tvSoT0YkIWE.m4a", ext: ".m4a", bytes: 3 }]);
    }
    if (url.pathname === "/v2/key-value-stores/kv1/records/tvSoT0YkIWE.m4a") return new Response(new Uint8Array(opts.audio ?? [1, 2, 3]));
    return new Response("not found", { status: 404 });
  };
  return { fetchFn, calls };
}

const base = { token: "test-token", maxBytes: 1000, maxSeconds: 1800, deadline: Date.now() + 60_000 };

test("fetchYoutubeAudio runs the downloader and returns the audio file", async () => {
  const { fetchFn, calls } = apify({ polls: 2 });
  const audio = await fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn });
  assert.deepEqual([...audio.bytes], [1, 2, 3]);
  assert.equal(audio.ext, "m4a");
  assert.equal(audio.contentType, "audio/mp4");
  assert.equal(audio.durationS, 58);
  assert.equal(audio.fileName, "tvSoT0YkIWE.m4a");
  assert.equal(calls.filter((c) => c.includes("actor-runs")).length, 2);
});

test("fetchYoutubeAudio rejects videos over the length limit", async () => {
  const { fetchFn } = apify({ item: { ok: true, duration: 3600, filename: "tvSoT0YkIWE.m4a", ext: ".m4a" } });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) =>
    e instanceof PipelineError && !e.retryable && /60 minutes.*limit is 30/.test(e.message),
  );
});

test("fetchYoutubeAudio rejects files over the storage limit", async () => {
  const { fetchFn } = apify({ audio: new Array(2000).fill(0) });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) =>
    e instanceof PipelineError && /storage limit/.test(e.message),
  );
});

test("fetchYoutubeAudio reports a failed download without retrying", async () => {
  const { fetchFn } = apify({ item: { ok: false, error: "Sign in to confirm your age" } });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) =>
    e instanceof PipelineError && !e.retryable && /couldn't download/i.test(e.message) && /age/.test(e.message),
  );
});

test("fetchYoutubeAudio: a failed run is retried automatically", async () => {
  const { fetchFn } = apify({ status: "FAILED" });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) => e instanceof PipelineError && e.retryable);
});

test("fetchYoutubeAudio: out of Apify credit is a clear, final error", async () => {
  const { fetchFn } = apify({ startStatus: 402 });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) =>
    e instanceof PipelineError && !e.retryable && /credit/i.test(e.message),
  );
});

test("fetchYoutubeAudio: a wrong token is a clear, final error", async () => {
  const { fetchFn } = apify({ startStatus: 401 });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, fetchFn }), (e: Error) =>
    e instanceof PipelineError && !e.retryable && /APIFY_TOKEN/.test(e.message),
  );
});

test("fetchYoutubeAudio: no token set is a clear, final error", async () => {
  const { fetchFn } = apify();
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, token: "", fetchFn }), (e: Error) =>
    e instanceof PipelineError && !e.retryable && /APIFY_TOKEN/.test(e.message),
  );
});

test("fetchYoutubeAudio gives up (retryably) when the run outlasts the deadline", async () => {
  const { fetchFn } = apify({ polls: 1000 });
  await assert.rejects(fetchYoutubeAudio("tvSoT0YkIWE", { ...base, deadline: Date.now() - 1, fetchFn }), (e: Error) =>
    e instanceof PipelineError && e.retryable && /taking too long/i.test(e.message),
  );
});
