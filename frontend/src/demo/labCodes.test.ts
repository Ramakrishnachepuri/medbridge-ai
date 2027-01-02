// rc2 lab-code fix (2027-01-02): a lab's own test code beside the name is dropped before the catalogue match on every
// route (clean PDF text, scanned PDF, photo), the same rule as backend reports/catalog.py, so the reviewed critical
// floor applies. Shared synthetic cases with backend/tests/test_rc2_lab_codes.py: data/samples/lab-codes.json.
import { describe, expect, it } from "vitest";
import cases from "../../../data/samples/lab-codes.json";
import { matchTest, parseLine, stripLabCodes } from "./parse";
import { criticalLevel, tolerantLine } from "../app/lib/ocrChecks";
import { draftFromText } from "../app/lib/extract";

const draft = (text: string, method: "pdf-text" | "pdf-ocr" | "ocr") => {
  const lc = new Map<string, number>();
  for (const ln of text.split("\n")) if (/\d/.test(ln)) lc.set(ln.replace(/\s+/g, " ").trim(), 92);
  return draftFromText(text, { source: method === "ocr" ? "image" : "pdf", fileName: "r", method, lineConfidence: method === "pdf-text" ? null : lc, ocrConfidence: method === "pdf-text" ? null : 92 });
};

describe("lab codes beside the test name (TS/Python parity cases)", () => {
  it.each(cases.strip as [string, string][])("strip %s", (name, exp) => expect(stripLabCodes(name)).toBe(exp));
  it.each(cases.match as [string, string | null][])("match %s", (name, exp) => expect(matchTest(name)?.id ?? null).toBe(exp));
  it.each(cases.critical_lines as [string, string, string | null][])("clean text line %s", (line, id, level) => {
    const v = parseLine(line)!;
    expect(v.test_id).toBe(id);
    expect(criticalLevel([{ testId: v.test_id, name: v.name, valueText: v.value_text, value: v.value, unit: v.unit }])).toBe(level);
  });
  it.each(cases.critical_lines as [string, string, string | null][])("picture route line %s", (line, id) => {
    const t = tolerantLine(line);
    if (t) {
      expect(parseLine(t.line)?.test_id).toBe(id);
      expect(t.lookalike).toBe(false);
    }
  });
  it.each(["T3", "T4", "Total T3", "Free T4", "B12", "HbA1c", "25-OH Vitamin D", "CA 125", "CA125", "CD4", "CD4 Count", "CO2"])("a real name with digits is kept: %s", (name) => expect(stripLabCodes(name)).toBe(name));
});

describe("every route raises the critical line for a coded row", () => {
  it.each(["pdf-text", "pdf-ocr", "ocr"] as const)("%s", (method) => {
    const d = draft(cases.pages[0], method);
    const ids = d.rows.map((r) => r.testId);
    for (const id of ["hemoglobin", "platelets", "sodium", "potassium", "creatinine"]) expect(ids).toContain(id);
    expect(criticalLevel(d.rows)).toBe("emergency");
    const hb = d.rows.find((r) => r.testId === "hemoglobin")!;
    expect(criticalLevel([hb])).toBe("doctor_today");
  });
  it.each(["pdf-text", "pdf-ocr", "ocr"] as const)("a normal coded haemoglobin raises nothing (%s)", (method) => {
    expect(criticalLevel(draft("Lab (synthetic)\nHGB07   Hemoglobin   13.9   g/dL   12.0 - 15.5\n", method).rows)).toBeNull();
  });
});
