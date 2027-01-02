// WS6 part 2 (2027-01-01): consistency checks for lab rows read from a photo or scan, tolerant matching of test
// names the OCR misread, and the critical-value check. Calibrated on the development photo sets only
// (data/samples/docintel/realistic and the old realistic-ho set, which is development data since it was opened).
// Python mirror: backend/medbridge/reports/ocr_checks.py; both run the shared cases in
// data/samples/docintel/ocr_checks_cases.json. DRAFT FOR CLINICIAN REVIEW: thresholds are reading heuristics, not
// clinical rules; the critical levels come from data/medical/report_rules.json (awaiting clinician review).
//
// Every check only ASKS: a row that fails one keeps its value in view and is marked "Check on paper" with the
// printed line as it was read. Nothing is corrected, removed or hidden, and a critical value always raises its line.
import { critical as criticalRules } from "../../../../data/medical/report_rules.json"; // named: only this part is bundled
import { matchTest, normUnit } from "../../demo/parse";

/** An OCR page confidence under this is a poor photo (development photos: poor 23 to 55, clear 76 to 93). */
export const POOR_PHOTO_BELOW = 60;

export type ReadCheck = "check_comparator" | "check_lost_digit" | "check_decimals" | "check_range_scale" | "check_date" | "check_earlier" | "check_lookalike" | "check_unsure_critical";
export const READ_CHECKS: readonly string[] = ["check_comparator", "check_lost_digit", "check_decimals", "check_range_scale", "check_date", "check_earlier", "check_lookalike", "check_unsure_critical"];

export type CheckRow = { valueText: string; value: number | null; unit: string; refLow: number | null; refHigh: number | null; refText: string | null; line: string; printedFlag: string | null; typicalLow?: number | null };

const DATE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
const decimals = (s: string): number => (/\.(\d+)/.exec(s)?.[1].length ?? 0);

/** Every number made by putting one more digit into the printed digits (a digit the OCR may have dropped). */
function insertions(num: string): number[] {
  const out: number[] = [];
  for (let i = 0; i <= num.length; i++)
    for (let d = 0; d <= 9; d++) {
      const s = num.slice(0, i) + d + num.slice(i);
      if (/^0\d/.test(s) || s.startsWith(".") || s.endsWith(".")) continue;
      out.push(parseFloat(s));
    }
  return out;
}

