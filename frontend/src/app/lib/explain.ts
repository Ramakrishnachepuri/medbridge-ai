// Plain-language explanation of one saved result: what it measures (MedlinePlus, cached), what the
// value means against this report's own range, how it compares with this person's previous result,
// and questions for the doctor. Built only from the saved values; nothing is invented.
import type { Lang } from "../../lib/types";
import { catalog } from "../../demo/parse";
import type { LabResult, Profile, Report } from "../data/model";
import { tr } from "../i18n/strings";
import { direction, previousResult, round } from "./labs";

export type Explanation = { what: string | null; source: string | null; meaning: string[]; previous: string | null; questions: string[] };

const SEX_SPECIFIC = new Set(["hemoglobin", "hematocrit", "rbc", "creatinine", "uric_acid", "ferritin", "iron", "hdl"]);

export function rangeText(r: Pick<LabResult, "refLow" | "refHigh" | "refText">): string | null {
  if (r.refText) return r.refText;
  if (r.refLow !== null && r.refHigh !== null) return `${r.refLow} - ${r.refHigh}`;
  if (r.refHigh !== null) return `<= ${r.refHigh}`;
  if (r.refLow !== null) return `>= ${r.refLow}`;
  return null;
}

export function explainResult(r: LabResult, report: Pick<Report, "id" | "date">, all: Report[], profile: Pick<Profile, "name" | "sex">, lang: Lang): Explanation {
  const c = r.testId ? catalog()[r.testId] : undefined;
  const what = c ? (c.about[lang] ?? c.about.en) : null;
  const meaning: string[] = [];
  const questions: string[] = [];
  const range = rangeText(r);
  if (r.unreadable || r.value === null) {
    meaning.push(tr("ex_unreadable", lang));
    return { what, source: c?.source ?? null, meaning, previous: null, questions };
  }
  const value = `${r.valueText || r.value}`;
  meaning.push(tr("ex_result", lang, { value, unit: r.unit }).replace(/\s+\./, "."));
  if (!range) {
    meaning.push(tr("ex_no_range", lang));
    questions.push(tr("q_no_range", lang, { test: r.name }));
  } else {
    meaning.push(tr("ex_range_printed", lang, { range: `${range} ${r.unit}`.trim() }));
    if (r.flag === "high" || r.flag === "low" || r.flag === "normal") meaning.push(tr(`ex_${r.flag}`, lang));
    if (r.flag === "high" || r.flag === "low") {
      meaning.push(tr("ex_outside_note", lang));
      questions.push(tr("q_out", lang, { test: r.name, value, unit: r.unit, dir: tr(r.flag === "high" ? "dir_above" : "dir_below", lang), range }));
    }
    if (r.testId && SEX_SPECIFIC.has(r.testId) && profile.sex && profile.sex !== "other") meaning.push(tr("ex_sex_note", lang, { sex: tr(profile.sex === "female" ? "sex_female" : "sex_male", lang).toLowerCase() }));
  }
  let previous: string | null = null;
  const prev = previousResult(all, { reportId: report.id, date: report.date, testId: r.testId, name: r.name, unit: r.unit });
  if (!prev) previous = tr("prev_none", lang, { name: profile.name });
  else if ("incompatibleUnit" in prev) previous = tr("prev_unit_mismatch", lang, { date: prev.date, unit: prev.incompatibleUnit });
  else {
    const d = direction(prev.value, r.value).direction;
    previous = tr(`prev_${d}`, lang, { prev: round(prev.value), unit: r.unit, date: prev.date }) + (prev.converted ? ` ${tr("prev_converted", lang)}` : "");
    if (d !== "stable") questions.push(tr("q_changed", lang, { test: r.name, prev: round(prev.value), value, unit: r.unit }));
  }
  if (!questions.length && r.flag === "normal") questions.push(tr("q_in_range", lang, { test: r.name }));
  return { what, source: c?.source ?? null, meaning, previous, questions };
}
