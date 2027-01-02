// WS6 (owner 2027-01-01): on the SaaS review screen a value read or typed with an inequality ("<0.5", "> 60", "<=5",
// "≥ 90", "less than 1.0") is a valid value; its operator is kept and its status follows the same rule as the readers.
import { describe, expect, it } from "vitest";
import { draftFromText, emptyRow } from "../../../app/lib/extract";
import { applyEdit, decimalMaybeLost, newEditRow, parseNum, tidyDraftRows, toEdit, validate } from "./logic";

describe("inequality values on the review screen", () => {
  it("accepts every printed operator as a number with its bound", () => {
    expect(["<0.5", "> 60", "<=5", "≥ 90", "less than 1.0", "7.2", "2.0"].map(parseNum)).toEqual([0.5, 60, 5, 90, 1, 7.2, 2]);
    expect(parseNum("<")).toBeNull();
    expect(parseNum("abc")).toBeNull();
  });

  it("keeps the operator and works the status out from it", () => {
    const base = { ...newEditRow(), name: "Ferritin", lowInput: "10", highInput: "20" };
    expect(applyEdit(base, { valueInput: "<5" })).toMatchObject({ value: 5, valueText: "<5", comparator: "<", flag: "low" });
    expect(applyEdit(base, { valueInput: "<15" })).toMatchObject({ comparator: "<", flag: "unknown" });
    expect(applyEdit(base, { valueInput: "<=10" })).toMatchObject({ valueText: "<=10", comparator: "<", flag: "unknown" });
    expect(applyEdit(base, { valueInput: "≥ 25" })).toMatchObject({ valueText: "≥ 25", comparator: ">", flag: "high" });
    expect(applyEdit({ ...base, lowInput: "0", highInput: "1" }, { valueInput: "less than 1.0" })).toMatchObject({ value: 1, comparator: "<", flag: "normal" });
    expect(applyEdit(base, { valueInput: "12.0" })).toMatchObject({ valueText: "12.0", comparator: null, flag: "normal" });
  });

  it("does not refuse a row read as <=5", () => {
    const r = toEdit({ ...emptyRow(), name: "TSH", value: 5, valueText: "<=5", comparator: "<" });
    expect(r.valueInput).toBe("<=5");
    expect(validate("2026-12-01", [r], "2027-01-01")[`${r.id}-value`]).toBeUndefined();
  });
});

describe("WS6 realistic photos: a decimal point or a line the camera lost is never shown as sure", () => {
  const row = (line: string, conf: number | null = 80) => {
    const d = draftFromText(line, { source: "image", fileName: "p.jpg", method: "ocr", lineConfidence: conf === null ? null : new Map([[line, conf]]), ocrConfidence: 80 });
    return tidyDraftRows(d.rows)[0];
  };
  it("a result starting with a zero and another digit ('<05') is asked to be checked", () => {
    expect(decimalMaybeLost({ value: 5, valueText: "<05", refLow: 0, refHigh: 5, refText: "0 - 5" })).toBe(true);
    expect(row("CRP <05 mg/L 0 - 5").needsCheck).toBe("check_implausible");
  });
  it("an integer far above a decimal range whose digits with the point put back fit the range is asked to be checked", () => {
    expect(decimalMaybeLost({ value: 59, valueText: "59", refLow: 3.5, refHigh: 5.3, refText: "3.5 - 5.3" })).toBe(true);
    expect(decimalMaybeLost({ value: 20, valueText: "20", refLow: 1.5, refHigh: 4.1, refText: "1.5 - 4.1" })).toBe(true);
    const k = row("Potassium 59 H mmol/L 3.5 - 5.3");
    expect(k.needsCheck).toBe("check_implausible");
    expect(k.valueText).toBe("59");
  });
  it("leaves real results alone: decimals as printed, integer ranges, a high value that does not fit a shifted point", () => {
    expect(decimalMaybeLost({ value: 5.9, valueText: "5.9", refLow: 3.5, refHigh: 5.3, refText: "3.5 - 5.3" })).toBe(false);
    expect(decimalMaybeLost({ value: 220, valueText: "220", refLow: 9, refHigh: 46, refText: "9 - 46" })).toBe(false);
    expect(decimalMaybeLost({ value: 182, valueText: "182", refLow: 65, refHigh: 99, refText: "65 - 99" })).toBe(false);
    expect(decimalMaybeLost({ value: 0.5, valueText: "<0.5", refLow: 0, refHigh: 5, refText: "0 - 5" })).toBe(false);
    expect(row("Glucose 182 H mg/dL 65 - 99").needsCheck).toBeNull();
  });
  it("a photo line whose unit is no unit of any test is asked to be checked; the same line from a PDF text layer is not", () => {
    expect(row("Platelet Count 20 Makhcumen 15 - 41").needsCheck).toBe("check_implausible");
    const pdf = tidyDraftRows(draftFromText("Platelet Count 2.0 lakh/cumm 1.5 - 4.1", { source: "pdf", fileName: "r.pdf", method: "pdf-text" }).rows)[0];
    expect(pdf.needsCheck).toBeNull();
  });
});
