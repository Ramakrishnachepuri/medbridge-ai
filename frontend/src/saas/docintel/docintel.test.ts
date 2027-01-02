// wire-docs: the reading screen's pure rules. A value that could not be read never shows a number (3.3, 3.4), every
// value names its page and line (4.3), a change is worded only from the two values the server compared (4.6), the
// urgency is never lowered, records in the prescription and medicine folders offer the medicine read (1.11, 11.2),
// device lines below confidence 60 are sent as unsure, and every new string exists in EN, TE and HI with no em or en
// dash. The client asks GET /auth/options once and calls nothing while a flag is off.
import { describe, expect, it, vi } from "vitest";
import type { Measurement, ReportReading } from "./api";
import { HttpDocIntel } from "./api";
import { changeText, confidencePct, errorKey, isHandwritten, isUnclear, offerFor, sourceText, statusKey, unsureLines, urgencyKey, urgencyOf, valueText } from "./logic";
import { DIT, dit } from "./text";

const m = (o: Partial<Measurement>): Measurement => ({ name: "Haemoglobin", value: 11.2, value_text: "11.2", unit: "g/dL", status: "low", source_page: 1, source_line: "Haemoglobin 11.2 g/dL 12.0 - 15.5", ...o });

describe("values", () => {
  it("shows a read value with its unit and never a number for an unclear one", () => {
    expect(valueText(m({}))).toBe("11.2 g/dL");
    const u = m({ value: null, value_text: null, status: "cannot_determine", unclear_reason: "the reader was unsure of this line" });
    expect(valueText(u)).toBe("");
    expect(isUnclear(u)).toBe(true);
    expect(isUnclear(m({}))).toBe(false);
    // a status of cannot_determine hides the number even if one arrived
    expect(valueText(m({ status: "cannot_determine" }))).toBe("");
  });
  it("names the page and the line each value came from", () => {
    expect(sourceText("en", m({}))).toBe("From page 1: Haemoglobin 11.2 g/dL 12.0 - 15.5");
    expect(sourceText("hi", m({ source_page: 2 }))).toContain("2");
    expect(sourceText("en", m({ source_line: null }))).toBe("");
  });
  it("maps statuses and keeps unknown ones neutral", () => {
    expect(statusKey("low")).toBe("st_low");
    expect(statusKey("normal")).toBe("st_normal");
    expect(statusKey("weird")).toBe("st_unknown");
  });
});

describe("comparison and urgency", () => {
  it("words a change only from the two values given", () => {
    const t = changeText("en", { name: "Haemoglobin", unit: "g/dL", now: "11.2", before: "12.4", before_date: "2026-06-01", change: "lower" });
    expect(t).toBe("Haemoglobin: was 12.4 g/dL on 2026-06-01, now 11.2 g/dL (lower)");
  });
  it("never lowers the urgency between the stored row and the answer", () => {
    const base = { id: "a", document_id: "d", kind: "report", status: "succeeded" } as ReportReading;
    expect(urgencyOf({ ...base, urgency: "emergency", answers: { a11_urgency: { tier: "routine" } } })).toBe("emergency");
    expect(urgencyOf({ ...base, urgency: "routine", answers: { a11_urgency: { tier: "within_24_hours" } } })).toBe("within_24_hours");
    expect(urgencyOf({ ...base, urgency: null, answers: null })).toBeNull();
    expect(urgencyKey("emergency")).toBe("emergency");
    expect(urgencyKey("within_1_2_weeks")).toBe("urgency_within_1_2_weeks");
    expect(urgencyKey("unknown_tier")).toBeNull();
  });
  it("shows a confidence as a whole percent", () => {
    expect(confidencePct(0.987)).toBe("99%");
    expect(confidencePct(2)).toBe("100%");
  });
});

