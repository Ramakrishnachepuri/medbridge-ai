// M9 reports (UAT-03): the v1 device reader and review rules on the synthetic sample reports
// (data/samples/reports, made by scripts/make_samples.py; truth in data/samples/family.json), as the SaaS
// records use them: extraction, review and correction, what is sent to the server, trends, and the
// EN/TE/HI explanations with their safety lines. Synthetic data only.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalog } from "../../../demo/parse";
import { itemsToLines } from "../../../demo/pdf";
import { draftFromText, plausibility, sniff } from "../../../app/lib/extract";
import { explainResult } from "../../../app/lib/explain";
import { tr } from "../../../app/i18n/strings";
import type { Report } from "../types";
import { canUseCamera } from "./camera";
import { applyEdit, countsOf, fixOf, newEditRow, plainDates, SAMPLE_REPORTS, sampleLabel, toEdit, toLabResult, toReportIn, toV1, trendSentences, trendsOf, validate } from "./logic";
import { R_STRINGS, rt } from "./text";
import { countryFor, emergencyEdu, viewerCountry } from "./emergency";

const DIR = "../data/samples/reports";
const family = JSON.parse(readFileSync("../data/samples/family.json", "utf8")) as { members: { id: string; reports: { date: string; panels: (string | number)[][] }[] }[] };

async function pdfText(file: string): Promise<{ text: string; pages: string[] }> {
  // the same pdf.js text layer and line rebuilding as the browser (src/demo/pdf.ts), with the Node build
  const m = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = m.getDocument({ data: new Uint8Array(readFileSync(`${DIR}/${file}`)), verbosity: 0 });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    const items = (c.items as { str?: string; transform: number[]; width: number }[]).filter((x) => typeof x.str === "string").map((x) => ({ str: x.str!, x: x.transform[4], y: x.transform[5], w: x.width }));
    pages.push(itemsToLines(items).join("\n"));
  }
  await task.destroy();
  return { text: pages.join("\n"), pages };
}
const pdfDraft = async (f: string) => {
  const r = await pdfText(f);
  return draftFromText(r.text, { source: "pdf", fileName: f, method: "pdf-text", pages: r.pages });
};

