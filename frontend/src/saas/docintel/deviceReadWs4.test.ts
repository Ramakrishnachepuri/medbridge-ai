// @vitest-environment jsdom
// WS4 1.4 and 8.5: a long file is read page by page up to a safe limit and never stops silently (the pages left unread
// are named); a PDF's own text is read past the old 3-page stop; the report upload path (app/lib/extract, owner D1)
// says so too; a reading can be read aloud with the same words the screen shows, never a number for an unclear value.
// pdf.js and tesseract are replaced by fakes here (no canvas, no worker in jsdom); the browser path is in e2e.
import { Blob as NodeBlob } from "node:buffer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportReading } from "./api";
import { reportSpeech } from "./logic";
import { DIT, dit } from "./text";
import { R_STRINGS } from "../patient/reports/text";

let numPages = 15;
let textPerPage = "";
const rendered: number[] = [];
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages,
      getPage: async (i: number) => ({
        getViewport: () => ({ width: 10, height: 10 }),
        render: () => ({ promise: Promise.resolve(rendered.push(i)) }),
        getTextContent: async () => ({ items: textPerPage ? [{ str: `${textPerPage} page ${i}`, transform: [1, 0, 0, 1, 0, 0], width: 5 }] : [] }),
        cleanup: () => undefined,
      }),
    }),
    destroy: async () => undefined,
  }),
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "worker.js" }));
const seen: number[] = [];
vi.mock("../../app/lib/extract", async (orig) => ({
  ...(await orig<typeof import("../../app/lib/extract")>()),
  ocrImage: async () => {
    seen.push(rendered.length);
    return { text: `line ${rendered.length}`, confidence: 90, lineConfidence: new Map() };
  },
}));

// jsdom's Blob has no arrayBuffer(); the browser's and Node's do
const pdf = () => new NodeBlob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])]) as unknown as Blob;

beforeEach(() => {
  rendered.length = 0;
  seen.length = 0;
  textPerPage = "";
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
});

describe("1.4 page limits", () => {
  it("names the pages left unread when a file has more pages than the safe limit, and none when all are read", async () => {
    const { pagesNotRead, MAX_OCR_PAGES } = await import("../../app/lib/extract");
    expect(MAX_OCR_PAGES).toBeGreaterThan(3); // the old silent stop at 3 pages is gone
    expect(pagesNotRead(3)).toBeNull();
    expect(pagesNotRead(MAX_OCR_PAGES)).toBeNull();
    expect(pagesNotRead(MAX_OCR_PAGES + 3)).toEqual({ read: MAX_OCR_PAGES, total: MAX_OCR_PAGES + 3 });
  });
  it("photographed PDF: reads every page up to the limit, one at a time, and says which were not read", async () => {
    const extract = await import("../../app/lib/extract");
    numPages = 15;
    const { readOnDevice } = await import("./deviceRead");
    const t = await readOnDevice(pdf());
    expect(t.pages).toHaveLength(extract.MAX_OCR_PAGES);
    expect(seen).toEqual(Array.from({ length: extract.MAX_OCR_PAGES }, (_, i) => i + 1)); // OCR runs as each page is drawn
    expect(t.pagesNotRead).toEqual({ read: extract.MAX_OCR_PAGES, total: 15 });
    numPages = 5;
    const t5 = await readOnDevice(pdf());
    expect(t5.pages).toHaveLength(5);
    expect(t5.pagesNotRead).toBeNull();
  });
  it("PDF with its own text: reads all pages past the old 3-page stop, up to the server's 50", async () => {
    textPerPage = "Haemoglobin 11.2 g/dL 12.0 to 15.5 reference range";
    numPages = 8;
    const { readOnDevice, MAX_TEXT_PAGES } = await import("./deviceRead");
    const t = await readOnDevice(pdf());
    expect(t.pages).toHaveLength(8);
    expect(t.pages[7]).toContain("page 8");
    expect(t.pagesNotRead).toBeNull();
    numPages = MAX_TEXT_PAGES + 2;
    const big = await readOnDevice(pdf());
    expect(big.pages).toHaveLength(MAX_TEXT_PAGES);
    expect(big.pagesNotRead).toEqual({ read: MAX_TEXT_PAGES, total: MAX_TEXT_PAGES + 2 });
  });
  it("tells the person in EN, TE and HI which pages were not read", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      const s = dit(lang, "pagesNotRead", { read: 12, total: 15, next: 13 });
      expect(s).toContain("15");
      expect(s).toContain("13");
      expect(s).not.toMatch(/[{}\u2013\u2014]/);
    }
    expect(dit("en", "pagesNotRead", { read: 12, total: 15, next: 13 })).toBe("This file has 15 pages. Only the first 12 were read on this device, so pages 13 to 15 are not in this reading. Please check those pages yourself in the original.");
    expect(R_STRINGS.pagesNotRead.every((x) => x.includes("{total}") && x.includes("{next}"))).toBe(true);
    expect(Object.keys(DIT.pagesNotRead).sort()).toEqual(["en", "hi", "te"]);
  });
});

describe("8.5 read aloud", () => {
  const r = {
    id: "r1",
    kind: "report",
    status: "done",
    type: { type: "cbc", label: "Complete blood count", confidence: 0.9 },
    measurements: [
      { name: "Haemoglobin", value: 11.2, value_text: "11.2", unit: "g/dL", status: "low", source_page: 1, source_line: "x" },
      { name: "Platelets", value: null, value_text: null, unit: "", status: "cannot_determine", source_page: 1, source_line: "y", unclear_reason: "unsure" },
    ],
  } as unknown as ReportReading;
  it("reads the type and each value with its status, an unclear value only as not clear", () => {
    const s = reportSpeech("en", r);
    expect(s).toContain("Type found: Complete blood count.");
    expect(s).toContain("Haemoglobin: 11.2 g/dL, Low.");
    expect(s).toContain("Platelets: Not clear, check it on the paper.");
    expect(s).not.toMatch(/Platelets: \d/);
    expect(reportSpeech("hi", r)).toContain("कम");
    expect(reportSpeech("te", r)).toContain("తక్కువ");
  });
  it("a reading that failed is read as the failure, never as values", () => {
    expect(reportSpeech("en", { ...r, status: "failed", failure_code: "not_a_written_report" } as ReportReading)).toBe(dit("en", "picture"));
  });
});
