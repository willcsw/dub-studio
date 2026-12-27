/** Readable names for the AI models recorded on each step. */
const NAMES: Record<string, string> = { scribe: "ElevenLabs Scribe", eleven: "ElevenLabs" };

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export function modelLabel(id: string): string {
  if (id.startsWith("tokendock/")) return `${modelLabel(id.slice("tokendock/".length))} via TokenDock`;
  const kimi = id.match(/^kimi-(.+)$/i);
  if (kimi) return `Kimi ${kimi[1].split("-").map((w) => w.toUpperCase()).join(" ")}`;
  const claude = id.match(/^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/);
  if (claude) return `Claude ${cap(claude[1])} ${claude[2]}.${claude[3]}`;
  const deepseek = id.match(/^deepseek-(.+)$/);
  if (deepseek) return `DeepSeek ${deepseek[1].split("-").map(cap).join(" ")}`;
  const eleven = id.match(/^(scribe|eleven)_(.+)$/);
  if (eleven) {
    const rest = eleven[2].split("_").map((w) => (/^v\d/.test(w) ? w : cap(w))).join(" ");
    return `${NAMES[eleven[1]]} ${rest}`;
  }
  return id;
}

export function modelsLabel(models: string[] | string | undefined | null): string {
  const list = typeof models === "string" ? [models] : (models ?? []);
  return list.length ? list.map(modelLabel).join(" + ") : "model not recorded";
}

type Meta = Record<string, unknown> | undefined;
export type Credits = { transcription: string; translation: string; review: string; voice: string };

/** Which model did each step, from the steps' saved meta. */
export function jobCredits(meta: { transcribe?: Meta; translate?: Meta; review?: Meta; synthesize?: Meta }): Credits {
  const pick = (m: Meta) => modelsLabel((m?.models ?? m?.model) as string[] | string | undefined);
  return {
    transcription: pick(meta.transcribe),
    translation: pick(meta.translate),
    review: pick(meta.review),
    voice: pick(meta.synthesize),
  };
}

/** One line naming the models behind a transcript (source or translated). */
export function creditText(c: Credits, side: "source" | "target"): string {
  const parts = [`Transcribed by ${c.transcription}`];
  if (side === "target") parts.push(`Translated by ${c.translation}`, `AI review by ${c.review}`);
  return parts.join(" · ");
}