describe("M9 reports: reading the synthetic sample reports", () => {
  const pdfs = readdirSync(DIR).filter((f) => /^(arjun|sita|venkat)-\d{4}-\d{2}-\d{2}\.pdf$/.test(f));
  it("there are nine text PDFs, three people on three dates", () => expect(pdfs).toHaveLength(9));
  for (const f of pdfs) {
    it(`${f}: every printed value, unit and date is read exactly`, async () => {
      const [, who, date] = /^([a-z]+)-(\d{4}-\d{2}-\d{2})\.pdf$/.exec(f)!;
      const truth = family.members.find((m) => m.id === who)!.reports.find((r) => r.date === date)!;
      const d = await pdfDraft(f);
      expect(d.date).toBe(date);
      expect(d.dateUncertain).toBe(false);
      expect(d.lab).toContain("fictional lab");
      expect(d.rows.map((r) => [r.value, r.unit])).toEqual(truth.panels.map((p) => [p[1], p[2]]));
      expect(d.rows.every((r) => r.testId !== null && !r.unreadable)).toBe(true);
    });
  }
  it("the sample photo (sita-2026-11-22.png): the OCR text gives the nine values of the PDF from the same day", async () => {
    const rec = JSON.parse(readFileSync("../data/recorded/ocr/sita-2026-11-22.png.json", "utf8")) as { meta: { report_date: string }; values: { line: string; test_id: string; value: number }[] };
    const text = [`Report Date: ${rec.meta.report_date}`, ...rec.values.map((v) => v.line)].join("\n");
    const conf = new Map(rec.values.map((v) => [v.line.replace(/\s+/g, " ").trim(), 91]));
    const d = draftFromText(text, { source: "image", fileName: "sita-2026-11-22.png", method: "ocr", lineConfidence: conf, ocrConfidence: 91 });
    expect(d.rows.map((r) => [r.testId, r.value])).toEqual(rec.values.map((v) => [v.test_id, v.value]));
    const pdf = await pdfDraft("sita-2026-11-22.pdf");
    expect(d.rows.map((r) => r.value)).toEqual(pdf.rows.map((r) => r.value));
    expect(d.date).toBe("2026-11-22");
  });
  it("a number the OCR was unsure about is left empty for the person to type, never guessed", () => {
    const d = draftFromText("HbA1c 6.4 % 4.0 - 5.6\nTSH 2.6 mIU/L 0.4 - 4.0", { source: "image", fileName: "x.png", method: "ocr", lineConfidence: new Map([["HbA1c 6.4 % 4.0 - 5.6", 41], ["TSH 2.6 mIU/L 0.4 - 4.0", 88]]), ocrConfidence: 64 });
    const [a, t] = d.rows;
    expect([a.unreadable, a.value, a.flag]).toEqual([true, null, "unknown"]);
    expect([t.unreadable, t.value, t.flag]).toEqual([false, 2.6, "normal"]);
  });
  it("the quality-issues sample: an implausible number gets a please-check note, a missing range is not flagged", async () => {
    const d = await pdfDraft("quality-issues-sample.pdf");
    const rows = plausibility(d.rows, catalog());
    expect(rows.some((r) => r.needsCheck === "check_implausible")).toBe(true);
    expect(rows.filter((r) => r.refLow === null && r.refHigh === null).every((r) => r.flag === "unknown")).toBe(true);
  });
  it("file types are told apart by their first bytes, not the name", () => {
    expect(sniff(new Uint8Array(readFileSync(`${DIR}/sita-2026-11-22.pdf`)).slice(0, 12))).toBe("pdf");
    expect(sniff(new Uint8Array(readFileSync(`${DIR}/sita-2026-11-22.png`)).slice(0, 12))).toBe("png");
    expect(sniff(new TextEncoder().encode("hello world!"))).toBe("unknown");
  });
  it("the sample buttons name files that exist", () => {
    for (const s of SAMPLE_REPORTS) expect(readdirSync(DIR)).toContain(s);
  });
  it("the sample buttons say the kind of file and its date in plain words, never the file name or an ISO date", () => {
    expect(sampleLabel("sita-2025-12-12.pdf", "en")).toBe("Sample PDF, 12 Dec 2025");
    expect(sampleLabel("sita-2026-11-22.png", "en")).toBe("Sample photo, 22 Nov 2026");
    for (const lang of ["en", "te", "hi"] as const)
      for (const s of SAMPLE_REPORTS) {
        const l = sampleLabel(s, lang);
        expect(l).not.toMatch(/\d{4}-\d{2}-\d{2}|sita|\.pdf|\.png/i);
        expect(l).toContain(rt(lang, s.endsWith(".png") ? "samplePhoto" : "samplePdf"));
      }
  });
});

