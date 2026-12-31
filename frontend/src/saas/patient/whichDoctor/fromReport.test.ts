// wire-ux 5.7: the words a saved report hands to Which Doctor, and the in-memory hand-off.
import { afterEach, describe, expect, it } from "vitest";
import type { Report, ReportValue } from "../types";
import { clearWdPrefill, outOfRange, peekWdPrefill, PF, reportPrefill, setWdPrefill } from "./fromReport";
import { EMPTY_FORM, toRequest } from "./logic";
import { WD } from "./text";

const v = (name: string, value_text: string, flag: ReportValue["flag"], extra: Partial<ReportValue> = {}): ReportValue => ({
  name, value: Number(value_text), value_text, unit: "g/dL", ref_low: 12, ref_high: 15, ref_text: null, unreadable: false, flag, provenance: "synthetic", ...extra,
});
const rep = (values: ReportValue[], extra: Partial<Report> = {}): Report => ({ id: "r1", report_date: "2026-03-12", lab_name: "Synthetic Lab", source: "manual", label: "sample_data", values, ...extra });

afterEach(() => clearWdPrefill());

describe("reportPrefill", () => {
  it("names only readable values that are high or low, with the range", () => {
    const r = rep([v("Haemoglobin", "9.1", "low"), v("Glucose", "100", "normal"), v("Platelets", "", "high", { unreadable: true }), v("WBC", "16", "high", { unit: "10^3/uL", ref_low: 4, ref_high: 11 })]);
    expect(outOfRange(r).map((x) => x.name)).toEqual(["Haemoglobin", "WBC"]);
    const p = reportPrefill("en", "p1", r);
    expect(p.text).toMatch(/^My lab report of .+ has values outside the range: Haemoglobin 9\.1 g\/dL \(low, range 12 to 15\); WBC 16 10\^3\/uL \(high, range 4 to 11\)\.$/);
    expect(p.text).not.toContain("Glucose");
    expect(p.text).not.toContain("Platelets");
    expect(p).toMatchObject({ pid: "p1", reportId: "r1", date: "2026-03-12" });
    expect(p.analysis_id).toBeUndefined();
  });
  it("writes Telugu and Hindi", () => {
    const r = rep([v("Haemoglobin", "9.1", "low")]);
    expect(reportPrefill("te", "p1", r).text).toContain("తక్కువ, పరిధి 12 నుండి 15");
    expect(reportPrefill("hi", "p1", r).text).toContain("कम, सीमा 12 से 15");
  });
  it("uses the report's range words when there are no numbers", () => {
    const r = rep([v("TSH", "9", "high", { ref_low: null, ref_high: null, ref_text: "0.4 to 4.0 mIU/L", unit: "mIU/L" })]);
    expect(reportPrefill("en", "p1", r).text).toContain("TSH 9 mIU/L (high, 0.4 to 4.0 mIU/L)");
  });
  it("is empty when nothing is out of range", () => {
    expect(reportPrefill("en", "p1", rep([v("Glucose", "100", "normal")])).text).toBe("");
  });
  it("stays within the box's limit and says how many were left out", () => {
    const many = Array.from({ length: 60 }, (_, i) => v(`Test number ${i}`, "99", "high"));
    const p = reportPrefill("en", "p1", rep(many), 300);
    expect(p.text.length).toBeLessThanOrEqual(300);
    expect(p.text).toMatch(/; and \d+ more\.$/);
    const shown = (p.text.match(/Test number/g) ?? []).length;
    expect(p.text).toContain(`and ${60 - shown} more`);
  });
  it("carries the analysis id when the report has one", () => {
    const p = reportPrefill("en", "p1", { ...rep([v("Haemoglobin", "9.1", "low")]), analysis_id: "a-123" });
    expect(p.analysis_id).toBe("a-123");
    expect(toRequest({ ...EMPTY_FORM, text: p.text, none: true }, "en", p.analysis_id)).toMatchObject({ analysis_id: "a-123", source: "text", no_warning_signs: true });
    expect(toRequest({ ...EMPTY_FORM, text: p.text, none: true }, "en")).not.toHaveProperty("analysis_id");
  });
});

describe("hand-off", () => {
  it("is read only for the same person and is not taken by a peek", () => {
    setWdPrefill(reportPrefill("en", "p1", rep([v("Haemoglobin", "9.1", "low")])));
    expect(peekWdPrefill("p2")).toBeNull();
    expect(peekWdPrefill("p1")?.reportId).toBe("r1");
    expect(peekWdPrefill("p1")?.reportId).toBe("r1");
    clearWdPrefill();
    expect(peekWdPrefill("p1")).toBeNull();
  });
});

describe("words", () => {
  it("have English, Telugu and Hindi and no em or en dashes", () => {
    const all = [...Object.values(PF), WD.fromReportTitle, WD.fromReportSome, WD.fromReportOne, WD.fromReportNone, WD.fromReportButton, WD.fromReportNote];
    for (const t of all) {
      expect(t).toHaveLength(3);
      for (const s of t) {
        expect(s.trim()).not.toBe("");
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});
