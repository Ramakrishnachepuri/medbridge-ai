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
import { catalog, matchTest, normUnit, stripLabCodes } from "../../demo/parse";

/** An OCR page confidence under this is a poor photo (development photos: poor 23 to 55, clear 76 to 93). */
export const POOR_PHOTO_BELOW = 60;

export type ReadCheck = "check_comparator" | "check_lost_digit" | "check_decimals" | "check_range_scale" | "check_date" | "check_earlier" | "check_lookalike" | "check_unsure_critical" | "check_unit_scale";
export const READ_CHECKS: readonly string[] = ["check_comparator", "check_lost_digit", "check_decimals", "check_range_scale", "check_date", "check_earlier", "check_lookalike", "check_unsure_critical", "check_unit_scale"];

export type CheckRow = { valueText: string; value: number | null; unit: string; refLow: number | null; refHigh: number | null; refText: string | null; line: string; printedFlag: string | null; typicalLow?: number | null; catalogRef?: [number, number] | null; unitPlausible?: [number, number] | null };

/** WS6 fix 5: the lab catalogue's typical adult interval (ref) and plausible bounds for a test in the unit printed on
 * the row (data/lab_catalog.json by_unit), or null when the unit is missing or not one the catalogue lists for it
 * (a missing unit is never guessed). Used only to ask about a row read from a picture. */
export function unitScale(testId: string | null, unit: string): { ref: [number, number]; plausible: [number, number] } | null {
  if (!testId || !unit.trim()) return null;
  const byUnit = (catalog()[testId] as { by_unit?: Record<string, { ref: [number, number]; plausible: [number, number] }> } | undefined)?.by_unit;
  if (!byUnit) return null;
  const u = normUnit(unit);
  const k = Object.keys(byUnit).find((x) => normUnit(x) === u);
  return k ? byUnit[k] : null;
}

/** The factor (10, 100, 0.1 or 0.01) by which a printed range is off the catalogue interval for its unit, or null when
 * it is on the same scale (within 2.2 times at each printed bound) or on no clear scale. A low bound of 0 is not used. */