describe("M9 reports: review, correction and what is saved", () => {
  it("typing a corrected value works the flag out again from the range on the report", async () => {
    const d = await pdfDraft("sita-2026-11-22.pdf");
    const hb = toEdit(d.rows.find((r) => r.testId === "hemoglobin")!);
    expect(hb.flag).toBe("low");
    const fixed = applyEdit(hb, { valueInput: "12.9" });
    expect([fixed.value, fixed.flag, fixed.edited]).toEqual([12.9, "normal", true]);
    const range = applyEdit(fixed, { highInput: "12.5" });
    expect([range.flag, range.refText]).toEqual(["high", null]);
    const unread = applyEdit(range, { markUnreadable: true, valueInput: "" });
    expect([unread.value, unread.flag]).toEqual([null, "unknown"]);
  });
  it("validation: a date not in the future, a name, a number or Unreadable, low below high", () => {
    const r = { ...newEditRow(), name: "", valueInput: "x", lowInput: "5", highInput: "1" };
    const e = validate("2026-12-20", [r], "2026-12-15");
    expect(e).toEqual({ date: "r_date_future", [`${r.id}-name`]: "err_row_name", [`${r.id}-value`]: "err_row_value", [`${r.id}-range`]: "err_row_range" });
    expect(validate("2026-12-01", [{ ...r, name: "TSH", markUnreadable: true, lowInput: "", highInput: "" }], "2026-12-15")).toEqual({});
    expect(validate("", [], "2026-12-15")).toEqual({ date: "r_date_required", rows: "err_no_rows" });
  });
  it("only the confirmed values are sent: no file, no file name, no text the reader saw, no patient name", async () => {
    const d = await pdfDraft("sita-2026-11-22.pdf");
    const rows = d.rows.map(toEdit);
    rows[0] = applyEdit(rows[0], { valueInput: "12.1" });
    const body = toReportIn(d, d.date, d.lab, rows);
    expect(Object.keys(body).sort()).toEqual(["lab_name", "report_date", "source", "values"]);
    expect(body.source).toBe("pdf");
    expect(JSON.stringify(body)).not.toMatch(/Sita|DEMO-SITA|sita-2026|Sample ID/);
    expect(body.values[0]).toMatchObject({ name: "Hemoglobin", value_text: "12.1", unit: "g/dL", ref_low: 12, ref_high: 15.5, test_id: "hemoglobin", edited: true, unreadable: false });
    expect(body.values[1]).toMatchObject({ test_id: "hematocrit", edited: false });
  });
  it("a saved value opens its correction form as saved, unreadable values stay empty", () => {
    expect(fixOf({ id: "v", name: "HbA1c", value: 7.2, value_text: "7.2", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "device_ocr" })).toEqual({ name: "HbA1c", value_text: "7.2", unit: "%", ref_low: 4, ref_high: 5.6, unreadable: false });
    expect(fixOf({ name: "Hb", value: null, value_text: "", unit: "g/dL", ref_low: null, ref_high: null, ref_text: null, unreadable: true, flag: "unknown", provenance: "device_ocr" }).value_text).toBe("");
  });
});

async function savedSita(): Promise<Report[]> {
  const out: Report[] = [];
  for (const f of ["sita-2025-12-12.pdf", "sita-2026-06-18.pdf", "sita-2026-11-22.pdf"]) {
    const d = await pdfDraft(f);
    out.push({ id: f, report_date: d.date, lab_name: d.lab, source: "pdf", label: "device_ocr_confirmed", values: d.rows.map((r, i) => ({ id: `${f}-${i}`, test_id: r.testId, name: r.name, value: r.value, value_text: r.valueText, unit: r.unit, ref_low: r.refLow, ref_high: r.refHigh, ref_text: r.refText, unreadable: r.unreadable, flag: r.flag, provenance: "device_ocr" })) });
  }
  return out;
}

