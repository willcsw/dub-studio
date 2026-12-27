/** ElevenLabs speech-to-text and text-to-speech over plain fetch. */
import { config } from "@/config/pipeline";
import { fakeSpeak, fakeTranscribe } from "@/lib/providers/fakes";
import { isTestMode } from "@/lib/test-mode";
import { PipelineError, isRetryableStatus, retryAfterMs } from "@/lib/errors";

const BASE = (process.env.ELEVENLABS_BASE_URL ?? "https://api.elevenlabs.io").replace(/\/$/, "");

function apiKey() {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new PipelineError("ELEVENLABS_API_KEY is not set");
  return key;
}

async function call(path: string, init: RequestInit, what: string) {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "xi-api-key": apiKey(), ...(init.headers ?? {}) },
    });
  } catch (err) {
    throw new PipelineError(`Could not reach ElevenLabs (${what}): ${(err as Error).message}`, true);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PipelineError(
      `ElevenLabs ${what} error ${res.status}: ${body.slice(0, 500)}`,
      isRetryableStatus(res.status),
      retryAfterMs(res.headers),
    );
  }
  return res;
}

export type SttWord = {
  text: string;
  start?: number;
  end?: number;
  type: "word" | "spacing" | "audio_event";
  speaker_id?: string;
};

export type SttResult = {
  language_code: string;
  text: string;
  words: SttWord[];
  audio_duration_secs?: number;
};

/** Transcribe a file ElevenLabs downloads from `sourceUrl` (a signed URL). */
export async function transcribe(sourceUrl: string, languageCode: string): Promise<SttResult> {
  if (isTestMode()) return fakeTranscribe(sourceUrl, languageCode);
  const form = new FormData();
  form.set("model_id", config.sttModel);
  form.set("source_url", sourceUrl);
  form.set("language_code", languageCode);
  form.set("diarize", "true");
  form.set("tag_audio_events", "false");
  form.set("timestamps_granularity", "word");
  const res = await call("/v1/speech-to-text", { method: "POST", body: form }, "transcription");
  return (await res.json()) as SttResult;
}

/** Speak `text`; returns raw 16-bit mono PCM at config.sampleRate. */
export async function speak(opts: {
  text: string;
  voiceId: string;
  speed: number;
  previousText?: string;
  nextText?: string;
}): Promise<Uint8Array> {
  if (isTestMode()) return fakeSpeak();
  const res = await call(
    `/v1/text-to-speech/${encodeURIComponent(opts.voiceId)}?output_format=pcm_${config.sampleRate}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: opts.text,
        model_id: config.ttsModel,
        voice_settings: { speed: opts.speed },
        previous_text: opts.previousText || undefined,
        next_text: opts.nextText || undefined,
      }),
    },
    "voice",
  );
  return new Uint8Array(await res.arrayBuffer());
}
