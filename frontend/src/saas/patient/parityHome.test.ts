// @vitest-environment jsdom
// M9 parity, patient Home and reports: the Recent health trends card shows the real trend once two saved
// reports have the same test; the Add a report tile says upload or camera; the Home has no English left in
// Telugu or Hindi; the disclaimer and emergency line sit in the footer of every page (#4); report
// explanations can be read aloud in English, Telugu and Hindi (#33); every new word exists in three
// languages (#3).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DASH_TEXT } from "../shell/dashText";
import { COUNTRY_KEY } from "../shell/prefs";
import { WorkspaceShell } from "../shell/WorkspaceShell";
import { ASK_STRINGS } from "./askText";
import { EDUCATIONAL } from "./emergency";
import { PatientHomeView } from "./PatientHome";
import { ACTION_T3, MODE_T3, PT_TEXT, pt, SCOPE_T3, STATUS_T3 } from "./ptText";
import { HomeTrends } from "./reports/HomeTrends";
import { SavedReports } from "./reports/SavedReports";
import { SafetyFooter } from "./SafetyFooter";
import type { Lang, PatientApi, PatientHome, Report } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver; the trend chart only uses it to follow its width
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
const PID = "20000000-0000-0000-0000-000000000001";
const val = (id: string, v: number) => ({ id, test_id: "hba1c", name: "HbA1c", value: v, value_text: String(v), unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: v > 5.6 ? ("high" as const) : ("normal" as const), provenance: "patient_entered" });
const rep = (id: string, date: string, v: number): Report => ({ id, report_date: date, lab_name: "Synthetic Lab", source: "manual", label: "patient_entered", values: [val(`v-${id}`, v)] });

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
  delete (window as unknown as Record<string, unknown>).speechSynthesis;
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const render = async (el: ReturnType<typeof createElement>) => {
  await act(async () => root.render(el));
  await flush();
};
const apiWith = (reports: Report[], home?: Partial<PatientHome>, country: string | null = "IN") =>
  ({
    records: async () => ({ patient_id: PID, relation: "owner", my_scopes: null, reports, medicines: [], prescriptions: [] }),
    emergency: async () => ({ country, numbers: [] }),
    home: async () => ({ patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: reports.length, medicines: 1, prescriptions: 0, active_consents: 2, family_links: 1, doctors_with_access: 1, emergency_notices: 0, next_appointment: { id: "a1", starts_at: "2026-12-20T05:30:00Z", ends_at: "2026-12-20T05:45:00Z", mode: "video", status: "confirmed", doctor_name: "Dr Farah (synthetic)", clinic: "Synthetic City Clinic" }, ...home }),
  }) as unknown as PatientApi;

describe("Home: Recent health trends", () => {
  it("two saved reports with the same test: the real trend, its chart and its sentences", async () => {
    await render(createElement(HomeTrends, { api: apiWith([rep("r1", "2026-06-18", 6.9), rep("r2", "2026-11-22", 7.4)]), pid: PID, lang: "en", onOpen: () => undefined }));
    const t = q("pa-home-trend")!;
    expect(t.dataset.key).toContain("hba1c");
    expect(t.dataset.points).toBe("2");
    expect(q("pa-home-trend-name")?.textContent).toContain("HbA1c");
    expect(t.querySelector("svg")).not.toBeNull();
    expect(q("pa-home-trend-text")?.textContent).toMatch(/7\.4/);
    expect(q("pa-trends-empty")).toBeNull();
  });

  it("one report, or none: the plain sentence, in the chosen language", async () => {
    await render(createElement(HomeTrends, { api: apiWith([rep("r1", "2026-06-18", 6.9)]), pid: PID, lang: "te", onOpen: () => undefined }));
    expect(q("pa-home-trend")).toBeNull();
    expect(q("pa-trends-empty")?.textContent).toBe(DASH_TEXT.trendsEmpty[1]);
  });
});

