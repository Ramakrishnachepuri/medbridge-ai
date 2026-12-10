import { describe, expect, it } from "vitest";
import { hasStrengthUnit, parsePrescription, parsePrescriptionLines, type RxLine } from "./meds";

// D1 (OCR matrix, 2026-12-10): a line whose strength was not read ("atorvas 1o" on scribble.png)
// must be marked by itself, so that it stays unticked and stays marked after a name suggestion is used.

const words = (text: string, conf = 95): RxLine => ({ text, words: text.split(" ").map((w) => ({ text: w, confidence: conf })) });

describe("a missing or unit-less strength is marked", () => {
  it("marks the scribble.png line: a close name with \"1o\" read as no strength", () => {
    const [c] = parsePrescriptionLines([words("atorvas 1o", 91)]);
    expect(c.name).toBe("atorvas");
    expect(c.strength).toBe("");
    expect(c.flags).toContain("similar");
    expect(c.flags).toContain("strength_unreadable");
  });
  it("keeps the strength mark when the name suggestion is the only other flag", () => {
    const [c] = parsePrescription("2. Tab. Atorvastatn OD at night");
    expect(c).toMatchObject({ name: "Atorvastatn", strength: "", suggestion: "Atorvastatin" });
    expect(c.flags).toEqual(["strength_unreadable", "similar"]);
    // what "Use the suggestion" leaves on the row (Medicines.tsx removes similar / not_listed only)
    expect(c.flags.filter((f) => f !== "similar" && f !== "not_listed")).toEqual(["strength_unreadable"]);
  });
  it("marks a listed name with no strength, once", () => {
    const [c] = parsePrescription("Tab. Metformin 1-0-1 after food");
    expect(c).toMatchObject({ name: "Metformin", strength: "", flags: ["strength_unreadable"] });
    const [d] = parsePrescription("Cap. Omeprazole 2O mg");
    expect(d.flags).toEqual(["strength_unreadable"]);
  });
  it("does not mark a strength that was read with its unit", () => {
    const c = parsePrescription("1. Tab. Metformin 500 mg 1-0-1\n2) Tab Vitamin D3 60000 IU weekly\nSyp. Cetirizine 5 ml at night");
    expect(c.map((x) => [x.strength, x.flags])).toEqual([
      ["500 mg", []],
      ["60000 IU", []],
      ["5 ml", []],
    ]);
  });
});

describe("hasStrengthUnit", () => {
  it("needs a number and a unit", () => {
    for (const s of ["500 mg", "10mg", "60000 IU", "5 ml", "0.5 mg", "1 g", "2%", "100 units"]) expect(hasStrengthUnit(s), s).toBe(true);
    for (const s of ["", "  ", "10", "1o", "mg", "1-0-1", "10 tablets"]) expect(hasStrengthUnit(s), s).toBe(false);
  });
});
