// @vitest-environment jsdom
// UX review (owner section 13, ASSESSMENT 23.9): consolidated notices in EN, TE and HI.
// * Staff footers (doctor, clinic admin, platform admin) keep the emergency line and the country picker (owner M16
//   UAT-02) and drop the patients' "educational only" line; patient and family footers keep both.
// * The Ask page lead and the Ask tab purpose no longer repeat "not medical advice" (the Ask page's own line next to
//   the question box is the one copy; the full wording is in the pilot notice and the Terms).
// * Platform admin: the Home privacy line exists in all three languages; the Emergency access line no longer repeats
//   the page lead and the help tip.
// * No em dash in any changed string.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ta } from "./admin/i18n";
import { ax } from "./admin/adText";
import { COUNTRY_KEY } from "./shell/prefs";
import { WS_TEXT } from "./shell/i18n";
import { SafetyFooter } from "./patient/SafetyFooter";
import { EDUCATIONAL } from "./patient/emergency";
import { vt } from "./patient/v2/text";
import { PILOT_TEXT } from "./shell/pilotText";
import { TERMS } from "./legal/legalText";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const LANGS = ["en", "te", "hi"] as const;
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

describe("UX review: footers", () => {
  for (const lang of LANGS) {
    it(`staff footer: emergency line and picker, no disclaimer (${lang})`, async () => {
      localStorage.setItem(COUNTRY_KEY, "IN");
      await render(createElement(SafetyFooter, { lang, staff: true }));
      expect(q("ws-footer-safety")?.dataset.country).toBe("IN");
      expect(q("ws-footer-emergency")?.textContent).toContain("112");
      expect(q("ws-footer-country-picker")).not.toBeNull();
      expect(q("ws-footer-disclaimer")).toBeNull();
      expect(host.textContent).not.toContain(EDUCATIONAL[lang]);
    });
    it(`patient and family footer keeps the disclaimer before the emergency line (${lang})`, async () => {
      localStorage.setItem(COUNTRY_KEY, "IN");
      await render(createElement(SafetyFooter, { lang }));
      expect(q("ws-footer-disclaimer")?.textContent).toBe(EDUCATIONAL[lang]);
      expect(q("ws-footer-emergency")?.textContent).toContain("112");
      expect(q("ws-footer-safety")?.textContent).toBe(`${EDUCATIONAL[lang]} ${q("ws-footer-emergency")?.textContent}`);
    });
  }
});

describe("UX review: Ask lead and purpose", () => {
  const notAdvice = [/not a substitute|not medical advice/i, /బదులు కాదు|వైద్య సలహా కాదు/, /जगह नहीं है|सलाह नहीं है/];
  it("the Ask page lead says what the page is for, once, without a disclaimer", () => {
    expect(vt("en", "askLead")).toBe("Ask general health questions in your language.");
    expect(vt("te", "askLead")).toBe("మీ భాషలో సాధారణ ఆరోగ్య ప్రశ్నలు అడగండి.");
    expect(vt("hi", "askLead")).toBe("अपनी भाषा में सेहत से जुड़े आम सवाल पूछें।");
    LANGS.forEach((l, i) => expect(vt(l, "askLead")).not.toMatch(notAdvice[i]));
  });
  it("the Ask tab purpose has no disclaimer in any language", () => {
    const p = WS_TEXT.patient as unknown as { purpose: readonly string[] };
    expect(p.purpose.length).toBe(3);
    const src = readFileSync(resolve(import.meta.dirname, "shell/i18n.ts"), "utf8");
    const ask = src.slice(src.indexOf("    ask: {"), src.indexOf("    sharing: {"));
    expect(ask).toContain('purpose: ["General health questions with trusted sources.", "నమ్మదగిన మూలాలతో సాధారణ ఆరోగ్య ప్రశ్నలు.", "भरोसेमंद स्रोतों के साथ सामान्य स्वास्थ्य सवाल।"]');
    for (const re of notAdvice) expect(ask).not.toMatch(re);
  });
  it("the full wording stays in the pilot notice and the Terms", () => {
    expect(JSON.stringify(PILOT_TEXT)).toContain("MedBridge is not a medical service. Do not rely on it for emergencies");
    // WS2 (N2.2): the Terms and Conditions say it in the one safety line's words, and that AI never diagnoses or prescribes
    expect(JSON.stringify(TERMS)).toContain("MedBridge explains health information and does not replace a doctor.");
    expect(JSON.stringify(TERMS)).toContain("AI features give explanations, not a diagnosis.");
  });
});

describe("UX review: platform admin notices", () => {
  it("Home privacy line in EN, TE, HI (TE and HI in their own script)", () => {
    expect(ta("en", "noPatientDataPlatform")).toBe("Platform admins see counts and settings. Patient records open only through emergency access.");
    expect(ta("te", "noPatientDataPlatform")).toMatch(/^[\u0c00-\u0c7f]/);
    expect(ta("hi", "noPatientDataPlatform")).toMatch(/^[\u0900-\u097f]/);
  });
  it("Emergency access line adds only what the lead and help tip do not say", () => {
    const en = "Every record opened is recorded, and the patient is told after another admin reviews the session.";
    expect(ax("en", en)).toBe(en);
    expect(ax("te", en)).toBe("తెరిచిన ప్రతి రికార్డు నమోదవుతుంది, మరో అడ్మిన్ సెషన్‌ను సమీక్షించిన తర్వాత రోగికి తెలియజేస్తారు.");
    expect(ax("hi", en)).toBe("खोला गया हर रिकॉर्ड दर्ज होता है, और दूसरे एडमिन के सेशन की समीक्षा के बाद मरीज़ को बताया जाता है।");
    const src = readFileSync(resolve(import.meta.dirname, "admin/AdminWorkspace.tsx"), "utf8");
    expect(src).not.toContain("Urgent access to one patient's records, for at most 60 minutes");
  });
  it("no em dash in the changed strings", () => {
    const all = [...LANGS.map((l) => vt(l, "askLead")), ...LANGS.map((l) => ta(l, "noPatientDataPlatform"))];
    for (const s of all) expect(s).not.toMatch(/\u2014/);
  });
});
