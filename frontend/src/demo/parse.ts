// TypeScript port of backend/medbridge/reports (catalog.py, parse.py, analyze.py).
// scripts/parity.ts checks it against the Python output on every sample report.
import type { Explanation, Flag, LabValue, Lang, QualityIssue, RefRange, ReportAnalysis } from "../lib/types";
import { catalogData } from "./data";
import { t } from "./i18n";

type LabTest = { id: string; name: string; aliases: string[]; units: string[]; plausible: [number, number]; source: string; about: Record<string, string> };

// Telugu and Devanagari letters stay part of a name, as in backend reports/catalog.py (round 5); joiners are
// dropped and chandrabindu is read as anusvara.
const nameChar = (ch: string): boolean => {
  const c = ch.codePointAt(0) ?? 0;
  return /[a-z0-9()+\- ]/.test(ch) || (c >= 0x900 && c <= 0x963) || (c >= 0x970 && c <= 0x97f) || (c >= 0xc00 && c <= 0xc65) || (c >= 0xc70 && c <= 0xc7f);
};

export function normName(s: string): string {
  s = s.toLowerCase().replaceAll("haem", "hem").replaceAll("µ", "u").replaceAll("\u200c", "").replaceAll("\u200d", "").replaceAll("\u0901", "\u0902");
  s = [...s].map((ch) => (nameChar(ch) ? ch : " ")).join("");
  return s.replace(/\s+/g, " ").trim();
}

export function normUnit(u: string): string {
  return u.trim().replaceAll("µ", "u").replaceAll("μ", "u").replaceAll("³", "^3").replaceAll("⁶", "^6").replaceAll("×", "x").replaceAll(" ", "").toLowerCase();
}

const CATALOG: Record<string, LabTest> = Object.fromEntries(catalogData.tests.map((x) => [x.id, { ...x, aliases: x.aliases.map(normName) }]));
const ALIAS: Map<string, string> = new Map();
for (const test of Object.values(CATALOG)) for (const a of test.aliases) if (a && !ALIAS.has(a)) ALIAS.set(a, test.id);

export const catalog = () => CATALOG;
/** Names offered in the test-name list: each test's own name, then other common names and spellings
 * (US and UK, e.g. "Hemoglobin A1c (HbA1c)" and "Haemoglobin A1c (HbA1c)"), so a search finds the test
 * by any of them. Every one of them matches its test through matchTest. */
export const testSearchNames = (): string[] => [...new Set(catalogData.tests.flatMap((x) => [x.name, ...(x.also_called ?? [])]))];

// difflib.SequenceMatcher ratio (Ratcliff/Obershelp), enough for short names
function ratio(a: string, b: string): number {
  const match = (a1: number, a2: number, b1: number, b2: number): number => {
    let best = 0,
      bi = 0,
      bj = 0;
    for (let i = a1; i < a2; i++)
      for (let j = b1; j < b2; j++) {
        let k = 0;
        while (i + k < a2 && j + k < b2 && a[i + k] === b[j + k]) k++;
        if (k > best) [best, bi, bj] = [k, i, j];
      }
    if (!best) return 0;
    return best + match(a1, bi, b1, bj) + match(bi + best, a2, bj + best, b2);
  };
  return a.length + b.length ? (2 * match(0, a.length, 0, b.length)) / (a.length + b.length) : 0;
}

const GLUCOSE_TIMING: [string, RegExp][] = [
  ["glucose_random", /\brandom\b|\(\s*r\s*\)/],
  ["glucose_fasting", /\bfasting\b|\(\s*f\s*\)/],
  ["glucose_pp", /\bpp\b|\bpost\s*-?\s*prandial\b|\bpostprandial\b|\bpost\s+meal\b|\bafter\s+(?:food|meal)\b/],
];