describe("what a record offers", () => {
  it("offers the medicine read in the prescription and medicine folders", () => {
    expect(offerFor("printed_prescriptions", "other")).toBe("medicines");
    expect(offerFor("handwritten_prescriptions", null)).toBe("medicines");
    expect(offerFor("medicine_photos", null)).toBe("medicines");
    expect(offerFor("other", "medicine_photo")).toBe("medicines");
    expect(offerFor("medical_reports", "written_report")).toBe("report");
    expect(isHandwritten("handwritten_prescriptions", null)).toBe(true);
    expect(isHandwritten("printed_prescriptions", "prescription_printed")).toBe(false);
  });
  it("maps server refusals to plain words", () => {
    expect(errorKey("rate_limited")).toBe("rateLimited");
    expect(errorKey("credits_needed")).toBe("credits");
    expect(errorKey("medicine_reads_off")).toBe("medsOff");
    expect(errorKey("read_on_device")).toBe("noText");
    expect(errorKey(undefined)).toBe("error");
  });
  it("sends lines below confidence 60 as unsure", () => {
    const lc = new Map([["Platelet Count 2.5 lakh/cumm 1.5 - 4.5", 41], ["Haemoglobin 11.2 g/dL", 92], ["ab", 10]]);
    expect(unsureLines(lc)).toEqual(["Platelet Count 2.5 lakh/cumm 1.5 - 4.5"]);
    expect(unsureLines(null)).toEqual([]);
  });
});

describe("strings", () => {
  it("has every key in English, Telugu and Hindi, with no em or en dash", () => {
    for (const [k, v] of Object.entries(DIT)) {
      expect(v.te, k).toBeTruthy();
      expect(v.hi, k).toBeTruthy();
      if (k === "langNote") expect(v.en, k).toBe(""); // the review note is shown only in Telugu and Hindi
      else expect(v.en, k).toBeTruthy();
      for (const s of Object.values(v)) expect(/[\u2013\u2014]/.test(s), k).toBe(false);
    }
    expect(dit("te", "langNote")).toContain("AI");
    expect(dit("en", "fromLine", { p: 3, line: "x" })).toBe("From page 3: x");
  });
});

describe("client", () => {
  it("asks auth/options once and reports both flags off without calling a reading route", async () => {
    const request = vi.fn().mockResolvedValue({ document_analysis: false, medicine_reads: false, records_library: true });
    const requestWith = vi.fn();
    const api = new HttpDocIntel({ request, requestWith } as never);
    expect(await api.served()).toEqual({ analysis: false, medicines: false });
    expect(await api.served()).toEqual({ analysis: false, medicines: false });
    expect(request).toHaveBeenCalledTimes(1);
    expect(requestWith).not.toHaveBeenCalled();
  });
  it("sends the device text in the body with an Idempotency-Key, never in the address", async () => {
    const requestWith = vi.fn().mockResolvedValue({ id: "a1", kind: "report" });
    const api = new HttpDocIntel({ request: vi.fn(), requestWith } as never);
    await api.analyse("doc 1", { pages: ["Haemoglobin 11.2"], uncertain: [], engine: "tesseract_device", language: "en" }, "k-12345678");
    const [method, path, body, headers] = requestWith.mock.calls[0];
    expect(method).toBe("POST");
    expect(path).toBe("/documents/doc%201/analyses");
    expect(path).not.toContain("Haemoglobin");
    expect(body.pages).toEqual(["Haemoglobin 11.2"]);
    expect(headers).toEqual({ "Idempotency-Key": "k-12345678" });
  });
});

describe("document type names (WS4 handoff)", () => {
  it("every known type has Telugu and Hindi words, English keeps the server label, an unknown type keeps it too", async () => {
    const { DOC_TYPE_NAMES, docTypeName } = await import("./text");
    for (const [k, v] of Object.entries(DOC_TYPE_NAMES)) {
      expect(v.te && v.hi && v.te !== v.en && v.hi !== v.en, k).toBeTruthy();
      expect(`${v.te}${v.hi}`).not.toMatch(/[\u2013\u2014]/);
    }
    expect(docTypeName("blood_test", "blood test report", "hi")).toBe("ख़ून की जाँच की रिपोर्ट");
    expect(docTypeName("blood_test", "blood test report", "en")).toBe("blood test report");
    expect(docTypeName("other", "Sleep study", "te")).toBe("Sleep study");
  });
});
