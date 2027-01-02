// WS6 fix 5 (2027-01-02): new synthetic cases only (held-out fi is development data since it was opened and was not
// re-scored). A photo line that lost every decimal point (value, range and printed H agree) is asked about from the lab
// catalogue's usual interval for its unit; a value impossible in its unit is asked about; the new critical thresholds
// (low potassium, unspecified glucose, low random and after-meal glucose; DRAFT FOR CLINICIAN REVIEW) raise the review
// line only for an account that may see area REPORTS (CA-1), so a real account that is not approved keeps the reviewed
// floor and sees none of them.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { draftFromText } from "../../../app/lib/extract";
import { criticalLevel } from "../../../app/lib/ocrChecks";
import { matchTest } from "../../../demo/parse";
import { ReportReview } from "./ReportReview";
import { tidyDraftRows } from "./logic";

const photo = (text: string, conf = 90) => {
  const lc = new Map<string, number>();
  for (const ln of text.split("\n")) if (/\d/.test(ln)) lc.set(ln.replace(/\s+/g, " ").trim(), conf);
  const d = draftFromText(text, { source: "image", fileName: "p.jpg", method: "ocr", lineConfidence: lc, ocrConfidence: conf });
  d.rows = tidyDraftRows(d.rows, { reportDate: d.date || null, picture: true });
  return d;
};
const pdf = (text: string) => {
  const d = draftFromText(text, { source: "pdf", fileName: "r.pdf", method: "pdf-text" });
  d.rows = tidyDraftRows(d.rows);
  return d;
};
const html = (d: ReturnType<typeof photo>, approvals?: Record<string, boolean>) =>
  renderToStaticMarkup(createElement(ReportReview, { api: {} as never, pid: "p1", lang: "en", draft: d, saved: [], onSaved: () => {}, onCancel: () => {}, ...(approvals ? { approvals } : {}) }));

describe("a photo line that lost every decimal point", () => {
  it("platelets 5.2 lakh/cumm read as 52 with range 18 - 45 and its printed H is asked about, value kept in view", () => {
    const r = photo("HM021 Platelet Count 52 H lakh/cumm 18 - 45 Impedance").rows[0];
    expect([r.testId, r.value]).toEqual(["platelets", 52]);
    expect(r.needsCheck).toBe("check_range_scale");
  });
  it("creatinine 1.12 read as 112 with range 70 - 130 is asked about", () => {
    expect(photo("Serum Creatinine 112 mg/dL 70 - 130 Jaffe").rows[0].needsCheck).toBe("check_range_scale");
  });
  it("a value impossible in its unit is asked about even when the printed range kept its decimals", () => {
    expect(photo("Platelet Count 38 H lakh/cumm 1.5 - 4.1").rows[0].needsCheck).not.toBeNull();
  });
  it("true results on the usual scale are not asked about, and clean PDF text is never checked", () => {
    expect(photo("Platelet Count 6.2 H lakh/cumm 1.5 - 4.1").rows[0].needsCheck).toBeNull();
    expect(photo("Haemoglobin 11.9 g/dL 11.5 - 15.5").rows[0].needsCheck).toBeNull();
    expect(photo("Total Leucocyte Count 7200 /cumm 4000 - 11000").rows[0].needsCheck).toBeNull();
    expect(pdf("Platelet Count 52 H lakh/cumm 18 - 45").rows[0].needsCheck).toBeNull();
  });
});

describe("new critical thresholds (DRAFT FOR CLINICIAN REVIEW) stay behind CA-1", () => {
  it("a glucose name with no timing is left unnamed, as on the server (never matched by spelling)", () => {
    expect(matchTest("Blood Glucose")).toBeNull();
    expect(matchTest("Glucose")).toBeNull();
    expect(matchTest("Blood Glucose (Random)")?.id).toBe("glucose_random");
    expect(matchTest("Glucose, Post Prandial")?.id).toBe("glucose_pp");
    expect(matchTest("Fasting Blood Sugar")?.id).toBe("glucose_fasting");
  });
  it("low potassium and unspecified glucose raise the line only when drafts apply", () => {
    const k = photo("Potassium 2.2 mmol/L 3.5 - 5.1 L").rows;
    expect(criticalLevel(k, { drafts: true })).toBe("emergency");
    expect(criticalLevel(k)).toBeNull();
    const g = photo("Blood Glucose 486 mg/dL 70 - 140 H").rows;
    expect(g[0].testId).toBeNull();
    expect(criticalLevel(g, { drafts: true })).toBe("emergency");
    expect(criticalLevel(g)).toBeNull();
    // missing unit: no critical claim, check the paper today
    expect(criticalLevel(photo("Glucose 36 70 - 140 L").rows, { drafts: true })).toBe("check_today");
  });
  it("the review shows the line to an account approved for REPORTS and not to an account without it", () => {
    const d = photo("Potassium 2.2 mmol/L 3.5 - 5.1 L");
    expect(html(d, { REPORTS: true })).toContain('data-level="emergency"');
    expect(html(d, { REPORTS: false, SPIROMETRY: true })).not.toContain('data-testid="rv-critical"');
    expect(html(d)).not.toContain('data-testid="rv-critical"');
    // the reviewed floor is shown to every account, approved or not
    expect(html(photo("Potassium 6.9 mmol/L 3.5 - 5.1 H"))).toContain('data-level="emergency"');
  });
});
