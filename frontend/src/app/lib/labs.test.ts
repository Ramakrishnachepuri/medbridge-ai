import { describe, expect, it } from "vitest";
import type { LabResult } from "../data/model";
import { buildTrends, categoryOf, convert, direction, flagFor, previousResult } from "./labs";

let n = 0;
const res = (testId: string | null, name: string, value: number | null, unit: string, lo: number | null = null, hi: number | null = null): LabResult => {
  const r = { id: `x${n++}`, profileId: "p", reportId: "", testId, name, value, valueText: String(value ?? ""), comparator: null, unit, refLow: lo, refHigh: hi, refText: lo !== null || hi !== null ? `${lo ?? ""} - ${hi ?? ""}` : null, unreadable: value === null, flag: "unknown" as const };
  return { ...r, flag: flagFor(r) };
};
const rep = (id: string, date: string, results: LabResult[]) => ({ id, date, results });

describe("convert", () => {
  it("converts glucose and cholesterol with standard factors", () => {
    expect(convert("glucose_fasting", 5.5, "mmol/L", "mg/dL")).toBeCloseTo(99.09, 1);
    expect(convert("ldl", 3.0, "mmol/L", "mg/dL")).toBeCloseTo(116.01, 1);
    expect(convert("ldl", 116.01, "mg/dL", "mmol/L")).toBeCloseTo(3.0, 2);
    expect(convert("creatinine", 88.4, "umol/L", "mg/dL")).toBeCloseTo(1, 5);
    expect(convert("tsh", 2.1, "uIU/mL", "mIU/L")).toBe(2.1);
  });
  it("refuses unknown pairs", () => {
    expect(convert("hba1c", 48, "mmol/mol", "%")).toBeNull();
    expect(convert(null, 1, "mg/dL", "mmol/L")).toBeNull();
    expect(convert("glucose_fasting", 1, "mg/dL", "g/L")).toBeNull();
  });
});

describe("flagFor", () => {
  it("uses only the report range", () => {
    expect(res("hemoglobin", "Hemoglobin", 11.4, "g/dL", 12, 15.5).flag).toBe("low");
    expect(res("hemoglobin", "Hemoglobin", 15.5, "g/dL", 12, 15.5).flag).toBe("normal");
    expect(res("hemoglobin", "Hemoglobin", 16, "g/dL", 12, 15.5).flag).toBe("high");
    expect(res("hemoglobin", "Hemoglobin", 16, "g/dL").flag).toBe("unknown");
    expect(res("hemoglobin", "Hemoglobin", null, "g/dL", 12, 15.5).flag).toBe("unknown");
  });
});

describe("direction", () => {
  it("calls small changes stable and never 'improved'", () => {
    expect(direction(100, 104).direction).toBe("stable");
    expect(direction(100, 110).direction).toBe("increased");
    expect(direction(100, 80).direction).toBe("decreased");
    expect(direction(0, 0).direction).toBe("stable");
  });
});

describe("buildTrends", () => {
  it("sorts out-of-order dates and reports the latest change", () => {
    const t = buildTrends([rep("b", "2026-06-01", [res("hba1c", "HbA1c", 6.4, "%", 4, 5.6)]), rep("a", "2025-12-01", [res("hba1c", "HbA1c", 6.1, "%", 4, 5.6)]), rep("c", "2026-11-01", [res("hba1c", "HbA1c", 6.4, "%", 4, 5.6)])])[0];
    expect(t.points.map((p) => p.date)).toEqual(["2025-12-01", "2026-06-01", "2026-11-01"]);
    expect(t.latestChange?.direction).toBe("stable");
    expect(t.overallChange?.direction).toBe("stable");
  });
  it("a single result has no trend", () => {
    const t = buildTrends([rep("a", "2026-01-01", [res("tsh", "TSH", 3, "mIU/L", 0.4, 4)])])[0];
    expect(t.points.length).toBe(1);
    expect(t.latestChange).toBeNull();
  });
  it("converts safe units to the latest unit and skips unsafe ones", () => {
    const t = buildTrends([
      rep("a", "2025-01-01", [res("glucose_fasting", "Fasting glucose", 6.0, "mmol/L", 3.9, 5.5)]),
      rep("b", "2025-06-01", [res("glucose_fasting", "Fasting glucose", 1.1, "g/L")]),
      rep("c", "2026-01-01", [res("glucose_fasting", "Fasting glucose", 112, "mg/dL", 70, 99)]),
    ])[0];
    expect(t.unit).toBe("mg/dL");
    expect(t.points.length).toBe(2);
    expect(t.points[0].value).toBeCloseTo(108.1, 1);
    expect(t.points[0].converted).toBe(true);
    expect(t.points[0].refHigh).toBeCloseTo(99.09, 1);
    expect(t.skippedUnits).toEqual([{ unit: "g/L", count: 1 }]);
  });
  it("merges exact duplicates and flags same-date conflicts; counts unreadable", () => {
    const t = buildTrends([
      rep("a", "2026-01-01", [res("tsh", "TSH", 3, "mIU/L")]),
      rep("a2", "2026-01-01", [res("tsh", "TSH", 3, "mIU/L")]),
      rep("b", "2026-02-01", [res("tsh", "TSH", 3.5, "mIU/L")]),
      rep("b2", "2026-02-01", [res("tsh", "TSH", 4.5, "mIU/L")]),
      rep("c", "2026-03-01", [res("tsh", "TSH", null, "mIU/L")]),
    ])[0];
    expect(t.duplicatesMerged).toBe(1);
    expect(t.sameDateConflicts).toEqual(["2026-02-01"]);
    expect(t.skippedUnreadable).toBe(1);
    expect(t.points.length).toBe(3);
  });
  it("groups by category", () => {
    expect(categoryOf("ldl")).toBe("cholesterol");
    expect(categoryOf(null)).toBe("other");
  });
});

describe("previousResult", () => {
  it("finds the most recent earlier result for the same test", () => {
    const reports = [rep("a", "2025-01-01", [res("ldl", "LDL", 3, "mmol/L")]), rep("b", "2025-06-01", [res("ldl", "LDL", 120, "mg/dL")]), rep("c", "2026-01-01", [res("ldl", "LDL", 130, "mg/dL")])];
    expect(previousResult(reports, { reportId: "c", date: "2026-01-01", testId: "ldl", name: "LDL", unit: "mg/dL" })).toEqual({ date: "2025-06-01", value: 120, unit: "mg/dL", converted: false });
    const p = previousResult(reports, { reportId: "b", date: "2025-06-01", testId: "ldl", name: "LDL", unit: "mg/dL" }) as { value: number; converted: boolean };
    expect(p.value).toBeCloseTo(116.01, 1);
    expect(p.converted).toBe(true);
    expect(previousResult(reports, { reportId: "a", date: "2025-01-01", testId: "ldl", name: "LDL", unit: "mmol/L" })).toBeNull();
  });
});
