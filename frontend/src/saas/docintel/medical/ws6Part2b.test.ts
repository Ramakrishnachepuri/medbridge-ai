// WS6 part 2 (2027-01-02): regression tests from NEW synthetic cases (none taken from a held-out document).
// Spirometry decimal, % change and FEV1/FVC checks and narrative sections read from a picture (shared with the server
// port: data/samples/docintel/ws6_part2b_cases.json, backend/tests/test_ws6_part2b.py); a poor picture that may be a
// lab report (device only); an upper-bound-only lab result that may have lost a digit (shared cases in
// ocr_checks_cases.json); the card's possible-lab and section "Check on paper" lines.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { draftFromText, plausibility, TEXT_UNSURE_BELOW, uncertainLinesFrom } from "../../../app/lib/extract";
import { catalog } from "../../../demo/parse";
import { tidyDraftRows } from "../../patient/reports/logic";
import { DocResult } from "./DocResult";
import { explain } from "./explain";
import { readMedicalDocument } from "./index";
import { labEvidence, routeUpload } from "./route";
import type { MedDoc } from "./types";

/** The card as HTML (server render, same markup as the device) */
const card = (doc: MedDoc, approved = {}) => renderToStaticMarkup(createElement(DocResult, { doc, exp: explain(doc, "en", approved), lang: "en", where: "device", onStartAgain: () => {} }));
const tag = (html: string, id: string) => new RegExp(`<[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0] ?? "";
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;

const C = JSON.parse(readFileSync(`${import.meta.dirname}/../../../../../data/samples/docintel/ws6_part2b_cases.json`, "utf8"));
const ALL = { SPIROMETRY: true, ECG: true, RADIOLOGY: true, NARRATIVE: true };

describe("WS6 part 2b spirometry checks (shared cases)", () => {
  for (const c of C.spirometry as { id: string; text: string; source: "ocr" | "pdf-text"; expect: [string, string, string | null][] }[])
    it(c.id, () => {
      const d = readMedicalDocument(c.text, { source: c.source, ocrConfidence: c.source === "ocr" ? 85 : undefined });
      expect(d.spirometry.map((r) => [r.param, r.status, r.note ?? null])).toEqual(c.expect);
      // a row asked about keeps no number (shown as printed, Check on paper)
      for (const r of d.spirometry) if (r.status === "uncertain") expect(r.values).toEqual({});
    });
  it("the PEF decimal point lost on a photo (810 for 8.10 in L/s) is never shown as sure", () => {
    const d = readMedicalDocument(C.spirometry.find((x: { id: string }) => x.id === "pef-ls-decimal-lost-ocr").text, { source: "ocr", ocrConfidence: 85 });
    const pef = d.spirometry.find((r) => r.param === "pef")!;
    expect(pef.values.pre).toBeUndefined();
    expect(pef.line).toContain("720");
  });
});

describe("WS6 part 2b narrative and pathology sections read from a picture", () => {
  for (const c of C.narrative as { id: string; text: string; source: "ocr" | "pdf-text"; ocr: number | null; uncertain: string[]; expect: { type: string; sections: [string, number][] } }[])
    it(c.id, () => {
      const d = readMedicalDocument(c.text, { source: c.source, ocrConfidence: c.ocr ?? undefined, uncertainLines: c.uncertain });
      expect({ type: d.type, sections: d.sections.map((s) => [s.key, s.confidence]) }).toEqual(c.expect);
    });
  it("a low-confidence section shows Check on paper and is not used for the explanation", () => {
    const c = C.narrative.find((x: { id: string }) => x.id === "rad-impression-unsure");
    const d = readMedicalDocument(c.text, { source: "ocr", ocrConfidence: 88, uncertainLines: c.uncertain });
    const e = explain(d, "en", ALL);
    expect(JSON.stringify(e.interpretive?.quoted ?? [])).not.toContain("No acute intracranial abnormality");
    const h = card(d, ALL);
    expect(tag(h, "di-section-impression")).toContain('data-status="uncertain"');
    expect(tag(h, "di-section-findings")).toContain('data-status="read"');
    expect(count(h, "di-section-check")).toBe(1);
    expect(count(h, "di-check-help")).toBe(1);
  });
  it("a line with no digit is unsure under the text threshold; number lines keep their own threshold", () => {
    const tl = new Map([["Specimen: Skin, left forearm", TEXT_UNSURE_BELOW - 1], ["Final Diagnosis:", TEXT_UNSURE_BELOW], ["ok", 10]]);
    const lc = new Map([["Hemoglobin 13.2 g/dL 13-17", 61], ["Sodium 139 mmol/L", 59]]);
    expect(uncertainLinesFrom(lc, tl)).toEqual(["Sodium 139 mmol/L", "Specimen: Skin, left forearm"]);
    expect(uncertainLinesFrom(lc)).toEqual(["Sodium 139 mmol/L"]);
  });
});

describe("WS6 part 2b a poor picture that may be a lab report is never silent", () => {
  const poor = { source: "ocr" as const, ocrConfidence: 38 };
  it("lab-like words with a critical-level value: check the paper today", () => {
    const text = "C1TY DIAGN0STIC LAB0RAT0RY\nPotasium 7.9 mmol/L 3.5-5.1\nS0dium 13 mm0l/L\nsmudged text here";
    const r = routeUpload(text, 0, poor);
    expect(r.kind).toBe("doc");
    if (r.kind !== "doc") return;
    expect(r.doc.possibleLab).toEqual({ critical: "check_today", tokens: expect.any(Number) });
    const h = card(r.doc);
    expect(tag(h, "di-possible-lab")).toContain('role="alert"');
    expect(tag(h, "di-possible-lab")).toContain('data-level="check_today"');
    expect(count(h, "di-poor-photo")).toBe(1);
  });
  it("an emergency-level value that may be misread still says check the paper today (never silent, never sure)", () => {
    const r = routeUpload("HOSPITAL LAB REPORT blurred\nGlucose Fasting 38 mg/dL 70-100\nCreatinine 1.0 mg/dL 0.6-1.2", 0, poor);
    expect(r.kind === "doc" && r.doc.possibleLab?.critical).toBe("check_today");
  });
  it("lab-like words with no critical value: the possible-lab safety line", () => {
    const r = routeUpload("rep0rt blurred words\nGlucos mg/dL 70-99\nCreatinin mg/dL 0.6-1.2\nsmudge smudge", 0, poor);
    expect(r.kind).toBe("doc");
    if (r.kind !== "doc") return;
    expect(r.doc.possibleLab?.critical).toBeNull();
    expect(tag(card(r.doc), "di-possible-lab")).toContain('data-level="none"');
  });
  it("no lab-like words: no possible-lab line, the poor-photo line instead", () => {
    const r = routeUpload("ae Nery RAToR g ene sa LE Berea OR rar Ca Sieg disc Ny", 0, poor);
    expect(r.kind === "doc" && r.doc.possibleLab).toBeFalsy();
    expect(r.kind === "doc" && r.doc.quality?.poorPhoto).toBe(true);
  });
  it("almost nothing readable from a picture: the card with the poor-photo line, not a bare message", () => {
    const r = routeUpload("fo", 0, poor);
    expect(r.kind).toBe("doc");
    if (r.kind !== "doc") return;
    expect(r.doc.quality).toEqual({ fromPicture: true, poorPhoto: true, typeUnsure: true });
    const h = card(r.doc);
    expect(count(h, "di-poor-photo")).toBe(1);
    expect(count(h, "di-retake")).toBe(1);
    // a clear picture with almost nothing on it also gets the safety line
    expect(routeUpload("", 0, { source: "ocr", ocrConfidence: 91 }).kind).toBe("doc");
    // clean PDF text with nothing readable is unchanged
    expect(routeUpload("fo", 0, { source: "pdf-text" }).kind).toBe("nothing");
  });
  it("a spirometry or ECG photo is not taken for a possible lab report", () => {
    expect(labEvidence(["Heart rate 160 bpm", "QTc 520 ms", "Sinus tachycardia"]).tokens).toBe(0);
    expect(labEvidence(["FEV1 (L) 3.10 3.35 93", "FVC (L) 3.95 4.10 96", "PEF (L/s) 7.2"]).tokens).toBe(0);
    const r = routeUpload("ECG REPORT blurred\nVent rate 48 bpm\nPR 210 ms QRS 98 ms\nSinus bradycardia", 0, { source: "ocr", ocrConfidence: 45 });
    expect(r.kind === "doc" && r.doc.possibleLab).toBeFalsy();
  });
});

describe("WS6 part 2b upper-bound-only lab result with a possibly lost digit", () => {
  const picture = (text: string) => {
    const d = draftFromText(text, { source: "image", fileName: "tg.jpg", method: "ocr", ocrConfidence: 82 });
    return tidyDraftRows(plausibility(d.rows, catalog()), { reportDate: d.date || null, picture: true });
  };
  it("triglycerides 13 against < 150 on a photo is asked about (133 read as 13)", () => {
    const rows = picture("Triglycerides 13 mg/dL < 150");
    expect(rows[0].testId).toBe("triglycerides");
    expect(rows[0].needsCheck).toBe("check_lost_digit");
    expect(rows[0].valueText).toBe("13");
  });
  it("a usual low triglyceride result is not asked about; clean PDF text is never checked", () => {
    expect(picture("Triglycerides 48 mg/dL < 150")[0].needsCheck ?? null).toBeNull();
    const d = draftFromText("Triglycerides 13 mg/dL < 150", { source: "pdf", fileName: "tg.pdf", method: "pdf-text" });
    expect(tidyDraftRows(plausibility(d.rows, catalog()), { picture: false })[0].needsCheck ?? null).toBeNull();
  });
  it("in mmol/L (not the catalogue's first unit) the mg/dL low end is not applied", () => {
    expect(picture("Triglycerides 1.3 mmol/L < 1.7")[0].needsCheck ?? null).toBeNull();
  });
});