describe("Home: no English left in Telugu and Hindi; the upload tile says upload or camera", () => {
  const ENGLISH = ["Doctors who can see your records", "for now", "You decide who sees", "Emergency access", "No emergency access", "Change or cancel", "Your time", "India time", "Confirmed", "Video", "report.", "Type the values"];
  for (const lang of ["te", "hi"] as const) {
    it(`${lang}: the Home has no hard-coded English`, async () => {
      await render(createElement(PatientHomeView, { api: apiWith([rep("r1", "2026-06-18", 6.9)]), pid: PID, lang, onNav: () => undefined, hasPassport: true }));
      const text = q("pa-home")!.textContent!;
      for (const w of ENGLISH) expect(text, w).not.toContain(w);
      expect(q("pa-home-change")?.textContent).toBe(lang === "te" ? DASH_TEXT.changeCancel[1] : DASH_TEXT.changeCancel[2]);
    });
  }
  it("en: the words are as before, and Add a report now says PDF, photo or camera", async () => {
    await render(createElement(PatientHomeView, { api: apiWith([rep("r1", "2026-06-18", 6.9)]), pid: PID, lang: "en", onNav: () => undefined }));
    const text = q("pa-home")!.textContent!;
    for (const w of ["Doctors who can see your records", "1 doctor for now. Stop access any time.", "1 report. See results and add a new one.", "Change or cancel", "Confirmed", "You decide who sees your health records."]) expect(text).toContain(w);
    expect(q("pa-quick-report")?.textContent).toContain("Upload a PDF or photo, or use the camera");
    expect(text).not.toContain("Type the values");
  });
  it("the Next visit text keeps room and the button wraps under it on a narrow card", async () => {
    await render(createElement(PatientHomeView, { api: apiWith([]), pid: PID, lang: "en", onNav: () => undefined }));
    expect(q("pa-next-row")?.className).toContain("flex-wrap");
    expect(q("pa-next-text")?.className).toContain("basis-[14rem]");
  });
});

