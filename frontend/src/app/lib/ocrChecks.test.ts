// WS6 part 2: the device OCR checks pass the shared cases the Python mirror passes (backend/tests/test_ws6_ocr_checks.py),
// and the checks reach the lab review draft from a picture while clean text is left as it was.
import { describe, expect, it } from "vitest";
import cases from "../../../../data/samples/docintel/ocr_checks_cases.json";
import { parseLine } from "../../demo/parse";
import { consistencyCheck, criticalLevel, criticalOf, tolerantLine, unitScale } from "./ocrChecks";
import { draftFromText } from "./extract";
import { tidyDraftRows } from "../../saas/patient/reports/logic";

type C = typeof cases;
describe("shared OCR check cases (TS/Python parity)", () => {
  it.each(cases.check as C["check"])("check $id", (c) => expect(consistencyCheck(c.row as never, (c as { reportDate?: string }).reportDate ?? null)).toBe(c.expect));
  it.each(cases.tolerant as C["tolerant"])("tolerant $id", (c) => {
    const got = tolerantLine(c.line);
    expect(got).toEqual(c.expect);
    if (c.test) expect(parseLine(got!.line)?.test_id).toBe(c.test);
  });
  it.each(cases.critical as C["critical"])("critical $id", (c) => expect(criticalOf(c.row as never, { drafts: (c as { drafts?: boolean }).drafts === true })).toEqual(c.expect));
  it.each(cases.level as C["level"])("level $id", (c) => expect(criticalLevel(c.rows as never, { drafts: (c as { drafts?: boolean }).drafts === true })).toBe(c.expect));
  it.each(cases.scale as C["scale"])("scale $id", (c) => expect(unitScale(c.testId, c.unit)).toEqual(c.expect));
});

const photo = (text: string, conf = 90) => {
  const lc = new Map<string, number>();
  for (const ln of text.split("\n")) if (/\d/.test(ln)) lc.set(ln.replace(/\s+/g, " ").trim(), conf);
  const d = draftFromText(text, { source: "image", fileName: "p.jpg", method: "ocr", lineConfidence: lc, ocrConfidence: conf });
  return tidyDraftRows(d.rows, { reportDate: d.date || null, picture: true });
};
const pdf = (text: string) => tidyDraftRows(draftFromText(text, { source: "pdf", fileName: "r.pdf", method: "pdf-text" }).rows);

describe("WS4 handoff rows through the device reader (new synthetic rows, not held-out documents)", () => {
  it("lost digit with an earlier result of the same length is asked about", () => {
    const r = photo("Triglycerides 17 mg/dL < 150 96")[0];
    expect(r.value).toBe(17);
    expect(r.needsCheck).toBe("check_earlier");
  });
  it("lost digit under the low end (decimal) is asked about; a true fall stays clear; a critical value stays in view", () => {
    expect(photo("Vitamin B12 21.5 pg/mL 200 - 900 L 415.0")[0].needsCheck).not.toBeNull();
    const hb = photo("Hemoglobin 9.4 g/dL 13.0 - 17.0 L 13.6")[0];
    expect([hb.value, hb.flag, hb.needsCheck]).toEqual([9.4, "low", null]);
    const plt = photo("Platelet Count 16 x10^3/uL 150 - 450 L 231");
    expect(plt[0].value).toBe(16);
    expect(plt[0].needsCheck).not.toBeNull();
    expect(criticalLevel(plt)).toBe("check_today");
  });
  it("a unit without its slash is asked about", () => {
    expect(photo("ALT (SGPT) 3 UL < 40")[0].needsCheck).not.toBeNull();
  });
  it("a test name with a digit for its first letter still names its test and raises check the paper today", () => {
    const rows = photo("5odium (Na+ 116 mmol/L 135 - 145 L");
    expect(rows[0].testId).toBe("sodium");
    expect(rows[0].value).toBe(116);
    expect(rows[0].needsCheck).toBe("check_lookalike");
    expect(criticalLevel(rows)).toBe("check_today");
  });
  it("a critical value read with low confidence is kept in view, marked, never emptied", () => {
    const rows = photo("Potassium 6.9 mmol/L 3.5 - 5.1 H", 41);
    expect(rows[0].value).toBe(6.9);
    expect(rows[0].needsCheck).toBe("check_unsure_critical");
    expect(criticalLevel(rows)).toBe("check_today");
    // a non-critical unsure value is still emptied for the person to type (never guessed)
    expect(photo("Potassium 4.4 mmol/L 3.5 - 5.1", 41)[0].value).toBeNull();
  });
  it("a sure critical value raises its rule's level", () => {
    expect(criticalLevel(photo("Sodium 116 mmol/L 135 - 145 L"))).toBe("emergency");
    expect(criticalLevel(photo("Haemoglobin 6.8 g/dL 13.0 - 17.0 L"))).toBe("doctor_today");
  });
  it("a range with l for 1 reads its status and asks", () => {
    const r = photo("WBC 20.2 H x10^3/uL 4.0 - l1.0")[0];
    expect([r.testId, r.flag, r.needsCheck]).toEqual(["wbc", "high", "check_lookalike"]);
  });
  it("clean PDF text is not changed by the look-alike matching or the checks", () => {
    for (const line of ["5odium (Na+ 116 mmol/L 135 - 145 L", "ALT 2 U/L 9 - 46", "Vitamin D 290 ng/mL 30 - 100", "TSH 0.021 mIU/L 0.40 - 4.50"]) {
      const rows = pdf(line);
      expect(rows.every((r) => !r.needsCheck || !["check_lookalike", "check_lost_digit", "check_comparator", "check_decimals"].includes(r.needsCheck))).toBe(true);
    }
    expect(pdf("5odium (Na+ 116 mmol/L 135 - 145 L").some((r) => r.testId === "sodium")).toBe(false);
  });
});