// rc2 lab-code fix (2027-01-02, same rule as backend reports/catalog.py strip_lab_codes): labs print their own test
// code beside the name ("HB001 Haemoglobin", "Haemoglobin [HB001]"). Left in the name the row matched no catalogue
// test and no critical rule could apply (held-out fj: Hb 4.2 g/dL silent on the clean PDF text route). A code token is
// capital letters then two or more digits, or a bare number of two to six digits (not after a short capital
// abbreviation, "CA 125"), optionally in brackets; up to two
// are dropped at the start and two at the end. A word of any catalogue name or a known marker name (B12, CA125, CD4)
// is never a code, and the code is dropped only when what is left names a catalogue test.
const CODE_TOKEN = /^[[(]?(?=[A-Z0-9-]*\d)(?:[A-Z]{1,5}-?[0-9O]{2,6}[A-Z]?|\d{2,6})[\])]?[:.]?$/;
export const MARKER_TOKENS: readonly string[] = ["b12", "b6", "d2", "d3", "k2", "t3", "t4", "ft3", "ft4", "cd3", "cd4", "cd8", "co2", "po2", "pco2", "hco3", "ca125", "ca153", "ca199", "ca724", "ca27", "ca29", "hba1c", "a1c", "apob100", "il6", "nt-probnp"];
const ALIAS_WORDS = new Set<string>(MARKER_TOKENS);
for (const a of ALIAS.keys()) for (const w of a.split(" ")) ALIAS_WORDS.add(w).add(w.replace(/[()]/g, ""));
const isCode = (tok: string): boolean => CODE_TOKEN.test(tok) && !ALIAS_WORDS.has(normName(tok).replace(/[()]/g, ""));

/** The name without the lab's own code tokens at its start or end; the name as given when no code is found or
 * nothing with letters would be left. */
export function stripLabCodes(raw: string): string {
  const w = raw.split(/\s+/).filter(Boolean);
  let i = 0,
    j = w.length;
  while (i < 2 && i < j - 1 && isCode(w[i])) i++;
  // a bare number after a short capital abbreviation is part of the name ("CA 125"), not a code
  while (w.length - j < 2 && j - 1 > i && isCode(w[j - 1]) && !(/^\d+$/.test(w[j - 1]) && /^[A-Z]{1,4}$/.test(w[j - 2]))) j--;
  const rest = w.slice(i, j);
  if ((i === 0 && j === w.length) || !rest.some((x) => /[A-Za-z]/.test(x) && !isCode(x))) return w.join(" ");
  return rest.join(" ");
}

/** A report line without up to two lab code tokens at its start when a word with letters follows them ("[PT1187]
 * Platelet Count 14 ...", "LB22 0193 Glucose Random 512 ..."): there the code, not the name, would be read first, or
 * read as the result. The line as given (spaces tidied) otherwise. Same as backend catalog.py strip_line_codes. */
export function stripLineCodes(line: string): string {
  const w = line.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < 2 && i < w.length - 1 && isCode(w[i])) i++;
  if (i === 0 || !/^[A-Za-z]/.test(w[i])) return w.join(" ");
  return w.slice(i).join(" ");
}

/** Map a test name as printed on a report to a catalog entry (exact alias, then close match). A lab code printed
 * beside the name is dropped first when the rest names a test (stripLabCodes). */
export function matchTest(raw: string): LabTest | null {
  const bare = stripLabCodes(raw);
  if (bare !== raw.split(/\s+/).filter(Boolean).join(" ")) {
    const hit = matchName(bare);
    if (hit) return hit;
  }
  return matchName(raw);
}

function matchName(raw: string): LabTest | null {
  const n = normName(raw);
  const candidates = [n, n.replace(/\s*\(.*?\)\s*/g, " ").trim(), n.replace("serum ", "").trim(), ...[...n.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim())];
  for (const c of candidates) if (ALIAS.has(c)) return CATALOG[ALIAS.get(c)!];
  // a glucose name with its timing anywhere is the test of that timing; with no timing or more than one it is left
  // unnamed, never matched by spelling (backend reports/catalog.py _glucose_timing, round 7; WS6 fix 5 parity:
  // "Blood Glucose" used to be matched by spelling to the after-meal test here)
  if (/\b(?:glucose|sugar)\b/.test(n)) {
    const hits = new Set(GLUCOSE_TIMING.filter(([, rx]) => rx.test(n)).map(([id]) => id));
    return hits.size === 1 ? CATALOG[[...hits][0]] : null;
  }
  const target = candidates[1] || n;
  let best: string | null = null,
    bestR = 0.88;
  for (const a of ALIAS.keys()) {
    const r = ratio(target, a);
    if (r >= bestR && (best === null || r > bestR)) [best, bestR] = [a, r];
  }
  if (best && shortTokenChanged(target, best)) return null;
  return best ? CATALOG[ALIAS.get(best)!] : null;
}

