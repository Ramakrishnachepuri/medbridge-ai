import { describe, expect, it } from "vitest";
import { parsePrescription, parsePrescriptionLines, RX_LOW_CONF, type RxLine } from "./meds";
import { noMedicineReason } from "./rxOcr";

const words = (text: string, conf: number | Record<string, number>): RxLine => ({ text, words: text.split(" ").map((w) => ({ text: w, confidence: typeof conf === "number" ? conf : (conf[w] ?? 95) })) });

describe("prescription parsing with the medicine list", () => {
  it("reads numbered lines without Tab./Cap. when the name is on the list (the live-site bug)", () => {
    const c = parsePrescription("Sunrise Clinic, Hyderabad\nPatient: Test Patient Date: 08/12/2026\nRx\n1. Tab. Metformin 500 mg 1-0-1 after food\n2. Atorvastatin 10mg OD at night\n3. Pantoprazole 40 mg before breakfast\nReview after one month");
    expect(c.map((x) => [x.name, x.strength, x.instructions, x.flags])).toEqual([
      ["Metformin", "500 mg", "1-0-1, after food", []],
      ["Atorvastatin", "10mg", "OD, at night", []],
      ["Pantoprazole", "40 mg", "before breakfast", []],
    ]);
  });
  it("keeps a misread name as read and only offers the listed spelling", () => {
    const [c] = parsePrescription("2. Tab. Atorvastatn 10 mg OD");
    expect(c.name).toBe("Atorvastatn");
    expect(c.suggestion).toBe("Atorvastatin");
    expect(c.flags).toEqual(["similar"]);
  });
  it("marks a name that is not on the list instead of dropping or changing it", () => {
    const [c] = parsePrescription("Cap. Zyxomab 20 mg BD");
    expect(c).toMatchObject({ name: "Zyxomab", strength: "20 mg", suggestion: null, flags: ["not_listed"] });
    const [d] = parsePrescription("4. Zyxomab 20 mg");
    expect(d.flags).toEqual(["not_listed"]);
  });
  it("never invents a strength: an unreadable number is left empty and marked", () => {
    const [c] = parsePrescription("Cap. Omeprazole 2O mg");
    expect(c).toMatchObject({ name: "Omeprazole", strength: "", flags: ["strength_unreadable"] });
    const [d] = parsePrescriptionLines([words("Tab. Metformin 500 mg 1-0-1", { "500": 40 })]);
    expect(d.strength).toBe("");
    expect(d.flags).toContain("strength_unreadable");
  });
  it("marks low confidence letters and numbers, with the confidence", () => {
    const [c] = parsePrescriptionLines([words("Tab. Metformin 500 mg 1-0-1", { Metformin: RX_LOW_CONF - 10 })]);
    expect(c.name).toBe("Metformin");
    expect(c.confidence).toBe(RX_LOW_CONF - 10);
    expect(c.flags).toEqual(["low_confidence"]);
    const [d] = parsePrescriptionLines([words("Tab. Metformin 500 mg 1-0-1", 96)]);
    expect(d).toMatchObject({ confidence: 96, flags: [] });
  });
  it("ignores headings, vitals, lab values and advice", () => {
    expect(parsePrescription("Dr. A Kumar MBBS\nAge 60 Weight 64 kg\nBP 130/80 mmHg\nHemoglobin 12.5 g/dL\nDiagnosis: Type 2 diabetes\nReview after 1 month\nAdvice: walk 30 min daily")).toEqual([]);
  });
  it("keeps brands and multi word names as written", () => {
    const c = parsePrescription("1) Dolo 650 mg SOS\n2) Tab Vitamin D3 60000 IU weekly\n- Telma 40 mg OD for 30 days");
    expect(c.map((x) => [x.name, x.strength, x.flags])).toEqual([
      ["Dolo", "650 mg", []],
      ["Vitamin D3", "60000 IU", []],
      ["Telma", "40 mg", []],
    ]);
    expect(c[2].instructions).toBe("OD, for 30 days");
  });
  it("a handwritten-looking misreading with a too-far name gives nothing rather than a guess", () => {
    expect(parsePrescription("metfrmn 5oo 1-o-1\nlorem ipsum")).toEqual([]);
  });
});

describe("why nothing was found", () => {
  it("blurred, no text, handwriting, or no medicines", () => {
    expect(noMedicineReason({ goodWords: 0, confidence: 30, blurred: true })).toBe("blurry");
    expect(noMedicineReason({ goodWords: 1, confidence: 30, blurred: false })).toBe("no_text");
    expect(noMedicineReason({ goodWords: 8, confidence: 50, blurred: false })).toBe("handwriting");
    expect(noMedicineReason({ goodWords: 8, confidence: 90, blurred: false })).toBe("no_medicines");
  });
});
