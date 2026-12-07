/**
 * Supported languages. Add an entry here to support another language;
 * nothing else needs to change.
 *
 * charsPerSecond is a rough natural speaking rate, used to tell the
 * translator how long each line may be so the dub fits the original timing.
 */
export const languages = {
  ru: {
    label: "Russian",
    native: "Русский",
    promptName: "Russian",
    sttCode: "ru",
    charsPerSecond: 14,
  },
  zh: {
    label: "Chinese (Mandarin)",
    native: "中文",
    promptName: "Mandarin Chinese, written in Simplified Chinese characters",
    sttCode: "zh",
    charsPerSecond: 4.5,
  },
} as const;

export type LanguageCode = keyof typeof languages;

export const languageCodes = Object.keys(languages) as LanguageCode[];

export function isLanguage(v: unknown): v is LanguageCode {
  return typeof v === "string" && v in languages;
}
