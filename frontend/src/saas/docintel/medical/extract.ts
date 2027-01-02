// WS6 extractors, one per document type, each value with a confidence and the line it came from. Nothing is guessed:
// a value is taken only from a clear label or a table column identified by its printed header; anything else stays
// "uncertain" (shown as printed, for checking) or "missing". Units and reference values are the report's own.
import { baseConfidence, cells, flat, isUnsure, round } from "./text";
import type { Field, FieldStatus, RxItem, Section, SpiroCol, SpiroParam, SpiroRow } from "./types";

export interface Ctx {
  base: number;
  unsure: Set<string>;
  /** read from a photo or scan (OCR): the spirometry consistency checks across cells and rows apply */
  picture?: boolean;
}
export function ctxOf(source: string | undefined, ocr: number | null | undefined, unsure: string[] | undefined): Ctx {
  return { base: baseConfidence(source, ocr), unsure: new Set((unsure ?? []).map(flat)), picture: source === "ocr" };
}

function field(key: string, value: string | null, line: string | null, c: Ctx, opts: { num?: number | null; unit?: string | null; status?: FieldStatus; note?: string; conf?: number } = {}): Field {
  const unsure = line ? isUnsure(line, c.unsure) : false;
  const status: FieldStatus = value === null ? "missing" : unsure ? "uncertain" : (opts.status ?? "read");
  const conf = value === null ? 0 : unsure ? Math.min(0.4, c.base) : (opts.conf ?? (status === "uncertain" ? Math.min(0.5, c.base) : c.base));
  return { key, value, num: status === "read" ? (opts.num ?? null) : null, unit: opts.unit ?? null, status, confidence: round(conf, 2), line: line ? flat(line) : null, ...(opts.note ? { note: opts.note } : {}) };
}

function firstMatch(lines: string[], re: RegExp): { m: RegExpMatchArray; line: string } | null {
  for (const l of lines) {
    const m = flat(l).match(re);
    if (m) return { m, line: l };
  }
  return null;
}

// ------------------------------------------------------------------ spirometry
const PARAMS: { p: SpiroParam; re: RegExp; label: string }[] = [
  { p: "fev1_fvc", re: /^(fev\s?[1i](?:\.0)?\s?(?:\/|%|\s)\s?f?vc(?:\s?ratio)?(?:\s?\(?%\)?)?|fev1%(?:fvc)?)\b/i, label: "FEV1/FVC" },
  { p: "fef2575", re: /^(fef\s?25\s?-\s?75\s?%?|fef\s?25-75|mmef(?:\s?25-75)?)/i, label: "FEF25-75" },
  { p: "fev6", re: /^(fev\s?6)\b/i, label: "FEV6" },
  { p: "fev1", re: /^(fev\s?[1il](?:\.0)?)(?![\d/%])\b/i, label: "FEV1" },
  { p: "fvc", re: /^(f\s?vc)\b/i, label: "FVC" },
  { p: "pef", re: /^(pefr?|peak (?:expiratory )?flow)\b/i, label: "PEF" },
];
const COL_RE = /(%\s?chg|%\s?change|%\s?diff|\bchg\b|\bchange\b)|(%\s?pred(?:icted)?|%\s?ref|%\s?p\b|\b(?:op|o)\s?pred\b)|(\blln\b)|(\buln\b)|(\bz[- ]?score\b|\bz\b)|(\bm\.?\s?post\b|\bpost(?:[- ]?bd)?\b)|(\bm\.?\s?pre\b|\bpre(?:[- ]?bd)?\b|\bbest\b|\bmeas(?:ured)?\b|\bactual\b|\bobs(?:erved)?\b|\bresult\b|\bvalue\b)|(\bpred(?:icted)?\b|\bref(?:erence)?\b)/gi;
const PLAUS: Record<SpiroParam, (v: number, col: SpiroCol) => boolean> = {
  fvc: (v, c) => colOk(v, c, [0.2, 9]),
  fev1: (v, c) => colOk(v, c, [0.1, 8]),
  fev1_fvc: (v, c) => colOk(v, c, [15, 130], [0.15, 1.3]),
  pef: (v, c) => colOk(v, c, [0.5, 18], [30, 1000]),
  fef2575: (v, c) => colOk(v, c, [0.05, 10]),
  fev6: (v, c) => colOk(v, c, [0.2, 9]),
};
function colOk(v: number, c: SpiroCol, a: [number, number], b?: [number, number]): boolean {
  if (c === "z" || c === "zPost") return v >= -9 && v <= 6;
  if (c === "pctPred" || c === "pctPredPost") return v >= 5 && v <= 250;
  if (c === "pctChg") return v >= -100 && v <= 200;
  const inA = v >= a[0] && v <= a[1];
  return inA || (b ? v >= b[0] && v <= b[1] : false);
}

/** WS6 part 2: a PEF whose absolute cells (measured, predicted, LLN, ULN, post) are not all on one scale: litres per
 * second (0.5 to 18) when the unit says L/s, litres per minute (30 to 1000) when it says L/min, and with no unit the
 * cells must not mix the two (a photo lost a decimal point in "8.10" and read "810" beside "6.50"). */