export function rangeScaleOff(lo: number | null, hi: number | null, ref: [number, number]): number | null {
  if (hi === null || hi <= 0) return null;
  const ratios = [hi / ref[1], ...(lo !== null && lo > 0 ? [lo / ref[0]] : [])];
  const within = (f: number) => ratios.every((x) => x >= f / 2.2 && x <= f * 2.2);
  if (within(1)) return null;
  return [10, 100, 0.1, 0.01].find(within) ?? null;
}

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
  // WS6 fix 5: the whole line lost its decimal points, value and range alike ("4.8 ... 1.5 - 4.1" read "48 ... 15 - 41"),
  // so the value agrees with its range and its printed H: the printed range is ten or a hundred times off the lab
  // catalogue's usual interval for the printed unit
  if (r.catalogRef && rangeScaleOff(lo, hi, r.catalogRef) !== null) return "check_range_scale";
  // a value that cannot exist in the printed unit (platelets 48 lakh/cumm)
  if (r.unitPlausible && (value < r.unitPlausible[0] || value > r.unitPlausible[1])) return "check_unit_scale";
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
  // rc2: the same lab-code rule as matchTest (stripLabCodes), at the start and the end of the name
  const uncoded = stripLabCodes(name);
  if (uncoded !== name) {
    name = uncoded;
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

type CriticalRule = { test: string; op: "<" | "<=" | ">" | ">="; value: number; units: Record<string, number>; red_flag: string; urgency: "emergency" | "within_24_hours"; seriousness: string; draft?: boolean; needs_range?: boolean };
const CRITICAL = criticalRules as unknown as CriticalRule[];

export type Critical = { redFlag: string; urgency: CriticalRule["urgency"]; unsure: boolean };
/** drafts: also apply the rules marked draft in report_rules.json (new thresholds awaiting clinician review). They are
 * clinical interpretation behind CA-1: pass true only when the account may see area REPORTS (GET
 * /clinical/approvals: synthetic accounts, or REPORTS signed off); every other account gets the reviewed floor only. */
export type CriticalOpts = { drafts?: boolean };

const GLUCOSE_WORD = /\b(?:glucose|sugar)\b/;
const GLUCOSE_TIMING = /\brandom\b|\(\s*r\s*\)|\bfasting\b|\(\s*f\s*\)|\bpp\b|\bpost\s*-?\s*prandial\b|\bpostprandial\b|\bpost\s+meal\b|\bafter\s+(?:food|meal)\b/;
const NOT_BLOOD = /\b(?:urine|urinary|csf|fluid|stool|dipstick)\b/;

/** WS6 fix 5: a glucose result printed with no timing ("Glucose", "Blood Glucose", "Plasma Glucose"): the reader
 * leaves its test unnamed (never guessed as fasting, random or after a meal), and the critical check reads it as
 * glucose_unspecified. A urine, CSF or other fluid glucose is not this test. */
export function unspecifiedGlucose(name: string): boolean {
  const n = name.toLowerCase().replace(/\s+/g, " ").trim();
  return GLUCOSE_WORD.test(n) && !GLUCOSE_TIMING.test(n) && !NOT_BLOOD.test(n);
}

/** The critical rule a row's number meets, with unsure set when the number may be misread (marked to check, read
 * with low confidence, or its unit not one the rule knows). A value printed with an inequality that points away from
 * the critical side ("> 20" platelets) does not meet it. A missing unit is converted only when every unit the rule
 * knows has the same factor (potassium mmol/L = mEq/L); otherwise the value is checked in the rule's first unit and
 * marked unsure, so it can only raise "check the paper today", never a sure critical claim. A rule marked needs_range
 * (unspecified glucose) is unsure on a row with no printed numeric range (a urine dipstick row prints none). */
export function criticalOf(r: { testId: string | null; name?: string; valueText: string; value: number | null; unit: string; needsCheck?: string | null; unreadable?: boolean; refLow?: number | null; refHigh?: number | null }, opts: CriticalOpts = {}): Critical | null {
  const testId = r.testId ?? (r.name && unspecifiedGlucose(r.name) ? "glucose_unspecified" : null);
  if (!testId) return null;
  const num = (r.valueText.match(/\d[\d.]*/) ?? [""])[0].replace(/\.$/, "");
  if (!num) return null;
  const cmp = (/^\s*(<=|>=|<|>)/.exec(r.valueText) ?? [])[1] ?? null;
  const u = normUnit(r.unit);
  for (const rule of CRITICAL) {
    if (rule.test !== testId || (rule.draft && !opts.drafts)) continue;
    const known = Object.keys(rule.units).find((k) => normUnit(k) === u);
    const factors = Object.values(rule.units);
    const factor = known ? rule.units[known] : (factors[0] ?? 1);
    const x = parseFloat(num) * factor;
    const below = rule.op.startsWith("<");
    if (cmp && cmp.startsWith("<") !== below) continue;
    const meets = rule.op === "<" ? x < rule.value : rule.op === "<=" ? x <= rule.value : rule.op === ">" ? x > rule.value : x >= rule.value;
    if (!meets) continue;
    const unitUnsure = !known && (!!r.unit.trim() || new Set(factors).size > 1);
    const rangeUnsure = !!rule.needs_range && (r.refLow ?? null) === null && (r.refHigh ?? null) === null;
    return { redFlag: rule.red_flag, urgency: rule.urgency, unsure: !!r.needsCheck || !!r.unreadable || r.value === null || unitUnsure || rangeUnsure };
  }
  return null;
}

/** The line the review shows above the rows: an emergency for a sure critical value whose rule says emergency, a
 * doctor today for a sure critical value whose rule says within 24 hours, and "check the paper today" for a critical
 * value that may be misread (pending owner decision whether a possibly misread emergency-level value should say
 * emergency instead). null when no row meets a critical rule. */
export function criticalLevel(rows: Parameters<typeof criticalOf>[0][], opts: CriticalOpts = {}): "emergency" | "doctor_today" | "check_today" | null {
  const cs = rows.map((r) => criticalOf(r, opts)).filter((c): c is Critical => c !== null);
  if (cs.some((c) => !c.unsure && c.urgency === "emergency")) return "emergency";
  if (cs.some((c) => !c.unsure)) return "doctor_today";
  return cs.length ? "check_today" : null;
}
