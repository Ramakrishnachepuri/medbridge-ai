// Report extraction pipeline, all in the browser:
//   PDF with text  -> pdf.js text layer -> line parser
//   scanned PDF    -> pdf.js renders pages -> tesseract.js OCR -> line parser
//   photo/screenshot -> tesseract.js OCR (lazy loaded, engine served from this site) -> line parser
// Every value goes to a review step before it is saved. Values the OCR was unsure about are marked
// unreadable and shown empty for the user to type, never guessed.
import { cleanUnit, matchTest, normaliseText, pageSex, parseLine, parseText, type Sex } from "../../demo/parse";
import type { LabResult } from "../data/model";
import { newId } from "../data/model";
import { isValidIsoDate } from "../data/validate";
import { flagFor } from "./labs";

export type DraftRow = Omit<LabResult, "profileId" | "reportId"> & { needsCheck: string | null; ocrConfidence: number | null; line: string };
export type Draft = {
  source: "pdf" | "image" | "manual";
  fileName: string;
  patientName: string;
  date: string;
  /** The date as printed, when it could not be turned into a date for sure. */
  dateRaw: string;
  dateUncertain: boolean;
  lab: string;
  rows: DraftRow[];
  ocrConfidence: number | null;
  method: "pdf-text" | "pdf-ocr" | "ocr" | "manual";
  /** 1.4: set when a photographed PDF had more pages than are read on the device, so the screen says so. */
  pagesNotRead?: PagesNotRead;
};

/** 1.4: photographed PDF pages read on the device, one at a time (a safe limit for phones); never a silent stop. */
export const MAX_OCR_PAGES = 12;
export type PagesNotRead = { read: number; total: number };
/** The pages left unread when a file has more than `max` pages, or null when every page is read. */
export function pagesNotRead(total: number, max = MAX_OCR_PAGES): PagesNotRead | null {
  return total > max ? { read: max, total } : null;
}

export class ExtractError extends Error {
  constructor(public code: "empty" | "too_big" | "unsupported" | "pdf_damaged" | "pdf_too_many_pages" | "no_values" | "ocr_failed" | "image_damaged", message?: string) {
    super(message ?? code);
  }
}

export const MAX_MB = 10;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Turns a printed date into YYYY-MM-DD. Numeric dates are read day first (Indian and UK style). */
export function normaliseDate(raw: string | null): { iso: string; uncertain: boolean } {
  if (!raw) return { iso: "", uncertain: true };
  const s = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return isValidIsoDate(s) ? { iso: s, uncertain: false } : { iso: "", uncertain: true };
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) {
    const d = +m[1], mo = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    // 03/04/2026 could be 3 April or 4 March: ask the user to confirm
    return isValidIsoDate(iso) ? { iso, uncertain: d <= 12 && mo <= 12 && d !== mo } : { iso: "", uncertain: true };
  }
  m = /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    const iso = `${m[3]}-${String(mo).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`;
    return mo > 0 && isValidIsoDate(iso) ? { iso, uncertain: false } : { iso: "", uncertain: true };
  }
  return { iso: "", uncertain: true };
}

function rowFrom(v: NonNullable<ReturnType<typeof parseLine>>, conf: number | null, lowConf: boolean): DraftRow {
  const base = {
    id: newId(),
    testId: v.test_id,
    name: v.name,
    value: lowConf ? null : v.value,
    valueText: v.value_text,
    comparator: v.comparator,
    unit: v.unit,
    refLow: v.ref?.low ?? null,
    refHigh: v.ref?.high ?? null,
    refText: v.ref?.text ?? null,
    unreadable: lowConf,
    flag: "unknown" as const,
    needsCheck: null as string | null,
    ocrConfidence: conf,
    line: v.line,
  };
  return { ...base, flag: flagFor(base) };
}

/** Lines that name a known test but have no number we could read become "unreadable" rows. */
function unreadableRow(line: string): DraftRow | null {
  const clean = line.replace(/\s+/g, " ").trim();
  if (clean.length < 3 || /\d/.test(clean.replace(/\b(a1c|b12|hba1c|t3|t4|ldl|hdl)\b/gi, ""))) return null;
  const words = clean.split(" ");
  for (let n = Math.min(4, words.length); n >= 1; n--) {
    const t = matchTest(words.slice(0, n).join(" "));
    if (t && words.length - n <= 4) return { id: newId(), testId: t.id, name: t.name, value: null, valueText: "", comparator: null, unit: "", refLow: null, refHigh: null, refText: null, unreadable: true, flag: "unknown", needsCheck: null, ocrConfidence: null, line: clean };
  }
  return null;
}