const ABS_COLS: SpiroCol[] = ["pre", "pred", "lln", "uln", "post"];
export function scaleMismatch(p: SpiroParam, unit: string | null, v: Partial<Record<SpiroCol, number>>): boolean {
  if (p !== "pef") return false;
  const xs = ABS_COLS.map((k) => v[k]).filter((x): x is number => typeof x === "number");
  if (!xs.length) return false;
  const u = (unit ?? "").toLowerCase().replace(/\s/g, "");
  if (/^(l\/s(ec)?|lps)$/.test(u)) return xs.some((x) => x < 0.5 || x > 18);
  if (/^(l\/min|lpm)$/.test(u)) return xs.some((x) => x < 30 || x > 1000);
  return xs.some((x) => x < 20) && xs.some((x) => x >= 30);
}

/** The printed % predicted must agree with the printed value and predicted value (catches a misread digit); read from
 * a picture, the printed % change must also agree with the measured pre and post values (WS6 part 2). */
function inconsistent(v: Partial<Record<SpiroCol, number>>, picture = false): boolean {
  const off = (val?: number, pred?: number, pct?: number) => typeof val === "number" && typeof pred === "number" && typeof pct === "number" && pred > 0 && Math.abs((val / pred) * 100 - pct) > 2.5;
  if (off(v.pre, v.pred, v.pctPred) || off(v.post, v.pred, v.pctPredPost)) return true;
  if (picture && typeof v.pre === "number" && typeof v.post === "number" && typeof v.pctChg === "number" && v.pre > 0 && Math.abs(((v.post - v.pre) / v.pre) * 100 - v.pctChg) > 3) return true;
  if (typeof v.lln === "number" && typeof v.pred === "number" && v.lln > v.pred) return true;
  return false;
}

/** The printed column header of the results table, as an ordered list of columns (pre and post told apart). */
export function spiroColumns(lines: string[]): { cols: SpiroCol[]; index: number } | null {
  let best: { cols: SpiroCol[]; index: number } | null = null;
  lines.forEach((raw, i) => {
    const l = flat(raw);
    if (PARAMS.some((p) => p.re.test(l)) && /\d/.test(l)) return; // a data row, not a header
    const cols: SpiroCol[] = [];
    let post = false;
    let seenPre = false;
    for (const m of l.matchAll(COL_RE)) {
      if (m[1]) cols.push("pctChg");
      else if (m[2]) cols.push(post || cols.includes("pctPred") ? "pctPredPost" : "pctPred");
      else if (m[3]) cols.push("lln");
      else if (m[4]) cols.push("uln");
      else if (m[5]) cols.push(post || cols.includes("z") ? "zPost" : "z");
      else if (m[6]) {
        cols.push("post");
        post = true;
      } else if (m[7]) {
        if (seenPre) {
          cols.push("post");
          post = true;
        } else {
          cols.push("pre");
          seenPre = true;
        }
      } else if (m[8]) cols.push("pred");
    }
    const distinct = new Set(cols).size;
    if (distinct >= 3 && (cols.includes("pre") || cols.includes("pred")) && new Set(cols).size === cols.length && (!best || cols.length > best.cols.length)) best = { cols, index: i };
  });
  return best;
}

