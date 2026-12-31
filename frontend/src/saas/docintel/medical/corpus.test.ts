// WS6 corpus tests: every synthetic document (data/samples/docintel, made by scripts/docintel/make_corpus.py) is
// classified, read and explained, and scored against its ground truth. Clean text: every type is recognised, every
// expected value is read and no wrong value is ever shown as sure. OCR text of the photo variants (tesseract 5 output
// kept in data/samples/docintel/ocr): the type is still recognised and a misread number is withheld, never shown as sure.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explain, interpretive, readMedicalDocument } from "./index";
import { interpretEcg } from "./interpEcg";
import { interpretSpirometry } from "./interpSpirometry";
import { parityView } from "./parity";
import { pr, scoreDoc, type Truth } from "./score";

const DIR = `${import.meta.dirname}/../../../../../data/samples/docintel`;
const GT = JSON.parse(readFileSync(`${DIR}/ground_truth.json`, "utf8")).docs as Record<string, Truth>;
const ALL = { SPIROMETRY: true, ECG: true, RADIOLOGY: true, NARRATIVE: true };

describe("WS6 corpus, clean text", () => {
  for (const [id, t] of Object.entries(GT)) {
    it(`${id}: type, values and safety`, () => {
      const doc = readMedicalDocument(readFileSync(`${DIR}/${id}.txt`, "utf8"), { source: "pdf-text", handwritten: t.handwritten });
      expect(doc.type).toBe(t.type);
      const s = scoreDoc(doc, t);
      expect(s.wrong).toEqual([]);
      expect(s.fp).toBe(0);
      if (!t.handwritten) expect(s.fn).toBe(0);
      expect(doc.redFlags.matched.length > 0).toBe(t.red_flag);
      if (t.handwritten) expect(doc.items.every((i) => i.status === "uncertain")).toBe(true);
      if (t.interp && t.type === "spirometry") {
        const r = interpretSpirometry(doc);
        expect(r.pattern).toBe(t.interp.pattern);
        if ("severity" in t.interp) expect(r.severity).toBe(t.interp.severity);
        if ("bdr" in t.interp) expect(r.bdr).toBe(t.interp.bdr);
      }
      if (t.interp && t.type === "ecg") {
        const sex = (doc.fields.find((f) => f.key === "sex")?.value ?? null) as "male" | "female" | null;
        expect(interpretEcg(doc.fields, sex, 50).flags.sort()).toEqual([...(t.interp.flags as string[])].sort());
      }
      if (t.interp && t.type === "radiology" && t.interp.normal !== null) expect(interpretive(doc, "en").outcome.normal).toBe(t.interp.normal);
      if (t.type === "medicine_package") expect(doc.fields.find((f) => f.key === "brand")).toMatchObject({ status: "uncertain", value: (t as { confirm?: Record<string, string> }).confirm?.brand });
      for (const lang of t.type === "lab" ? [] : (["en", "te", "hi"] as const)) {
        const e = explain(doc, lang, ALL);
        expect(e.facts.length).toBeGreaterThan(0);
        expect(e.facts.every((f) => f.text.length > 10)).toBe(true);
        expect(!!e.emergency).toBe(t.red_flag);
      }
    });
  }
});

describe("WS6 corpus, OCR text of photos (tesseract 5)", () => {
  const files = readdirSync(`${DIR}/ocr`).filter((f) => f.endsWith(".txt"));
  for (const f of files) {
    const id = f.replace(/\.txt$/, "").replace(/-(angled|lowq)$/, "");
    const t = GT[id];
    it(`${f}: recognised, nothing wrong shown as sure`, () => {
      const doc = readMedicalDocument(readFileSync(`${DIR}/ocr/${f}`, "utf8"), { source: "ocr", ocrConfidence: 80, handwritten: t.handwritten });
      // an angled photo keeps its type; a very poor photo may fall back to "other medical document" (its text still
      // shown), never to a wrong specific type
      if (f.includes("-lowq")) expect([t.type, "other_medical"]).toContain(doc.type);
      else expect(doc.type).toBe(t.type);
      const s = scoreDoc(doc, t);
      // a misread value may be withheld (a false negative) but never shown as sure
      expect(s.wrong).toEqual([]);
      if (t.red_flag) expect(doc.redFlags.matched.length).toBeGreaterThan(0);
    });
  }
});

describe("WS6 overall accuracy (clean text)", () => {
  it("precision 1.0 and recall 1.0 on clean synthetic text", () => {
    const tot = { tp: 0, fp: 0, fn: 0 };
    for (const [id, t] of Object.entries(GT)) {
      if (t.handwritten) continue;
      const s = scoreDoc(readMedicalDocument(readFileSync(`${DIR}/${id}.txt`, "utf8"), { source: "pdf-text" }), t);
      tot.tp += s.tp;
      tot.fp += s.fp;
      tot.fn += s.fn;
    }
    expect(pr(tot)).toEqual({ precision: 1, recall: 1 });
    expect(tot.tp).toBeGreaterThan(250);
  });
});

describe("WS6 golden readings (the server port is held to these)", () => {
  it("parity.json is the current device engine output", () => {
    const P = JSON.parse(readFileSync(`${DIR}/parity.json`, "utf8")).docs as Record<string, unknown>;
    for (const [name, want] of Object.entries(P)) {
      const ocr = name.startsWith("ocr/");
      const id = name.replace(/^ocr\//, "").replace(/\.txt$/, "").replace(/-(angled|lowq)$/, "");
      const d = readMedicalDocument(readFileSync(`${DIR}/${name}`, "utf8"), ocr ? { source: "ocr", ocrConfidence: 80, handwritten: GT[id]?.handwritten } : { source: "pdf-text", handwritten: GT[id]?.handwritten });
      expect(JSON.parse(JSON.stringify(parityView(d))), name).toEqual(want);
    }
    expect(Object.keys(P).length).toBeGreaterThan(60);
  });
});