/** A close spelling match is refused when it swaps a letter in a short word (4 characters or fewer, same length),
 * as in backend reports/catalog.py _short_token_changed (saas-reader-fix): short words on a report are
 * abbreviations where one letter is a different test (WBC/RBC, HDL/LDL, ALT/AST, T3/T4), so "Total RBC" must not
 * be read as "total wbc" and "HDL Cholesterol Calculated" must not be read as the LDL. A dropped or added letter
 * and long words keep their spelling tolerance. An unmatched name is asked about, never guessed. */
export function shortTokenChanged(name: string, alias: string): boolean {
  const a = name.split(" "),
    b = alias.split(" ");
  return a.length === b.length && a.some((x, i) => x !== b[i] && x.length === b[i].length && x.length <= 4);
}

export function unitKnown(test: LabTest, unit: string): boolean {
  const nu = normUnit(unit);
  return test.units.some((u) => nu === normUnit(u) || nu.replaceAll("x", "") === normUnit(u).replaceAll("x", ""));
}

function unitKnownPrimary(test: LabTest, unit: string): boolean {
  return test.units.length > 0 && normUnit(unit).replaceAll("x", "") === normUnit(test.units[0]).replaceAll("x", "");
}

const NUM = String.raw`\d+(?:\.\d+)?`;
// WS6 (owner 2027-01-01): a result printed with an inequality ("<0.5", "> 60", "<=5", "≥ 90" (read as ">= 90" by
// normaliseText), "less than 1.0") keeps its operator and its number as printed. Before, "less than 1.0" was read as
// the bare number 1.0 of a test named "... less than", and the server reader did the same with "<=5".
const CMP = String.raw`<=|>=|<|>|(?:[Ll]ess|LESS|[Mm]ore|MORE|[Gg]reater|GREATER) (?:[Tt]han|THAN)`;
export type Operator = "<" | "<=" | ">" | ">=";
/** The operator a printed value starts with ("<0.5", "<= 5", "≥ 90", "less than 1.0"), or null for a plain number. */
export function valueOperator(text: string | null | undefined): Operator | null {
  const m = /^\s*(<=|>=|≤|≥|<|>|less than|more than|greater than)/i.exec(text ?? "");
  if (!m) return null;
  const w = m[1].toLowerCase();
  return w === "≤" ? "<=" : w === "≥" ? ">=" : w === "less than" ? "<" : w === "more than" || w === "greater than" ? ">" : (w as Operator);
}
const LINE = new RegExp(
  String.raw`^(?<name>[A-Za-z0-9(][^:]*?)\s*:?\s+(?<cmp>${CMP})?\s?(?<value>${NUM})(?![\d/])\s*(?<pflag>\b(?:H|L|HIGH|LOW|High|Low)\b|\*)?\s*(?<unit>(?:x?10\^\d+\/\S+)|(?:[A-Za-z%µμ/][^\s]*))?\s*(?<pflag2>\b(?:H|L)\b)?\s*(?<rest>.*)$`,
);
const TWO_SIDED = new RegExp(String.raw`(${NUM})\s*(?:-|to)\s*(${NUM})`, "i");
const UPPER = new RegExp(String.raw`(<=|≤|<|less than|up to|upto|below)\s*(${NUM})`, "i");
const LOWER = new RegExp(String.raw`(>=|≥|>|more than|greater than|above)\s*(${NUM})`, "i");
const SKIP = /^(test|date|age|investigation|parameter|page \d|printed|report|sample|specimen|method|note|end of report)\b/i;

