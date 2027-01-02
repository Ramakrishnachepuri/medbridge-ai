// M9 reports (UAT-03): the v1 report helpers (src/app/lib extract.ts, labs.ts, explain.ts) applied to
// the SaaS records. Pure functions, unit tested in logic.test.ts. Nothing here talks to a server or an AI.
import { catalog, computeFlag, matchTest, normUnit, parseLine, unitKnown, valueOperator } from "../../../demo/parse";
import type { LabResult } from "../../../app/data/model";
import { emptyRow, type Draft, type DraftRow } from "../../../app/lib/extract";
import { consistencyCheck, unitScale } from "../../../app/lib/ocrChecks";
import { buildTrends, flagFor, type Trend } from "../../../app/lib/labs";
import { tr, type Key } from "../../../app/i18n/strings";
import type { Lang, Report, ReportIn, ReportValue, ValueFix } from "../types";
import { rt } from "./text";
import { dayIn, deviceZone } from "../../shell/zone";

/** A saved SaaS report in the shape the v1 helpers read. */
export type V1Report = { id: string; date: string; results: LabResult[] };

export function toLabResult(v: ReportValue, reportId: string, i: number): LabResult {
  const testId = v.test_id ?? matchTest(v.name)?.id ?? null;
  return {
    id: v.id ?? `${reportId}-${i}`,
    profileId: "",
    reportId,
    testId,
    name: v.name,
    value: v.unreadable ? null : v.value,
    valueText: v.value_text,
    comparator: v.comparator ?? null,
    unit: v.unit,
    refLow: v.ref_low,
    refHigh: v.ref_high,
    refText: v.ref_text,
    unreadable: v.unreadable,
    flag: v.flag,
  };
}

export function toV1(reports: Report[]): V1Report[] {
  return reports.map((r) => ({ id: r.id, date: r.report_date, results: r.values.map((v, i) => toLabResult(v, r.id, i)) }));
}

/** Trends across every saved report of this person (one per test, oldest first). */
export function trendsOf(reports: Report[]): Trend[] {
  return buildTrends(toV1(reports));
}

/** The tests with two or more results, the one with most results first (ties: the newest result first). */
export function homeTrends(reports: Report[]) {
  return trendsOf(reports)
    .filter((t) => t.points.length >= 2)
    .sort((a, b) => b.points.length - a.points.length || b.points[b.points.length - 1].date.localeCompare(a.points[a.points.length - 1].date));
}

export function fmtDate(iso: string, lang: Lang): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "en" ? "en-IN" : lang === "te" ? "te-IN" : "hi-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** The plain sentences under a trend chart (as v1 Timeline). */
export function trendSentences(t: Trend, lang: Lang): string[] {
  const out: string[] = [];
  const pts = t.points;
  if (!pts.length) return out;
  const fd = (d: string) => fmtDate(d, lang);
  const last = pts[pts.length - 1];
  if (pts.length === 1) out.push(tr("tl_single", lang, { value: last.value, unit: t.unit, date: fd(last.date) }));
  if (t.latestChange) {
    const c = t.latestChange;
    out.push(tr(`tl_latest_${c.direction}` as Key, lang, { to: c.to.value, unit: t.unit, date2: fd(c.to.date), from: c.from.value, date1: fd(c.from.date) }));
  }
  if (t.overallChange) out.push(tr(`tl_overall_${t.overallChange.direction}` as Key, lang, { n: pts.length, date: fd(pts[0].date) }));
  out.push(tr(`tl_latest_flag_${last.flag}` as Key, lang));
  if (pts.length > 1) out.push(tr("tl_change_note", lang));
  return out;
}

// ---------------------------------------------------------------- review step

/** One line of the review table: the reader's row plus what the person typed. */
export type EditRow = DraftRow & { valueInput: string; lowInput: string; highInput: string; markUnreadable: boolean; edited: boolean };