describe("M9 reports: results over time and explanations", () => {
  it("three saved reports give one trend per test with three points, oldest first", async () => {
    const t = trendsOf(await savedSita());
    const a1c = t.find((x) => x.testId === "hba1c")!;
    expect(a1c.points.map((p) => [p.date, p.value])).toEqual(
      family.members.find((m) => m.id === "sita")!.reports.map((r) => [r.date, r.panels.find((p) => p[0] === "HbA1c")![1]]),
    );
    expect(a1c.latestChange).not.toBeNull();
    const en = trendSentences(a1c, "en");
    expect(en.at(-1)).toBe(tr("tl_change_note", "en"));
    expect(trendSentences(a1c, "te").join(" ")).toMatch(/[\u0C00-\u0C7F]/);
    expect(trendSentences(a1c, "hi").join(" ")).toMatch(/[\u0900-\u097F]/);
  });
  it("explanations in English, Telugu and Hindi come only from the saved values and the cached library text", async () => {
    const reps = await savedSita();
    const last = reps[2];
    const v = last.values.find((x) => x.test_id === "hba1c")!;
    for (const lang of ["en", "te", "hi"] as const) {
      const e = explainResult(toLabResult(v, last.id, 3), { id: last.id, date: last.report_date }, toV1(reps).map((r) => ({ ...r, profileId: "", lab: "", patientName: "", source: "pdf" as const, fileName: "", createdAt: "" })), { name: "Sita (synthetic)", sex: "female" }, lang);
      expect(e.meaning.join(" ")).toContain(tr("ex_high", lang));
      expect(e.meaning.join(" ")).toContain(tr("ex_outside_note", lang));
      expect(e.previous).toContain(String(reps[1].values.find((x) => x.test_id === "hba1c")!.value));
      expect(e.what).toBe(catalog().hba1c.about[lang] ?? catalog().hba1c.about.en);
      // never a diagnosis or a dose
      expect([e.what, ...e.meaning, e.previous, ...e.questions].join(" ")).not.toMatch(/\b(you have diabetes|take \d+ ?mg|increase your dose|stop taking)\b/i);
    }
  });
  it("dates inside an explanation are plain words in the chosen language, never an ISO date", () => {
    expect(plainDates("It has increased from 6.1 % on 2025-12-12.", "en")).toBe("It has increased from 6.1 % on 12 Dec 2025.");
    for (const lang of ["te", "hi"] as const) {
      const out = plainDates("6.1 % 2025-12-12", lang);
      expect(out).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(out).toContain("2025");
    }
  });
  it("the safety lines exist in all three languages; Telugu and Hindi say they are AI-written and not reviewed", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      expect(tr("disclaimer_short", lang).length).toBeGreaterThan(10);
      // v1.1.1: the emergency line names the numbers of the confirmed country only, and none until it is known.
      expect(emergencyEdu("IN", lang)).toMatch(/108/);
      expect(emergencyEdu("US", lang)).toMatch(/911/);
      expect(emergencyEdu("US", lang)).not.toMatch(/108|112/);
      expect(/\d/.test(emergencyEdu(null, lang))).toBe(false);
      expect(rt(lang, "noDiagnosis").length).toBeGreaterThan(10);
    }
    expect(rt("te", "langNote")).toMatch(/AI/);
    expect(rt("hi", "langNote")).toMatch(/AI/);
    expect(rt("en", "noDiagnosis")).toMatch(/does not diagnose/);
  });
  it("emergency numbers only for a confirmed country (v1.1.1; SaaS: the viewer's own profile says in India, as Ask MedBridge); not known gives no number at all", () => {
    // not known: no profile (a brand-new sign-up), a profile not in India, or no answer
    for (const profiles of [[], [{ in_india: false, guardian: false }]]) expect(viewerCountry(profiles)).toBeNull();
    expect(countryFor(null)).toBeNull();
    // the viewer's own profile counts, not a profile they look after; with only a dependant, that one
    expect(viewerCountry([{ in_india: false, guardian: true }, { in_india: true, guardian: false }])).toBe("IN");
    expect(viewerCountry([{ in_india: true, guardian: true }, { in_india: false, guardian: false }])).toBeNull();
    expect(viewerCountry([{ in_india: true, guardian: true }])).toBe("IN");
    for (const lang of ["en", "te", "hi"] as const) {
      for (const c of [null, undefined, "XX"]) {
        const line = emergencyEdu(c, lang);
        expect(line.length).toBeGreaterThan(10);
        expect(line).not.toMatch(/\d/);
      }
      const india = emergencyEdu("IN", lang);
      expect(india).toMatch(/112/);
      expect(india).toMatch(/108/);
      expect(india).not.toMatch(/911/);
    }
    expect(emergencyEdu(null, "en")).toBe("In an emergency, contact your local emergency services straight away.");
    expect(emergencyEdu("IN", "en")).toBe("In an emergency, call 112 or 108 straight away.");
  });
  it("the new words have English, Telugu and Hindi, plain words, no long dashes and no technical terms", () => {
    for (const [k, v] of Object.entries(R_STRINGS)) {
      if (k !== "langNote") expect(v.every((x) => x.length > 0), k).toBe(true);
      for (const x of v) expect(x, k).not.toMatch(/\u2014|\u2013|tenant|RLS|scope|OCR|API|upload to server|HIPAA|compliant/i);
    }
  });
});

