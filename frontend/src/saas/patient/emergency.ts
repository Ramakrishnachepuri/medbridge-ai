// Emergency numbers by country for Ask MedBridge (M9 UAT-02). The same table as v1.1.1
// (data/emergency.json: each number with the official page it was checked against) and the same
// texts as backend/medbridge/saas/emergency.py (a unit test checks). The country is used only when
// the person confirmed it: in the SaaS workspace, the patient profile's "in India". Not known: no
// phone number at all, only "contact your local emergency services".
import table from "../../../../data/emergency.json";
import i18n from "../../../../data/i18n.json";
import type { Lang } from "./types";
import { SAFETY_TEXT } from "../safety/safetyText";

type L = Record<Lang, string>;
type Entry = { name: L; numbers: string[]; call: L; crisis: L | null; crisis_number?: string; topic_numbers: L };
const countries = table.countries as unknown as Record<string, Entry>;
const common = table.common as unknown as Record<
  "wait" | "stay" | "crisis_generic" | "topic" | "unknown_body" | "unknown_topic" | "edu" | "unknown_edu" | "us_source" | "us_source_known" | "pregnancy_call" | "pregnancy_unknown",
  L
>;
const TITLE = (i18n as unknown as { strings: Record<string, L> }).strings.emergency_title;
const get = (c: string | null | undefined): Entry | null => (c && Object.prototype.hasOwnProperty.call(countries, c) ? countries[c] : null);

/** WS2 (owner UAT 2026-12-31, N1.4): the one concise safety line (safety/safetyText.ts), shown once per screen next to
 * the emergency numbers; it replaces "Educational only, not medical advice". */
export const EDUCATIONAL: L = { en: SAFETY_TEXT[0], te: SAFETY_TEXT[1], hi: SAFETY_TEXT[2] };

/** Same rule as emergency.country_for: the patient's own profile says in India. */
export function countryFor(inIndia: boolean | null): string | null {
  return inIndia === true ? "IN" : null;
}
/** Same rule as emergency.confirmed with a choice: a code of the table, else ("other") not known. */
export function confirmedChoice(choice: string): string | null {
  return get(choice) ? choice : null;
}
/** The country's name in the chosen language (from the table). */
export function countryName(country: string, lang: Lang): string {
  return get(country)?.name[lang] ?? country;
}
export function emergencyNumbers(country: string | null | undefined): string[] {
  const c = get(country);
  return c ? [...c.numbers] : [];
}
export function emergencyBody(country: string | null | undefined, lang: Lang): string {
  const c = get(country);
  if (!c) return common.unknown_body[lang];
  const crisis = c.crisis ? c.crisis[lang] : common.crisis_generic[lang].replace("{n}", c.crisis_number ?? c.numbers[0]);
  return [c.call[lang], common.wait[lang], crisis, common.stay[lang]].join(" ");
}
export function emergencyText(country: string | null | undefined, lang: Lang): string {
  return `${TITLE[lang]} ${emergencyBody(country, lang)}`;
}
/** The emergency sentence above the Ask box. */
export function emergencyEdu(country: string | null | undefined, lang: Lang): string {
  const c = get(country);
  return c ? common.edu[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_edu[lang];
}
export function topicNote(country: string | null | undefined, lang: Lang): string {
  const c = get(country);
  return c ? common.topic[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_topic[lang];
}
const US_NUMBER = /(?<!\d)911(?!\d)/;
export function usSourceNote(text: string, country: string | null | undefined, lang: Lang): string | null {
  if (country === "US" || !US_NUMBER.test(text)) return null;
  const c = get(country);
  return c ? common.us_source_known[lang].replace("{n}", c.topic_numbers[lang]) : common.us_source[lang];
}
export function pregnancyLine(country: string | null | undefined, lang: Lang): string {
  const c = get(country);
  return c ? common.pregnancy_call[lang].replace("{n}", c.topic_numbers[lang]) : common.pregnancy_unknown[lang];
}
