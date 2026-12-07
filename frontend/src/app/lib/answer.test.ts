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
  it("context keeps the newest 40 results and at most 15 medicines", () => {
    const reps = Array.from({ length: 50 }, (_, i) => r(`2026-01-${String((i % 28) + 1).padStart(2, "0")}`, "tsh", "TSH", i, "mIU/L", 0.4, 4)).map((x, i) => ({ ...x, id: `r${i}` }));
    const meds = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, profileId: "p", name: `Med${i}`, strength: "", schedule: null, notes: "", source: "manual" as const, createdAt: "" }));
    const ctx = buildContext({ id: "p", name: "N", age: 1, dob: null, relationship: "self", language: "en", sex: null, conditions: "", notes: "", createdAt: "", updatedAt: "" }, reps, meds, 1);
    expect(ctx.results.length).toBe(40);
    expect(ctx.medicines.length).toBe(15);
  });
});
