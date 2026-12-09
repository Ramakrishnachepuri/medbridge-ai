import { describe, expect, it } from "vitest";
import type { LabResult, Report } from "../data/model";
import { explainResult } from "./explain";
import { flagFor } from "./labs";

const mk = (reportId: string, testId: string | null, name: string, value: number | null, unit: string, lo: number | null, hi: number | null): LabResult => {
  const r = { id: Math.random().toString(), profileId: "p", reportId, testId, name, value, valueText: value === null ? "" : String(value), comparator: null, unit, refLow: lo, refHigh: hi, refText: lo !== null && hi !== null ? `${lo} - ${hi}` : null, unreadable: value === null, flag: "unknown" as const };
  return { ...r, flag: flagFor(r) };
};
const rep = (id: string, date: string, results: LabResult[]): Report => ({ id, profileId: "p", date, lab: "", patientName: "", source: "manual", fileName: "", createdAt: date, results });

describe("explainResult", () => {
  const old = rep("a", "2025-12-01", [mk("a", "hemoglobin", "Hemoglobin", 11.4, "g/dL", 12, 15.5)]);
  const now = rep("b", "2026-11-01", [mk("b", "hemoglobin", "Hemoglobin", 12.6, "g/dL", 12, 15.5)]);
  it("explains, compares with the previous result and never says improved", () => {
    const e = explainResult(now.results[0], now, [old, now], { name: "Sita", sex: "female" }, "en");
    expect(e.what).toMatch(/oxygen/);
    expect(e.meaning.join(" ")).toMatch(/within the range printed on your report/);
    expect(e.previous).toBe("It has increased from 11.4 g/dL on 2025-12-01.");
    expect(e.questions[0]).toMatch(/went from 11.4 to 12.6/);
    expect(JSON.stringify(e)).not.toMatch(/improv/i);
  });
  it("handles missing range and first result", () => {
    const r = rep("c", "2026-01-01", [mk("c", "tsh", "TSH", 3, "mIU/L", null, null)]);
    const e = explainResult(r.results[0], r, [r], { name: "Asha", sex: null }, "en");
    expect(e.meaning.join(" ")).toMatch(/does not print a range/);
    expect(e.previous).toMatch(/first saved result/);
    expect(e.questions[0]).toMatch(/no range for TSH/);
  });
  it("unreadable values are not explained", () => {
    const r = rep("d", "2026-01-01", [mk("d", "tsh", "TSH", null, "mIU/L", 0.4, 4)]);
    const e = explainResult(r.results[0], r, [r], { name: "Asha", sex: null }, "en");
    expect(e.meaning).toEqual(["This value could not be read, so it is not explained."]);
  });
  it("works in Telugu and Hindi", () => {
    for (const lang of ["te", "hi"] as const) {
      const e = explainResult(now.results[0], now, [old, now], { name: "Sita", sex: "female" }, lang);
      expect(e.meaning.length).toBeGreaterThan(1);
      expect(e.previous).toContain("11.4");
    }
  });
});