/** Plausibility check from the lab catalog, kept as a "please check" note, never a correction. */
export function plausibility(rows: DraftRow[], catalog: Record<string, { plausible: [number, number]; units: string[] }>): DraftRow[] {
  return rows.map((r) => {
    if (r.value === null || !r.testId) return r;
    const t = catalog[r.testId];
    if (!t) return r;
    const primary = t.units[0] ? cleanUnit(t.units[0]).toLowerCase() === cleanUnit(r.unit).toLowerCase() || !r.unit : false;
    if (primary && (r.value < t.plausible[0] || r.value > t.plausible[1])) return { ...r, needsCheck: "check_implausible" };
    return r;
  });
}

// WS3 (owner decision D1, 2026-12-31: limited app/ edit, UAT triage RC3 and the per-sex finding):
// * sex: each page is read with the patient's sex printed on that page (pageSex, as parseText and the server reader
//   do); when a page prints none, the sex of the person the report is added for (their profile), when known. A range
//   printed per sex then gets the right pair instead of Unknown; with neither, it stays as before (a status only when
//   both sexes agree, never Normal by guess).
// * a test name printed on its own line above its result (a panel heading such as "Hemoglobin A1c") no longer leaves
//   an empty "could not read" row next to the real one: such a heading row is kept only when no line of the report
//   gave that test a row.
export function draftFromText(text: string, opts: { source: Draft["source"]; fileName: string; method: Draft["method"]; pages?: string[]; lineConfidence?: Map<string, number> | null; ocrConfidence?: number | null; sex?: Sex | null }): Draft {
  const { meta } = parseText(text, opts.pages);
  const rows: DraftRow[] = [];
  const headings = new Set<string>();
  const pageTexts = opts.pages?.length ? opts.pages.map(normaliseText) : [normaliseText(text)];
  pageTexts.forEach((page, i) => {
    const sex = pageSex(page) ?? opts.sex ?? null;
    for (const ln of page.split("\n")) {
      const v = parseLine(ln, i + 1, sex);
      if (v) {
        const conf = opts.lineConfidence?.get(ln.replace(/\s+/g, " ").trim()) ?? null;
        rows.push(rowFrom(v, conf, conf !== null && conf < 60));
      } else {
        const u = unreadableRow(ln);
        if (u && !rows.some((r) => r.testId === u.testId)) {
          rows.push(u);
          headings.add(u.id);
        }
      }
    }
  });
  const read = new Set(rows.filter((r) => !headings.has(r.id)).map((r) => r.testId));
  for (let j = rows.length - 1; j >= 0; j--) if (headings.has(rows[j].id) && read.has(rows[j].testId)) rows.splice(j, 1);
  const d = normaliseDate(meta.report_date);
  return { source: opts.source, fileName: opts.fileName, patientName: meta.patient ?? "", date: d.iso, dateRaw: meta.report_date ?? "", dateUncertain: d.uncertain, lab: meta.lab ?? "", rows, ocrConfidence: opts.ocrConfidence ?? null, method: opts.method };
}

export function emptyRow(): DraftRow {
  return { id: newId(), testId: null, name: "", value: null, valueText: "", comparator: null, unit: "", refLow: null, refHigh: null, refText: null, unreadable: false, flag: "unknown", needsCheck: null, ocrConfidence: null, line: "" };
}

export function manualDraft(): Draft {
  return { source: "manual", fileName: "", patientName: "", date: "", dateRaw: "", dateUncertain: false, lab: "", rows: [emptyRow()], ocrConfidence: null, method: "manual" };
}

export type Sniffed = "pdf" | "png" | "jpeg" | "webp" | "unknown";
export function sniff(head: Uint8Array): Sniffed {
  const s = String.fromCharCode(...head.slice(0, 5));
  if (s === "%PDF-") return "pdf";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (String.fromCharCode(...head.slice(0, 4)) === "RIFF" && String.fromCharCode(...head.slice(8, 12)) === "WEBP") return "webp";
  return "unknown";
}

