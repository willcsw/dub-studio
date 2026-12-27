import assert from "node:assert/strict";
import { test } from "node:test";
import { detectScript } from "@/config/languages";
import { buildSegments } from "@/lib/pipeline/segment";
import { fakeLlmJson, fakeSpeak, fakeTranscribe, fakeYoutubeAudio, fakeYoutubeInfo } from "./fakes";

test("fakeTranscribe gives 4 lines in the language's script", async () => {
  for (const lang of ["ru", "zh"] as const) {
    const r = await fakeTranscribe("x", lang);
    const segs = buildSegments(r.words);
    assert.equal(segs.length, 4, lang);
    assert.equal(detectScript(segs.map((s) => s.text).join("")), lang);
    assert.equal(r.audio_duration_secs, 12);
  }
});

test("fakeLlmJson: glossary, translate and review", async () => {
  const base = { prompt: "" };
  const g = await fakeLlmJson<{ summary: string; terms: unknown[] }>({
    ...base,
    schema: { required: ["summary", "terms"] },
  });
  assert.deepEqual(g, { value: { summary: "Test.", terms: [] }, model: "fake-llm" });

  const prompt = JSON.stringify({ lines_to_translate: [{ id: 3, text: "a" }, { id: 4, text: "b" }] });
  const t = await fakeLlmJson<{ translations: { id: number; text: string }[] }>({
    ...base,
    prompt,
    schema: { required: ["translations"] },
  });
  assert.deepEqual(t.value.translations.map((x) => x.id), [3, 4]);
  assert.ok(t.value.translations.every((x) => x.text.startsWith("[T] ")));

  const r = await fakeLlmJson<{ reviews: { id: number; verdict: string }[] }>({
    ...base,
    prompt: JSON.stringify({ lines_to_review: [{ id: 7 }] }),
    schema: { required: ["reviews"] },
  });
  assert.deepEqual(r.value.reviews.map((x) => [x.id, x.verdict]), [[7, "ok"]]);
});

test("fakes for youtube and speech", async () => {
  assert.deepEqual(fakeYoutubeInfo(), { title: "Test video", channel: "Test channel" });
  const a = await fakeYoutubeAudio("abc");
  assert.equal(a.ext, "m4a");
  assert.equal(a.contentType, "audio/mp4");
  assert.equal(a.durationS, 12);
  const pcm = await fakeSpeak();
  assert.equal(pcm.byteLength, 24000 * 2);
});
