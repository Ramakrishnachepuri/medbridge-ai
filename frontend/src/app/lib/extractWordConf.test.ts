// WS6 (CI run 538): the result's own word decides whether the result is kept; the range's words decide only
// whether a status is shown. Word confidences as tesseract.js (rotateAuto) gave them for the synthetic demo photo.
import { describe, expect, it } from "vitest";
import { draftFromText, valueRangeConfidence, type OcrWord } from "./extract";

const W = (s: string): OcrWord[] => s.split(" ").map((x) => {
  const [t, c] = x.split(":");
  return { text: t, confidence: +c };
});

describe("per-word OCR confidence", () => {
  it("a clear result with an unsure range keeps the result and withholds the status", () => {
    const line = "HbA1c 6.4 H % 40-56";
    const words = new Map([[line, W("HbA1c:82 6.4:96 40-56:9")]]);
    const lc = new Map([[line, 9]]);
    const d = draftFromText(`Test Result\n${line}\n`, { source: "image", fileName: "x.png", method: "ocr", lineConfidence: lc, wordConfidence: words });
    const r = d.rows.find((x) => x.testId && x.name.toLowerCase().includes("a1c"))!;
    expect(r.value).toBe(6.4);
    expect(r.unreadable).toBe(false);
    expect(r.flag).toBe("unknown");
    expect(r.needsCheck).toBe("check_range");
  });
  it("an unsure result is still emptied, never guessed", () => {
    const line = "Hematocrit 35.6 L % 36.0 - 46.0";
    const d = draftFromText(`${line}\n`, { source: "image", fileName: "x.png", method: "ocr", lineConfidence: new Map([[line, 41]]), wordConfidence: new Map([[line, W("35.6:41 36.0:96 46.0:96")]]) });
    expect(d.rows[0].value).toBeNull();
    expect(d.rows[0].unreadable).toBe(true);
  });
  it("without word confidences the line's lowest number word still decides (as before)", () => {
    const line = "Hematocrit 35.6 L % 36.0 - 46.0";
    const d = draftFromText(`${line}\n`, { source: "image", fileName: "x.png", method: "ocr", lineConfidence: new Map([[line, 30]]) });
    expect(d.rows[0].value).toBeNull();
  });
  it("clear result and clear range: status as read", () => {
    const line = "Fasting Blood Sugar 108 H mg/dL 70-99";
    const d = draftFromText(`${line}\n`, { source: "image", fileName: "x.png", method: "ocr", lineConfidence: new Map([[line, 96]]), wordConfidence: new Map([[line, W("108:96 70-99:96")]]) });
    expect(d.rows[0].value).toBe(108);
    expect(d.rows[0].flag).toBe("high");
    expect(d.rows[0].needsCheck).toBeNull();
  });
  it("a name word holding the same digits is not taken for the result", () => {
    expect(valueRangeConfidence(W("B12:20 12:95 200-900:90"), "12", "200-900")).toEqual({ value: 95, range: 90 });
    expect(valueRangeConfidence(W("9.4:80"), "7.1", null)).toEqual({ value: null, range: null });
  });
});