export function extractSpirometry(lines: string[], c: Ctx): { rows: SpiroRow[]; fields: Field[] } {
  const header = spiroColumns(lines);
  const rows: SpiroRow[] = [];
  const seen = new Set<SpiroParam>();
  for (const raw of lines) {
    const l = flat(raw);
    const p = PARAMS.find((x) => x.re.test(l));
    if (!p || seen.has(p.p)) continue;
    const m = l.match(p.re)!;
    let rest = l.slice(m[0].length);
    const um = rest.match(/^\s*(\(\s*([a-z/%.]+)\s*\)|\[\s*([a-z/%.]+)\s*\]|(l\/s(?:ec)?|l\/min|lps|lpm|l|%|ratio)(?=\s|$))/i);
    const unit = um ? (um[2] ?? um[3] ?? um[4] ?? null) : null;
    if (um) rest = rest.slice(um[0].length);
    const cs = cells(rest);
    const nums = cs.map((x) => x.num);
    if (!nums.length) continue;
    seen.add(p.p);
    const unsure = isUnsure(raw, c.unsure);
    const row: SpiroRow = { param: p.p, label: p.label, unit, values: {}, status: "read", confidence: c.base, line: l };
    if (!header) {
      row.status = "uncertain";
      row.confidence = round(Math.min(0.4, c.base), 2);
      row.note = "no_header";
    } else {
      const cols = header.cols;
      let use: SpiroCol[] | null = null;
      if (nums.length === cols.length) use = cols;
      else {
        // a blank post bronchodilator part: only the columns before the post group are printed
        const firstPost = cols.findIndex((x) => x === "post" || x === "pctPredPost" || x === "zPost" || x === "pctChg");
        if (firstPost > 0 && nums.length === firstPost) use = cols.slice(0, firstPost);
      }
      if (!use) {
        row.status = "uncertain";
        row.confidence = round(Math.min(0.4, c.base), 2);
        row.note = "columns_do_not_match";
      } else {
        // a cell printed with an operator ("<0.70") is kept as printed and never used as a number
        row.printed = {};
        use.forEach((col, i) => {
          row.printed![col] = cs[i].text;
          if (cs[i].op === null) row.values[col] = nums[i];
        });
        const bad = use.filter((col) => row.values[col] !== undefined && !PLAUS[p.p](row.values[col]!, col));
        const note = /\d\s+\.\d|\d\.\s+\d/.test(rest) ? "split_number" : bad.length ? "implausible" : scaleMismatch(p.p, unit, row.values) ? "decimal" : inconsistent(row.values, !!c.picture) ? "inconsistent" : null;
        if (note) {
          row.status = "uncertain";
          row.confidence = round(Math.min(0.4, c.base), 2);
          row.note = note;
        }
      }
    }
    if (unsure) {
      row.status = "uncertain";
      row.confidence = round(Math.min(0.4, c.base), 2);
      row.note = row.note ?? "reader_unsure";
    }
    // an uncertain row keeps no numbers: the screen shows its line as printed, for the person to check against the paper
    if (row.status === "uncertain") {
      row.values = {};
      delete row.printed;
    }
    rows.push(row);
  }
  if (c.picture) ratioCheck(rows);
  const fields: Field[] = [];
  const g = firstMatch(lines, /\b(?:quality|session|test|fev1|fvc)?\s*grade\s*[:-]?\s*([A-FU])\b/i);
  fields.push(field("quality_grade", g ? g.m[1].toUpperCase() : null, g?.line ?? null, c));
  const grades = lines.flatMap((l) => [...flat(l).matchAll(/\bgrade\s*[:-]?\s*([A-FU])\b/gi)].map((m) => m[1].toUpperCase()));
  if (grades.length > 1) fields[fields.length - 1].value = [...new Set(grades)].join(", ");
  const eq = firstMatch(lines, /\b(GLI[- ]?2012|GLI[- ]?Global|GLI\b|NHANES\s?III|Knudson(?:\s?\d{4})?|ECSC(?:\/ERS)?|ERS\s?93|Hankinson|Crapo|Polgar|Vijayan|Udwadia|Jain)\b/i);
  fields.push(field("reference_equation", eq ? eq.m[1] : null, eq?.line ?? null, c));
  fields.push(printedInterpretation(lines, c));
  return { rows, fields };
}

/** WS6 part 2, read from a picture: the printed FEV1/FVC must agree with the printed FEV1 and FVC of the same column
 * (measured pre and post), within 3 points. When it does not, one of the three was misread and it cannot be told which,
 * so all three rows are shown as printed with "Check on paper". */
export function ratioCheck(rows: SpiroRow[]): void {
  const get = (p: SpiroParam) => rows.find((r) => r.param === p && r.status === "read");
  const f1 = get("fev1");
  const fv = get("fvc");
  const ra = get("fev1_fvc");
  if (!f1 || !fv || !ra) return;
  const bad = (["pre", "post"] as SpiroCol[]).some((col) => {
    const a = f1.values[col];
    const b = fv.values[col];
    let r = ra.values[col];
    if (typeof a !== "number" || typeof b !== "number" || typeof r !== "number" || b <= 0) return false;
    if (r <= 1.5) r *= 100;
    return Math.abs((a / b) * 100 - r) > 3;
  });
  if (!bad) return;
  for (const row of [f1, fv, ra]) {
    row.status = "uncertain";
    row.confidence = round(Math.min(0.4, row.confidence), 2);
    row.note = "ratio_inconsistent";
    row.values = {};
    delete row.printed;
  }
}

const STOP_RE = /^(synthetic test document|dr\.?\s|signature|technician|technologist|consultant|electronically|this is a computer|end of report|page \d|\*{3}\s*end)/i;
export function printedInterpretation(lines: string[], c: Ctx): Field {
  for (let i = 0; i < lines.length; i++) {
    const l = flat(lines[i]);
    const m = l.match(/^(interpretation|impression|conclusion|comments?|remarks?|diagnosis|summary)\s*(?:[:-]+\s*|$)(.*)$/i);
    if (!m) continue;
    const parts = [m[2]].filter((x) => x.trim());
    for (let j = i + 1; j < lines.length && parts.length < 4; j++) {
      const n = flat(lines[j]);
      if (!n) {
        if (parts.length) break;
        continue;
      }
      if (STOP_RE.test(n) || /^[A-Z][A-Za-z ]{2,30}:/.test(n) || PARAMS.some((p) => p.re.test(n))) break;
      parts.push(n);
    }
    const text = parts.join(" ").trim();
    if (text) return field("printed_interpretation", text, lines[i], c);
  }
  return field("printed_interpretation", null, null, c);
}

