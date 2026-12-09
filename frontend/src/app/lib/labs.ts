// Lab test helpers for v2: categories, safe unit conversion, flags against the report's own range,
// and trend analysis for the timeline. Pure functions, unit tested in labs.test.ts.
import { computeFlag, normUnit } from "../../demo/parse";
import type { Flag, LabResult } from "../data/model";

export type Category = "blood" | "sugar" | "cholesterol" | "kidney" | "liver" | "thyroid" | "vitamins" | "minerals" | "other";
export const CATEGORIES: Category[] = ["blood", "sugar", "cholesterol", "kidney", "liver", "thyroid", "vitamins", "minerals", "other"];

const CAT: Record<string, Category> = {
  hemoglobin: "blood", hematocrit: "blood", rbc: "blood", wbc: "blood", platelets: "blood",
  hba1c: "sugar", glucose_fasting: "sugar", glucose_pp: "sugar",
  total_cholesterol: "cholesterol", ldl: "cholesterol", hdl: "cholesterol", triglycerides: "cholesterol",
  creatinine: "kidney", egfr: "kidney", bun: "kidney", uric_acid: "kidney",
  alt: "liver", ast: "liver", bilirubin_total: "liver", albumin: "liver",
  tsh: "thyroid",
  vitamin_d: "vitamins", vitamin_b12: "vitamins", ferritin: "vitamins", iron: "vitamins",
  potassium: "minerals", sodium: "minerals", calcium: "minerals",
};
export const categoryOf = (testId: string | null): Category => (testId && CAT[testId]) || "other";

// Unit groups: units in one group convert by a published, fixed factor. factor = how many of the
// group's base unit one of this unit is. Anything not listed here is never converted.
type Group = { tests: string[]; base: string; units: Record<string, number> };
const GROUPS: Group[] = [
  { tests: ["glucose_fasting", "glucose_pp"], base: "mg/dL", units: { "mg/dl": 1, "mmol/l": 18.016 } },
  { tests: ["total_cholesterol", "ldl", "hdl"], base: "mg/dL", units: { "mg/dl": 1, "mmol/l": 38.67 } },
  { tests: ["triglycerides"], base: "mg/dL", units: { "mg/dl": 1, "mmol/l": 88.57 } },
  { tests: ["creatinine"], base: "mg/dL", units: { "mg/dl": 1, "umol/l": 1 / 88.4 } },
  { tests: ["hemoglobin", "albumin"], base: "g/dL", units: { "g/dl": 1, "g/l": 0.1 } },
  { tests: ["vitamin_d"], base: "ng/mL", units: { "ng/ml": 1, "nmol/l": 1 / 2.496 } },
  { tests: ["bilirubin_total"], base: "mg/dL", units: { "mg/dl": 1, "umol/l": 1 / 17.1 } },
  { tests: ["calcium"], base: "mg/dL", units: { "mg/dl": 1, "mmol/l": 4.008 } },
  { tests: ["tsh"], base: "mIU/L", units: { "miu/l": 1, "uiu/ml": 1 } },
  { tests: ["potassium", "sodium"], base: "mmol/L", units: { "mmol/l": 1, "meq/l": 1 } },
  { tests: ["alt", "ast"], base: "U/L", units: { "u/l": 1, "iu/l": 1 } },
  { tests: ["ferritin"], base: "ng/mL", units: { "ng/ml": 1, "ug/l": 1 } },
  { tests: ["iron"], base: "ug/dL", units: { "ug/dl": 1, "mcg/dl": 1 } },
  { tests: ["egfr"], base: "mL/min/1.73m2", units: { "ml/min/1.73m2": 1 } },
  { tests: ["wbc", "platelets"], base: "x10^3/uL", units: { "x10^3/ul": 1, "10^3/ul": 1, "lakh/cumm": 100 } },
  { tests: ["rbc"], base: "million/uL", units: { "million/ul": 1, "x10^6/ul": 1, "10^6/ul": 1, "mill/cumm": 1 } },
];

const unitKey = (u: string) => normUnit(u);

/**
 * Converts a value of a test from one unit to another, only when both units are in a known safe
 * group for that test. Returns null when the conversion is not known, so callers flag it instead.
 */
export function convert(testId: string | null, value: number, from: string, to: string): number | null {
  if (unitKey(from) === unitKey(to)) return value;
  if (!testId) return null;
  const g = GROUPS.find((x) => x.tests.includes(testId));
  if (!g) return null;
  const a = g.units[unitKey(from)], b = g.units[unitKey(to)];
  if (a === undefined || b === undefined) return null;
  return (value * a) / b;
}

