// Builds the local (in-browser) answer: the safety check first, then a cited MedlinePlus summary,
// plus a "From your report" part made only from the person's saved values.
import type { Lang } from "../../lib/types";
import { matchTest } from "../../demo/parse";
import { check } from "../../demo/safety";
import type { Medicine, Profile, Report } from "../data/model";
import { tr } from "../i18n/strings";
import type { ChatContext, ChatReply } from "../services/remote";
import { localEngine } from "../services/local";
import { t as t0 } from "../../demo/i18n";
import type { Country } from "./country";
import { rangeText } from "./explain";
import { feverCitations, feverText, generalCitations, generalText, isPregnancyFever, mentionsPregnancy, PREGNANCY_NOTE } from "./pregnancy";

/** Lab tests mentioned in a question (English words, abbreviations, multi-word names). */
export function testsInQuestion(q: string): string[] {
  const words = q.match(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?/g) ?? [];
  const found: string[] = [];
  const used = new Set<number>();
  for (const n of [3, 2, 1])
    for (let i = 0; i + n <= words.length; i++) {
      const span = Array.from({ length: n }, (_, k) => i + k);
      const cand = words.slice(i, i + n).join(" ");
      if (span.some((x) => used.has(x)) || cand.length < 2 || ["is", "it", "in", "na", "k", "hb", "my", "me", "ki", "ka"].includes(cand.toLowerCase())) continue;
      const m = matchTest(cand);
      if (m && (n > 1 || m.aliases.includes(cand.toLowerCase()))) {
        span.forEach((x) => used.add(x));
        if (!found.includes(m.id)) found.push(m.id);
      }
    }
  const low = q.toLowerCase();
  // everyday words people use for common tests
  if (/\bsugar\b|షుగర్|शुगर/.test(low) && !found.some((x) => x.startsWith("glucose") || x === "hba1c")) found.push("glucose_fasting", "hba1c");
  if (/\bthyroid\b|థైరాయిడ్|थायरॉइड/.test(low) && !found.includes("tsh")) found.push("tsh");
  return found;
}

/** Latest saved value of each mentioned test, worded plainly. Empty when nothing matches. */
export function fromYourData(question: string, reports: Report[], lang: Lang): string | null {
  const ids = testsInQuestion(question);
  if (!ids.length || !reports.length) return null;
  const lines: string[] = [];
  for (const id of ids) {
    const hits = reports.flatMap((r) => r.results.filter((x) => x.testId === id && !x.unreadable && x.value !== null).map((x) => ({ r, x })));
    if (!hits.length) continue;
    const { r, x } = hits.sort((a, b) => b.r.date.localeCompare(a.r.date))[0];
    lines.push(tr("yours_value", lang, { test: x.name, date: r.date, value: x.valueText || String(x.value), unit: x.unit, flag: tr(`flag_${x.flag}`, lang), range: rangeText(x) ?? tr("range_not_on_report", lang) }));
  }
  return lines.length ? lines.join(" ") : null;
}

/** The context the remote server may receive after consent: no names, only values. */
export function buildContext(profile: Profile, reports: Report[], meds: Medicine[], age: number | null): ChatContext {
  // Server limits (contract v1): at most 40 results and 15 medicines; short fields. Newest results first kept.
  const cut = (s: string | null, n: number) => (s === null ? null : s.slice(0, n));
  const sorted = [...reports].sort((a, b) => a.date.localeCompare(b.date));
  const results = sorted.flatMap((r) => r.results.filter((x) => !x.unreadable && x.value !== null).map((x) => ({ test: x.name.slice(0, 80), value: (x.valueText || String(x.value)).slice(0, 20), unit: x.unit.slice(0, 30), range: cut(rangeText(x), 60), date: r.date })));
  return { profile: { age, sex: profile.sex }, results: results.slice(-40), medicines: meds.slice(0, 15).map((m) => [m.name, m.strength].filter(Boolean).join(" ").slice(0, 80)) };
}

/**
 * The answer made on the device (no server, server asleep, 429, offline). Pregnancy follows the server
 * (backend/medbridge/hosted/pregnancy.py): fever in pregnancy gets the fixed NHS-based guidance before
 * any topic match, and a pregnancy question the saved pages do not cover gets the fixed "ask your
 * doctor or midwife" text instead of "not in the saved pages". Both carry the emergency line for the
 * confirmed country only (none: no phone number). No AI model is used for either.
 */
export async function localAnswer(question: string, lang: Lang, yours: string | null, country: Country | null = null): Promise<ChatReply> {
  const safety = check(question);
  if (!safety.emergency && !safety.scope && isPregnancyFever(question)) {
    const text = feverText(country, lang);
    return { answer: text, sections: { general: text, from_your_data: null }, citations: feverCitations(), emergency: false, language: lang, mode: "fallback", provider: "fixed-guidance", notice: PREGNANCY_NOTE[lang] };
  }
  const a = await localEngine().ask(question, lang, null);
  const mode: ChatReply["mode"] = safety.emergency || a.kind === "emergency" ? "emergency" : a.kind === "refusal" ? "refusal" : "fallback";
  const missing = a.kind === "outside_demo" || a.kind === "not_found";
  if (mode === "fallback" && missing && mentionsPregnancy(question)) {
    // keep the urgent-topic note in front, as the server does (localizeEmergency sets its number)
    const note = t0("emergency_topic_note", lang);
    const text = (a.answer.startsWith(note) ? `${note}\n\n` : "") + generalText(country, lang);
    return { answer: text, sections: { general: text, from_your_data: yours }, citations: generalCitations(), emergency: false, language: lang, mode, provider: "fixed-guidance", notice: PREGNANCY_NOTE[lang] };
  }
  return {
    answer: a.answer,
    sections: { general: a.answer, from_your_data: mode === "emergency" || mode === "refusal" ? null : yours },
    citations: a.citations.map((c) => ({ title: c.title, url: c.url })),
    emergency: mode === "emergency",
    emergency_message: mode === "emergency" ? a.answer : undefined,
    language: (a.answer_lang ?? lang) as Lang,
    mode,
    provider: "browser",
    notice: missing ? "not_found" : undefined,
  };
}
