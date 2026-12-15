// M9 restore WP-H (rows 34, 35): the v1.1.1 "Prepare for my doctor visit" logic for the SaaS records.
// Questions are made only from what the person ticks (reports, medicines) and the symptoms they type,
// in the browser, with fixed sentences (v1 strings). No AI, no network, nothing sent anywhere.
import { tr } from "../../app/i18n/strings";
import { fmtDay } from "../shell/format";
import type { MedicineRow } from "./restoreTypes";
import type { Lang, Report, ReportValue } from "./types";

export interface Outside {
  date: string;
  name: string;
  value: string;
  unit: string;
  range: string;
  flag: "high" | "low";
}
export interface Prep {
  questions: string[];
  outside: Outside[];
}

const num = (n: number | null) => (n === null ? "" : String(Number(n)));
export function rangeOf(v: Pick<ReportValue, "ref_low" | "ref_high" | "ref_text" | "unit">): string {
  if (v.ref_low !== null && v.ref_high !== null) return `${num(v.ref_low)} to ${num(v.ref_high)} ${v.unit}`.trim();
  if (v.ref_low !== null) return `> ${num(v.ref_low)} ${v.unit}`.trim();
  if (v.ref_high !== null) return `< ${num(v.ref_high)} ${v.unit}`.trim();
  return v.ref_text ?? "";
}
const medLabel = (m: Pick<MedicineRow, "name" | "strength">) => [m.name, m.strength].filter(Boolean).join(" ");

export function buildPrep(reports: Report[], meds: Pick<MedicineRow, "name" | "strength">[], symptoms: string, lang: Lang): Prep {
  const qs: string[] = [];
  const outside: Outside[] = [];
  const add = (q: string) => (qs.includes(q) ? undefined : qs.push(q));
  for (const r of [...reports].sort((a, b) => a.report_date.localeCompare(b.report_date)))
    for (const v of r.values) {
      if (v.unreadable) continue;
      if (v.flag === "high" || v.flag === "low") {
        const range = rangeOf(v);
        outside.push({ date: r.report_date, name: v.name, value: v.value_text, unit: v.unit, range, flag: v.flag });
        add(tr("q_out", lang, { test: v.name, value: v.value_text, unit: v.unit, dir: tr(v.flag === "high" ? "dir_above" : "dir_below", lang), range }));
      } else if (v.ref_low === null && v.ref_high === null && !v.ref_text) add(tr("q_no_range", lang, { test: v.name }));
    }
  const sym = symptoms.trim().replace(/[.\s]+$/, "");
  if (sym) add(tr("q_symptoms", lang, { symptoms: sym }));
  for (const m of meds) add(tr("q_med", lang, { medicine: medLabel(m) }));
  add(tr("q_gen_1", lang));
  add(tr("q_gen_2", lang));
  add(tr("q_gen_3", lang));
  return { questions: qs, outside };
}

/** The plain-text summary that Copy and Share send (Print uses the same content on the page). */
export function summaryText(o: { name: string; age: number | null; conditions: string; reports: Report[]; meds: Pick<MedicineRow, "name" | "strength">[]; symptoms: string; prep: Prep; lang: Lang; today: string }): string {
  const t = (k: Parameters<typeof tr>[0], v?: Record<string, string | number>) => tr(k, o.lang, v);
  return [
    `${t("doc_summary")}: ${o.name}${o.age !== null ? `, ${t("age_years", { n: o.age })}` : ""}`,
    o.conditions ? `${t("doc_conditions")}: ${o.conditions}` : "",
    o.reports.length ? `${t("doc_reports")}: ${o.reports.map((r) => fmtDay(r.report_date)).join(", ")}` : "",
    o.prep.outside.length ? `${t("doc_outside")}:\n${o.prep.outside.map((x) => `- ${fmtDay(x.date)} ${x.name}: ${x.value} ${x.unit} (${x.range}) ${t(x.flag === "high" ? "flag_high" : "flag_low")}`).join("\n")}` : "",
    o.meds.length ? `${t("doc_meds")}: ${o.meds.map(medLabel).join(", ")}` : "",
    o.symptoms.trim() ? `${t("doc_symptoms")}: ${o.symptoms.trim()}` : "",
    `${t("doc_questions")}:\n${o.prep.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
    t("doc_made_on", { date: fmtDay(o.today) }),
  ]
    .filter(Boolean)
    .join("\n\n");
}
