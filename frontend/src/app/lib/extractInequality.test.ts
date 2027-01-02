// WS6 regression (owner D1 approved edit to extract.ts, 2027-01-01): the review draft keeps a value printed with an
// inequality as printed ("<=5", "less than 1.0", ">=90"), its status follows the operator with its inclusive sign, and
// a line whose value could not be read stays an unreadable row ("Check on paper"), never filled from the range.
import { describe, expect, it } from "vitest";
import { draftFromText, uncertainLinesFrom } from "./extract";

const draft = (text: string, lineConfidence?: Map<string, number>) => draftFromText(text, { source: "pdf", fileName: "r.pdf", method: "pdf-text", lineConfidence });

describe("draft rows with inequality values", () => {
  it("keeps operator, value and status", () => {
    const d = draft("Troponin I less than 1.0 ng/mL 0 - 1\nTSH <=5 uIU/mL 0.4 - 4.0\nFerritin <5 ng/mL 10 - 20\nHbA1c >= 6.5 % 4.0 - 6.4\nUrea 2.0 mg/dL 1.5 - 3.0");
    expect(d.rows.map((r) => [r.name, r.valueText, r.comparator, r.flag])).toEqual([
      ["Troponin I", "less than 1.0", "<", "normal"],
      ["TSH", "<=5", "<", "unknown"],
      ["Ferritin", "<5", "<", "low"],
      ["HbA1c", ">=6.5", ">", "high"],
      ["Urea", "2.0", null, "normal"],
    ]);
  });

  it("never guesses an unreadable value", () => {
    const d = draft("Hemoglobin [illegible] g/dL 13.0 - 17.0\nGlucose 98 mg/dL 70 - 110");
    const hb = d.rows.find((r) => r.name.startsWith("Hemoglobin"));
    expect(hb).toMatchObject({ value: null, unreadable: true, flag: "unknown" });
    expect(d.rows.some((r) => r.value === 13 || r.value === 17)).toBe(false);
  });

  it("keeps a low-confidence OCR line unreadable, with the printed text and no status", () => {
    const d = draft("TSH <=5 uIU/mL 0.4 - 4.0", new Map([["TSH <=5 uIU/mL 0.4 - 4.0", 40]]));
    expect(d.rows[0]).toMatchObject({ value: null, unreadable: true, flag: "unknown", valueText: "<=5" });
  });
});

describe("OCR lines the reader was unsure of travel with the draft (upload screen, owner C)", () => {
  it("lists each line whose lowest number-word confidence is under 60, for the other readers to keep as Check on paper", () => {
    const lc = new Map([["FEV1 (L) 2.0 3.40 59", 42], ["FVC (L) 3.90 4.30 91", 88]]);
    expect(uncertainLinesFrom(lc)).toEqual(["FEV1 (L) 2.0 3.40 59"]);
    const d = draftFromText("FEV1 (L) 2.0 3.40 59\nFVC (L) 3.90 4.30 91", { source: "image", fileName: "p.jpg", method: "ocr", lineConfidence: lc, ocrConfidence: 70 });
    expect(d.uncertain).toEqual(["FEV1 (L) 2.0 3.40 59"]);
    expect(draft("Glucose 98 mg/dL 70 - 110").uncertain).toEqual([]);
  });
});