export function normaliseText(text: string): string {
  text = text.replace(/[\u2013\u2014\u2212]/g, "-").replaceAll("\u00a0", " ").replaceAll("≤", "<=").replaceAll("≥", ">=");
  text = text.replace(/(?<=\d),(?=\d{3}\b)/g, "");
  text = text.replace(/(?<=\s)[_=|~'‘’"`]+(?=\s)/g, " ");
  return text;
}

const UNIT_FIXES: [RegExp, string][] = [
  [/^x?10[4^*°]?\s?([369])\/(?:u|µ|μ|p)l$/i, "x10^$1/uL"],
  [/^m[lI1]U\/(m?l)$/i, "mIU/$1"],
  [/^(?:u|µ|μ|p)[lI1]U\/ml$/i, "uIU/mL"],
  [/^mg\/dl$/, "mg/dL"],
  [/^g\/dl$/, "g/dL"],
  [/^(?:u|µ|μ|p)g\/dl$/i, "ug/dL"],
];

export function cleanUnit(unit: string): string {
  unit = unit.trim().replace(/[.,;]+$/, "");
  for (const [rx, rep] of UNIT_FIXES) if (rx.test(unit)) return unit.replace(rx, rep);
  return unit;
}

function makeRange(low: number | null, high: number | null, lowInc: boolean, highInc: boolean, text: string): RefRange | null {
  if (low === null && high === null) return null;
  if (low !== null && high !== null && low >= high) return null;
  return { low, high, low_inclusive: lowInc, high_inclusive: highInc, text };
}

// Sex-specific ranges, ported from backend reports/parse.py (round 6, saas-acc-r6 24f4e67). A range printed per sex
// ("M: 13.0-17.0 / F: 12.0-15.0", Telugu "పు: ... / స్త్రీ: ...", Hindi "पु: ... / म: ...") is read with the pair for
// the patient's sex printed on the same page. With no sex (none printed, both printed, or a caller that reads a line
// without its page), a pair is used only when the value has the same status against both pairs; otherwise the row
// has no range, so its status is unknown (asked), never "normal". Before, the first pair was taken whatever the
// patient's sex, so a woman's haematocrit of 46.4 against "M: 40.0-50.0 / F: 36.0-46.0" was shown as normal.
export type Sex = "M" | "F";
const SEX_LAB = String.raw`(?:females?|women|f(?=\s*:)|స్త్రీలు|స్త్రీ|महिलाएं|महिला|स्त्री|म(?=\s*:)|males?|men|m(?=\s*:)|పురుషులు|పురుషుడు|పు(?=\s*:)|पुरुष|पु(?=\s*:))`;
const SEX_PAIRS = String.raw`(?<a>${SEX_LAB})\s*:?\s*(?<r1>${NUM}\s*(?:-|to)\s*${NUM})\s*[/,;|]?\s*(?<b>${SEX_LAB})\s*:?\s*(?<r2>${NUM}\s*(?:-|to)\s*${NUM})`;
// Python's [\w\u0900-\u097f\u0c00-\u0c7f] (Unicode \w plus the whole Devanagari and Telugu blocks): letters, marks
// (vowel signs, virama), digits and _, plus the blocks' other signs (danda ।, ॥, ॰, Telugu ౷, ౿). Written with \p{M}
// rather than the block ranges, whose first code points are combining marks (no-misleading-character-class).
const NOT_AFTER_LETTER = "(?<![\\p{L}\\p{M}\\p{N}_\\u0964\\u0965\\u0970\\u0c77\\u0c7f])";
const SEX_RANGE = new RegExp(NOT_AFTER_LETTER + SEX_PAIRS, "iu");
const SEX_RANGE_AT_START = new RegExp("^" + NOT_AFTER_LETTER + SEX_PAIRS, "iu");
const SEX_EN = /\b(?:sex|gender)\b[^\n]{0,25}?\b(male|female|m|f)\b/gi;
const SEX_TE = /లింగం[^\n]{0,30}?(పురుషుడు|స్త్రీ)/gu;
const SEX_HI = /लिंग[^\n]{0,30}?(पुरुष|महिला|स्त्री)/gu;

function sexWord(w: string): Sex {
  w = w.toLowerCase();
  return ["f", "w", "స్త్రీ", "म", "स्त्री"].some((p) => w.startsWith(p)) ? "F" : "M";
}

/** "M" or "F" when the page states the patient's sex (English, Telugu or Hindi), else null (none, or both). */
export function pageSex(text: string): Sex | null {
  const found = new Set<Sex>();
  for (const rx of [SEX_EN, SEX_TE, SEX_HI]) for (const m of (text ?? "").matchAll(rx)) found.add(sexWord(m[1]));
  return found.size === 1 ? [...found][0] : null;
}

function pair(r: string): [number, number] {
  const [lo, hi] = r.trim().split(/\s*(?:-|to)\s*/);
  return [parseFloat(lo), parseFloat(hi)];
}

/** For a range printed per sex: the pair for the patient's sex. With no sex, a pair only when the value has the same
 * status against both (below both, above both or inside both), else "" (no range, status unknown). null when s is
 * not a range printed per sex. */
function sexPick(s: string, value: number | null, sex: Sex | null): string | null {
  const g = SEX_RANGE.exec(s)?.groups;
  if (!g) return null;
  const a = sexWord(g.a);
  const b = sexWord(g.b);
  if (a !== b && sex !== null) return sex === a ? g.r1 : g.r2;
  if (value === null) return "";
  const [l1, h1] = pair(g.r1);
  const [l2, h2] = pair(g.r2);
  if (value < l1 && value < l2) return l1 <= l2 ? g.r1 : g.r2; // the lower bound: below it is low for either sex
  if (value > h1 && value > h2) return h1 >= h2 ? g.r1 : g.r2;
  if (Math.max(l1, l2) <= value && value <= Math.min(h1, h2)) return g.r1; // inside both: normal for either sex
  return "";
}

/** The reference range printed in s. A range printed per sex is read with the patient's sex (sexPick); pass the
 * row's value so that a page with no sex still gets a range when both sexes agree. */
export function parseRange(s: string, value: number | null = null, sex: Sex | null = null): RefRange | null {
  s = s.trim().replace(/^[()[\]\s]+|[()[\]\s]+$/g, "").trim();
  if (!s) return null;
  const picked = sexPick(s, value, sex);
  if (picked !== null) {
    if (!picked) return null; // a range printed per sex and no usable sex: no range rather than the first pair
    s = picked;
  }
  let m = TWO_SIDED.exec(s);
  if (m) return makeRange(parseFloat(m[1]), parseFloat(m[2]), true, true, `${m[1]} - ${m[2]}`);
  m = UPPER.exec(s);
  if (m) {
    const inc = !["<", "less than", "below"].includes(m[1].toLowerCase());
    return makeRange(null, parseFloat(m[2]), true, inc, `${inc ? "<=" : "<"} ${m[2]}`);
  }
  m = LOWER.exec(s);
  if (m) {
    const inc = ![">", "more than", "greater than", "above"].includes(m[1].toLowerCase());
    return makeRange(parseFloat(m[2]), null, inc, true, `${inc ? ">=" : ">"} ${m[2]}`);
  }
  return null;
}

const below = (v: number, r: RefRange) => r.low !== null && (r.low_inclusive ? v < r.low : v <= r.low);
const above = (v: number, r: RefRange) => r.high !== null && (r.high_inclusive ? v > r.high : v >= r.high);

/** low / normal / high strictly against the report's own range. A value printed with an operator (censored: "<v" is
 * somewhere in [0, v), "<=v" in [0, v], ">v" above v, ">=v" at or above v) gets a status only when every value it
 * can stand for has that status; otherwise "unknown" (shown as printed, no status). comparator takes "<", "<=", ">",
 * ">=" (valueOperator). */
export function computeFlag(value: number, ref: RefRange | null, comparator: string | null = null): Flag {
  if (!ref) return "unknown";
  if (comparator === null) return below(value, ref) ? "low" : above(value, ref) ? "high" : "normal";
  const inc = comparator.length === 2;
  if (comparator[0] === "<") {
    if (ref.low !== null && (inc && ref.low_inclusive ? value < ref.low : value <= ref.low)) return "low";
    const fromZero = ref.low === null || ref.low < 0 || (ref.low === 0 && ref.low_inclusive);
    if (fromZero && ref.high !== null && (inc && !ref.high_inclusive ? value < ref.high : value <= ref.high)) return "normal";
    return "unknown";
  }
  if (ref.high !== null && (inc && ref.high_inclusive ? value > ref.high : value >= ref.high)) return "high";
  if (ref.high === null && ref.low !== null && (inc && !ref.low_inclusive ? value > ref.low : value >= ref.low)) return "normal";
  return "unknown";
}

const META_PATIENT = /(?:patient(?: name)?|name)\s*[:-]\s*(?<v>[A-Za-z .]+?)(?:\s{2,}|\s+(?:age|sex|gender|date|id)\b|$)/i;
const META_DATE = /(?:report(?:ed)? date|collected(?: on)?|collection date|date)\s*[:-]\s*(?<v>\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2} [A-Za-z]{3,9} \d{4})/i;

// UAT 2026-12-31 (saas-uat-triage): reference labs print a performing-lab code ("01", "02") in its own column between
// the test name and the result ("WBC 01 7.3 x10E3/uL 3.4-10.8"). The first number was taken as the result, so every row
// read "01" with no unit and was flagged against the real range (a high ALT shown as 01 normal). A two-digit
// zero padded number followed by the real result is that code and is skipped. A result written as words after the code
// ("Negative", "None seen") has no number to read, so the row is left out rather than shown as "01".
const LAB_CODE = /^0\d$/;
const AFTER_CODE_NUMBER = /^(?:[<>]=?\s?)?\d/;
const AFTER_CODE_WORD = /^(?:negative|positive|none|nil|absent|present|trace|not\s+detected|detected|normal|abnormal|clear|cloudy|yellow|amber|pale)\b/i;
// A result that is itself a range ("0-2 /hpf") is not one number: such a row is not read as a value.
const RANGE_START = new RegExp(String.raw`^${NUM}\s*(?:-|to)\s*${NUM}`, "i");
const PREV_DATED = new RegExp(String.raw`^(?:[<>]=?\s?)?${NUM}(?:\s+(?:H|L|High|Low))?\s+\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\s+`, "i");
const RANGE_AFTER_VALUE = /^\s*(?:-|to)\s*\d/i;
// A second plain number right after the value with no unit between them (a previous result, or a code that is not
// zero padded): the row keeps the value but gets no range, so its status is unknown (asked), never a guess.
const SECOND_NUMBER = new RegExp(String.raw`^${NUM}(?!\s*(?:-|to)\s*\d)(?:\s|$)`, "i");

/** One report line. sex: the patient's sex printed on the line's page (pageSex), for ranges printed per sex; null
 * when not known, and then such a row gets a status only when both sexes agree. */
export function parseLine(line: string, page = 1, sex: Sex | null = null, codeSkipped = false): LabValue | null {
  // rc2 lab-code fix (same as backend parse_line): a line that names no catalogue test as printed is read again
  // without a lab code at its start (stripLineCodes), kept only when that reading names a test
  const full = parseLineCore(line, page, sex, codeSkipped);
  if (full?.test_id) return full;
  const bare = stripLineCodes(line);
  if (bare === line.split(/\s+/).filter(Boolean).join(" ")) return full;
  const v = parseLine(bare, page, sex, codeSkipped);
  return v?.test_id ? v : full;
}

function parseLineCore(line: string, page: number, sex: Sex | null, codeSkipped: boolean): LabValue | null {
  line = line.replace(/\s+/g, " ").trim();
  if (line.length < 4 || SKIP.test(line)) return null;
  const m = LINE.exec(line);
  if (!m?.groups) return null;
  const g = m.groups;
  const name = g.name.trim().replace(/^[ .:-]+|[ .:-]+$/g, "");
  const rest = (g.rest ?? "").trim();
  if (!codeSkipped && LAB_CODE.test(g.value) && !g.cmp && !g.pflag && /[A-Za-z]/.test(name) && AFTER_CODE_WORD.test(`${g.unit ?? ""} ${rest}`.trim())) return null;
  if (!codeSkipped && LAB_CODE.test(g.value) && !g.cmp && !g.unit && !g.pflag && !g.pflag2 && /[A-Za-z]/.test(name)) {
    if (RANGE_START.test(rest)) {
      // "Basophils 01 00 - 02" is a value and its range; "RBC 01 0-2 /hpf 0-2" is a code and a result that is a range
      if (TWO_SIDED.test(rest.replace(RANGE_START, ""))) return null;
    } else if (AFTER_CODE_NUMBER.test(rest)) return parseLine(`${name} ${rest}`, page, sex, true);
  }
  if (!g.unit && PREV_DATED.test(rest)) {
    // a previous result and its date printed between this result and its unit: read past them
    const flagWord = g.pflag ?? g.pflag2;
    return parseLine(`${name} ${g.cmp ?? ""}${g.value}${flagWord ? ` ${flagWord}` : ""} ${rest.replace(PREV_DATED, "")}`, page, sex, true);
  }
  const afterValue = line.slice(line.indexOf(g.value, g.name.length) + g.value.length);
  if (RANGE_AFTER_VALUE.test(afterValue) && !g.unit) return null;
  const test = matchTest(name);
  const ambiguous = !g.unit && SECOND_NUMBER.test(rest);
  const ref = ambiguous ? null : parseRange(rest, parseFloat(g.value), sex);
  const sexr = SEX_RANGE_AT_START.test(rest.replace(/^[([\s]+/, "")); // a range printed per sex ("M: 4.5-5.5 / F: 3.8-4.8")
  if (!test && (!ref || !(sexr || /^[([]?\s*(?:[<>]=?|\d|less|more|up|below|above|greater)/i.test(rest)))) return null;
  if (!test && (name.match(/[A-Za-z]/g) ?? []).length < 2) return null;
  if (!/[A-Za-z]/.test(name)) return null;
  let unit = cleanUnit(g.unit ?? "");
  // "to" and "-" start a range; a printed status word ("Abnormal", "High") is not a unit
  if (["to", "-", "abnormal", "normal", "high", "low"].includes(unit.toLowerCase())) unit = "";
  const pflag = g.pflag ?? g.pflag2 ?? null;
  const value = parseFloat(g.value);
  const op = valueOperator(g.cmp);
  const comparator = op ? (op[0] as "<" | ">") : null;
  return {
    raw_name: name,
    test_id: test?.id ?? null,
    name: test?.name ?? name,
    value,
    value_text: g.cmp ? (/^[<>]/.test(g.cmp) ? g.cmp : `${g.cmp} `) + g.value : g.value,
    comparator,
    unit,
    ref,
    printed_flag: pflag && pflag !== "*" ? pflag.toUpperCase()[0] : pflag,
    flag: computeFlag(value, ref, op),
    line,
    page,
  };
}

export function parseText(text: string, pages?: string[]): { meta: ReportAnalysis["meta"]; values: LabValue[] } {
  const norm = normaliseText(text);
  const pageTexts = pages ? pages.map(normaliseText) : [norm];
  const values: LabValue[] = [];
  pageTexts.forEach((p, i) => {
    const sex = pageSex(p); // each page's own printed sex, as backend parse_text
    for (const ln of p.split("\n")) {
      const v = parseLine(ln, i + 1, sex);
      if (v) values.push(v);
    }
  });
  const first = norm.split("\n").find((l) => l.trim())?.trim() ?? "";
  return {
    meta: {
      patient: META_PATIENT.exec(norm)?.groups?.v.trim() ?? null,
      report_date: META_DATE.exec(norm)?.groups?.v.trim() ?? null,
      lab: first.slice(0, 80) || null,
      synthetic: norm.toLowerCase().includes("synthetic"),
    },
    values,
  };
}

export function qualityChecks(values: LabValue[], ocrConfidence: number | null = null): QualityIssue[] {
  const issues: QualityIssue[] = [];
  if (!values.length) {
    return [{ level: "error", code: "no_values", test: null, message: "No lab results were found. The file may not be a lab report, or the text could not be read clearly." }];
  }
  const counts = new Map<string, number>();
  for (const v of values) {
    const k = v.test_id ?? v.raw_name.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  for (const [k, n] of counts)
    if (n > 1) {
      const name = CATALOG[k]?.name ?? k;
      issues.push({ level: "warning", code: "duplicate", test: name, message: `${name} appears ${n} times. Each one is shown, please check which is correct.` });
    }
  for (const v of values) {
    const test = v.test_id ? CATALOG[v.test_id] : undefined;
    if (!v.ref) issues.push({ level: "warning", code: "missing_range", test: v.name, message: `No reference range was found for ${v.name}, so it was not flagged.` });
    if (!v.unit) issues.push({ level: "warning", code: "missing_unit", test: v.name, message: `No unit was found for ${v.name}.` });
    if (!test) {
      issues.push({ level: "warning", code: "unknown_test", test: v.raw_name, message: `${v.raw_name} is not in the plain-language list. It is still flagged against the report's range.` });
      continue;
    }
    if (v.unit && !unitKnown(test, v.unit))
      issues.push({
        level: "warning",
        code: "unexpected_unit",
        test: v.name,
        message: `${v.name} is in ${v.unit}, which is not a unit this app expects (${test.units.join(", ")}). Please check the original report.`,
      });
    const [lo, hi] = test.plausible;
    if ((!v.unit || unitKnownPrimary(test, v.unit)) && !(lo <= v.value && v.value <= hi))
      issues.push({
        level: "error",
        code: "implausible_value",
        test: v.name,
        message: `${v.name} = ${v.value_text} looks like a reading error (for example a missing decimal point). Please check the original report.`,
      });
    if ((v.printed_flag === "H" || v.printed_flag === "L") && ["low", "normal", "high"].includes(v.flag)) {
      const expected = v.printed_flag === "H" ? "high" : "low";
      if (v.flag !== expected)
        issues.push({
          level: "warning",
          code: "flag_mismatch",
          test: v.name,
          message: `The report marks ${v.name} as ${expected}, but against its own range it is ${v.flag}. Please check the original report.`,
        });
    }
  }
  if (ocrConfidence !== null && ocrConfidence < 70)
    issues.push({ level: "warning", code: "low_ocr_confidence", test: null, message: `The image was hard to read (OCR confidence ${ocrConfidence.toFixed(0)} of 100). Please compare every value with the original.` });
  return issues;
}

export function explain(v: LabValue, lang: Lang): Explanation {
  const test = v.test_id ? CATALOG[v.test_id] : undefined;
  const parts = [t("result_sentence", lang, { test: v.name, value: v.value_text, unit: v.unit, range: v.ref ? v.ref.text : "-" }).replaceAll("  ", " "), t(`verdict_${v.flag}`, lang)];
  if (v.flag === "low" || v.flag === "high") parts.push(t("out_of_range_note", lang));
  return { test: v.name, flag: v.flag, text: parts.join(" "), about: test ? (test.about[lang] ?? test.about.en) : t("no_catalog", lang), source_url: test?.source ?? null };
}

export function analyzeText(text: string, lang: Lang, method: ReportAnalysis["method"], pages?: string[]): ReportAnalysis {
  const { meta, values } = parseText(text, pages);
  const summary = { low: 0, normal: 0, high: 0, unknown: 0 } as Record<Flag, number>;
  for (const v of values) summary[v.flag] += 1;
  return {
    meta,
    values,
    issues: qualityChecks(values),
    explanations: values.map((v) => explain(v, lang)),
    method,
    lang,
    machine_translated: lang !== "en",
    summary,
    ocr_confidence: null,
  };
}
