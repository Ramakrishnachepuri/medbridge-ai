// wire-ux 5.7 (Which Doctor from a saved report): the words a saved report's "Which doctor to consult?" card puts
// in the Which Doctor box, built only from the report's own saved values that are outside their range (never an
// unreadable value), in English, Telugu or Hindi, within the box's limit. The person still answers the warning-signs
// checklist before anything is sent (blocker in logic.ts), so the report alone never decides urgency. When the
// report carries a document analysis id (saas-wire-docs adds analysis routes) it travels with the request as
// analysis_id; without one the text path is used. The hand-off waits in memory for one Which Doctor screen of the
// same person, read without side effects while the screen draws and cleared once it is shown (the peek and clear
// pattern of the hero search prefill). Telugu and Hindi need a native reviewer. No em or en dashes.
import { fmtDay } from "../../shell/format";
import { pick, type T3 } from "../../shell/i18n";
import type { Lang, Report, ReportValue } from "../types";

export const PF = Object.freeze({
  intro: ["My lab report of {date} has values outside the range:", "{date} నాటి నా ల్యాబ్ రిపోర్టులో పరిధి దాటిన విలువలు ఉన్నాయి:", "{date} की मेरी लैब रिपोर्ट में सीमा से बाहर के मान हैं:"],
  low: ["low", "తక్కువ", "कम"],
  high: ["high", "ఎక్కువ", "ज़्यादा"],
  range: ["range {lo} to {hi}", "పరిధి {lo} నుండి {hi}", "सीमा {lo} से {hi}"],
  more: ["and {n} more", "ఇంకా {n}", "और {n}"],
} satisfies Record<string, T3>);

const fill = (lang: Lang, k: keyof typeof PF, vars: Record<string, string | number> = {}) =>
  pick(PF[k], lang).replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));

export interface WdPrefill {
  pid: string;
  reportId: string;
  date: string;
  text: string;
  analysis_id?: string;
}

/** The values of a report that are outside their range: high or low, and readable. */
export function outOfRange(rep: Report): ReportValue[] {
  return rep.values.filter((v) => !v.unreadable && (v.flag === "high" || v.flag === "low"));
}

function item(lang: Lang, v: ReportValue): string {
  const val = `${v.value_text} ${v.unit}`.trim();
  const bits = [fill(lang, v.flag === "high" ? "high" : "low")];
  if (v.ref_low !== null && v.ref_high !== null) bits.push(fill(lang, "range", { lo: v.ref_low, hi: v.ref_high }));
  else if (v.ref_text) bits.push(v.ref_text);
  return `${v.name} ${val} (${bits.join(", ")})`;
}

/** The hand-off for one report; the text names every value outside its range that fits in max characters. */
export function reportPrefill(lang: Lang, pid: string, rep: Report & { analysis_id?: string | null }, max = 1000): WdPrefill {
  const out = outOfRange(rep);
  const head = fill(lang, "intro", { date: fmtDay(rep.report_date) });
  const items = out.map((v) => item(lang, v));
  const make = (k: number) => {
    const rest = items.length - k;
    return `${head} ${[...items.slice(0, k), ...(rest ? [fill(lang, "more", { n: rest })] : [])].join("; ")}.`;
  };
  let k = items.length;
  while (k > 0 && make(k).length > max) k--;
  const text = out.length ? make(k).slice(0, max) : "";
  return { pid, reportId: rep.id, date: rep.report_date, text, ...(rep.analysis_id ? { analysis_id: rep.analysis_id } : {}) };
}

let pending: WdPrefill | null = null;

export function setWdPrefill(p: WdPrefill | null): void {
  pending = p;
}
/** The waiting hand-off for this person, without taking it (safe to call while a screen draws). */
export function peekWdPrefill(pid: string): WdPrefill | null {
  return pending && pending.pid === pid ? pending : null;
}
export function clearWdPrefill(): void {
  pending = null;
}
