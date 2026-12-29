// P5.5 connected history: pure helpers for HistorySection.tsx (plain word dates, one line per event, where
// each item came from, what is not shared). No network. history.test.ts covers them.
import { ht, type HKey } from "./historyText";
import type { ConnectedHistory, HistoryEvent, HistoryTrend, Lang } from "./types";

const LOCALE: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

/** A day as plain words ("2 January 2026"), in the reader's language; anything else is returned as it is. */
export function plainDay(iso: string | null | undefined, lang: Lang): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso ?? "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

const SOURCE_KEYS: Record<string, HKey> = {
  self: "s_self",
  device_confirmed: "s_device_confirmed",
  sample_data: "s_sample_data",
  doctor_confirmed: "s_doctor_confirmed",
  photo: "s_photo",
  imported: "s_imported",
  doctor_signed: "s_doctor_signed",
  visit: "s_visit",
};

/** Where an item came from, in plain words (an unknown source reads as added by a person). */
export function sourceText(source: string, lang: Lang): string {
  return ht(lang, SOURCE_KEYS[source] ?? "s_self");
}

export function kindText(e: HistoryEvent, lang: Lang): string {
  if (e.kind === "visit") return ht(lang, e.upcoming ? "k_visit_upcoming" : "k_visit");
  return ht(lang, e.kind === "report" ? "k_report" : e.kind === "prescription" ? "k_prescription" : "k_medicine");
}

/** The detail line under an event: counts for a report, the doctor for a prescription or a visit. */
export function detailText(e: HistoryEvent, lang: Lang): string {
  if (e.kind === "report") {
    const n = e.values ?? 0;
    const parts = [n === 1 ? ht(lang, "report_line_one") : ht(lang, "report_line", { n })];
    if (e.outside_range) parts.push(ht(lang, "outside", { n: e.outside_range }));
    if (e.unclear) parts.push(ht(lang, "unclear", { n: e.unclear }));
    return [e.title, ...parts].filter(Boolean).join(". ");
  }
  if (e.kind === "prescription") return e.items === 1 ? ht(lang, "rx_line_one", { doctor: e.title }) : ht(lang, "rx_line", { doctor: e.title, n: e.items ?? 0 });
  if (e.kind === "visit") return e.title ? ht(lang, "visit_with", { doctor: e.title }) : "";
  return e.title;
}

/** The trend summary: latest value with its day and range words, then how many results over which days. */
export function trendLines(t: HistoryTrend, lang: Lang): string[] {
  const first = t.points[0];
  const flag = ht(lang, `f_${t.latest.flag}` as HKey);
  return [
    ht(lang, `d_${t.direction}` as HKey),
    ht(lang, "latest", { value: t.latest.value_text, unit: t.unit, date: plainDay(t.latest.date, lang), flag }).replace(/\s+,/, ","),
    ht(lang, "readings", { n: t.points.length, first: plainDay(first.date, lang), last: plainDay(t.latest.date, lang) }),
  ];
}

/** The areas the reader may not see, as one plain line (or null when everything is shared). */
export function notSharedText(h: ConnectedHistory, lang: Lang): string | null {
  const keys: [keyof ConnectedHistory["shared"], HKey][] = [
    ["reports", "area_reports"],
    ["prescriptions", "area_prescriptions"],
    ["medicines", "area_medicines"],
    ["visits", "area_visits"],
  ];
  const missing = keys.filter(([k]) => !h.shared[k]).map(([, key]) => ht(lang, key));
  return missing.length ? ht(lang, "not_shared", { what: missing.join(", ") }) : null;
}

/** True when a text uses a dash as punctuation (em dash, en dash, or a hyphen between spaces). */
export function hasDash(text: string): boolean {
  return /[\u2013\u2014]|\s-\s/.test(text);
}