const rep = (id: string, date: string, values: Partial<Report["values"][number]>[]): Report => ({
  id, report_date: date, lab_name: "Synthetic Lab", source: "manual", label: "patient_entered",
  values: values.map((v, i) => ({ id: `${id}-${i}`, name: "Fasting glucose", test_id: "glucose_fasting", value: null, value_text: "", unit: "mg/dL", ref_low: null, ref_high: null, ref_text: null, unreadable: false, flag: "unknown", provenance: "human", ...v })),
});

describe("M9 reports: trend data handling (v1 labs.ts rules)", () => {
  it("out-of-order reports are drawn oldest first; mmol/L is converted to mg/dL with the standard factor; an unsafe unit is left out and said so", () => {
    const t = trendsOf([
      rep("c", "2026-11-01", [{ value: 120, value_text: "120", unit: "mg/dL", ref_low: 70, ref_high: 99, flag: "high" }]),
      rep("a", "2026-01-01", [{ value: 5.5, value_text: "5.5", unit: "mmol/L", ref_low: 3.9, ref_high: 5.5, flag: "normal" }]),
      rep("b", "2026-06-01", [{ value: 100, value_text: "100", unit: "mg/L", flag: "unknown" }]),
    ]).find((x) => x.testId === "glucose_fasting")!;
    expect(t.points.map((p) => p.date)).toEqual(["2026-01-01", "2026-11-01"]);
    expect(t.points[0]).toMatchObject({ value: 99.09, converted: true, originalValue: 5.5, originalUnit: "mmol/L" });
    expect(t.skippedUnits).toEqual([{ unit: "mg/L", count: 1 }]);
    expect(trendSentences(t, "en").join(" ")).toContain("has increased");
  });
  it("same date twice: the same value counts once, different values are both kept and flagged for the person to check", () => {
    const t = trendsOf([
      rep("a", "2026-01-01", [{ value: 110, value_text: "110" }]),
      rep("b", "2026-01-01", [{ value: 110, value_text: "110" }]),
      rep("c", "2026-02-01", [{ value: 95, value_text: "95" }]),
      rep("d", "2026-02-01", [{ value: 150, value_text: "150" }]),
      rep("e", "2026-03-01", [{ unreadable: true }]),
    ]).find((x) => x.testId === "glucose_fasting")!;
    expect(t.duplicatesMerged).toBe(1);
    expect(t.sameDateConflicts).toEqual(["2026-02-01"]);
    expect(t.skippedUnreadable).toBe(1);
    expect(t.points.map((p) => p.value)).toEqual([110, 95, 150]);
  });
  it("the report summary counts values above, below, within range and not compared", () => {
    expect(countsOf(rep("a", "2026-01-01", [{ flag: "high" }, { flag: "high" }, { flag: "normal" }, { flag: "low" }, { unreadable: true, flag: "unknown" }]))).toEqual({ high: 2, low: 1, normal: 1, unknown: 1 });
  });
});

describe("M9 reports: camera", () => {
  it("the computer camera fallback is offered only where the browser has getUserMedia and the site allows the camera", () => {
    expect(canUseCamera({ mediaDevices: { getUserMedia: () => undefined } })).toBe(true);
    expect(canUseCamera({ mediaDevices: {} })).toBe(false);
    expect(canUseCamera(undefined)).toBe(false);
    // a Permissions-Policy of camera=() (the Docker stack) turns the live camera off; the phone camera input stays
    expect(canUseCamera({ mediaDevices: { getUserMedia: () => undefined } }, { featurePolicy: { allowsFeature: (f) => f !== "camera" } })).toBe(false);
    expect(canUseCamera({ mediaDevices: { getUserMedia: () => undefined } }, { permissionsPolicy: { allowsFeature: () => true } })).toBe(true);
  });
});
