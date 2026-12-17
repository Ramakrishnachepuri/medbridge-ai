// @vitest-environment jsdom
// M9 parity #3 for staff: the doctor and clinic admin screens have no hard-coded English left in Telugu or
// Hindi. Every string lives in drText.ts or adText.ts with English as its key (so the English screen stays
// word for word), and every key has a Telugu and a Hindi line (AI-written, unreviewed). The source scan
// fails if a new English sentence is typed straight into the JSX of these screens.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdminOverview } from "../admin/AdminWorkspace";
import { ax, axs, AX_RAW } from "../admin/adText";
import { STATUS_NAME, ROLE_NAME, MODE_NAME, WEEKDAY } from "../admin/i18n";
import type { Overview } from "../admin/types";
import { SoapEditor, VerifyView } from "./DoctorClinical";
import { dx, dxs, DX_RAW } from "./drText";
import type { ClinicalApi } from "./types";
import { SEX_WORD, SOURCE_WORD, STATUS_WORD } from "./words";
import { MODE_WORD } from "../shell/format";

const SOAP = { subjective: "", objective: "", assessment: "", plan: "" };
const DIR = join(__dirname, "..");
const FILES = ["clinical/DoctorWorkspace.tsx", "clinical/DoctorClinical.tsx", "clinical/PatientCare.tsx", "admin/AdminWorkspace.tsx"];
const LATIN_WORDS = /[A-Za-z]{3,}(?:\s+[A-Za-z]{2,})+/;

/** English typed straight into JSX: text between a tag or expression and the next one, two or more words.
 * Comments and string literals are removed first (strings are the keys of drText/adText). */
function hardCoded(src: string): string[] {
  const out: string[] = [];
  const noComments = src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of noComments.matchAll(/\b(?:placeholder|aria-label|title|label|alt|help|text|action)="([^"]+)"/g)) if (LATIN_WORDS.test(m[1])) out.push(m[1]);
  const code = noComments.replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  for (const m of code.matchAll(/(?<=[>}])([^<>{}`"=;]+)(?=[<{])/g)) {
    const t = m[1].replace(/\s+/g, " ").trim();
    if (LATIN_WORDS.test(t) && !/=>|&&|\|\||\breturn\b|\bPromise\b|\bconst\b|\bfunction\b|\(\s*$|,$/.test(t)) out.push(t);
  }
  return out;
}

describe("M9 parity: doctor and clinic admin screens in Telugu and Hindi", () => {
  it.each(FILES)("%s has no English sentence typed into its JSX", (f) => {
    expect(hardCoded(readFileSync(join(DIR, f), "utf8"))).toEqual([]);
  });

  it("every doctor and admin string has a Telugu and a Hindi line, and no em dash", () => {
    for (const raw of [DX_RAW, AX_RAW]) {
      expect(Object.keys(raw).length).toBeGreaterThan(150);
      for (const [en, [te, hi]] of Object.entries(raw)) {
        expect(te, en).toMatch(/[\u0C00-\u0C7F]|^[A-Z0-9 .:()|,]+$|MedBridge|AI|PDF|SMS|QR/);
        expect(hi, en).toMatch(/[\u0900-\u097F]|^[A-Z0-9 .:()|,]+$/);
        for (const s of [en, te, hi]) expect(s).not.toContain("\u2014");
        // a {placeholder} in English is kept in both translations
        for (const v of en.match(/\{\w+\}/g) ?? []) { expect(te, en).toContain(v); expect(hi, en).toContain(v); }
      }
    }
  });

  it("English stays word for word, and placeholders are filled", () => {
    expect(dx("en", "Approve and sign")).toBe("Approve and sign");
    expect(ax("en", "Record check")).toBe("Record check");
    expect(dx("hi", "Signed notes for {name}", { name: "Asha Rao" })).toBe("Asha Rao के हस्ताक्षरित नोट्स");
    expect(ax("te", "Up to {n}", { n: 3 })).toBe("గరిష్టంగా 3");
  });

  it("the English word maps (role, status, mode, weekday, sex, source) all have Telugu and Hindi", () => {
    const admin = [...Object.values(ROLE_NAME), ...Object.values(STATUS_NAME), ...Object.values(MODE_NAME), ...WEEKDAY.filter(Boolean)];
    for (const w of admin) { expect(axs("te", w), w).not.toBe(w); expect(axs("hi", w), w).not.toBe(w); expect(axs("en", w)).toBe(w); }
    const doctor = [...Object.values(SEX_WORD), ...Object.values(STATUS_WORD), ...Object.values(SOURCE_WORD), ...Object.values(MODE_WORD)];
    for (const w of doctor) { expect(dxs("te", w), w).not.toBe(w); expect(dxs("hi", w), w).not.toBe(w); }
    expect(axs("hi", undefined)).toBeUndefined();
    expect(axs("hi", "not a listed word")).toBe("not a listed word");
  });
});

describe("rendered staff screens", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("the prescription check and the SOAP note editor are in Hindi and Telugu, English unchanged", () => {
    const api = {} as ClinicalApi;
    act(() => root.render(createElement(VerifyView, { api, tenant: "t", lang: "hi" })));
    expect(host.textContent).toContain("पर्चे पर छपा कोड");
    expect(host.textContent).not.toContain("Code printed on the prescription");
    act(() => root.render(createElement(SoapEditor, { value: SOAP, onChange: () => undefined, readOnly: true, lang: "te" })));
    expect(host.textContent).toContain("లక్షణాలు"); // M10 Phase 2b (d-visit-3-note): Symptoms, Findings, Assessment, Plan
    act(() => root.render(createElement(SoapEditor, { value: SOAP, onChange: () => undefined, readOnly: true, lang: "en" })));
    expect(host.textContent).toContain("Symptoms");
  });

  it("the clinic admin overview tiles are in Telugu", () => {
    const o: Overview = { tenant: { id: "t1", name: "Synthetic Clinic", kind: "clinic", status: "active", is_synthetic: true, parent_name: null }, roles: ["tenant_admin"], platform: false, members: 4, open_invites: 0, clinics: 1, doctors: { verified: 2 }, appointments_today: 3, checked_in_today: 1, break_glass_waiting: null, break_glass_to_review: null, tenants: null };
    act(() => root.render(createElement(AdminOverview, { o, lang: "te" })));
    expect(host.textContent).toContain("ఈ రోజు అపాయింట్‌మెంట్లు");
    expect(host.textContent).not.toContain("Appointments today");
    expect(host.textContent).toContain("కల్పిత టెస్ట్ డేటా");
  });
});
