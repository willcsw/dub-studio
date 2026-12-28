import assert from "node:assert/strict";
import { test } from "node:test";
import { config, voiceFor } from "./pipeline";

test("voiceFor picks a native voice for the target language", () => {
  assert.equal(voiceFor({ target_lang: "zh" }), "lt7GBaCoAHWbT7JSZ5Xs");
  assert.equal(voiceFor({ target_lang: "ru", voice_id: null }), "JBFqnCBsd6RMkjVDRZzb");
});

test("voiceFor prefers the job's own voice, then the env override", () => {
  assert.equal(voiceFor({ target_lang: "zh", voice_id: "job-voice" }), "job-voice");
  const saved = config.voiceOverride;
  config.voiceOverride = "env-voice";
  try {
    assert.equal(voiceFor({ target_lang: "zh" }), "env-voice");
    assert.equal(voiceFor({ target_lang: "zh", voice_id: "job-voice" }), "job-voice");
  } finally {
    config.voiceOverride = saved;
  }
});

test("voices are spoken with Eleven v4 by default", () => {
  if (!process.env.ELEVENLABS_TTS_MODEL) assert.equal(config.ttsModel, "eleven_v4");
});