export function sexOf(lines: string[]): "male" | "female" | null {
  const m = firstMatch(lines, /\b(?:sex|gender)\s*[:\-/]?\s*(male|female|m|f)\b/i) ?? firstMatch(lines, /\b\d{1,3}\s*(?:y|yrs?|years?)\s*[/,]?\s*(male|female|m|f)\b/i);
  if (!m) return null;
  return /^m/i.test(m.m[1]) ? "male" : "female";
}

export function ageOf(lines: string[]): number | null {
  const m = firstMatch(lines, /\bage\s*[:-]?\s*(\d{1,3})\b/i) ?? firstMatch(lines, /\b(\d{1,3})\s*(?:y|yrs?|years?)\b/i);
  return m ? parseInt(m.m[1], 10) : null;
}

// ------------------------------------------------------------------ ECG
const ECG_PLAUS: Record<string, [number, number]> = { hr: [20, 300], pr: [60, 400], qrs: [40, 250], qt: [200, 700], qtc: [250, 700], axis: [-180, 270] };
function numField(key: string, v: number | null, line: string | null, unit: string, c: Ctx): Field {
  if (v === null || line === null) return field(key, null, null, c, { unit });
  const [lo, hi] = ECG_PLAUS[key];
  const ok = v >= lo && v <= hi;
  return field(key, String(v), line, c, { num: v, unit, status: ok ? "read" : "uncertain", note: ok ? undefined : "implausible" });
}
const RHYTHM_RE = /\b(sinus (?:rhythm|bradycardia|tachycardia|arrhythmia)|normal sinus rhythm|atrial (?:fibrillation|flutter)|junctional rhythm|(?:electronic(?:ally)? )?(?:atrial|ventricular|av dual)?[- ]?paced rhythm|ventricular tachycardia|ventricular fibrillation|supraventricular tachycardia|ectopic atrial rhythm|idioventricular rhythm|asystole)\b/i;
const STATEMENT_RE = /\b(sinus|rhythm|normal ecg|abnormal ecg|borderline ecg|otherwise normal|infarct|ischemi|ischaemi|block|hypertrophy|enlargement|st (?:elevation|depression|abnormality)|t wave|axis deviation|repolarization|repolarisation|low voltage|premature|ectopic|fibrillation|flutter|tachycardia|bradycardia|stemi|acute mi|unconfirmed|qt prolong|long qt|pacing|paced|wpw|pre-?excitation|bundle branch|lbbb|rbbb|lafb|lpfb|critical)\b/i;

