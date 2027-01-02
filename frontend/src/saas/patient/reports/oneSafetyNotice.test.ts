// @vitest-environment jsdom
// rc2 (owner UAT 2027-01-02): a report review or results screen shows the safety sentence and the emergency numbers
// exactly once, in its results notice (ReportSafety); the workspace footer then draws no second copy, and keeps its
// country picker. Every other page keeps the footer line.
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COUNTRY_KEY } from "../../shell/prefs";
import { SafetyFooter } from "../SafetyFooter";
import { ReportSafety } from "./SavedReports";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(COUNTRY_KEY, "IN");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
});
const all = (id: string) => host.querySelectorAll(`[data-testid="${id}"]`).length;
const numbers = () => (host.textContent ?? "").split("112").length - 1;
async function render(notice: boolean, lang: "en" | "te" | "hi" = "en") {
  await act(async () => root.render(createElement(Fragment, null, notice ? createElement(ReportSafety, { lang, country: "IN" }) : null, createElement(SafetyFooter, { lang }))));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

describe("one safety notice on report screens", () => {
  for (const lang of ["en", "te", "hi"] as const) {
    it(`results notice once, footer line not drawn, picker kept (${lang})`, async () => {
      await render(true, lang);
      expect(all("pa-report-safety")).toBe(1);
      expect(all("pa-emergency-line")).toBe(1);
      expect(all("ws-footer-safety")).toBe(0);
      expect(all("ws-footer-emergency")).toBe(0);
      expect(all("ws-footer-disclaimer")).toBe(0);
      expect(numbers()).toBe(1); // the emergency number appears exactly once on the screen
      expect(all("ws-footer-country-picker")).toBe(1);
    });
  }

  it("other pages keep the footer line, and it comes back when the report screen is left", async () => {
    await render(false);
    expect(all("ws-footer-safety")).toBe(1);
    expect(numbers()).toBe(1);
    await render(true);
    expect(all("ws-footer-safety")).toBe(0);
    await render(false);
    expect(all("ws-footer-safety")).toBe(1);
    expect(all("ws-footer-emergency")).toBe(1);
  });
});
