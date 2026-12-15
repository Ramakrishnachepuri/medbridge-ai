// Emergency line under report explanations: numbers only for a confirmed country, never for everyone
// (v1.1.1 rule, app/lib/emergency.ts emergencyEdu; no confirmed country: no number, only "contact your
// local emergency services"). In the SaaS workspace the confirmed country follows the same rule as Ask
// MedBridge (UAT-02, saas-m9 frontend/src/saas/patient/emergency.ts and backend emergency.country_for):
// the viewer's own patient profile says "in India" -> India; anything else -> not known. Same table as
// v1.1.1 (data/emergency.json, each number with its official source). When saas-m9 is merged, use its
// saas/patient/emergency.ts (same emergencyEdu and countryFor) instead of this file.
import table from "../../../../../data/emergency.json";
import type { Lang, Profile } from "../types";

type L = Record<Lang, string>;
const countries = table.countries as unknown as Record<string, { topic_numbers: L }>;
const common = table.common as unknown as Record<"edu" | "unknown_edu", L>;
const get = (c: string | null | undefined) => (c && Object.prototype.hasOwnProperty.call(countries, c) ? countries[c] : null);

/** Same rule as emergency.country_for: the patient profile says in India. */
export function countryFor(inIndia: boolean | null): string | null {
  return inIndia === true ? "IN" : null;
}

/** The viewer's confirmed country: their own profile, else one they look after (as Ask MedBridge). No profile: none. */
export function viewerCountry(profiles: Pick<Profile, "in_india" | "guardian">[]): string | null {
  const mine = profiles.find((x) => !x.guardian) ?? profiles[0] ?? null;
  return countryFor(mine ? mine.in_india : null);
}

/** "In an emergency, call {n} straight away." only for a confirmed country; otherwise no number. */
export function emergencyEdu(country: string | null | undefined, lang: Lang): string {
  const c = get(country);
  return c ? common.edu[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_edu[lang];
}
