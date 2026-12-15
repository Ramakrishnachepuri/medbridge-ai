// Emergency line under report explanations, as in v1.1.1 (app/lib/emergency.ts emergencyEdu and the
// Layout footer): numbers only for a country the person chose or confirmed (app/lib/country.ts); the
// browser time zone or language is only a suggestion. No confirmed country, or "other": no number, only
// advice to contact local emergency services. Same table as v1.1.1 (data/emergency.json, official
// sources listed there). The choice stays on this device (localStorage) and is never sent.
import { useSyncExternalStore } from "react";
import table from "../../../../../data/emergency.json";
import { getCountryChoice, subscribeCountry, type Country, type CountryChoice } from "../../../app/lib/country";
import type { Lang } from "../types";

type L = Record<Lang, string>;
const countries = table.countries as unknown as Record<Country, { name: L; topic_numbers: L }>;
const common = table.common as unknown as Record<"edu" | "unknown_edu", L>;

export const countryName = (c: Country, lang: Lang) => countries[c].name[lang];

/** v1.1.1 emergencyEdu: "In an emergency, call {n} straight away." only for a confirmed country. */
export function emergencyEdu(country: Country | null, lang: Lang): string {
  const c = country ? countries[country] : null;
  return c ? common.edu[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_edu[lang];
}

/** The person's own country choice (this device only). */
export function useCountryChoice(): CountryChoice {
  return useSyncExternalStore(subscribeCountry, getCountryChoice, getCountryChoice);
}
