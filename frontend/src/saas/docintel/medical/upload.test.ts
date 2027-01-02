// WS6 upload path: the corpus PDFs go through the same steps as the upload screen (pdf.js text layer grouped into
// lines by demo/pdf itemsToLines, the lab reader draftFromText, then routeUpload). A lab report keeps the lab review; a
// spirometry, ECG, scan, discharge, pathology, prescription or medicine pack PDF gets its structured card with its
// values; a file with text but no lab rows is never left with a bare "no values" message.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ExtractError, draftFromText } from "../../../app/lib/extract";
import { itemsToLines } from "../../../demo/pdf";
import { explain } from "./explain";
import { routeUpload } from "./route";
import { scoreDoc, type Truth } from "./score";

const DIR = `${import.meta.dirname}/../../../../../data/samples/docintel`;
const GT = JSON.parse(readFileSync(`${DIR}/ground_truth.json`, "utf8")).docs as Record<string, Truth>;

async function pdfText(file: string): Promise<{ text: string; pages: string[] }> {
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = m.getDocument({ data: new Uint8Array(readFileSync(`${DIR}/${file}`)), verbosity: 0 });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    const items = (c.items as { str?: string; transform: number[]; width: number }[]).filter((x) => typeof x.str === "string").map((x) => ({ str: x.str!, x: x.transform[4], y: x.transform[5], w: x.width }));
    pages.push(itemsToLines(items).join("\n"));
  }
  await task.destroy();
  return { text: pages.join("\n"), pages };
}

describe("WS6 upload route on the corpus PDFs (text layer)", () => {
  for (const [id, t] of Object.entries(GT)) {
    it(`${id}.pdf`, async () => {
      const { text, pages } = await pdfText(`${id}.pdf`);
      const d = draftFromText(text, { source: "pdf", fileName: `${id}.pdf`, method: "pdf-text", pages });
      expect(d.text).toBe(text); // the draft carries its text (app/lib/extract.ts, WS6)
      const r = routeUpload(d.text, d.rows.length, { source: "pdf-text", handwritten: t.handwritten });
      if (t.type === "lab") {
        expect(d.rows.length).toBeGreaterThan(0);
        expect(r.kind).toBe("lab");
        return;
      }
      expect(r.kind).toBe("doc");
      if (r.kind !== "doc") return;
      expect(r.doc.type).toBe(t.type);
      const s = scoreDoc(r.doc, t);
      expect(s.wrong).toEqual([]);
      if (!t.handwritten) expect(s.fn).toBe(0);
      const e = explain(r.doc, "en", {});
      expect(e.facts.length).toBeGreaterThan(0);
      expect(!!e.emergency).toBe(t.red_flag);
    });
  }
});

describe("WS6 upload route edges", () => {
  it("a no_values error carries the text that was read", () => {
    const e = new ExtractError("no_values", undefined, { text: "SPIROMETRY REPORT", method: "ocr", ocrConfidence: 61 });
    expect(e.code).toBe("no_values");
    expect(e.read).toEqual({ text: "SPIROMETRY REPORT", method: "ocr", ocrConfidence: 61 });
    expect(new ExtractError("empty").read).toBeUndefined();
  });
  it("no readable text: nothing to show, the existing message stays", () => {
    expect(routeUpload("", 0).kind).toBe("nothing");
    expect(routeUpload("  ab  ", 0).kind).toBe("nothing");
    expect(routeUpload(undefined, 3).kind).toBe("lab");
  });
  it("text that looks like a lab report but gave no rows is shown as an other medical document with its text", () => {
    const r = routeUpload("COMPLETE BLOOD COUNT\nTest Result Unit Biological Ref. Interval\nHaemoglobin (unreadable) g/dL 12.0 - 15.0\nReference range printed per test", 0, { source: "ocr", ocrConfidence: 40 });
    expect(r.kind).toBe("doc");
    if (r.kind === "doc") {
      expect(r.doc.type).toBe("other_medical");
      expect(r.doc.textLines.length).toBeGreaterThan(2);
    }
  });
  it("a document the classifier is unsure of keeps the lab review when it has lab rows", () => {
    expect(routeUpload("Some clinic\nHaemoglobin 11.2 g/dL 12.0 - 15.0", 1).kind).toBe("lab");
  });
  it("a spirometry photo read with low OCR confidence marks nothing as sure that the reader was unsure of", () => {
    const text = readFileSync(`${DIR}/ocr/pft-in-01-angled.txt`, "utf8");
    const r = routeUpload(text, 0, { source: "ocr", ocrConfidence: 62, uncertainLines: ["FEV1/FVC (%) 982 070 062 076 066 080 006"] });
    expect(r.kind).toBe("doc");
    if (r.kind === "doc") expect(scoreDoc(r.doc, GT["pft-in-01"]).wrong).toEqual([]);
  });
});
