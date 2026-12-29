// @vitest-environment jsdom
// P5.3 (8.1, 8.2, 8.4): the ten patient modules in the owner's order, shown only when served; no What It Means
// module; Which Doctor and Voice appear from auth/options; the modules of branches merged later (P5.4, MD, P5.C)
// appear only when their hook is on and a way to open them is given, and open through it; English, Telugu and Hindi
// labels with no em or en dashes; the Larger text switch is a real 44 px switch, keeps only "large" on this device,
// marks the page root while the workspace is open and removes the mark when it closes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LARGE_TEXT, LargeTextRoot, LargeTextSwitch } from "../../shell/largeText";
import { storedLargeText, TEXT_KEY } from "../../shell/prefs";
import type { PatientApi } from "../types";
import { HomeScreen } from "./Home";
import { MODULES, visibleModules } from "./modules";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.textSize;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const labels = () => [...q("pa-tiles")!.querySelectorAll("button")].map((b) => b.textContent);
const api = (over: Partial<Record<keyof PatientApi, unknown>> = {}) =>
  ({
    offline: false,
    home: async () => ({ patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 0, family_links: 0, doctors_with_access: 0, emergency_notices: 0 }),
    records: async () => ({ patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] }),
    ...over,
  }) as unknown as PatientApi;
const draw = async (props: Record<string, unknown>) => {
  await act(async () => root.render(createElement(HomeScreen, { api: api(), pid: PID, lang: "en", onNav: () => undefined, onVisit: () => undefined, ...props } as Parameters<typeof HomeScreen>[0])));
  await flush();
  await flush();
};

describe("the ten modules (8.1)", () => {
  it("are exactly the owner's ten, in the owner's order, with no What It Means", () => {
    expect(MODULES.map((m) => m.label[0])).toEqual([
      "Upload Medical Report",
      "Upload Prescription",
      "Scan Medicine",
      "My Health Records",
      "Which Doctor to Consult?",
      "Voice Health Assistant",
      "Message a Doctor",
      "My Medicines and Reminders",
      "Book Appointment",
      "My Credits and Subscription",
    ]);
    expect(new Set(MODULES.map((m) => m.id)).size).toBe(10);
    expect(new Set(MODULES.map((m) => m.testId)).size).toBe(10);
    expect(JSON.stringify(MODULES)).not.toMatch(/what.?it.?means/i);
  });
  it("have Telugu and Hindi labels, none the same as English, and no em or en dashes", () => {
    for (const m of MODULES) {
      expect(m.label).toHaveLength(3);
      for (const s of m.label) expect(s.trim().length).toBeGreaterThan(2);
      expect(m.label[1]).not.toBe(m.label[0]);
      expect(m.label[2]).not.toBe(m.label[0]);
      expect(m.label.join(" ")).not.toMatch(/[\u2013\u2014]/);
    }
    for (const s of [...LARGE_TEXT.on, ...LARGE_TEXT.hint]) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
  it("show the always four alone, and each other one only when served, keeping the order", () => {
    expect(visibleModules({}).map((m) => m.id)).toEqual(["upload_report", "records", "medicines", "book"]);
    expect(visibleModules({ voice: true, credits: true, scan_medicine: false }).map((m) => m.id)).toEqual(["upload_report", "records", "voice", "medicines", "book", "credits"]);
    const all = Object.fromEntries(MODULES.map((m) => [m.id, true]));
    expect(visibleModules(all).map((m) => m.id)).toEqual(MODULES.map((m) => m.id));
  });
});

describe("Home draws the served modules", () => {
  it("adds Which Doctor and Voice when auth/options says so, in place", async () => {
    await draw({ api: api({ whichDoctorAvailable: async () => true, voiceAvailable: async () => true }) });
    expect(labels()).toEqual(["Upload Medical Report", "My Health Records", "Which Doctor to Consult?", "Voice Health Assistant", "My Medicines and Reminders", "Book Appointment"]);
  });
  it("shows no other-branch module without a way to open it, and opens each one through its hook", async () => {
    await draw({ prescription: true, scanMedicine: true, messaging: true, credits: true });
    expect(labels()).toHaveLength(4);
    const onOpen = vi.fn();
    const onNav = vi.fn();
    await draw({ prescription: true, scanMedicine: true, messaging: true, credits: true, onOpen, onNav, api: api({ whichDoctorAvailable: async () => true, voiceAvailable: async () => true }) });
    expect(labels()).toEqual(MODULES.map((m) => m.label[0]));
    for (const id of ["pa-tile-prescription", "pa-tile-scan", "pa-tile-messages", "pa-tile-credits"]) await act(async () => q(id)!.click());
    expect(onOpen.mock.calls).toEqual([["upload_prescription"], ["scan_medicine"], ["messages"], ["credits"]]);
    await act(async () => q("pa-tile-which-doctor")!.click());
    await act(async () => q("pa-tile-voice")!.click());
    expect(onNav.mock.calls).toEqual([["home", "which-doctor"], ["home", "voice"]]);
  });
  it("speaks Telugu and Hindi", async () => {
    await draw({ lang: "te" });
    expect(labels()).toEqual(["వైద్య రిపోర్ట్ అప్‌లోడ్", "నా ఆరోగ్య రికార్డులు", "నా మందులు, రిమైండర్లు", "అపాయింట్‌మెంట్ బుక్ చేయండి"]);
    await draw({ lang: "hi" });
    expect(labels()[0]).toBe("मेडिकल रिपोर्ट अपलोड करें");
    expect(q("pa-large-text")!.textContent).toContain(LARGE_TEXT.on[2]);
  });
});

describe("large-text mode (8.2)", () => {
  it("is a 44 px switch that keeps only the word large on this device and marks the page root", async () => {
    await act(async () => root.render(createElement("div", null, createElement(LargeTextRoot), createElement(LargeTextSwitch, { lang: "en", testId: "sw" }))));
    const sw = q("sw")!;
    expect(sw.getAttribute("role")).toBe("switch");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.className).toContain("min-h-[44px]");
    expect(document.documentElement.dataset.textSize).toBeUndefined();
    await act(async () => sw.click());
    expect(localStorage.getItem(TEXT_KEY)).toBe("large");
    expect(storedLargeText()).toBe(true);
    expect(q("sw")!.getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.textSize).toBe("large");
    await act(async () => q("sw")!.click());
    expect(localStorage.getItem(TEXT_KEY)).toBeNull();
    expect(document.documentElement.dataset.textSize).toBeUndefined();
  });
  it("ignores and removes anything else stored under the key, and leaves the root when the workspace closes", async () => {
    localStorage.setItem(TEXT_KEY, "<script>");
    expect(storedLargeText()).toBe(false);
    expect(localStorage.getItem(TEXT_KEY)).toBeNull();
    localStorage.setItem(TEXT_KEY, "large");
    await act(async () => root.render(createElement(LargeTextRoot)));
    expect(document.documentElement.dataset.textSize).toBe("large");
    await act(async () => root.render(createElement("div")));
    expect(document.documentElement.dataset.textSize).toBeUndefined();
  });
});
