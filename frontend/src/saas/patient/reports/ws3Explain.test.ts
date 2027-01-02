// @vitest-environment jsdom
// WS3 (N8.1, N8.2): on the reports result screen every value shows its existing v1 explanation without a click,
// normal values too; one summary block per report uses the saved values and existing words only (counts, the values
// outside the printed range with their status word, the values to check) and carries the safety lines once.
// Synthetic values only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tr } from "../../../app/i18n/strings";
import type { Lang, PatientApi, Report, ReportValue } from "../types";
import { ReportSafety, SavedReports } from "./SavedReports";
import { R_STRINGS, rt } from "./text";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const v = (id: string, test_id: string, name: string, value: number | null, flag: ReportValue["flag"], lo: number, hi: number, unit: string, unreadable = false): ReportValue =>
  ({ id, test_id, name, value, value_text: value === null ? "" : String(value), unit, ref_low: lo, ref_high: hi, ref_text: null, unreadable, flag, provenance: "patient_entered" }) as ReportValue;
const REP: Report = {
  id: "r1",
  report_date: "2026-12-20",
  lab_name: "Synthetic Lab",
  source: "manual",
  label: "patient_entered",
  values: [v("a", "hba1c", "HbA1c", 7.4, "high", 4, 5.6, "%"), v("b", "hemoglobin", "Hemoglobin", 13.5, "normal", 12, 15, "g/dL"), v("c", "platelets", "Platelets", null, "unknown", 150, 400, "10^3/uL", true)],
};
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const draw = async (lang: Lang) => {
  await act(async () => root.render(createElement(SavedReports, { api: {} as PatientApi, lang, reports: [REP], person: { name: "Asha", sex: "female" }, canEdit: false, onChanged: () => undefined })));
};

describe("explanations shown without a click (N8.1, N8.2)", () => {
  for (const lang of ["en", "te", "hi"] as const) {
    it(`${lang}: each readable value, normal too, shows What it measures and What it means; no per-value button`, async () => {
      await draw(lang);
      expect(q("pa-value-explain")).toBeNull();
      const rows = all("pa-value");
      expect(rows).toHaveLength(3);
      for (const r of rows.slice(0, 2)) {
        const ex = r.querySelector('[data-testid="pa-explain"]')!;
        expect(ex).not.toBeNull();
        expect(ex.textContent).toContain(tr("ex_what", lang));
        expect(ex.textContent).toContain(tr("ex_meaning", lang));
        expect(r.querySelector('[data-testid="pa-explain-meaning"]')!.textContent!.trim().length).toBeGreaterThan(10);
      }
      // a value that could not be read gets no explanation (nothing guessed), and is listed to check
      expect(rows[2].querySelector('[data-testid="pa-explain"]')).toBeNull();
      expect(q("pa-report-explain-note")!.textContent).toBe(rt(lang, "explainEach"));
    });
  }
  it("the normal value's meaning says it is within the printed range (existing v1 wording)", async () => {
    await draw("en");
    const normal = all("pa-value")[1].querySelector('[data-testid="pa-explain-meaning"]')!.textContent!;
    expect(normal).toMatch(/within the range printed on your report/i);
    const high = all("pa-value")[0].querySelector('[data-testid="pa-explain-meaning"]')!.textContent!;
    expect(high).toContain("This is above the range printed on your report.");
  });
});

describe("report summary block (N8.1)", () => {
  it("counts, the value outside its range with its status word, the value to check; the safety notice is not repeated per report", async () => {
    await draw("en");
    const box = q("pa-report-overview")!;
    expect(box.textContent).toContain(rt("en", "summaryTitle"));
    expect(q("pa-report-summary")!.textContent).toBe(tr("summary_counts", "en", { high: 1, low: 0, normal: 1, unknown: 1 }));
    expect(all("pa-report-outside-item").map((e) => e.textContent)).toEqual(["HbA1c: 7.4 %, High"]);
    expect(q("pa-report-check")!.textContent).toContain(`Platelets: ${rt("en", "unreadableNotGuessed")}`);
    // rc2 integration (WS2 N1.4 owner decision): the results screen carries exactly one safety notice, at its foot
    // (ReportsPanel), so none is drawn inside the report list or its summaries
    expect(all("pa-report-safety")).toHaveLength(0);
    expect(box.querySelector('[data-testid="pa-emergency-line"]')).toBeNull();
    await act(async () => root.render(createElement(ReportSafety, { lang: "en", country: "IN" })));
    expect(all("pa-report-safety")).toHaveLength(1);
    expect(q("pa-emergency-line")!.textContent).toContain("112");
  });
  it("Telugu and Hindi: the status words come from the v1 strings", async () => {
    await draw("hi");
    expect(all("pa-report-outside-item")[0].textContent).toContain(tr("flag_high", "hi"));
    await draw("te");
    expect(all("pa-report-outside-item")[0].textContent).toContain(tr("flag_high", "te"));
    expect(q("pa-ai-language-note")).toBeNull(); // the language note is in the one notice at the foot
    await act(async () => root.render(createElement(ReportSafety, { lang: "te", country: "IN" })));
    expect(q("pa-ai-language-note")).not.toBeNull();
  });
  it("new words: three languages, no em or en dash", () => {
    for (const k of ["summaryTitle", "summaryOutside", "summaryCheck", "explainEach"] as const) {
      expect(R_STRINGS[k]).toHaveLength(3);
      for (const s of R_STRINGS[k]) {
        expect(s.length).toBeGreaterThan(0);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});
