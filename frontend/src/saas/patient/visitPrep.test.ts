// M9 restore WP-H (rows 34, 35): questions are made only from the chosen reports, medicines and symptoms.
import { describe, expect, it } from "vitest";
import type { Report } from "./types";
import { buildPrep, rangeOf, summaryText } from "./visitPrep";

const v = (name: string, value_text: string, flag: "low" | "normal" | "high" | "unknown", lo: number | null, hi: number | null, unreadable = false) => ({ name, value: Number(value_text) || null, value_text, unit: "mg/dL", ref_low: lo, ref_high: hi, ref_text: null, unreadable, flag, provenance: "human" });
const rep = (id: string, date: string, values: Report["values"]): Report => ({ id, report_date: date, lab_name: "Synthetic Lab", source: "manual", label: "patient_entered", values });

describe("doctor visit questions", () => {
  const reports = [rep("r1", "2026-12-01", [v("Glucose (synthetic)", "140", "high", 70, 100), v("HDL (synthetic)", "55", "normal", 40, null), v("Vitamin D (synthetic)", "", "unknown", null, null, true), v("Ferritin (synthetic)", "30", "unknown", null, null)])];

  it("lists out-of-range results and asks about them, never about an unreadable value", () => {
    const p = buildPrep(reports, [], "", "en");
    expect(p.outside).toEqual([{ date: "2026-12-01", name: "Glucose (synthetic)", value: "140", unit: "mg/dL", range: "70 to 100 mg/dL", flag: "high" }]);
    expect(p.questions[0]).toBe("My Glucose (synthetic) is 140 mg/dL, which is above the range on my report (70 to 100 mg/dL). What could cause this, and do I need any follow-up?");
    expect(p.questions.some((q) => q.includes("no range for Ferritin"))).toBe(true);
    expect(p.questions.join(" ")).not.toContain("Vitamin D");
    expect(p.questions.slice(-3)).toHaveLength(3);
  });

  it("adds symptoms and each chosen medicine; nothing else", () => {
    const p = buildPrep([], [{ name: "Metformin (synthetic)", strength: "500 mg" }], "tired in the evenings.", "en");
    expect(p.outside).toEqual([]);
    expect(p.questions).toContain("I have noticed: tired in the evenings. Could this be related to my results or medicines, and what should I watch for?");
    expect(p.questions).toContain("I take Metformin (synthetic) 500 mg. Is it still right for me, and which side effects should I watch for?");
    expect(p.questions).toHaveLength(5);
  });

  it("speaks Telugu and Hindi with the v1.1.1 sentences", () => {
    expect(buildPrep(reports, [], "", "te").questions[0]).toContain("Glucose (synthetic)");
    expect(buildPrep(reports, [], "", "hi").questions[0]).not.toBe(buildPrep(reports, [], "", "en").questions[0]);
  });

  it("writes one plain summary for print, share and copy", () => {
    const prep = buildPrep(reports, [{ name: "Metformin (synthetic)", strength: "" }], "", "en");
    const t = summaryText({ name: "Asha (synthetic)", age: 62, conditions: "Diabetes", reports, meds: [{ name: "Metformin (synthetic)", strength: "" }], symptoms: "", prep, lang: "en", today: "2026-12-14" });
    expect(t.split("\n\n")[0]).toBe("Visit summary: Asha (synthetic), 62 years");
    expect(t).toContain("Known conditions: Diabetes");
    expect(t).toContain("- ");
    expect(t).toContain("Above range");
    expect(t).toContain("1. My Glucose");
    expect(t).toContain("Not medical advice.");
    expect(t).not.toContain("\u2014");
    expect(rangeOf({ ref_low: 40, ref_high: null, ref_text: null, unit: "mg/dL" })).toBe("> 40 mg/dL");
  });
});
