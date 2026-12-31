// wire-docs: reads a stored record's text on the person's device (the OCR slot's default adapter, tesseract_device:
// pdf.js for a PDF's own text, and the self-hosted tesseract.js for photos and photographed pages). Nothing is sent to
// any provider; the text goes to MedBridge's own server in the request body. Lines the reader was unsure of are
// returned so the server keeps their values empty (never a guess). Loaded only when a reading starts.
// 1.4: every page is read up to a safe limit (MAX_TEXT_PAGES for a PDF's own text, the server's page limit; and
// MAX_OCR_PAGES for photographed pages, read one at a time). A file with more pages never stops silently: pagesNotRead
// says how many were read of how many, and the screen tells the person.
import { MAX_OCR_PAGES, ocrImage, ocrPdfPages, type PagesNotRead, pagesNotRead } from "../../app/lib/extract";
import { unsureLines } from "./logic";

export interface DeviceText {
  pages: string[];
  uncertain: string[];
  engine: "tesseract_device";
  /** set when the file had more pages than were read */
  pagesNotRead: PagesNotRead | null;
}

/** The server takes at most 50 pages in one reading (doc_intel.MAX_PAGES). */
export const MAX_TEXT_PAGES = 50;

async function pdfText(data: ArrayBuffer): Promise<{ pages: string[]; total: number }> {
  const m = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  m.GlobalWorkerOptions.workerSrc = worker.default;
  const { itemsToLines } = await import("../../demo/pdf");
  const task = m.getDocument({ data: new Uint8Array(data) });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, MAX_TEXT_PAGES); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = (content.items as { str?: string; transform?: number[]; width?: number }[])
        .filter((x) => typeof x.str === "string" && x.transform)
        .map((x) => ({ str: x.str as string, x: x.transform![4], y: x.transform![5], w: x.width ?? 0 }));
      pages.push(itemsToLines(items).join("\n"));
    }
    return { pages, total: doc.numPages };
  } finally {
    await task.destroy();
  }
}

async function ocrOne(im: Blob | HTMLCanvasElement, pages: string[], unsure: string[]) {
  const r = await ocrImage(im);
  pages.push(r.text);
  unsure.push(...unsureLines(r.lineConfidence));
}

/** The text of one stored file, read on this device. */
export async function readOnDevice(file: Blob): Promise<DeviceText> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  const pages: string[] = [];
  const unsure: string[] = [];
  if (isPdf) {
    const data = await file.arrayBuffer();
    const res = await pdfText(data.slice(0));
    if (res.pages.join("").replace(/\s/g, "").length >= 40) return { pages: res.pages, uncertain: [], engine: "tesseract_device", pagesNotRead: pagesNotRead(res.total, MAX_TEXT_PAGES) };
    // photographed pages kept as one PDF have no text layer: read the pictures, one page at a time
    const total = await ocrPdfPages(data.slice(0), MAX_OCR_PAGES, (c) => ocrOne(c, pages, unsure));
    return { pages, uncertain: unsure, engine: "tesseract_device", pagesNotRead: pagesNotRead(total, MAX_OCR_PAGES) };
  }
  await ocrOne(file, pages, unsure);
  return { pages, uncertain: unsure, engine: "tesseract_device", pagesNotRead: null };
}