export function extractEcg(lines: string[], c: Ctx): { fields: Field[]; statements: string[] } {
  const L = lines.map(flat);
  const noAxis = L.filter((l) => !/\baxis|\baxes/i.test(l));
  const fm = (re: RegExp, src = noAxis) => {
    for (const l of src) {
      const m = l.match(re);
      if (m) return { m, line: l };
    }
    return null;
  };
  const hr = fm(/\b(?:vent(?:ricular)?\.?\s*rate|heart\s*rate|hr|rate)\s*[:=]?\s*(\d{2,3})\s*(?:bpm|\/min|b\/min|beats)?/i);
  const pr = fm(/\b(?:pr\s*(?:interval|int\.?)?|p-r\s*(?:interval)?)\s*[:=]?\s*(\d{2,3})\s*(?:ms|msec)?\b/i);
  const qrs = fm(/\b(?:qrs\s*(?:duration|dur\.?|interval|d)?|qrsd)\s*[:=]?\s*(\d{2,3})\s*(?:ms|msec)?\b/i);
  const both = fm(/\bqt\s*\/\s*qtc\s*([bfh])?\s*[:=]?\s*(\d{3})\s*\/\s*(\d{3})/i);
  const qtcOnly = fm(/\bqtc\s*([bfh])?\s*(?:\((bazett|fridericia|hodges|framingham)\))?\s*(?:interval)?\s*[:=]?\s*(\d{3})\b/i);
  const qtOnly = fm(/\bqt(?![c/])\s*(?:interval)?\s*[:=]?\s*(\d{3})\b/i);
  const fields: Field[] = [];
  fields.push(numField("hr", hr ? +hr.m[1] : null, hr?.line ?? null, "bpm", c));
  fields.push(numField("pr", pr ? +pr.m[1] : null, pr?.line ?? null, "ms", c));
  fields.push(numField("qrs", qrs ? +qrs.m[1] : null, qrs?.line ?? null, "ms", c));
  const qt = both ? +both.m[2] : qtOnly ? +qtOnly.m[1] : null;
  const qtc = both ? +both.m[3] : qtcOnly ? +qtcOnly.m[3] : null;
  fields.push(numField("qt", qt, both?.line ?? qtOnly?.line ?? null, "ms", c));
  fields.push(numField("qtc", qtc, both?.line ?? qtcOnly?.line ?? null, "ms", c));
  // the QTc formula only when printed: a letter after QTc, or the formula's name
  const letter = (both?.m[1] ?? qtcOnly?.m[1] ?? "").toLowerCase();
  const named = L.join("\n").match(/\b(bazett|fridericia|hodges|framingham)\b/i)?.[1];
  const formula = named ? named[0].toUpperCase() + named.slice(1).toLowerCase() : letter === "b" ? "Bazett" : letter === "f" ? "Fridericia" : letter === "h" ? "Hodges" : null;
  const fline = named ? (L.find((l) => new RegExp(named, "i").test(l)) ?? null) : letter ? (both?.line ?? qtcOnly?.line ?? null) : null;
  fields.push(field("qtc_formula", formula, fline, c));
  // the printed QTc must agree with the printed QT, heart rate and formula (catches a misread digit)
  const qf = fields.find((f) => f.key === "qtc")!;
  const hrv = fields.find((f) => f.key === "hr")!.num;
  const qtv = fields.find((f) => f.key === "qt")!.num;
  if (qf.status === "read" && qf.num !== null && hrv && qtv && (formula === "Bazett" || formula === "Fridericia")) {
    const rr = 60 / hrv;
    const calc = formula === "Bazett" ? qtv / Math.sqrt(rr) : qtv / Math.cbrt(rr);
    if (Math.abs(calc - qf.num) > 25) Object.assign(qf, { status: "uncertain", num: null, note: "inconsistent", confidence: Math.min(0.4, qf.confidence) });
  }
  const ax = fm(/\bp-?r-?t\s*axes\s*[:=]?\s*(-?\d+|\*)\s+(-?\d+)\s+(-?\d+|\*)/i, L) ?? null;
  const axq = ax ? null : (fm(/\baxis\b.*?\bqrs\s*[:=]?\s*(-?\d+)/i, L) ?? fm(/\b(?:qrs\s*axis|frontal\s*axis|axis)\s*[:=]?\s*(-?\d+)/i, L));
  const axisV = ax ? +ax.m[2] : axq ? +axq.m[1] : null;
  fields.push(numField("axis", axisV, ax?.line ?? axq?.line ?? null, "°", c));
  const rh = L.find((l) => RHYTHM_RE.test(l));
  fields.push(field("rhythm", rh ? rh.match(RHYTHM_RE)![0] : null, rh ?? null, c));
  const statements: string[] = [];
  for (const l of L) {
    if (!l || statements.includes(l)) continue;
    if (/\b\d{2,3}\s*(ms|bpm)\b/i.test(l) || /^(name|id|pid|age|sex|dob|date|time|ref|referred|requested|loc|room|order|technician|device|speed|filter)\b/i.test(l)) continue;
    if (STATEMENT_RE.test(l) && l.length <= 160) statements.push(l.replace(/^(impression|interpretation|conclusion|diagnosis)\s*[:-]+\s*/i, ""));
  }
  const pi = printedInterpretation(lines, c);
  fields.push(statements.length ? field("printed_interpretation", statements.join(" | "), statements[0], c) : pi);
  return { fields, statements };
}

// ------------------------------------------------------------------ sections (radiology, discharge, pathology, other)
export interface SectionSpec {
  key: string;
  re: RegExp;
}
export const RADIOLOGY_SECTIONS: SectionSpec[] = [
  { key: "clinical_history", re: /^(clinical (?:history|details|information|indication|data|notes)|history|indications?|reason for (?:study|exam(?:ination)?|referral)|clinical profile|c\/o)\b/i },
  { key: "technique", re: /^(technique|procedure|protocol|method|scan parameters|views?)\b/i },
  { key: "comparison", re: /^(comparison|compared with|prior (?:study|studies))\b/i },
  { key: "findings", re: /^(findings|observations?|description|report(?= *[:-]| *$))\b/i },
  { key: "impression", re: /^(impression|conclusions?|opinion|summary|diagnosis|final impression|ultrasound diagnosis)\b/i },
  { key: "recommendation", re: /^(recommendations?|advice|suggest(?:ion|ed)?|follow[- ]?up)\b/i },
];
export const DISCHARGE_SECTIONS: SectionSpec[] = [
  { key: "diagnoses", re: /^((?:final|provisional|primary|principal|secondary|discharge|working)\s+)?diagnos[ie]s(?:\s+(?:at|on)\s+discharge)?\b/i },
  { key: "procedures", re: /^(procedures?(?:\s+(?:done|performed))?|operations?(?:\s+(?:done|performed))?|surgery(?:\s+(?:done|performed))?|operative procedures?|interventions?)\b/i },
  { key: "discharge_medications", re: /^((?:medications?|medicines|treatment|drugs|rx)\s+(?:at|on)\s+discharge|discharge\s+(?:medications?|medicines|treatment|rx|prescription)|advice\s+on\s+discharge|treatment advised)\b/i },
  { key: "follow_up", re: /^(follow[- ]?up|review(?:\s+(?:after|on))?|next visit)\b/i },
  { key: "hospital_course", re: /^(course in (?:the )?hospital|hospital course|clinical course|course during (?:hospital )?stay|treatment given)\b/i },
  { key: "condition_at_discharge", re: /^(condition (?:at|on) discharge|general condition at discharge)\b/i },
  { key: "chief_complaints", re: /^(chief complaints?|presenting complaints?|complaints?|presenting illness|history of present(?:ing)? illness)\b/i },
  { key: "investigations", re: /^(investigations?|lab(?:oratory)? results?|key investigations?)\b/i },
];
export const PATHOLOGY_SECTIONS: SectionSpec[] = [
  { key: "specimen", re: /^(specimen(?:\s+received|\s+type)?|nature of specimen|sample(?:\s+type)?|site(?:\s+of\s+biopsy)?)\b/i },
  { key: "clinical_history", re: /^(clinical (?:history|details|information|diagnosis)|history)\b/i },
  { key: "gross", re: /^(gross(?:\s+(?:description|examination|findings))?|macroscop(?:y|ic(?:\s+description)?))\b/i },
  { key: "microscopy", re: /^(micro(?:scopic(?:\s+(?:description|examination|findings))?|scopy))\b/i },
  { key: "ihc", re: /^(immunohistochemistry|ihc)\b/i },
  { key: "pathology_diagnosis", re: /^((?:final\s+)?diagnosis|impression|opinion|conclusion|histopathological diagnosis)\b/i },
];
const SIGN_RE = /^(synthetic test document|dr\.?\s|signature|consultant (?:radiologist|pathologist)|radiologist|pathologist|electronically signed|reported by|verified by|this report|end of report|\*{2,}\s*end|page \d+ of \d+|mbbs|md\b|dnb\b)/i;

