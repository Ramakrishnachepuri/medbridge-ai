// @vitest-environment jsdom
// M16 UAT-02 (owner, 2026-12-24; replaces the UAT 2026-12-19 service-country rule): every workspace footer
// (patient, family, doctor, clinic admin, platform admin) names the numbers of the country the person confirmed
// on this device. A suggestion (the edge country from GET /emergency/detect, else the browser time zone) is shown
// as a question and never used until the person presses Yes; with nothing known the picker asks, no number is
// shown and India is never assumed. The choice is stored as a country code only. EN, TE and HI.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTRY_KEY } from "../shell/prefs";
import { SafetyFooter } from "./SafetyFooter";
import type { PatientApi } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const zone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
beforeEach(() => {
  localStorage.clear();
  zone.mockReturnValue({ timeZone: "Etc/UTC" } as Intl.ResolvedDateTimeFormatOptions); // no hint by default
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
const click = async (id: string) => act(async () => q(id)!.click());

describe("UAT-02 staff footers (doctor, clinic admin, platform admin)", () => {
  it("with nothing known: no number, never India, and the picker asks", async () => {
    await render(createElement(SafetyFooter, { lang: "en", staff: true, serviceCountry: async () => "IN" }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    expect(q("ws-footer-emergency")?.textContent).not.toMatch(/\d/);
    expect(q("ws-footer-country-select")).not.toBeNull();
    expect(q("ws-footer-country-suggest")).toBeNull();
  });
  it("the edge suggestion is asked first and used only after Yes; it is remembered as the code only", async () => {
    await render(createElement(SafetyFooter, { lang: "en", staff: true, detect: async () => "US" }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    expect(q("ws-footer-country-suggest")?.dataset.suggested).toBe("US");
    expect(q("ws-footer-country-suggest")?.dataset.from).toBe("edge");
    await click("ws-footer-country-confirm");
    expect(localStorage.getItem(COUNTRY_KEY)).toBe("US");
    expect(q("ws-footer-safety")?.dataset.country).toBe("US");
    expect(q("ws-footer-emergency")?.textContent).toContain("911");
  });
  it("without an edge answer the time zone only suggests, and Choose another lets the person pick", async () => {
    zone.mockReturnValue({ timeZone: "Europe/London" } as Intl.ResolvedDateTimeFormatOptions);
    await render(createElement(SafetyFooter, { lang: "en", staff: true, detect: async () => null }));
    expect(q("ws-footer-country-suggest")?.dataset.suggested).toBe("GB");
    expect(q("ws-footer-country-suggest")?.dataset.from).toBe("zone");
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    await click("ws-footer-country-choose");
    const sel = q("ws-footer-country-select") as HTMLSelectElement;
    await act(async () => {
      sel.value = "IN";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(q("ws-footer-emergency")?.textContent).toBe("In an emergency, call 112 or 108 straight away.");
  });
  it("an edge code outside the reviewed table is never suggested", async () => {
    await render(createElement(SafetyFooter, { lang: "en", staff: true, detect: async () => "FR" }));
    expect(q("ws-footer-country-suggest")).toBeNull();
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
  });
  it.each([["te", "999"], ["hi", "999"]] as const)("a confirmed country follows in %s", async (lang, n) => {
    localStorage.setItem(COUNTRY_KEY, "GB");
    await render(createElement(SafetyFooter, { lang, staff: true }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("GB");
    expect(q("ws-footer-emergency")?.textContent).toContain(n);
  });
  it("Other (not listed) shows no number, only local emergency services", async () => {
    localStorage.setItem(COUNTRY_KEY, "other");
    await render(createElement(SafetyFooter, { lang: "en", staff: true, detect: async () => "US" }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    expect(q("ws-footer-emergency")?.textContent).not.toMatch(/\d/);
  });
});

describe("UAT-02 patient and family footers", () => {
  it("device choice first, else the person's own profile; the picker is there to change it", async () => {
    localStorage.setItem(COUNTRY_KEY, "GB");
    const api = { emergency: async () => ({ country: "IN", numbers: ["112"] }) } as unknown as PatientApi;
    await render(createElement(SafetyFooter, { lang: "en", api }));
    expect(q("ws-footer-safety")?.dataset.source).toBe("person");
    expect(q("ws-footer-emergency")?.textContent).toContain("999");
    expect(q("ws-footer-country-select")).not.toBeNull();
  });
  it("with no profile country and no choice: the edge suggestion is asked, nothing assumed", async () => {
    const api = { emergency: async () => ({ country: null, numbers: [] }) } as unknown as PatientApi;
    await render(createElement(SafetyFooter, { lang: "en", api, detect: async () => "AU" }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    expect(q("ws-footer-country-suggest")?.dataset.suggested).toBe("AU");
  });
});