// WS6 (owner 2027-01-01): a value typed or read with an inequality ("<0.5", "> 60", "<=5", "≥ 90", "less than 1.0")
// is a valid value: its number is the bound and its operator is kept. Before, "<=5", "≥ 90" and "less than 1.0" were
// refused ("enter a number"), so a row read from the report could not be saved as printed.
const OP_PREFIX = /^(?:<=|>=|≤|≥|<|>|less than|more than|greater than)\s*/i;
export const parseNum = (s: string): number | null => {
  const x = s.trim().replace(",", ".");
  const n = x.replace(OP_PREFIX, "");
  if (!/^-?\d+(\.\d+)?$/.test(n)) return null;
  return parseFloat(n);
};

export const toEdit = (r: DraftRow): EditRow => ({
  ...r,
  valueInput: r.value === null ? "" : r.valueText || String(r.value),
  lowInput: r.refLow === null ? "" : String(r.refLow),
  highInput: r.refHigh === null ? "" : String(r.refHigh),
  markUnreadable: false,
  edited: false,
});

export const newEditRow = (): EditRow => ({ ...toEdit(emptyRow()), edited: true });

/** Applies what the person typed; the flag is worked out again from the range on the report. */
export function applyEdit(r: EditRow, patch: Partial<EditRow>): EditRow {
  const n = { ...r, ...patch, edited: true };
  if (patch.name !== undefined) n.testId = matchTest(patch.name)?.id ?? null;
  const v = n.markUnreadable ? null : parseNum(n.valueInput);
  const lo = parseNum(n.lowInput), hi = parseNum(n.highInput);
  const rangeChanged = lo !== r.refLow || hi !== r.refHigh;
  const refText = lo === null && hi === null ? null : rangeChanged ? null : n.refText;
  const op = valueOperator(n.valueInput);
  const out = { ...n, value: v, valueText: v === null ? "" : n.valueInput.trim(), comparator: (op ? op[0] : null) as EditRow["comparator"], refLow: lo, refHigh: hi, refText };
  // the operator with its inclusive sign ("<=5" is not "<5"): the same status rule as the readers (computeFlag)
  return { ...out, flag: v === null || (lo === null && hi === null) ? flagFor({ ...out, unreadable: v === null }) : computeFlag(v, { low: lo, high: hi, low_inclusive: true, high_inclusive: true, text: refText ?? "" }, op) };
}

export type RowErrors = Record<string, Key>;

/** Same rules as v1 review and as the database: a name, a number (or marked unreadable), low below high. */
export function validate(date: string, rows: EditRow[], today: string): RowErrors {
  const e: RowErrors = {};
  if (!date) e.date = "r_date_required";
  else if (date > today) e.date = "r_date_future";
  if (!rows.length) e.rows = "err_no_rows";
  for (const r of rows) {
    if (!r.name.trim()) e[`${r.id}-name`] = "err_row_name";
    if (!r.markUnreadable && parseNum(r.valueInput) === null) e[`${r.id}-value`] = "err_row_value";
    const lo = parseNum(r.lowInput), hi = parseNum(r.highInput);
    if (lo !== null && hi !== null && lo >= hi) e[`${r.id}-range`] = "err_row_range";
  }
  return e;
}

/** What is sent to the server: only the confirmed values, never the file or the text the reader saw. */
export function toReportIn(draft: Pick<Draft, "source">, date: string, lab: string, rows: EditRow[]): ReportIn {
  return {
    report_date: date,
    lab_name: lab.trim(),
    source: draft.source,
    values: rows.map((r) => ({
      name: r.name.trim(),
      value_text: r.markUnreadable ? "" : r.valueInput.trim(),
      unit: r.unit.trim(),
      ref_low: parseNum(r.lowInput),
      ref_high: parseNum(r.highInput),
      ref_text: r.refText ?? "",
      unreadable: r.markUnreadable,
      test_id: r.testId ?? matchTest(r.name)?.id ?? "",
      edited: draft.source === "manual" || r.edited,
    })),
  };
}

