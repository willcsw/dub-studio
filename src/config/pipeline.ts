/** Pipeline settings. Models and voice can also be overridden with env vars. */

export const STEPS = ["transcribe", "translate", "review", "synthesize", "assemble"] as const;
export type StepName = (typeof STEPS)[number];

export const STEP_LABELS: Record<StepName, string> = {
  transcribe: "Transcribe",
  translate: "Translate",
  review: "AI review",
  synthesize: "Voice",
  assemble: "Combine",
};

export const config = {
  /** Which model service writes the glossary, translation and review: "claude" or "deepseek". */
  llmProvider: (process.env.LLM_PROVIDER ?? "claude").toLowerCase() as "claude" | "deepseek",
  claudeModel: process.env.CLAUDE_MODEL ?? "claude-opus-5-5",
  translateEffort: process.env.CLAUDE_TRANSLATE_EFFORT ?? "medium",
  reviewEffort: process.env.CLAUDE_REVIEW_EFFORT ?? "high",
  /** DeepSeek models for the glossary + translation, and for the AI review. */
  deepseekTranslateModel: process.env.DEEPSEEK_TRANSLATE_MODEL ?? "deepseek-flash",
  deepseekReviewModel: process.env.DEEPSEEK_REVIEW_MODEL ?? "deepseek-flash",
  sttModel: process.env.ELEVENLABS_STT_MODEL ?? "scribe_v2",
  ttsModel: process.env.ELEVENLABS_TTS_MODEL ?? "eleven_multilingual_v2",
  // "George", one of ElevenLabs' default voices. Replace with any voice ID
  // from your ElevenLabs voice library.
  defaultVoiceId: process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb",
  ttsConcurrency: Number(process.env.TTS_CONCURRENCY ?? 3),
  /** Lines sent to the model per request. */
  batchSize: 25,
  /** Automatic retries for temporary errors (rate limits, timeouts) per step. */
  maxAutoAttempts: 3,
  /** Longest upload accepted, in minutes of audio. */
  maxDurationMin: Number(process.env.NEXT_PUBLIC_MAX_DURATION_MIN ?? 30),
  storageBucket: "dub",
  /** Output audio: 24 kHz mono 16-bit PCM, written as WAV. */
  sampleRate: 24000,
  /** How much faster than normal a line may be spoken to fit its slot (ElevenLabs max 1.2). */
  maxSpeed: 1.2,
};

/** Time one /advance call may spend working (Vercel allows 300 s). */
export const WORK_BUDGET_MS = 240_000;
export const LEASE_MS = 290_000;
