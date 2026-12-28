/**
 * Supported languages. Add an entry here to support another language;
 * nothing else needs to change.
 *
 * charsPerSecond is a rough natural speaking rate, used to tell the
 * translator how long each line may be so the dub fits the original timing.
 * script matches the language's writing system, used to check that a
 * transcript really is in the language the job says it is.
 * voiceId is the ElevenLabs voice that speaks dubs into this language: a
 * native speaker, so the dub has no foreign accent.
 */
export const languages = {
  zh: {
    label: "Chinese (Mandarin)",
    native: "中文",
    promptName: "Mandarin Chinese, written in Simplified Chinese characters",
    sttCode: "zh",
    charsPerSecond: 4.5,
    script: /[㐀-鿿豈-﫿]/gu,
    // "Xinghe Jiang", a standard-Mandarin male podcast voice from the ElevenLabs library.
    voiceId: "lt7GBaCoAHWbT7JSZ5Xs",
  },
  ru: {
    label: "Russian",
    native: "Русский",
    promptName: "Russian",
    sttCode: "ru",
    charsPerSecond: 14,
    script: /[Ѐ-ӿ]/gu,
    // "George", one of ElevenLabs' default voices.
    voiceId: "JBFqnCBsd6RMkjVDRZzb",
  },
} as const;

export type LanguageCode = keyof typeof languages;

export const languageCodes = Object.keys(languages) as LanguageCode[];

/** The direction new jobs start with. */
export const defaultDirection = { source: "zh", target: "ru" } as const satisfies Record<string, LanguageCode>;

/**
 * Which supported language a text is mostly written in, by writing system.
 * Returns null when it's unclear (too little text, or mixed).
 */
export function detectScript(text: string): LanguageCode | null {
  const counts = languageCodes.map((code) => ({ code, n: text.match(languages[code].script)?.length ?? 0 }));
  const total = counts.reduce((sum, c) => sum + c.n, 0);
  if (total < 20) return null;
  const top = counts.sort((a, b) => b.n - a.n)[0];
  return top.n / total >= 0.8 ? top.code : null;
}

export function isLanguage(v: unknown): v is LanguageCode {
  return typeof v === "string" && v in languages;
}