export function sections(lines: string[], specs: SectionSpec[], c: Ctx): { sections: Section[]; rest: string[] } {
  const out: Section[] = [];
  const rest: string[] = [];
  let cur: { key: string; heading: string; parts: string[]; unsure: boolean } | null = null;
  const close = () => {
    if (cur && (cur.parts.join(" ").trim() || out.every((s) => s.key !== cur!.key))) {
      const text = cur.parts.join("\n").trim();
      if (text) out.push({ key: cur.key, heading: cur.heading, text, confidence: round(cur.unsure ? Math.min(0.4, c.base) : c.base, 2) });
    }
    cur = null;
  };
  for (const raw of lines) {
    const l = flat(raw);
    if (!l) continue;
    const spec = specs.find((s) => s.re.test(l));
    const m = spec ? l.match(spec.re)! : null;
    // a heading: the words alone, or followed by ":" or "-", or in capitals
    const after = m ? l.slice(m[0].length) : "";
    const isHeading = !!m && (/^\s*[:-]+/.test(after) || after.trim() === "");
    if (spec && isHeading) {
      close();
      cur = { key: spec.key, heading: m![0].trim(), parts: [after.replace(/^\s*[:-]+\s*/, "")].filter((x) => x.trim()), unsure: isUnsure(raw, c.unsure) };
      continue;
    }
    if (SIGN_RE.test(l)) {
      close();
      rest.push(l);
      continue;
    }
    if (cur) {
      cur.parts.push(l);
      cur.unsure ||= isUnsure(raw, c.unsure);
    } else rest.push(l);
  }
  close();
  // the same heading twice (for example two findings blocks): joined in order
  const merged: Section[] = [];
  for (const s of out) {
    const prev = merged.find((x) => x.key === s.key);
    if (prev) prev.text += "\n" + s.text;
    else merged.push({ ...s });
  }
  return { sections: merged, rest };
}

/** Any document: headings (a short line ending in ":" or in capitals) and the text under them. */
export function genericSections(lines: string[], c: Ctx): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const raw of lines) {
    const l = flat(raw);
    if (!l) continue;
    const h = l.match(/^([A-Za-z][A-Za-z /&()]{2,40}?)\s*:\s*(.*)$/);
    const caps = l.length <= 40 && /[A-Z]{3}/.test(l) && l === l.toUpperCase() && !/\d{3}/.test(l);
    if (h || caps) {
      if (cur) out.push(cur);
      cur = { key: "section", heading: h ? h[1] : l, text: h ? h[2] : "", confidence: c.base };
    } else if (cur) cur.text = (cur.text ? cur.text + "\n" : "") + l;
    else cur = { key: "section", heading: "", text: l, confidence: c.base };
  }
  if (cur) out.push(cur);
  return out.filter((s) => s.text.trim() || s.heading.trim()).map((s) => ({ ...s, text: s.text.trim(), confidence: round(s.confidence, 2) }));
}

