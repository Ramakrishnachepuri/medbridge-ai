// @vitest-environment jsdom
// UAT 2026-12-19 (owner item 5): the doctor, clinic admin and platform admin footers name the numbers of
// the configured service country (India by default, the server's GET /emergency/service otherwise), never
// a country stored on this device and never the language; the patient and family rule is unchanged.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COUNTRY_KEY } from "../shell/prefs";
import { SafetyFooter } from "./SafetyFooter";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
});
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function render(el: ReturnType<typeof createElement>) {
  await act(async () => root.render(el));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

describe("staff emergency line", () => {
  it("is India with no server answer, whatever this device stored", async () => {
    localStorage.setItem(COUNTRY_KEY, "GB");
    await render(createElement(SafetyFooter, { lang: "en", staff: true }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("IN");
    expect(q("ws-footer-safety")?.dataset.source).toBe("default");
    expect(q("ws-footer-emergency")?.textContent).toBe("In an emergency, call 112 or 108 straight away.");
    expect(q("ws-footer-emergency")?.textContent).not.toContain("999");
  });
  it("follows the configured service country, in Telugu and Hindi too", async () => {
    for (const lang of ["en", "te", "hi"] as const) {
      await render(createElement(SafetyFooter, { key: lang, lang, staff: true, serviceCountry: () => Promise.resolve("US") }));
      expect(q("ws-footer-safety")?.dataset.country).toBe("US");
      expect(q("ws-footer-safety")?.dataset.source).toBe("service");
      expect(q("ws-footer-emergency")?.textContent).toContain("911");
    }
  });
  it("keeps India when the server cannot be reached", async () => {
    await render(createElement(SafetyFooter, { lang: "hi", staff: true, serviceCountry: () => Promise.reject(new Error("asleep")) }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("IN");
    expect(q("ws-footer-emergency")?.textContent).toContain("112");
  });
  it("patient and family keep their own rule (device choice, else profile)", async () => {
    localStorage.setItem(COUNTRY_KEY, "GB");
    await render(createElement(SafetyFooter, { lang: "en" }));
    expect(q("ws-footer-safety")?.dataset.source).toBe("person");
    expect(q("ws-footer-emergency")?.textContent).toContain("999");
  });
});
