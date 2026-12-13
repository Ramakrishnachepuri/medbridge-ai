// Emergency text and call buttons for the person's country (v1.1.1). Same table as the server
// (data/emergency.json, numbers and their official sources are listed there).
import { useSyncExternalStore } from "react";
import table from "../../../../data/emergency.json";
import { t as baseT } from "../../demo/i18n";
import type { Lang } from "../../lib/types";
import { getCountryChoice, subscribeCountry, type Country, type CountryChoice } from "./country";

/** The person's own country choice (stored on this device only). */
export function useCountryChoice(): CountryChoice {
  return useSyncExternalStore(subscribeCountry, getCountryChoice, getCountryChoice);
}

type L = Record<Lang, string>;
type Entry = { name: L; numbers: string[]; call: L; crisis: L | null; crisis_number?: string; topic_numbers: L };
const countries = table.countries as unknown as Record<Country, Entry>;
const common = table.common as unknown as Record<"wait" | "stay" | "crisis_generic" | "topic" | "unknown_body" | "unknown_topic" | "edu" | "unknown_edu" | "us_source" | "us_source_known", L>;

export const countryName = (c: Country, lang: Lang) => countries[c].name[lang];

/** Body after the "This may be an emergency" title. No confirmed country: no number at all. */
export function emergencyBody(country: Country | null, lang: Lang): string {
  const c = country ? countries[country] : null;
  if (!c) return common.unknown_body[lang];
  const crisis = c.crisis ? c.crisis[lang] : common.crisis_generic[lang].replace("{n}", c.crisis_number ?? c.numbers[0]);
  return [c.call[lang], common.wait[lang], crisis, common.stay[lang]].join(" ");
}

export function emergencyMessage(country: Country | null, lang: Lang): string {
  return `${baseT("emergency_title", lang)} ${emergencyBody(country, lang)}`;
}

/** Numbers for the call buttons: only for a confirmed country. */
export function emergencyNumbers(country: Country | null): string[] {
  return country ? [...countries[country].numbers] : [];
}

export function topicNote(country: Country | null, lang: Lang): string {
  const c = country ? countries[country] : null;
  return c ? common.topic[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_topic[lang];
}

/** The emergency sentence of the Ask notice and the footer line. */
export function emergencyEdu(country: Country | null, lang: Lang): string {
  const c = country ? countries[country] : null;
  return c ? common.edu[lang].replace("{n}", c.topic_numbers[lang]) : common.unknown_edu[lang];
}

const US_NUMBER = /(?<!\d)911(?!\d)/;

/**
 * MedlinePlus is a US site: quoted text that says "call 911" stays as it is, and when the confirmed
 * country is not the US (or there is none) this note goes under it. No confirmed country: no number.
 */
export function usSourceNote(text: string, country: Country | null, lang: Lang): string | null {
  if (country === "US" || !US_NUMBER.test(text)) return null;
  const c = country ? countries[country] : null;
  return c ? common.us_source_known[lang].replace("{n}", c.topic_numbers[lang]) : common.us_source[lang];
}

function withUsNote<R extends { answer: string; sections: { general: string; from_your_data: string | null } }>(r: R, source: string, lang: Lang, country: Country | null): R {
  const note = usSourceNote(source, country, lang);
  if (!note || r.sections.general.includes(note)) return r;
  const general = `${r.sections.general.trimEnd()}\n\n${note}`;
  const answer = r.answer.startsWith(r.sections.general) ? general + r.answer.slice(r.sections.general.length) : `${r.answer.trimEnd()}\n\n${note}`;
  return { ...r, answer, sections: { ...r.sections, general } };
}

/**
 * A reply made on the device (local answers and every emergency, which is always answered on the
 * device first): its emergency text and urgent-topic note are set for the confirmed country.
 */
export function localizeEmergency<R extends { answer: string; emergency: boolean; emergency_message?: string; sections: { general: string; from_your_data: string | null } }>(r: R, lang: Lang, country: Country | null): R {
  if (r.emergency) {
    const msg = emergencyMessage(country, lang);
    return { ...r, answer: msg, emergency_message: msg, sections: { ...r.sections, general: msg } };
  }
  const old = baseT("emergency_topic_note", lang);
  if (r.answer.startsWith(old)) {
    const note = topicNote(country, lang);
    const source = r.sections.general.startsWith(old) ? r.sections.general.slice(old.length) : r.sections.general;
    const out = { ...r, answer: note + r.answer.slice(old.length), sections: { ...r.sections, general: r.sections.general.startsWith(old) ? note + r.sections.general.slice(old.length) : r.sections.general } };
    return withUsNote(out, source, lang, country);
  }
  return withUsNote(r, r.sections.general, lang, country);
}