/** A saved value as a correction form starts it. */
export function fixOf(v: ReportValue): ValueFix {
  return { name: v.name, value_text: v.unreadable ? "" : v.value_text, unit: v.unit, ref_low: v.ref_low, ref_high: v.ref_high, unreadable: v.unreadable };
}

/** Today on the patient's own device (M9-TZ: the latest report date they may type; the server refuses
 * only a date later than today anywhere, 0027 latest_today). India for a patient in India. */
export function todayIndia(now = new Date(), tz: string = deviceZone()): string {
  return dayIn(now, tz);
}

/** Saved reports as the v1 duplicate check reads them. */
export const savedForDuplicate = (reports: Report[]) => toV1(reports).map((r) => ({ id: r.id, date: r.date, results: r.results }));

/** Made-up sample reports of one synthetic person on three dates (data/samples/reports). */
export const SAMPLE_REPORTS = ["sita-2025-12-12.pdf", "sita-2026-06-18.pdf", "sita-2026-11-22.pdf", "sita-2026-11-22.png"];
/** Dates inside a sentence (the v1 explanation says "from 6.1 % on 2025-12-12") in plain words in the
 * person's language, as everywhere else on the screen ("12 Dec 2025"). */
export function plainDates(text: string, lang: Lang): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => fmtDate(d, lang));
}
/** A sample button's words: the kind of file and the date on it in the person's language (never the
 * file name, whose ISO date is not plain words), e.g. "Sample PDF, 12 Dec 2025". */
export function sampleLabel(file: string, lang: Lang): string {
  const d = /(\d{4}-\d{2}-\d{2})/.exec(file)?.[1];
  const kind = rt(lang, file.endsWith(".png") ? "samplePhoto" : "samplePdf");
  return d ? `${kind}, ${fmtDate(d, lang)}` : kind;
}

/** How many values of a report are above, below or within its own range, or not compared (v1 Reports counts). Unreadable values are not compared. */
export function countsOf(r: Report): { high: number; low: number; normal: number; unknown: number } {
  const c = { high: 0, low: 0, normal: 0, unknown: 0 };
  for (const v of r.values) c[v.unreadable ? "unknown" : v.flag]++;
  return c;
}

