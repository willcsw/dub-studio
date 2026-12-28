/** Stand-ins for the paid providers, used in test mode (see test-mode.ts). */
import { config } from "@/config/pipeline";
import type { ModelAnswer } from "@/lib/providers/chain";
import type { SttResult, SttWord } from "@/lib/providers/elevenlabs";
import type { JsonSchema } from "@/lib/providers/schema";

// Four sentences per language, each long enough to become its own line, and
// together enough text for the transcribe step's script check.
const SENTENCES: Record<string, string[]> = {
  ru: ["Это тестовая запись номер один.", "Здесь говорит второй тестовый голос.", "Третья строка нужна для проверки.", "Это последняя тестовая строка."],
  zh: ["这是第一句测试录音的内容。", "第二句话由另一位测试者说出。", "第三句话用来检查翻译流程。", "这是最后一句测试录音内容。"],
  en: ["This is the first test line.", "This is the second test line.", "This is the third test line.", "This is the last test line."],
};

export async function fakeTranscribe(_url: string, lang: string): Promise<SttResult> {
  const lines = SENTENCES[lang] ?? SENTENCES.en;
  const words: SttWord[] = [];
  lines.forEach((line, i) => {
    const start = i * 3;
    // zh has no spaces: one token per sentence; others split on spaces.
    const tokens = lang === "zh" ? [line] : line.split(" ");
    const step = 2.5 / tokens.length;
    tokens.forEach((text, j) => {
      if (j > 0) words.push({ text: " ", type: "spacing" });
      words.push({ text, start: start + j * step, end: start + (j + 1) * step, type: "word", speaker_id: "speaker_0" });
    });
    words.push({ text: " ", type: "spacing" });
  });
  return { language_code: lang, text: lines.join(" "), words, audio_duration_secs: 12 };
}

export function fakeYoutubeInfo(): { title: string; channel: string | null } {
  return { title: "Test video", channel: "Test channel" };
}

/** One second of silent 16-bit mono PCM. */
export async function fakeSpeak(): Promise<Uint8Array> {
  return new Uint8Array(config.sampleRate * 2);
}

export async function fakeYoutubeAudio(id: string) {
  return {
    bytes: new Uint8Array(1024),
    ext: "m4a",
    contentType: "audio/mp4",
    durationS: 12 as number | null,
    fileName: `${id}.m4a`,
  };
}

function ids(prompt: string, key: string): number[] {
  const list = (JSON.parse(prompt) as Record<string, { id: number }[]>)[key] ?? [];
  return list.map((l) => l.id);
}

/** Answers the glossary, translate and review calls, told apart by the schema's required keys. */
export async function fakeLlmJson<T>(opts: { prompt: string; schema: JsonSchema }): Promise<ModelAnswer<T>> {
  const required = (opts.schema.required as string[] | undefined) ?? [];
  let value: unknown;
  if (required.includes("translations")) {
    const list = (JSON.parse(opts.prompt) as { lines_to_translate: { id: number; text: string }[] }).lines_to_translate;
    value = { translations: list.map((l) => ({ id: l.id, text: `[T] ${l.text}` })) };
  } else if (required.includes("answer")) {
    value = { answer: "**Test answer.**\n\n- It reads well." };
  } else if (required.includes("reviews")) {
    value = { reviews: ids(opts.prompt, "lines_to_review").map((id) => ({ id, verdict: "ok", text: "", note: "" })) };
  } else {
    value = { summary: "Test.", terms: [] };
  }
  return { value: value as T, model: "fake-llm" };
}
