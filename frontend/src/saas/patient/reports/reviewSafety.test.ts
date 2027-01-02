// WS6 part 2: the lab review shows a critical value's line (never hidden), the printed line of a value a check asks
// about with "Check on paper", and the poor-photo safety line with a retake tip.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { draftFromText } from "../../../app/lib/extract";
import { ReportReview } from "./ReportReview";
import { tidyDraftRows } from "./logic";
import { rt } from "./text";

const photo = (text: string, conf: number) => {
  const lc = new Map<string, number>();
  for (const ln of text.split("\n")) if (/\d/.test(ln)) lc.set(ln.replace(/\s+/g, " ").trim(), conf);
  const d = draftFromText(text, { source: "image", fileName: "p.jpg", method: "ocr", lineConfidence: lc, ocrConfidence: conf });
  d.rows = tidyDraftRows(d.rows, { picture: true });
  return d;
};
const html = (d: ReturnType<typeof photo>, lang: "en" | "te" | "hi" = "en") => renderToStaticMarkup(createElement(ReportReview, { api: {} as never, pid: "p1", lang, draft: d, saved: [], onSaved: () => {}, onCancel: () => {} }));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

describe("lab review safety lines", () => {
  it("a possibly misread critical value: check the paper today, value in view, printed line shown", () => {
    const out = html(photo("5odium (Na+ 116 mmol/L 135 - 145 L", 88));
    expect(out).toContain('data-testid="rv-critical"');
    expect(out).toContain('data-level="check_today"');
    expect(out).toContain(esc(rt("en", "critCheck")));
    expect(out).toContain('value="116"');
    expect(out).toContain('data-check="check_lookalike"');
    expect(out).toContain("5odium (Na+ 116 mmol/L 135 - 145 L".replace("5odium (Na+ ", "sodium "));
  });
  it("a sure emergency-level value raises the emergency line in each language", () => {
    for (const lang of ["en", "te", "hi"] as const) expect(html(photo("Sodium 116 mmol/L 135 - 145 L", 90), lang)).toContain(esc(rt(lang, "critEmergency")));
  });
  it("a comparator read as a digit shows its printed line and Check on paper", () => {
    const out = html(photo("Vitamin D (25-OH) 290 ng/mL 30 - 100", 90));
    expect(out).toContain('data-check="check_comparator"');
    expect(out).toContain('data-testid="rv-check-line"');
    expect(out).toContain(esc(rt("en", "checkRead")));
    expect(out).not.toContain('data-testid="rv-critical"');
  });
  it("a poor photo shows the safety line and the retake tip; a clear photo does not", () => {
    expect(html(photo("Haemoglobin 10.8 g/dL 13.0 - 17.0", 41))).toContain('data-testid="rv-poor-photo"');
    expect(html(photo("Haemoglobin 10.8 g/dL 13.0 - 17.0", 91))).not.toContain('data-testid="rv-poor-photo"');
  });
});
