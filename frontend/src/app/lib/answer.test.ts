import { describe, expect, it } from "vitest";
import type { LabResult, Report } from "../data/model";
import { flagFor } from "./labs";
import { buildContext, fromYourData, testsInQuestion } from "./answer";

const r = (date: string, testId: string, name: string, value: number, unit: string, lo: number, hi: number): Report => {
  const x = { id: "x", profileId: "p", reportId: date, testId, name, value, valueText: String(value), comparator: null, unit, refLow: lo, refHigh: hi, refText: `${lo} - ${hi}`, unreadable: false, flag: "unknown" as const };
  return { id: date, profileId: "p", date, lab: "", patientName: "Secret Name", source: "manual", fileName: "", createdAt: date, results: [{ ...x, flag: flagFor(x) } as LabResult] };
};

describe("assistant helpers", () => {
  it("finds tests in English, Tenglish and Hinglish questions", () => {
    expect(testsInQuestion("What does HbA1c measure?")).toEqual(["hba1c"]);
    expect(testsInQuestion("sugar ekkuva unte emi avutundi")).toEqual(["glucose_fasting", "hba1c"]);
    expect(testsInQuestion("thyroid kya hota hai")).toEqual(["tsh"]);
    expect(testsInQuestion("is my ldl cholesterol ok")).toContain("ldl");
  });
  it("uses the latest saved value with its own range", () => {
    const reps = [r("2025-01-01", "hba1c", "HbA1c", 6.1, "%", 4, 5.6), r("2026-01-01", "hba1c", "HbA1c", 5.4, "%", 4, 5.6)];
    expect(fromYourData("what is my hba1c", reps, "en")).toBe("HbA1c on 2026-01-01: 5.4 % (Within range; range on report 4 - 5.6).");
    expect(fromYourData("what is ferritin", reps, "en")).toBeNull();
  });
  it("context for the server carries values but no names", () => {
    const ctx = buildContext({ id: "p", name: "Secret Name", age: 60, dob: null, relationship: "self", language: "en", sex: "female", conditions: "", notes: "", createdAt: "", updatedAt: "" }, [r("2026-01-01", "tsh", "TSH", 2, "mIU/L", 0.4, 4)], [], 60);
    expect(JSON.stringify(ctx)).not.toContain("Secret");
    expect(ctx.results[0]).toEqual({ test: "TSH", value: "2", unit: "mIU/L", range: "0.4 - 4", date: "2026-01-01" });
  });
});
