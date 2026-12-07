// Browser version of backend/medbridge/family.py. The demo builds the timeline by reading the
// synthetic sample PDFs with pdf.js and the same parser, exactly as the backend does.
import type { Dashboard, DoctorResult, Flag, LabValue, Lang, Series, Timeline } from "../lib/types";
import { DEMO_BASE, familyData } from "./data";
import { t } from "./i18n";
import { medicines } from "./medicines";
import { analyzeText } from "./parse";
import { pdfToText } from "./pdf";

const reportCache = new Map<string, Promise<{ date: string; file: string; values: LabValue[] }[]>>();

export function memberReports(memberId: string) {
  if (!reportCache.has(memberId)) {
    const m = familyData.members.find((x) => x.id === memberId);
    if (!m) return Promise.reject(new Error("Unknown family member"));
    reportCache.set(
      memberId,
      Promise.all(
        [...m.reports]
          .sort((a, b) => a.date.localeCompare(b.date))
          .map(async (r) => {
            const file = `${memberId}-${r.date}.pdf`;
            const res = await fetch(`${DEMO_BASE}/reports/${file}`);
            if (!res.ok) throw new Error(`Could not load ${file}`);
            const { text, pages } = await pdfToText(await res.arrayBuffer());
            return { date: r.date, file, values: analyzeText(text, "en", "pdf-text", pages).values };
          }),
      ),
    );
  }
  return reportCache.get(memberId)!;
}

export async function timeline(memberId: string): Promise<Timeline> {
  const series = new Map<string, Series>();
  for (const rep of await memberReports(memberId))
    for (const v of rep.values) {
      const key = v.test_id ?? v.raw_name.toLowerCase();
      if (!series.has(key)) series.set(key, { test_id: v.test_id, name: v.name, unit: v.unit, points: [], units_consistent: true, ranges_consistent: true, latest_flag: "unknown" });
      series.get(key)!.points.push({ date: rep.date, value: v.value, unit: v.unit, low: v.ref?.low ?? null, high: v.ref?.high ?? null, range: v.ref?.text ?? null, flag: v.flag });
    }
  for (const s of series.values()) {
    const pts = s.points;
    s.units_consistent = new Set(pts.map((p) => p.unit)).size === 1;
    s.ranges_consistent = new Set(pts.map((p) => p.range)).size === 1;
    if (pts.length >= 2 && s.units_consistent) {
      const first = pts[0].value,
        last = pts[pts.length - 1].value;
      s.change = Math.round((last - first) * 1000) / 1000;
      s.change_pct = first ? Math.round((1000 * (last - first)) / first) / 10 : null;
    }
    s.latest_flag = pts[pts.length - 1].flag;
  }
  return { member: memberId, series: [...series.values()] };
}

export async function dashboard(): Promise<Dashboard> {
  const members = await Promise.all(
    familyData.members.map(async (m) => {
      const reps = await memberReports(m.id);
      const latest = reps[reps.length - 1];
      const counts = { low: 0, normal: 0, high: 0, unknown: 0 } as Record<Flag, number>;
      for (const v of latest.values) counts[v.flag] += 1;
      return {
        id: m.id,
        name: m.name,
        relation: m.relation,
        age: m.age,
        sex: m.sex,
        medicines: m.medicines,
        reports: reps.map((r) => ({ date: r.date, file: r.file })),
        latest_date: latest.date,
        latest_counts: counts,
        attention: latest.values.filter((v) => v.flag === "low" || v.flag === "high").map((v) => ({ test: v.name, value: v.value_text, unit: v.unit, range: v.ref?.text ?? null, flag: v.flag })),
      };
    }),
  );
  return { note: familyData.note, lab: familyData.lab, members };
}

const fmt = (v: number) => String(v);

export async function doctorQuestions(req: { values?: LabValue[]; medicines?: string[]; member_id?: string; lang: Lang }): Promise<DoctorResult> {
  const { lang } = req;
  let values = req.values ?? [];
  let meds = req.medicines ?? [];
  let series: Series[] | undefined;
  if (req.member_id) {
    const m = familyData.members.find((x) => x.id === req.member_id);
    if (!m) throw new Error("Unknown family member");
    series = (await timeline(m.id)).series;
    if (!meds.length) meds = m.medicines.map((x) => x.name);
    if (!values.length) {
      const reps = await memberReports(m.id);
      values = reps[reps.length - 1].values;
    }
  }
  const qs: DoctorResult["questions"] = [];
  for (const v of values)
    if ((v.flag === "low" || v.flag === "high") && v.ref)
      qs.push({
        topic: v.name,
        why: `${v.name} is ${v.flag} against the report's range`,
        question: t("q_out_of_range", lang, { test: v.name, value: v.value_text, unit: v.unit, range: v.ref.text, direction: t(v.flag === "high" ? "dir_above" : "dir_below", lang) }).replaceAll("  ", " "),
      });
  for (const s of series ?? []) {
    const pts = s.points;
    if (pts.length >= 2 && s.units_consistent && s.change_pct != null && Math.abs(s.change_pct) >= 10)
      qs.push({
        topic: s.name,
        why: `${s.name} changed by ${s.change_pct > 0 ? "+" : ""}${Math.round(s.change_pct)}% across ${pts.length} reports`,
        question: t("q_trend", lang, { test: s.name, first: fmt(pts[0].value), last: fmt(pts[pts.length - 1].value), unit: s.unit, start: pts[0].date, end: pts[pts.length - 1].date }),
      });
  }
  const lower = meds.map((m) => m.toLowerCase());
  for (const m of lower) qs.push({ topic: m, why: "a medicine on your list", question: t("q_medicine", lang, { medicine: m }) });
  if (lower.length >= 2) {
    const res = await medicines(lower);
    for (const p of res.interactions) {
      if (p.a_label_mentions_b.length) qs.push({ topic: `${p.a} + ${p.b}`, why: `the FDA label for ${p.a} mentions ${p.b}`, question: t("q_interaction", lang, { a: p.a, b: p.b }) });
      if (p.b_label_mentions_a.length) qs.push({ topic: `${p.b} + ${p.a}`, why: `the FDA label for ${p.b} mentions ${p.a}`, question: t("q_interaction", lang, { a: p.b, b: p.a }) });
    }
  }
  for (const k of ["q_general_1", "q_general_2", "q_general_3"]) qs.push({ topic: "general", why: "useful at most visits", question: t(k, lang) });
  return { lang, machine_translated: lang !== "en", questions: qs, disclaimer: t("disclaimer", lang) };
}
