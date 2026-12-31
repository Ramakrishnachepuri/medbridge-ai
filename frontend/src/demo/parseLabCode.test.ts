// UAT 2026-12-31 (saas-uat-triage): parseLine with a performing-lab code column, comparators written "<=", a previous
// result with its date, and results that are ranges. Synthetic lines only.
import { describe, expect, it } from "vitest";
import { parseLine } from "./parse";

const pick = (l: string) => {
  const v = parseLine(l);
  return v && [v.value, v.unit, v.ref?.text ?? null, v.flag];
};

describe("parseLine and lab codes", () => {
  it.each([
    ["WBC 01 7.3 x10E3/uL 3.4-10.8", [7.3, "x10E3/uL", "3.4 - 10.8", "normal"]],
    ["ALT (SGPT) 01 57 High IU/L 0-44", [57, "IU/L", "0 - 44", "high"]],
    ["BUN 01 4 Low mg/dL 6-20", [4, "mg/dL", "6 - 20", "low"]],
    ["Homocyst(e)ine 02 15.2 High umol/L 0.0-14.5", [15.2, "umol/L", "0.0 - 14.5", "high"]],
    ["Hemoglobin 01 11.1 Low 12.4 06/02/2025 g/dL 11.6-15.9", [11.1, "g/dL", "11.6 - 15.9", "low"]],
    ["Eosinophils 01 % 01 - 06", [1, "%", "01 - 06", "normal"]],
    ["Basophils 01 00 - 02", [1, "", "00 - 02", "normal"]],
    ["Haemoglobin 13.6 g/dL 13.0 - 17.0", [13.6, "g/dL", "13.0 - 17.0", "normal"]],
  ])("%s", (line, exp) => expect(pick(line)).toEqual(exp));

  it.each(["Bilirubin 01 Negative Negative", "WBC 01 None seen /hpf 0-5", "RBC 01 0-2 /hpf 0-2", "Hemoglobin 13.0 - 17.0"])("%s is not read as a value", (line) => {
    expect(parseLine(line)).toBeNull();
  });

  it("a <= comparator keeps its sign", () => {
    const v = parseLine("Specific Gravity 01 <=1.005 Abnormal 1.005-1.030")!;
    expect([v.value_text, v.comparator, v.unit]).toEqual(["<=1.005", "<", ""]);
  });

  it("a second plain number with no unit leaves the row without a range (status asked, never a guess)", () => {
    const v = parseLine("Hemoglobin 14.2 15.9 13.0-17.7")!;
    expect([v.value, v.ref, v.flag]).toEqual([14.2, null, "unknown"]);
  });
});