export function modalityOf(lines: string[]): { modality: string | null; title: string | null } {
  const head = lines.slice(0, 15).map(flat);
  const tests: [string, RegExp][] = [
    ["MRI", /\bmri\b|magnetic resonance|\bmr (?:brain|spine|angiograph)/i],
    ["CT", /\bhrct\b|\bcect\b|\bncct\b|\bct\b|computed tomography/i],
    ["Ultrasound", /ultraso|sonograph|\busg\b|doppler|echotexture/i],
    ["Mammography", /mammogra/i],
    ["X-ray", /x-?ray|radiograph|\bcxr\b|\bskiagram/i],
  ];
  for (const l of head) for (const [mod, re] of tests) if (re.test(l) && !/^(name|patient|age|ref|referred|date|uhid|id)\b/i.test(l)) return { modality: mod, title: l };
  const all = lines.map(flat).join("\n");
  for (const [mod, re] of tests) if (re.test(all)) return { modality: mod, title: null };
  return { modality: null, title: null };
}

// ------------------------------------------------------------------ prescriptions and medicine packs
const FORM_RE = /^(?:\d+[.)]\s*)?(tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|oint(?:ment)?|cream|gel|drops?|eye drops?|ear drops?|inhaler|rotacaps?|respules?|sachets?|lotion|spray|powder|solution|soln)\.?\s+(.+)$/i;
const STRENGTH_RE = /(\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|gm|ml|iu|units?|%)(?:\s?\/\s?\d+(?:\.\d+)?\s?(?:mg|ml|g))?(?:\s?\+\s?\d+(?:\.\d+)?\s?(?:mg|mcg|g))*)/i;
const FREQ_RE = /(\b[01½]\s*-\s*[01½]\s*-\s*[01½](?:\s*-\s*[01½])?\b|\b(?:od|bd|bid|tds|tid|qid|hs|sos|stat|qhs|prn|q\d{1,2}h)\b|\b(?:once|twice|thrice|three times|four times)\s+(?:a\s+)?(?:day|daily)\b|\bevery\s+\d+\s*(?:hours?|hrs?)\b|\bat (?:bed ?time|night)\b|\bin the morning\b|\bdaily\b)/i;
const DUR_RE = /(\b(?:x|for)\s*\d+\s*(?:days?|weeks?|months?|d|wks?)\b|\b\d+\s*(?:days?|weeks?|months?)\b)/i;
const INSTR_RE = /(\b(?:before|after|with)\s+(?:food|meals?|breakfast|dinner|lunch|bed ?time)\b|\bempty stomach\b|\bby mouth\b)/i;
const FORM_WORD_RE = /\b(tablets?|capsules?|syrup|suspension|injection|inhaler|cream|ointment|drops|solution)\b/i;

function rxItem(line: string, c: Ctx, hand: boolean): RxItem | null {
  const l = flat(line);
  let form: string | null = null;
  let body = l.replace(/^\d+[.)]\s*/, "");
  const fm = l.match(FORM_RE);
  if (fm) {
    form = fm[1];
    body = fm[2];
  } else {
    // US style: "Amoxicillin 500 mg capsule" (a strength and a form word on the line)
    const fw = l.match(FORM_WORD_RE);
    if (!(STRENGTH_RE.test(l) && fw) || /^(sig|disp|dispense|refills?|qty|quantity)\b/i.test(body)) return null;
    form = fw[1];
  }
  const st = body.match(STRENGTH_RE);
  const fq = body.match(FREQ_RE);
  const du = body.match(DUR_RE);
  const ins = body.match(INSTR_RE);
  const cut = [st?.index, fq?.index, du?.index, ins?.index].filter((x): x is number => typeof x === "number");
  let name = (cut.length ? body.slice(0, Math.min(...cut)) : body).replace(FORM_WORD_RE, "").replace(/[\s,;:-]+$/, "").trim();
  if (!name || !/[a-z]{3}/i.test(name)) name = "";
  const unsure = hand || isUnsure(line, c.unsure);
  // a dose pattern with a digit other than 0 or 1 (1-0-9 is a misread 1-0-0), or a number with an unknown unit (20 mM),
  // is not read for sure: the whole line waits for the person to check it against the paper
  const triple = body.match(/\b(\d)\s*-\s*(\d)\s*-\s*(\d)(?:\s*-\s*(\d))?\b/);
  const badTriple = !!triple && /[2-9]/.test(triple.slice(1).filter(Boolean).join(""));
  const badUnit = !st && /\b\d+(?:\.\d+)?\s?(?![x]\b)[a-z\u2122]{1,3}\b/i.test(body.replace(DUR_RE, ""));
  const status: FieldStatus = unsure || !name || badTriple || badUnit ? "uncertain" : "read";
  return {
    line: l,
    name: name || null,
    strength: st ? st[1] : null,
    form,
    frequency: fq ? fq[1] : null,
    duration: du ? du[1] : null,
    instructions: ins ? ins[1] : null,
    status,
    confidence: round(status === "read" ? c.base : Math.min(0.4, c.base), 2),
  };
}

