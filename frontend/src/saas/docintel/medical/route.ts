// WS6: where an uploaded file goes after it has been read on the device. A blood or urine test with rows goes to the
// existing lab review (unchanged). Any other medical document (spirometry, ECG, scan report, discharge summary,
// pathology, prescription, medicine pack) gets its structured result card, and a file with no lab rows is never left
// with a bare "could not be read" message when it has readable text: it is shown as "other medical document".
// WS6 part 2 (2027-01-02): a picture is never silent. A picture with almost no readable text gets the card with the
// poor-photo safety line; a picture with no lab row whose type is a lab report or unsure, but with lab-like words,
// may be a lab report: its lines are checked for a critical value (the line then says to check the paper today) and
// otherwise it shows the possible-lab safety line.
import { catalog, matchTest } from "../../../demo/parse";
import { criticalLevel, tolerantLine } from "../../../app/lib/ocrChecks";
import { ctxOf, genericSections } from "./extract";
import { qualityOf, readMedicalDocument } from "./index";
import { redFlagsFor } from "./redflags";
import { normLines } from "./text";
import type { MedDoc, ReadOptions } from "./types";

export type UploadRoute = { kind: "lab" } | { kind: "doc"; doc: MedDoc; alsoLab: boolean } | { kind: "nothing" };

// units printed on lab reports (not "%" or "ms", which spirometry and ECG print too)
const LAB_UNIT = /(?:^|[\s(])(mg\s?\/\s?d[li]|g\s?\/\s?d[li]|mmol\s?\/\s?l|meq\s?\/\s?l|[mµu]?iu\s?\/\s?m?l|u\s?\/\s?l|ng\s?\/\s?m[li]|pg\s?\/\s?m[li]|ng\s?\/\s?d[li]|[µu]g\s?\/\s?d[li]|mcg\s?\/\s?d[li]|[µu]mol\s?\/\s?l|cells?\s?\/\s?cumm|\/\s?cumm|lakhs?\s?\/\s?cumm|thou\s?\/\s?[µu]l|x\s?10\^?[369]\s?\/\s?[µu]?l|mill\s?\/\s?cumm|mm\s?\/\s?hr|fl)(?=$|[\s),.;:])/i;
const RANGE = /\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?/;

function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

let ONE_WORD: [string, string][] | null = null;
/** The catalogue test a word names, allowing the OCR one wrong letter (two in words of eight letters or more). */
function fuzzyTest(word: string): string | null {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length < 5) return null;
  ONE_WORD ??= Object.values(catalog()).flatMap((t) => [t.name, ...t.aliases].map((a) => a.toLowerCase()).filter((a) => /^[a-z]{5,}$/.test(a)).map((a): [string, string] => [a, t.id]));
  const max = w.length >= 8 ? 2 : 1;
  for (const [a, id] of ONE_WORD) if (Math.abs(a.length - w.length) <= max && lev(w, a) <= max) return id;
  return null;
}

/** The lab-like words in a picture's text and, for each line that names a test, its first number after the name. */
export function labEvidence(lines: string[]): { tokens: number; rows: { testId: string; valueText: string; value: number; unit: string }[] } {
  let units = 0;
  let ranges = 0;
  let names = 0;
  const rows: { testId: string; valueText: string; value: number; unit: string }[] = [];
  for (const raw of lines) {
    const l = raw.replace(/\s+/g, " ").trim();
    if (!l) continue;
    const um = LAB_UNIT.exec(l);
    if (um) units++;
    if (RANGE.test(l)) ranges++;
    const tl = tolerantLine(l);
    const line = tl?.line ?? l;
    const m = /^(.*?[A-Za-z)])\s*:?\s+((?:<=|>=|<|>)?\s?\d[\d.]*)/.exec(line);
    let id = m ? (matchTest(m[1])?.id ?? null) : null;
    if (!id) for (const w of (m ? m[1] : line).split(/\s+/)) if ((id = fuzzyTest(w))) break;
    if (!id) continue;
    names++;
    if (!m) continue;
    const valueText = m[2].replace(/\s+/g, "");
    const value = parseFloat(valueText.replace(/^[<>=]+/, ""));
    if (Number.isFinite(value)) rows.push({ testId: id, valueText, value, unit: um ? um[1] : "" });
  }
  // one kind of evidence alone (a stray "U/L" or a range) is not enough: a test name with a unit or range, or units
  // and ranges on two lines or more
  const tokens = units + ranges + names;
  const lab = (names > 0 && units + ranges > 0) || (units >= 2 && ranges >= 1) || names >= 2;
  return { tokens: lab ? tokens : 0, rows };
}

function possibleLab(lines: string[]): MedDoc["possibleLab"] | undefined {
  const ev = labEvidence(lines);
  if (!ev.tokens) return undefined;
  // every value here may be misread (no lab row could be read from this picture): a critical one says check today
  return { critical: criticalLevel(ev.rows.map((r) => ({ ...r, needsCheck: "possible_lab" }))), tokens: ev.tokens };
}

export function routeUpload(text: string | undefined, labRows: number, opts: ReadOptions = {}): UploadRoute {
  const t = (text ?? "").trim();
  if (t.replace(/\s/g, "").length < 20) {
    if (labRows) return { kind: "lab" };
    if (opts.source !== "ocr") return { kind: "nothing" };
    // a picture with almost nothing readable: the card with the poor-photo safety line and a retake tip
    const lines = normLines(t).filter(Boolean);
    const doc = readMedicalDocument(t || "-", opts);
    return { kind: "doc", doc: { ...doc, type: "other_medical", sections: [], fields: [], textLines: lines, quality: { ...qualityOf("other_medical", 0, opts), poorPhoto: true } }, alsoLab: false };
  }
  const doc = readMedicalDocument(t, opts);
  if (labRows > 0) {
    // a lab report, or a document the classifier is unsure of, keeps the lab review it has today
    if (doc.type === "lab" || doc.type === "other_medical" || doc.typeConfidence < 0.5) return { kind: "lab" };
    return { kind: "doc", doc, alsoLab: true };
  }
  const lines = normLines(t).filter(Boolean);
  const maybeLab = opts.source === "ocr" && (doc.type === "lab" || !!doc.quality?.typeUnsure) ? possibleLab(lines) : undefined;
  if (doc.type === "lab") {
    // looks like a lab report but no test row could be read (for example a poor photo): its text, as printed
    // shown as "other": its red flags are checked against every type's phrases, as any other document of unknown type
    return { kind: "doc", doc: { ...doc, type: "other_medical", redFlags: redFlagsFor("other_medical", lines), quality: qualityOf("other_medical", doc.typeConfidence, opts), sections: genericSections(lines, ctxOf(opts.source, opts.ocrConfidence, opts.uncertainLines)), textLines: lines, ...(maybeLab ? { possibleLab: maybeLab } : {}) }, alsoLab: false };
  }
  return { kind: "doc", doc: maybeLab ? { ...doc, possibleLab: maybeLab } : doc, alsoLab: false };
}
