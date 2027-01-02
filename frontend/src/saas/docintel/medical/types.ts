// WS6 medical document intelligence: the shapes shared by the classifier, the extractors and the explanation layers.
// Pure data, no I/O. The same shapes are produced by the server port (backend/medbridge/medical/docintel).

export type DocType = "lab" | "spirometry" | "ecg" | "radiology" | "discharge_summary" | "pathology" | "prescription" | "medicine_package" | "other_medical";
export const DOC_TYPES: DocType[] = ["lab", "spirometry", "ecg", "radiology", "discharge_summary", "pathology", "prescription", "medicine_package", "other_medical"];

/** read: taken from a clear printed label; uncertain: shown for checking, never used for interpretation; missing: not printed. */
export type FieldStatus = "read" | "uncertain" | "missing";

export interface Field {
  key: string;
  /** the value as printed (text), or null when nothing could be read */
  value: string | null;
  /** the number, when the value is a number that was read for sure */
  num: number | null;
  unit: string | null;
  status: FieldStatus;
  confidence: number;
  /** the line it was read from, as printed */
  line: string | null;
  note?: string;
}

export type SpiroParam = "fvc" | "fev1" | "fev1_fvc" | "pef" | "fef2575" | "fev6";
export type SpiroCol = "pre" | "post" | "pred" | "lln" | "uln" | "pctPred" | "pctPredPost" | "z" | "zPost" | "pctChg";
export interface SpiroRow {
  param: SpiroParam;
  label: string;
  unit: string | null;
  values: Partial<Record<SpiroCol, number>>;
  /** each read cell as printed ("2.0" stays "2.0", "<0.70" keeps its operator); a cell with an operator has no number in values */
  printed?: Partial<Record<SpiroCol, string>>;
  status: FieldStatus;
  confidence: number;
  line: string;
  note?: string;
}

export interface Section {
  key: string;
  heading: string;
  text: string;
  confidence: number;
}

/** WS6 part 2: a section read with a confidence under this (a photo line the OCR was unsure of, or a poor photo) is
 * shown as printed with "Check on paper" and is not used for any explanation. */
export const SECTION_SURE_FROM = 0.5;
export const sectionSure = (s: Section): boolean => s.confidence >= SECTION_SURE_FROM;

export interface RxItem {
  line: string;
  name: string | null;
  strength: string | null;
  form: string | null;
  frequency: string | null;
  duration: string | null;
  instructions: string | null;
  status: FieldStatus;
  confidence: number;
}

export interface RedFlags {
  matched: string[];
  lines: string[];
}

export interface ReadOptions {
  /** how the text was obtained: a PDF text layer is cleaner than OCR */
  source?: "pdf-text" | "ocr" | "server";
  /** the OCR engine's own page confidence (0 to 100) */
  ocrConfidence?: number | null;
  /** lines the reader was unsure of (normalised text); their values are never used */
  uncertainLines?: string[];
  /** the person said the page is handwritten, or the file is in the handwritten folder */
  handwritten?: boolean;
}

export interface MedDoc {
  engine: "ws6.docintel.v1";
  type: DocType;
  typeConfidence: number;
  alternatives: { type: DocType; score: number }[];
  modality: string | null;
  title: string | null;
  fields: Field[];
  spirometry: SpiroRow[];
  sections: Section[];
  items: RxItem[];
  redFlags: RedFlags;
  handwritten: boolean;
  /** lines kept as printed for an "other medical document" and for anything not placed in a section */
  textLines: string[];
  /** WS6 part 2: read from a picture whose OCR page confidence is under POOR_PHOTO_BELOW, or whose type is unsure
   * (typeConfidence under 0.6 or "other"): the card shows the poor-photo or unsure-type safety line (device only) */
  quality?: { poorPhoto: boolean; typeUnsure: boolean; fromPicture: boolean };
  /** WS6 part 2: a picture with no lab row read whose type is a lab report or unsure, but whose text has lab-like
   * words (units, reference ranges, test names matched tolerantly): it may be a lab report. critical is the line a
   * possible critical value raises (always "check_today": the value may be misread), null when none was found; the
   * card then shows the possible-lab safety line. Never silent (device only). */
  possibleLab?: { critical: "emergency" | "doctor_today" | "check_today" | null; tokens: number };
}

export type Lang = "en" | "te" | "hi";
export type Tri = { en: string; te: string; hi: string };

/** The clinical approval areas (CA-1); the interpretive layer of an area is shown only when it is approved for the account. */
export type Area = "SPIROMETRY" | "ECG" | "RADIOLOGY" | "NARRATIVE" | "MEDICINES" | "REPORTS";
export function areaOf(t: DocType): Area | null {
  if (t === "spirometry") return "SPIROMETRY";
  if (t === "ecg") return "ECG";
  if (t === "radiology") return "RADIOLOGY";
  if (t === "discharge_summary" || t === "pathology") return "NARRATIVE";
  if (t === "prescription" || t === "medicine_package") return "MEDICINES";
  if (t === "lab") return "REPORTS";
  return null;
}
