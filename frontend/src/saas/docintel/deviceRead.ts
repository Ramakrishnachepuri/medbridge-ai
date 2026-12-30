// wire-docs: reads a stored record's text on the person's device (the OCR slot's default adapter, tesseract_device:
// pdf.js for a PDF's own text, and the self-hosted tesseract.js for photos and photographed pages). Nothing is sent to
// any provider; the text goes to MedBridge's own server in the request body. Lines the reader was unsure of are
// returned so the server keeps their values empty (never a guess). Loaded only when a reading starts.
import { ocrImage } from "../../app/lib/extract";
import { unsureLines } from "./logic";

export interface DeviceText {
  pages: string[];
  uncertain: string[];
  engine: "tesseract_device";
}

const MAX_OCR_PAGES = 3;

async function renderPdf(data: ArrayBuffer, maxPages: number): Promise<HTMLCanvasElement[]> {
  const m = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  m.GlobalWorkerOptions.workerSrc = worker.default;
  const task = m.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  const out: HTMLCanvasElement[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement("canvas");
    c.width = vp.width;
    c.height = vp.height;
    await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    out.push(c);
  }
  await task.destroy();
  return out;
}

async function ocrAll(images: (Blob | HTMLCanvasElement)[]): Promise<DeviceText> {
  const pages: string[] = [];
  const unsure: string[] = [];
  for (const im of images) {
    const r = await ocrImage(im);
    pages.push(r.text);
    unsure.push(...unsureLines(r.lineConfidence));
  }
  return { pages, uncertain: unsure, engine: "tesseract_device" };
}

/** The text of one stored file, read on this device. */
export async function readOnDevice(file: Blob): Promise<DeviceText> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  if (isPdf) {
    const data = await file.arrayBuffer();
    const { pdfToText } = await import("../../demo/pdf");
    const res = await pdfToText(data.slice(0));
    if (res.text.replace(/\s/g, "").length >= 40) return { pages: res.pages, uncertain: [], engine: "tesseract_device" };
    // photographed pages kept as one PDF have no text layer: read the pictures
    return ocrAll(await renderPdf(data.slice(0), MAX_OCR_PAGES));
  }
  return ocrAll([file]);
}