describe("#4 disclaimer and emergency line in the footer of every page", () => {
  it("names the confirmed country's numbers, or none when not known, in each language", async () => {
    for (const lang of ["en", "te", "hi"] as const) {
      await render(createElement(SafetyFooter, { api: apiWith([], {}, "IN"), lang }));
      expect(q("ws-footer-disclaimer")?.textContent).toBe(EDUCATIONAL[lang]);
      expect(q("ws-footer-safety")?.dataset.country).toBe("IN");
      expect(q("ws-footer-emergency")?.textContent).toContain("112");
    }
    await render(createElement(SafetyFooter, { lang: "en" }));
    expect(q("ws-footer-safety")?.dataset.country).toBe("unknown");
    expect(q("ws-footer-emergency")?.textContent).not.toMatch(/\d/);
    localStorage.setItem(COUNTRY_KEY, "GB");
    await render(createElement(SafetyFooter, { key: "gb", lang: "en" }));
    expect(q("ws-footer-emergency")?.textContent).toContain("999");
  });

  it("the shell draws the footer under the page", async () => {
    const me = { user_id: "u", display_name: "Asha (synthetic)", aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: "t", tenant_name: "MedBridge platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
    await render(
      createElement(WorkspaceShell, { me: me as never, ws: "patient", page: "patient", lang: "en", onLang: () => undefined, langIds: { bar: "pa-bar", select: "pa-lang", note: "pa-lang-note" }, places: [{ id: "t", name: "x" }], onTenant: () => undefined, items: [], tab: "home", onTab: () => undefined, footer: createElement("span", { "data-testid": "the-footer" }, "f"), children: createElement("p", null, "page") } as never),
    );
    expect(q("ws-footer")?.contains(q("the-footer"))).toBe(true);
    expect(q("shell-main")?.contains(q("ws-footer"))).toBe(true);
  });
});

describe("#33 read aloud on report explanations", () => {
  function fakeSynth(voices: string[]) {
    const spoken: { text: string; lang: string }[] = [];
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { getVoices: () => voices.map((lang) => ({ lang, name: lang })), speak: (u: { text: string; lang: string }) => spoken.push({ text: u.text, lang: u.lang }), cancel: () => undefined } });
    (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = class {
      lang = "";
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    };
    return spoken;
  }
  for (const [lang, speech, heading] of [["en", "en-IN", "What it measures"], ["te", "te-IN", "ఇది ఏమి కొలుస్తుంది"], ["hi", "hi-IN", "यह क्या मापता है"]] as const) {
    it(`${lang}: the explanation is spoken in ${speech}, headings and text in screen order`, async () => {
      const spoken = fakeSynth(["en-IN", "te-IN", "hi-IN"]);
      await render(createElement(SavedReports, { api: apiWith([]), lang: lang as Lang, reports: [rep("r1", "2026-06-18", 6.9), rep("r2", "2026-11-22", 7.4)], person: { name: "Asha", sex: "female" }, country: "IN", canEdit: false, onChanged: () => undefined }));
      await act(async () => (host.querySelector('[data-testid="pa-value-explain"]') as HTMLButtonElement).click());
      const btn = q("pa-explain-speak")!;
      await act(async () => btn.click());
      expect(spoken).toHaveLength(1);
      expect(spoken[0].lang).toBe(speech);
      expect(spoken[0].text.startsWith("HbA1c")).toBe(true);
      expect(spoken[0].text).toContain(heading);
      expect(spoken[0].text).toContain(q("pa-explain-meaning")!.textContent!.slice(0, 20));
      expect(btn.getAttribute("aria-pressed")).toBe("true");
    });
  }
  it("no Telugu voice on the device: says so and speaks nothing", async () => {
    const spoken = fakeSynth(["en-IN"]);
    await render(createElement(SavedReports, { api: apiWith([]), lang: "te", reports: [rep("r1", "2026-06-18", 6.9)], person: { name: "Asha", sex: "female" }, country: "IN", canEdit: false, onChanged: () => undefined }));
    await act(async () => (host.querySelector('[data-testid="pa-value-explain"]') as HTMLButtonElement).click());
    await act(async () => q("pa-explain-speak")!.click());
    expect(spoken).toEqual([]);
    expect(q("pa-explain-speak-msg")).not.toBeNull();
  });
});

describe("#3 every new word in three languages", () => {
  const tables: Record<string, Record<string, readonly string[]>> = { PT_TEXT, ASK_STRINGS, MODE_T3, STATUS_T3, SCOPE_T3, ACTION_T3 };
  for (const [name, t] of Object.entries(tables))
    it(`${name}: English, Telugu and Hindi, each in its own script, no em dash`, () => {
      for (const [k, [en, te, hi]] of Object.entries(t)) {
        expect(en.length, `${name}.${k}`).toBeGreaterThan(0);
        expect(/[\u0c00-\u0c7f]/.test(te), `${name}.${k} te`).toBe(true);
        expect(/[\u0900-\u097f]/.test(hi), `${name}.${k} hi`).toBe(true);
        for (const s of [en, te, hi]) expect(s, `${name}.${k}`).not.toMatch(/\u2014/);
      }
    });
  it("the English is word for word what the screens said before", () => {
    expect(pt("en", "saveWhat")).toBe("Save what they see");
    expect(pt("en", "invitedWaiting")).toBe("Invited, waiting for them to accept");
    expect(pt("en", "booked", { doctor: "Dr Farah (synthetic)", when: "Sat 19 Dec, 11:00 AM" })).toBe("Booked: Dr Farah (synthetic), Sat 19 Dec, 11:00 AM India time.");
    expect(pt("en", "notSharedWith", { what: "Visits" })).toBe("Visits: not shared with you. Ask them to share it if you need it.");
  });
});
