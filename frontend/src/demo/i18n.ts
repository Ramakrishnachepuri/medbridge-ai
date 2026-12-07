import type { Lang } from "../lib/types";
import { i18nData } from "./data";

/** Same lookup as backend/medbridge/i18n: falls back to English, fills {placeholders}. */
export function t(key: string, lang: Lang | string = "en", kw?: Record<string, string | number>): string {
  const entry = i18nData.strings[key];
  if (!entry) return key;
  let text = entry[lang as Lang] || entry.en;
  if (kw) for (const [k, v] of Object.entries(kw)) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}
