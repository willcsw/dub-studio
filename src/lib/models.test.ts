import assert from "node:assert/strict";
import { test } from "node:test";
import { creditText, jobCredits, modelLabel, modelsLabel } from "./models";

test("modelLabel turns model ids into readable names", () => {
  assert.equal(modelLabel("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(modelLabel("claude-sonnet-5-5-20261001"), "Claude Sonnet 5.5");
  assert.equal(modelLabel("deepseek-flash"), "DeepSeek Flash");
  assert.equal(modelLabel("scribe_v2"), "ElevenLabs Scribe v2");
  assert.equal(modelLabel("eleven_multilingual_v2"), "ElevenLabs Multilingual v2");
  assert.equal(modelLabel("some-new-model"), "some-new-model");
  assert.equal(modelLabel("tokendock/deepseek-flash"), "DeepSeek Flash via TokenDock");
  assert.equal(modelLabel("tokendock/kimi-k2"), "Kimi K2 via TokenDock");
  assert.equal(modelLabel("kimi-k2.5"), "Kimi K2.5");
});

test("modelsLabel joins several models and says when none were recorded", () => {
  assert.equal(modelsLabel(["deepseek-flash"]), "DeepSeek Flash");
  assert.equal(modelsLabel(["claude-opus-5-5", "deepseek-flash"]), "Claude Opus 5.5 + DeepSeek Flash");
  assert.equal(modelsLabel(undefined), "model not recorded");
  assert.equal(modelsLabel([]), "model not recorded");
  assert.equal(modelsLabel("scribe_v2"), "ElevenLabs Scribe v2");
});

test("jobCredits reads the models each step recorded", () => {
  const credits = jobCredits({
    transcribe: { model: "scribe_v2" },
    translate: { models: ["claude-opus-5-5", "deepseek-flash"] },
    review: { models: ["deepseek-flash"] },
    synthesize: { model: "eleven_multilingual_v2" },
  });
  assert.deepEqual(credits, {
    transcription: "ElevenLabs Scribe v2",
    translation: "Claude Opus 5.5 + DeepSeek Flash",
    review: "DeepSeek Flash",
    voice: "ElevenLabs Multilingual v2",
  });
  assert.equal(
    creditText(credits, "target"),
    "Transcribed by ElevenLabs Scribe v2 · Translated by Claude Opus 5.5 + DeepSeek Flash · AI review by DeepSeek Flash",
  );
  assert.equal(creditText(credits, "source"), "Transcribed by ElevenLabs Scribe v2");
});

test("jobCredits on an older job without records", () => {
  assert.equal(creditText(jobCredits({}), "target"), "Transcribed by model not recorded · Translated by model not recorded · AI review by model not recorded");
});
