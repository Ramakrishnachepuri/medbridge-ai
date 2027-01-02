// WS6 (owner 2027-01-01): a lab value printed with an inequality keeps its operator and its number as printed, gets a
// status only when every value it can stand for has that status, and is never read as a bare number; a printed "2.0"
// stays "2.0". Same cases as backend/tests/test_ws6_inequality.py (server and device readers agree).
import { describe, expect, it } from "vitest";
import { computeFlag, parseLine, parseRange, parseText, valueOperator } from "./parse";

const row = (line: string) => {
  const v = parseLine(line);
  return v && { name: v.name, text: v.value_text, value: v.value, cmp: v.comparator, flag: v.flag, range: v.ref?.text ?? null };
};

describe("inequality values", () => {
  it("keeps the operator and the value as printed", () => {
    expect(row("CRP <0.5 mg/L 0 - 1")).toMatchObject({ text: "<0.5", value: 0.5, cmp: "<", flag: "normal" });
    expect(row("Troponin I less than 1.0 ng/mL 0 - 1")).toMatchObject({ name: "Troponin I", text: "less than 1.0", value: 1, cmp: "<", flag: "normal" });
    expect(row("eGFR > 60 mL/min/1.73m2 >60")).toMatchObject({ text: ">60", cmp: ">", flag: "normal" });
    expect(row("TSH <=5 uIU/mL 0.4 - 4.0")).toMatchObject({ name: "TSH", text: "<=5", cmp: "<", flag: "unknown" });
    expect(row("HbA1c >= 6.5 % 4.0 - 6.4")).toMatchObject({ name: "HbA1c", text: ">=6.5", cmp: ">", flag: "high" });
  });

  it("reads the printed ≥ as >= (the reader's normalised text) and never as a bare number", () => {
    const { values } = parseText("Vitamin D ≥ 90 ng/mL 30 - 100\nTroponin I less than 1.0 ng/mL 0 - 1");
    expect(values.map((v) => [v.name, v.value_text, v.comparator, v.flag])).toEqual([
      ["Vitamin D (25-OH)", ">=90", ">", "unknown"],
      ["Troponin I", "less than 1.0", "<", "normal"],
    ]);
    expect(values.every((v) => !/less|than|<|>/.test(v.name))).toBe(true);
  });

  it("gives a status only when it is certain", () => {
    expect(row("Ferritin <5 ng/mL 10 - 20")?.flag).toBe("low"); // every value below 5 is below 10
    expect(row("Ferritin <15 ng/mL 10 - 20")?.flag).toBe("unknown"); // could be 3 (low) or 12 (normal)
    expect(row("CRP <0.5 mg/L 0.2 - 1")?.flag).toBe("unknown"); // could be below 0.2
    expect(row("Lipase >300 U/L 13 - 60")?.flag).toBe("high");
    expect(row("Lipase >30 U/L 13 - 60")?.flag).toBe("unknown");
    const r = parseRange("0 - 1")!;
    expect(computeFlag(1, r, "<")).toBe("normal");
    expect(computeFlag(1, r, "<=")).toBe("normal");
    expect(computeFlag(10, parseRange("10 - 20")!, "<")).toBe("low");
    expect(computeFlag(10, parseRange("10 - 20")!, "<=")).toBe("unknown"); // could be exactly 10, inside the range
    expect(computeFlag(20, parseRange("10 - 20")!, ">")).toBe("high");
    expect(computeFlag(20, parseRange("10 - 20")!, ">=")).toBe("unknown"); // could be exactly 20
    expect(computeFlag(60, parseRange(">60")!, ">=")).toBe("unknown"); // could be exactly 60, not above 60
    expect(computeFlag(90, parseRange(">60")!, ">=")).toBe("normal");
    expect(computeFlag(5, null, "<")).toBe("unknown");
  });

  it("names the operator of a printed value", () => {
    expect(["<0.5", "> 60", "<=5", "≥ 90", "less than 1.0", "More than 5", "7.2"].map(valueOperator)).toEqual(["<", ">", "<=", ">=", "<", ">", null]);
  });

  it("keeps the printed precision", () => {
    expect(row("Urea 2.0 mg/dL 1.5 - 3.0")).toMatchObject({ text: "2.0", value: 2, flag: "normal" });
    expect(row("Creatinine 1.10 mg/dL 0.7 - 1.3")?.text).toBe("1.10");
  });
});