export type Progress = (stage: "reading" | "loading_ocr" | "ocr", pct?: number) => void;

let ocrWorker: Promise<import("tesseract.js").Worker> | null = null;
async function getOcr(onProgress?: Progress) {
  onProgress?.("loading_ocr");
  ocrWorker ??= withTimeout(OCR_START_MS, (async () => {
    const T = await import("tesseract.js");
    const baseUrl = `${import.meta.env.BASE_URL}ocr`;
    // tesseract.js only rejects createWorker when its worker script fails; when the language data or
    // the WebAssembly core fails to load it reports the error to errorHandler and createWorker never
    // settles. So a failure before the engine is ready ends the start here, instead of after OCR_START_MS.
    let ready = false;
    let failInit: (e: unknown) => void = () => undefined;
    const initFailed = new Promise<never>((_, reject) => (failInit = reject));
    const started = T.createWorker("eng", 1, {
      workerPath: `${baseUrl}/worker.min.js`,
      corePath: baseUrl,
      langPath: baseUrl,
      gzip: true,
      cacheMethod: "none",
      logger: (m) => {
        if (m.status === "recognizing text") currentProgress?.("ocr", Math.round(m.progress * 100));
      },
      errorHandler: (e: unknown) => {
        if (!ready) failInit(new ExtractError("ocr_failed", `OCR engine did not start: ${String(e)}`));
      },
    });
    const w = await Promise.race([started, initFailed]);
    ready = true;
    return w;
  })());
  ocrWorker.catch(() => (ocrWorker = null));
  return ocrWorker;
}
let currentProgress: Progress | undefined;
/** The engine is about 6 MB; on a slow phone connection allow it a while, then give up clearly. */
export const OCR_START_MS = 90_000;
const OCR_RUN_MS = 120_000;
function withTimeout<T>(ms: number, p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new ExtractError("ocr_failed", "timeout")), ms);
    p.then((v) => (clearTimeout(id), resolve(v)), (e) => (clearTimeout(id), reject(e)));
  });
}

/** Starts the self-hosted OCR engine (or reuses it). Rejects when it cannot load. */
export async function loadOcr(onProgress?: Progress): Promise<import("tesseract.js").Worker> {
  return getOcr(onProgress);
}

/** One OCR pass on an already loaded engine, with progress. Returns tesseract's page result. */
export async function recognizeRaw(w: import("tesseract.js").Worker, image: Blob | HTMLCanvasElement, onProgress?: Progress): Promise<import("tesseract.js").Page> {
  currentProgress = onProgress;
  onProgress?.("ocr", 0);
  try {
    const { data } = await withTimeout(OCR_RUN_MS, w.recognize(image as Blob, {}, { text: true, blocks: true }));
    return data;
  } finally {
    currentProgress = undefined;
  }
}

/** OCR of one image; returns text plus each line's lowest number-word confidence. */
export async function ocrImage(image: Blob | HTMLCanvasElement, onProgress?: Progress): Promise<{ text: string; confidence: number; lineConfidence: Map<string, number> }> {
  const w = await getOcr(onProgress);
  currentProgress = onProgress;
  onProgress?.("ocr", 0);
  try {
    const { data } = await withTimeout(OCR_RUN_MS, w.recognize(image as Blob, {}, { text: true, blocks: true }));
    const lineConfidence = new Map<string, number>();
    for (const b of data.blocks ?? [])
      for (const p of b.paragraphs)
        for (const l of p.lines) {
          const nums = l.words.filter((x) => /\d/.test(x.text));
          const key = normaliseText(l.text).replace(/\s+/g, " ").trim();
          if (nums.length) lineConfidence.set(key, Math.min(...nums.map((x) => x.confidence)));
        }
    return { text: data.text, confidence: data.confidence, lineConfidence };
  } finally {
    currentProgress = undefined;
  }
}

/** Reads a file into a draft for review. Throws ExtractError with a code the UI translates. */
/** opts.sex: the sex in the profile of the person the report is added for ("M" or "F"), used only for a page that
 * prints none (WS3, D1). */