export function round(v: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Flag against the range printed on this report only. No range on the report means "unknown". */
export function flagFor(r: Pick<LabResult, "value" | "comparator" | "refLow" | "refHigh" | "refText" | "unreadable">): Flag {
  if (r.unreadable || r.value === null || (r.refLow === null && r.refHigh === null)) return "unknown";
  return computeFlag(r.value, { low: r.refLow, high: r.refHigh, low_inclusive: true, high_inclusive: true, text: r.refText ?? "" }, r.comparator);
}

// ---------- trends ----------

export type TrendPoint = { date: string; value: number; unit: string; originalValue: number; originalUnit: string; converted: boolean; refLow: number | null; refHigh: number | null; refText: string | null; flag: Flag; reportId: string };
export type Direction = "increased" | "decreased" | "stable";
export type Trend = {
  key: string;
  testId: string | null;
  name: string;
  category: Category;
  unit: string;
  points: TrendPoint[];
  /** Results that could not be put on this chart: unreadable values or units with no safe conversion. */
  skippedUnreadable: number;
  skippedUnits: { unit: string; count: number }[];
  /** Same date, same value: counted once. */
  duplicatesMerged: number;
  /** Same date but different values: both kept, flagged for the user to check. */
  sameDateConflicts: string[];
  /** Latest vs previous point, when there are at least two. */
  latestChange: { direction: Direction; from: TrendPoint; to: TrendPoint; pct: number | null } | null;
  /** First vs latest point, when there are at least three. */
  overallChange: { direction: Direction; from: TrendPoint; to: TrendPoint } | null;
};

/** Changes smaller than this (relative to the earlier value) are called "about the same". */
export const STABLE_PCT = 5;

export function direction(from: number, to: number): { direction: Direction; pct: number | null } {
  if (from === 0) return { direction: to === 0 ? "stable" : to > 0 ? "increased" : "decreased", pct: null };
  const pct = ((to - from) / Math.abs(from)) * 100;
  if (Math.abs(pct) < STABLE_PCT) return { direction: "stable", pct };
  return { direction: pct > 0 ? "increased" : "decreased", pct };
}

export const seriesKey = (r: Pick<LabResult, "testId" | "name">) => r.testId ?? `name:${r.name.trim().toLowerCase()}`;

/** Builds one trend per test from saved reports (any order), for one profile. */
export function buildTrends(reports: { id: string; date: string; results: LabResult[] }[]): Trend[] {
  const groups = new Map<string, { r: LabResult; date: string; reportId: string }[]>();
  for (const rep of reports)
    for (const r of rep.results) {
      const k = seriesKey(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push({ r, date: rep.date, reportId: rep.id });
    }
  const out: Trend[] = [];
  for (const [key, items] of groups) {
    items.sort((a, b) => a.date.localeCompare(b.date));
    const readable = items.filter((x) => !x.r.unreadable && x.r.value !== null);
    const skippedUnreadable = items.length - readable.length;
    const latest = readable[readable.length - 1] ?? items[items.length - 1];
    const unit = latest.r.unit;
    const testId = latest.r.testId;
    const pts: TrendPoint[] = [];
    const skipped = new Map<string, number>();
    for (const x of readable) {
      const v = convert(testId, x.r.value!, x.r.unit, unit);
      if (v === null) {
        skipped.set(x.r.unit || "?", (skipped.get(x.r.unit || "?") ?? 0) + 1);
        continue;
      }
      const conv = unitKey(x.r.unit) !== unitKey(unit);
      const lo = x.r.refLow === null ? null : conv ? convert(testId, x.r.refLow, x.r.unit, unit) : x.r.refLow;
      const hi = x.r.refHigh === null ? null : conv ? convert(testId, x.r.refHigh, x.r.unit, unit) : x.r.refHigh;
      pts.push({ date: x.date, value: conv ? round(v) : v, unit, originalValue: x.r.value!, originalUnit: x.r.unit, converted: conv, refLow: lo === null ? null : conv ? round(lo) : lo, refHigh: hi === null ? null : conv ? round(hi) : hi, refText: x.r.refText, flag: x.r.flag, reportId: x.reportId });
    }
    // duplicates: same date and same value count once; same date and different value are both kept
    let duplicatesMerged = 0;
    const conflicts = new Set<string>();
    const dedup: TrendPoint[] = [];
    for (const p of pts) {
      const same = dedup.find((q) => q.date === p.date);
      if (same && same.value === p.value) {
        duplicatesMerged++;
        continue;
      }
      if (same) conflicts.add(p.date);
      dedup.push(p);
    }
    let latestChange: Trend["latestChange"] = null, overallChange: Trend["overallChange"] = null;
    if (dedup.length >= 2) {
      const a = dedup[dedup.length - 2], b = dedup[dedup.length - 1];
      latestChange = { ...direction(a.value, b.value), from: a, to: b };
    }
    if (dedup.length >= 3) overallChange = { direction: direction(dedup[0].value, dedup[dedup.length - 1].value).direction, from: dedup[0], to: dedup[dedup.length - 1] };
    out.push({ key, testId, name: latest.r.name, category: categoryOf(testId), unit, points: dedup, skippedUnreadable, skippedUnits: [...skipped].map(([u, count]) => ({ unit: u, count })), duplicatesMerged, sameDateConflicts: [...conflicts], latestChange, overallChange });
  }
  return out.sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name));
}

/** The most recent earlier result of the same test for the same profile, converted to `unit` when safe. */
export function previousResult(
  reports: { id: string; date: string; results: LabResult[] }[],
  current: { reportId: string; date: string; testId: string | null; name: string; unit: string },
): { date: string; value: number; unit: string; converted: boolean } | { date: string; incompatibleUnit: string } | null {
  const key = seriesKey(current);
  const earlier = reports.filter((r) => r.id !== current.reportId && r.date < current.date).sort((a, b) => b.date.localeCompare(a.date));
  for (const rep of earlier)
    for (const r of rep.results)
      if (seriesKey(r) === key && !r.unreadable && r.value !== null) {
        const v = convert(r.testId, r.value, r.unit, current.unit);
        if (v === null) return { date: rep.date, incompatibleUnit: r.unit };
        return { date: rep.date, value: unitKey(r.unit) === unitKey(current.unit) ? r.value : round(v), unit: current.unit, converted: unitKey(r.unit) !== unitKey(current.unit) };
      }
  return null;
}