/** What Read aloud says for one explanation: the headings and their text, in the screen's order. */
export function explainSpeech(name: string, ex: { what: string | null; meaning: string[]; previous: string | null; questions: string[] }, t: (k: Key) => string): string {
  return [
    name,
    `${t("ex_what")}. ${ex.what ?? t("ex_not_in_list")}`,
    `${t("ex_meaning")}. ${ex.meaning.join(" ")}`,
    ex.previous ? `${t("ex_previous")}. ${ex.previous}` : "",
    ex.questions.length ? `${t("ex_questions")}. ${ex.questions.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** UAT 2026-12-31 (saas-uat-triage): tidies the rows the v1 reader hands back before the review. A panel name printed
 * on its own line above its result ("Hemoglobin A1c", then "Hemoglobin A1c 01 6.0 High % 4.8-5.6") gave an empty
 * "could not read" row next to the real one, so the same test showed twice. An empty row is dropped when a row with a
 * value has the same test or starts with the same printed name. Two rows with values for the same test (a blood WBC and
 * a urine WBC, or a test printed twice) both stay and are marked to be checked, never merged or chosen between. */
/** WS6 realistic photo set (owner C, 2027-01-01): a photo can lose a result's decimal point ("<0.5" read "<05",
 * "2.0" read "20") with high confidence. The value stays as read and in view; the person is asked to check it when
 * (a) it starts with a zero followed by another digit, which no printed result does, or (b) it has no decimal point
 * while both printed range bounds have one, and the same digits with the point put back one or two places lie near
 * the range. Never a correction, never a hidden value. */
export function decimalMaybeLost(r: Pick<DraftRow, "value" | "valueText" | "refLow" | "refHigh" | "refText">): boolean {
  if (r.value === null) return false;
  const num = (r.valueText.match(/\d[\d.]*/) ?? [""])[0];
  if (/^0\d/.test(num)) return true;
  if (num.includes(".") || r.refLow === null || r.refHigh === null || !r.refText) return false;
  const bounds = r.refText.match(/\d+(?:\.\d+)?/g) ?? [];
  if (bounds.length < 2 || !bounds.every((b) => b.includes("."))) return false;
  if (r.value <= r.refHigh * 1.5) return false;
  return [10, 100].some((d) => r.value! / d >= r.refLow! / 1.5 && r.value! / d <= r.refHigh! * 1.5);
}

/** WS6 part 2: tidyDraftRows plus the consistency checks for rows read from a picture (ocrChecks.consistencyCheck).
 * ctx.reportDate: the report's date as YYYY-MM-DD when known (a count equal to its day is asked about); ctx.picture:
 * the rows were read from a photo or scanned page (otherwise a row is checked when it carries an OCR confidence). */
export function tidyDraftRows(rows: DraftRow[], ctx: { reportDate?: string | null; picture?: boolean } = {}): DraftRow[] {
  return tidyRows(rows).map((r) => {
    if (r.needsCheck || r.value === null || (!ctx.picture && r.ocrConfidence === null)) return r;
    // the adult population's typical low end (lab catalogue typical_low), in the catalogue's first unit only
    const test = r.testId ? (catalog()[r.testId] as { units: string[]; typical_low?: number } | undefined) : undefined;
    const typicalLow = test?.typical_low && (!r.unit || (!!test.units[0] && normUnit(r.unit) === normUnit(test.units[0]))) ? test.typical_low : null;
    // WS6 fix 5: the catalogue's usual interval and plausible bounds in the printed unit (none for a missing unit)
    const sc = unitScale(r.testId, r.unit);
    const c = consistencyCheck({ ...r, printedFlag: r.line ? (parseLine(r.line)?.printed_flag ?? null) : null, typicalLow, catalogRef: sc?.ref ?? null, unitPlausible: sc?.plausible ?? null }, ctx.reportDate ?? null);
    return c ? { ...r, needsCheck: c } : r;
  });
}

function tidyRows(rows: DraftRow[]): DraftRow[] {
  const withValue = rows.filter((r) => r.value !== null);
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (r.value !== null || !r.unreadable) return true;
    const head = norm(r.line);
    return !withValue.some((v) => (r.testId !== null && v.testId === r.testId) || (head.length > 0 && norm(v.line).startsWith(head)));
  });
  const count = new Map<string, number>();
  for (const r of kept) if (r.testId && r.value !== null) count.set(r.testId, (count.get(r.testId) ?? 0) + 1);
  return kept.map((r) => {
    if (r.needsCheck || r.value === null) return r;
    if (r.testId && (count.get(r.testId) ?? 0) > 1) return { ...r, needsCheck: "check_duplicate" };
    // the report prints High or Low next to the value but the status worked out from its range differs (or is
    // unknown): the person is asked to check, the status is never taken from either side silently
    const printed = r.line ? parseLine(r.line)?.printed_flag : null;
    const expected = printed === "H" ? "high" : printed === "L" ? "low" : null;
    if (expected && r.flag !== expected) return { ...r, needsCheck: "check_flag" };
    if (decimalMaybeLost(r)) return { ...r, needsCheck: "check_implausible" };
    // a photo whose unit came out as letters that are no unit of this test ("Makhcumen" for lakh/cumm) was read
    // poorly on that line, and its digits may be wrong too (a whole line read "2.0 ... 1.5 - 4.1" as "20 ... 15 - 41")
    const test = r.testId ? catalog()[r.testId] : undefined;
    if (r.ocrConfidence !== null && r.unit && (test ? !unitKnown(test, r.unit) : !Object.values(catalog()).some((t) => unitKnown(t, r.unit)))) return { ...r, needsCheck: "check_implausible" };
    return r;
  });
}