export function extractRx(lines: string[], c: Ctx, hand: boolean): RxItem[] {
  const out: RxItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const it = rxItem(lines[i], c, hand);
    if (!it) continue;
    // the next line may carry the instructions as written ("Sig: take 1 capsule three times daily for 7 days", "1-0-1 x 5 days")
    const next = flat(lines[i + 1] ?? "");
    const sig = next.match(/^(?:sig|directions?|instructions?)\s*[:.-]?\s*(.+)$/i);
    const bare = !FORM_RE.test(next) && !FORM_WORD_RE.test(next) && (FREQ_RE.test(next) || DUR_RE.test(next)) && next.length < 80;
    if (sig || bare) {
      const t = sig ? sig[1] : next;
      it.frequency ??= t.match(FREQ_RE)?.[1] ?? null;
      it.duration ??= t.match(DUR_RE)?.[1] ?? null;
      it.instructions ??= t.match(INSTR_RE)?.[1] ?? null;
      if (sig) it.instructions = sig[1];
      it.line += " / " + next;
      i++;
    }
    out.push(it);
  }
  return out;
}

export function extractPackage(lines: string[], c: Ctx): Field[] {
  const L = lines.map(flat);
  const pick = (key: string, re: RegExp, grp = 1, opts: { status?: FieldStatus } = {}) => {
    const f = firstMatch(L, re);
    return field(key, f ? f.m[grp].trim() : null, f?.line ?? null, c, opts);
  };
  const compIdx = L.findIndex((l) => /each\s+(?:film[- ]coated\s+|uncoated\s+|enteric[- ]coated\s+)?(?:tablet|capsule|ml|5 ?ml|gram|g)\s+contains/i.test(l));
  let comp: string | null = null;
  let compLine: string | null = null;
  if (compIdx >= 0) {
    const parts = [L[compIdx].replace(/^.*?contains\s*:?\s*/i, "")];
    for (let j = compIdx + 1; j < Math.min(L.length, compIdx + 4); j++) if (/\b(i\.?p\.?|b\.?p\.?|u\.?s\.?p\.?)\b|\d+\s?(mg|mcg|g|iu)\b/i.test(L[j]) && !/batch|mfg|exp|m\.?r\.?p/i.test(L[j])) parts.push(L[j]);
    comp = parts.filter((x) => x.trim()).join("; ") || null;
    compLine = L[compIdx];
  }
  // the brand is the most prominent line, which a text read cannot tell for sure: always for the person to confirm
  const nameLine = L.slice(0, Math.max(1, compIdx >= 0 ? compIdx : 6)).find((l) => /^[A-Za-z][A-Za-z0-9 -]{2,40}$/.test(l) && !/(rx only|schedule|manufactured|marketed|store|keep|warning|batch|mfg|exp|m\.?r\.?p|tablets? ip|each)/i.test(l)) ?? null;
  return [
    field("brand", nameLine, nameLine, c, { status: "uncertain", note: "confirm_name" }),
    field("composition", comp, compLine, c),
    pick("batch", /\bbatch\.?\s*(?:no\.?|number)?\s*[:.]?\s*([A-Z0-9][A-Z0-9\-/]{2,})/i),
    pick("mfg_date", /\bmfg\.?\s*(?:date|dt)?\.?\s*[:.]?\s*([A-Z]{3}\.?[\s\-/]?\d{2,4}|\d{1,2}[/\-.]\d{2,4})/i),
    pick("exp_date", /\bexp(?:iry)?\.?\s*(?:date|dt)?\.?\s*[:.]?\s*([A-Z]{3}\.?[\s\-/]?\d{2,4}|\d{1,2}[/\-.]\d{2,4})/i),
    pick("mrp", /\bm\.?r\.?p\.?[^0-9\n]{0,25}?([\d,]+(?:\.\d{1,2})?)/i),
    pick("manufacturer", /\b(?:manufactured|mfd\.?|marketed|mkt\.?)\s+by\s*[:.]?\s*(.+)$/i),
  ];
}

// ------------------------------------------------------------------ discharge and pathology fields
export function dates(lines: string[], c: Ctx): Field[] {
  const L = lines.map(flat);
  const d = (key: string, re: RegExp) => {
    const f = firstMatch(L, re);
    return field(key, f ? f.m[1] : null, f?.line ?? null, c);
  };
  const DATE = "(\\d{1,2}[/\\-.]\\d{1,2}[/\\-.]\\d{2,4}|\\d{1,2}[\\s\\-][A-Za-z]{3,9}[\\s\\-,]+\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2})";
  return [d("admission_date", new RegExp(`\\b(?:date of admission|admission date|admitted on|doa)\\s*[:.\\-]?\\s*${DATE}`, "i")), d("discharge_date", new RegExp(`\\b(?:date of discharge|discharge date|discharged on|dod)\\s*[:.\\-]?\\s*${DATE}`, "i"))];
}

export function gradeStage(lines: string[], c: Ctx): Field {
  const hits = lines.map(flat).filter((l) => /\b(grade|stage|gleason|nottingham|isup|figo|who grade|p?t[0-4][a-c]?\s*n[0-3x]|margins?\b)/i.test(l) && l.length < 200);
  return field("grade_stage", hits.length ? hits.join(" | ") : null, hits[0] ?? null, c);
}
