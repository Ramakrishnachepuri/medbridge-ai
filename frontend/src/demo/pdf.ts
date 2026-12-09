// Reads the text layer of a PDF in the browser with pdf.js and rebuilds the lines.
// Nothing leaves the browser.
import type { TextItem } from "pdfjs-dist/types/src/display/api";

type PdfJs = typeof import("pdfjs-dist");
let lib: Promise<PdfJs> | null = null;

async function pdfjs(): Promise<PdfJs> {
  lib ??= (async () => {
    const m = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m;
  })();
  return lib;
}

/** Groups text items that share a baseline into one line, left to right. */
export function itemsToLines(items: { str: string; x: number; y: number; w: number }[]): string[] {
  const rows: { y: number; parts: { x: number; w: number; str: string }[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - it.y) < 3);
    if (row) row.parts.push(it);
    else rows.push({ y: it.y, parts: [it] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) =>
    r.parts
      .sort((a, b) => a.x - b.x)
      .map((p) => p.str.trim())
      .join(" ")
      .replace(/\s+/g, " "),
  );
}

export class PdfError extends Error {}

export async function pdfToText(data: ArrayBuffer, maxPages = 20): Promise<{ text: string; pages: string[] }> {
  const m = await pdfjs();
  // pdf.js 6 destroys a document through its loading task (PDFDocumentProxy.destroy was removed).
  const task = m.getDocument({ data: new Uint8Array(data) });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    throw new PdfError("The PDF could not be opened. It may be damaged or password protected.");
  }
  if (doc.numPages > maxPages) throw new PdfError(`The PDF has more than ${maxPages} pages.`);
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const items = (content.items as TextItem[]).filter((x) => "str" in x).map((x) => ({ str: x.str, x: x.transform[4], y: x.transform[5], w: x.width }));
    pages.push(itemsToLines(items).join("\n"));
  }
  await task.destroy();
  return { text: pages.join("\n"), pages };
}