export async function extractFile(file: File, onProgress?: Progress, opts: { sex?: Sex | null } = {}): Promise<Draft> {
  if (file.size === 0) throw new ExtractError("empty");
  if (file.size > MAX_MB * 1024 * 1024) throw new ExtractError("too_big");
  onProgress?.("reading");
  const kind = sniff(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (kind === "pdf") {
    const { pdfToText, PdfError } = await import("../../demo/pdf");
    let res: { text: string; pages: string[] };
    try {
      res = await pdfToText(await file.arrayBuffer());
    } catch (e) {
      if (e instanceof PdfError && /more than/.test(e.message)) throw new ExtractError("pdf_too_many_pages");
      throw new ExtractError("pdf_damaged");
    }
    if (res.text.replace(/\s/g, "").length >= 40) {
      const d = draftFromText(res.text, { source: "pdf", fileName: file.name, method: "pdf-text", pages: res.pages, sex: opts.sex });
      if (d.rows.length) return d;
    }
    // no usable text layer: render the pages and read them with OCR
    let text = "";
    const lc = new Map<string, number>();
    const confs: number[] = [];
    const total = await ocrPdfPages(await file.arrayBuffer(), MAX_OCR_PAGES, async (c) => {
      const r = await ocrImage(c, onProgress);
      text += r.text + "\n";
      r.lineConfidence.forEach((v, k) => lc.set(k, v));
      confs.push(r.confidence);
    });
    const conf = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
    const d = draftFromText(text, { source: "pdf", fileName: file.name, method: "pdf-ocr", lineConfidence: lc, ocrConfidence: Math.round(conf), sex: opts.sex });
    if (!d.rows.length) throw new ExtractError("no_values");
    const unread = pagesNotRead(total);
    return unread ? { ...d, pagesNotRead: unread } : d;
  }
  if (kind === "png" || kind === "jpeg" || kind === "webp") {
    let r;
    try {
      r = await ocrImage(file, onProgress);
    } catch (e) {
      throw new ExtractError(/image|decode|read/i.test(String(e)) ? "image_damaged" : "ocr_failed", String(e));
    }
    const d = draftFromText(r.text, { source: "image", fileName: file.name, method: "ocr", lineConfidence: r.lineConfidence, ocrConfidence: Math.round(r.confidence), sex: opts.sex });
    if (!d.rows.length) throw new ExtractError("no_values");
    return d;
  }
  throw new ExtractError("unsupported");
}

/**
 * Renders a PDF's pages one at a time (up to `maxPages`) and hands each to `onPage` before the next is drawn, so only
 * one page picture is held at once. Returns the PDF's total page count, so the caller can say which pages were not read.
 */
export async function ocrPdfPages(data: ArrayBuffer, maxPages: number, onPage: (c: HTMLCanvasElement) => Promise<void>): Promise<number> {
  const m = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  m.GlobalWorkerOptions.workerSrc = worker.default;
  // pdf.js 6 destroys a document through its loading task (PDFDocumentProxy.destroy was removed).
  const task = m.getDocument({ data: new Uint8Array(data) });
  try {
    const doc = await task.promise;
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 2 });
      const c = document.createElement("canvas");
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
      await onPage(c);
      c.width = 0;
      c.height = 0;
      page.cleanup();
    }
    return doc.numPages;
  } finally {
    await task.destroy();
  }
}

/** Duplicate check against saved reports of the same profile. */
export function findDuplicate(rows: { testId: string | null; name: string; value: number | null }[], date: string, saved: { id: string; date: string; results: { testId: string | null; name: string; value: number | null }[] }[]): { reportId: string; exact: boolean } | null {
  const sig = (r: { testId: string | null; name: string; value: number | null }) => `${r.testId ?? r.name.toLowerCase().trim()}=${r.value}`;
  const mine = new Set(rows.map(sig));
  for (const s of saved) {
    if (s.date !== date) continue;
    const theirs = new Set(s.results.map(sig));
    const overlap = [...mine].filter((x) => theirs.has(x)).length;
    if (overlap === mine.size && overlap === theirs.size) return { reportId: s.id, exact: true };
    if (overlap >= Math.max(1, Math.ceil(Math.min(mine.size, theirs.size) / 2))) return { reportId: s.id, exact: false };
  }
  return null;
}