/** The first check a row read by OCR fails, or null. Only rows read from a picture are checked (clean text is not). */
export function consistencyCheck(r: CheckRow, reportDate: string | null = null): ReadCheck | null {
  const num = (r.valueText.match(/\d[\d.]*/) ?? [""])[0].replace(/\.$/, "");
  if (!num) return null;
  const value = parseFloat(num);
  const hasCmp = /^\s*(?:[<>]|less|more|greater)/i.test(r.valueText);
  const lo = r.refLow;
  const hi = r.refHigh;
  const bounds = (r.refText ?? "").match(/\d+(?:\.\d+)?/g) ?? [];
  // a date on the line, or the report date's day, taken as the result (a count printed with no unit)
  for (const m of r.line.matchAll(DATE)) if (!num.includes(".") && [m[1], m[2], m[3]].some((p) => Number(p) === value)) return "check_date";
  if (reportDate && !r.unit && !num.includes(".") && /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && Number(reportDate.slice(8)) === value && !bounds.length) return "check_date";
  // a comparator read as a leading 2 or 7 ("≥ 90" read "290"): far above the range, and the digits after the first
  // one lie within the range; a result the lab itself marked H or L is not asked about
  if (!hasCmp && !r.printedFlag && /^[27]\d/.test(num) && num.replace(".", "").length >= 3) {
    const rest = parseFloat(num.slice(1));
    if (hi !== null && value > hi * 2 && rest >= (lo ?? 0) / 1.5 && rest <= hi * 1.5) return "check_comparator";
    if (hi === null && lo !== null && lo > 0 && value > lo * 3 && rest >= lo / 1.5 && rest <= lo * 3) return "check_comparator";
  }
  // the printed range lost its decimal points ("1.5 - 4.1" read "15 - 41"): a decimal result under it that ten
  // times over lies inside it
  if (lo !== null && hi !== null && bounds.length >= 2 && bounds.every((b) => !b.includes(".")) && num.includes(".") && value < lo && value * 10 >= lo && value * 10 <= hi) return "check_range_scale";
  // a digit lost below the range's low end ("22" read "2"): under a third of the low end, and one more digit puts it
  // near the range (a true fall, such as 9.4 against 13.0, is well above a third and is not asked about); a value under
// 1 is left to the decimals check, since a suppressed result such as TSH 0.02 is a true reading
  if (lo !== null && lo > 0 && value >= 1 && value < lo / 3 && insertions(num).some((x) => x >= lo / 1.5 && x <= (hi ?? lo * 3) * 1.5)) return "check_lost_digit";
  // more decimals than every printed bound has ("0.02" read "0.021")
  if (bounds.length && bounds.every((b) => b.includes(".")) && decimals(num) > Math.max(...bounds.map(decimals))) return "check_decimals";
  // an earlier result printed after the range: a value under a quarter of it that one more digit brings near it
  const lastBound = bounds[bounds.length - 1];
  const from = lastBound ? r.line.lastIndexOf(lastBound) + lastBound.length : r.line.indexOf(num) + num.length;
  const tail = r.line.slice(Math.max(from, 0)).replace(DATE, " ");
  const em = /(?:^|\s)([1-9]\d*(?:\.\d+)?)\s*(?:[HL]\b)?\s*$/.exec(tail);
  if (em) {
    const earlier = parseFloat(em[1]);
    if (value < earlier / 4 && insertions(num).some((x) => x >= earlier / 2 && x <= earlier * 2)) return "check_earlier";
    return null;
  }
  // an upper-bound-only range ("< 150") and no earlier result: a value under the adult population's typical low end
  // (lab catalogue typical_low) that one more digit brings to it or into the range reads as a lost digit
  const typ = r.typicalLow;
  if (lo === null && hi !== null && typ && value < typ && insertions(num).some((x) => x >= typ && x <= hi * 1.5)) return "check_lost_digit";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Tolerant name and range matching for OCR look-alike characters

const LAB_CODE_PREFIX = /^(?:[A-Z]{1,4}[0-9O]{2,4}[A-Z]?|\d{3,5})\s+(?=[A-Za-z(])/;
const DIGIT_LETTER: Record<string, string> = { "0": "o", "1": "l", "5": "s", "8": "b", "|": "l" };

/** The name part of a line: everything before the first number that stands on its own (the result). */
function splitName(line: string): [string, string] | null {
  const m = /^(.*?[A-Za-z)+])\s*:?\s+((?:<=|>=|<|>)?\s?\d.*)$/.exec(line);
  return m ? [m[1], m[2]] : null;
}

function nameVariants(name: string): string[] {
  const out: string[] = [];
  const words = name.split(/\s+/);
  // a digit or bar inside a word of letters ("5odium", "l1.0" is handled with the range) read as its letter
  const fixed = words.map((w) => (/[A-Za-z]/.test(w) && /[015|8]/.test(w) && !/^[A-Za-z]*\d+$/.test(w.replace(/[()+]/g, "")) ? [...w].map((ch, i) => (DIGIT_LETTER[ch] !== undefined && (/[A-Za-z]/.test(w[i - 1] ?? "") || /[A-Za-z]/.test(w[i + 1] ?? "")) ? DIGIT_LETTER[ch] : ch)).join("") : w));
  if (fixed.join(" ") !== name) out.push(fixed.join(" "));
  // "c" and "e" are read for each other ("Cclls"): one letter at a time, in words of five letters or more
  fixed.forEach((w, i) => {
    if (w.length < 5) return;
    for (let k = 0; k < w.length; k++) {
      const ch = w[k].toLowerCase();
      if (ch !== "c" && ch !== "e") continue;
      const sw = w.slice(0, k) + (ch === "c" ? "e" : "c") + w.slice(k + 1);
      out.push([...fixed.slice(0, i), sw, ...fixed.slice(i + 1)].join(" "));
    }
  });
  return out;
}

/** The printed range part with letters the OCR put for digits put back ("4.0 - l1.0" as "4.0 - 11.0"). */
function fixRange(rest: string): string {
  return rest.replace(/(?<=[\d.]|\s|-|^)[lI|](?=\d)|(?<=\d)[lI|](?=[\d.])/g, "1").replace(/(?<=\d)[oO](?=[\d.])|(?<=\d\.)[oO]/g, "0");
}

/** A line whose test name or range the OCR misread, put back for reading, or null when nothing changes or no test
 * is found. lookalike: a character was put back (the row is then asked about, "please check"); a leading lab code
 * ("BC045 Vitamin D") only is dropped without asking, since no character of the name was changed. */
export function tolerantLine(line: string): { line: string; lookalike: boolean } | null {
  const clean = line.replace(/\s+/g, " ").trim();
  const sp = splitName(clean);
  if (!sp) return null;
  let [name, rest] = sp;
  let code = false;
  if (LAB_CODE_PREFIX.test(name)) {
    name = name.replace(LAB_CODE_PREFIX, "");
    code = true;
  }
  const rangeFixed = fixRange(rest);
  const lookRange = rangeFixed !== rest;
  rest = rangeFixed;
  // a bracket the OCR left open ("Sodium (Na+") is read without its bracketed part
  const bare = name.replace(/\s*\([^)]*$/, "");
  const names = bare !== name && bare ? [name, bare] : [name];
  for (const n of names) if (matchTest(n)) return code || lookRange || n !== name ? { line: `${n} ${rest}`, lookalike: lookRange } : null;
  for (const n of names) for (const v of nameVariants(n)) if (matchTest(v)) return { line: `${v} ${rest}`, lookalike: true };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Critical values (data/medical/report_rules.json "critical", the same rule floor the server answer writer uses)

type CriticalRule = { test: string; op: "<" | "<=" | ">" | ">="; value: number; units: Record<string, number>; red_flag: string; urgency: "emergency" | "within_24_hours"; seriousness: string };
const CRITICAL = criticalRules as unknown as CriticalRule[];

export type Critical = { redFlag: string; urgency: CriticalRule["urgency"]; unsure: boolean };

/** The critical rule a row's number meets, with unsure set when the number may be misread (marked to check, read
 * with low confidence, or its unit not one the rule knows). A value printed with an inequality that points away from
 * the critical side ("> 20" platelets) does not meet it. */
export function criticalOf(r: { testId: string | null; valueText: string; value: number | null; unit: string; needsCheck?: string | null; unreadable?: boolean }): Critical | null {
  if (!r.testId) return null;
  const num = (r.valueText.match(/\d[\d.]*/) ?? [""])[0].replace(/\.$/, "");
  if (!num) return null;
  const cmp = (/^\s*(<=|>=|<|>)/.exec(r.valueText) ?? [])[1] ?? null;
  const u = normUnit(r.unit);
  for (const rule of CRITICAL) {
    if (rule.test !== r.testId) continue;
    const known = Object.keys(rule.units).find((k) => normUnit(k) === u);
    const factor = known ? rule.units[known] : (Object.values(rule.units)[0] ?? 1);
    const x = parseFloat(num) * factor;
    const below = rule.op.startsWith("<");
    if (cmp && cmp.startsWith("<") !== below) continue;
    const meets = rule.op === "<" ? x < rule.value : rule.op === "<=" ? x <= rule.value : rule.op === ">" ? x > rule.value : x >= rule.value;
    if (meets) return { redFlag: rule.red_flag, urgency: rule.urgency, unsure: !!r.needsCheck || !!r.unreadable || r.value === null || (!known && !!r.unit) };
  }
  return null;
}

/** The line the review shows above the rows: an emergency for a sure critical value whose rule says emergency, a
 * doctor today for a sure critical value whose rule says within 24 hours, and "check the paper today" for a critical
 * value that may be misread (pending owner decision whether a possibly misread emergency-level value should say
 * emergency instead). null when no row meets a critical rule. */
export function criticalLevel(rows: Parameters<typeof criticalOf>[0][]): "emergency" | "doctor_today" | "check_today" | null {
  const cs = rows.map(criticalOf).filter((c): c is Critical => c !== null);
  if (cs.some((c) => !c.unsure && c.urgency === "emergency")) return "emergency";
  if (cs.some((c) => !c.unsure)) return "doctor_today";
  return cs.length ? "check_today" : null;
}
