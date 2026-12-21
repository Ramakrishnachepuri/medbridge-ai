// @vitest-environment jsdom
// M10 final (0043): the signing doctor withdraws a signed prescription (reason from a fixed list) or starts a
// newer version; the panel works on the newest version of the visit; the patient sees "Withdrawn by the
// doctor" with the reason and "Replaced by a newer version". EN, TE and HI for every new line, no dashes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RxPanel } from "./DoctorClinical";
import { PDF_STATUS } from "./pdf";
import { RxStateNote } from "./RxDocs";
import { reasonWord, RX_TEXT, rt, WITHDRAW_REASONS } from "./rxText";
import type { ClinicalApi, PatientRecord, Rx } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rx = (over: Partial<Rx> = {}): Rx =>
  ({
    id: "r1", encounter_id: "e1", patient_id: "p1", status: "signed", provenance: "human", diagnosis: "Viral fever", advice: "", rule_check_passed: true, checks_acknowledged: true,
    signed_by: "u1", signed_at: "2026-12-18T10:00:00Z", signature_ref: "ab".repeat(32), doctor_name: "Dr Kiran", council: "SYNTH", registration_number: "SYN-D1", mode_used: "video", follow_up: false,
    items: [{ id: "i1", medicine_id: "m1", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Once a day", duration_days: 3, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
    label: "Signed by Dr Kiran", is_simulated: false, ...over,
  }) as Rx;
const record = (list: Rx[]): PatientRecord => ({ patient: { id: "p1", name: "Asha", dob: null, sex: null, language: "en" }, areas: { reports: true, medicines: true, notes: true, prescriptions: true }, encounters: [], notes: [], prescriptions: list, care_plan: [], problems: [], vitals: [], attachments: [] }) as unknown as PatientRecord;

function apiWith(over: Partial<ClinicalApi> = {}): ClinicalApi {
  return { catalog: vi.fn().mockResolvedValue([]), withdrawRx: vi.fn(), replaceRx: vi.fn(), ...over } as unknown as ClinicalApi;
}

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
});
async function draw(el: React.ReactElement) {
  root = createRoot(host);
  await act(async () => root!.render(el));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const tid = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const click = async (id: string) => act(async () => tid(id)!.click());
const run = async (f: () => Promise<void | (() => void)>) => void (await f())?.(); // the action's result (apply), as the visit's run (CI #236)

describe("words (EN, TE, HI)", () => {
  it("every new line has English, Telugu and Hindi, with no dashes", () => {
    const keys = ["withdraw", "withdrawLead", "withdrawReason", "withdrawConfirm", "withdrawPick", "cancel", "replace", "replaceDraft", "withdrawn", "replaced", "vReplaced", ...WITHDRAW_REASONS.map((k) => `reason_${k}`)] as (keyof typeof RX_TEXT)[];
    for (const k of keys) {
      const [en, te, hi] = RX_TEXT[k];
      expect(en.length && te.length && hi.length).toBeTruthy();
      expect(new Set([en, te, hi]).size).toBe(3);
      for (const w of [en, te, hi]) expect(w).not.toMatch(/[\u2013\u2014]/);
    }
    expect(rt("en", "replaced")).toBe("Replaced by a newer version");
    expect(PDF_STATUS.superseded).toBe("REPLACED BY A NEWER VERSION");
  });
  it("only the four listed reasons have words; anything else shows nothing, never a raw code", () => {
    expect(WITHDRAW_REASONS).toEqual(["entered_in_error", "wrong_patient", "wrong_medicine_or_dose", "no_longer_needed"]);
    expect(reasonWord("hi", "wrong_patient")).toBe(RX_TEXT.reason_wrong_patient[2]);
    expect(reasonWord("en", "made_up")).toBeNull();
    expect(reasonWord("en", null)).toBeNull();
  });
});

describe("doctor: withdraw and replace", () => {
  it("withdraw asks for a reason first, then sends only the listed reason", async () => {
    const withdrawRx = vi.fn().mockResolvedValue(rx({ status: "revoked", withdraw_reason: "no_longer_needed", label: "Withdrawn by the doctor" }));
    const api = apiWith({ withdrawRx });
    await draw(createElement(RxPanel, { api, tenant: "t", eid: "e1", rec: record([rx()]), open: true, run, lang: "en" }));
    expect(tid("rx-withdraw-form")).toBeNull();
    await click("rx-withdraw");
    expect(tid("rx-withdraw-form")!.textContent).toContain(RX_TEXT.withdrawLead[0]);
    await click("rx-withdraw-confirm");
    expect(tid("rx-reason-err")!.textContent).toBe(RX_TEXT.withdrawPick[0]);
    expect(withdrawRx).not.toHaveBeenCalled();
    await click("rx-reason-no_longer_needed");
    await click("rx-withdraw-confirm");
    expect(withdrawRx).toHaveBeenCalledWith("t", "r1", "no_longer_needed");
  });
  it("cancel closes the form without a call; reason buttons are at least 44 px rows", async () => {
    const api = apiWith();
    await draw(createElement(RxPanel, { api, tenant: "t", eid: "e1", rec: record([rx()]), open: true, run, lang: "te" }));
    await click("rx-withdraw");
    const row = tid("rx-reason-wrong_patient")!.closest("label")!;
    expect(row.className).toContain("min-h-11");
    expect(row.textContent).toContain(RX_TEXT.reason_wrong_patient[1]);
    await click("rx-withdraw-cancel");
    expect(tid("rx-withdraw-form")).toBeNull();
    expect(api.withdrawRx).not.toHaveBeenCalled();
  });
  it("replace opens the newer version as a draft and says what happens to the signed one", async () => {
    const draft = rx({ id: "r2", status: "draft", supersedes_id: "r1", label: "Draft, not approved", items: [] });
    const replaceRx = vi.fn().mockResolvedValue(draft);
    await draw(createElement(RxPanel, { api: apiWith({ replaceRx }), tenant: "t", eid: "e1", rec: record([rx()]), open: true, run, lang: "en" }));
    await click("rx-replace");
    expect(replaceRx).toHaveBeenCalledWith("t", "r1");
    expect(tid("rx-replace-draft")!.textContent).toBe(RX_TEXT.replaceDraft[0]);
    expect(tid("rx-signed")).toBeNull();
  });
  it("a visit with a signed version and its newer draft shows the draft", async () => {
    const list = [rx(), rx({ id: "r2", status: "draft", supersedes_id: "r1", label: "Draft, not approved", items: [] })];
    await draw(createElement(RxPanel, { api: apiWith(), tenant: "t", eid: "e1", rec: record(list), open: true, run, lang: "hi" }));
    expect(tid("rx-replace-draft")!.textContent).toBe(RX_TEXT.replaceDraft[2]);
  });
  it("a withdrawn prescription shows Withdrawn with its reason and no more buttons", async () => {
    const r = rx({ status: "revoked", withdraw_reason: "entered_in_error", label: "Withdrawn by the doctor" });
    await draw(createElement(RxPanel, { api: apiWith(), tenant: "t", eid: "e1", rec: record([r]), open: true, run, lang: "en" }));
    expect(tid("rx-ended")!.textContent).toContain(RX_TEXT.withdrawn[0]);
    expect(tid("rx-withdraw-reason")!.textContent).toBe(`${RX_TEXT.withdrawReason[0]}: ${RX_TEXT.reason_entered_in_error[0]}`);
    expect(tid("rx-withdraw")).toBeNull();
    expect(tid("rx-replace")).toBeNull();
  });
  it("a client without the routes (demo) shows no withdraw or replace buttons", async () => {
    const api = { catalog: vi.fn().mockResolvedValue([]) } as unknown as ClinicalApi;
    await draw(createElement(RxPanel, { api, tenant: "t", eid: "e1", rec: record([rx()]), open: true, run, lang: "en" }));
    expect(tid("rx-signed")).not.toBeNull();
    expect(tid("rx-withdraw")).toBeNull();
  });
});

describe("patient: what they see", () => {
  it("Withdrawn by the doctor with the reason, and Replaced by a newer version", async () => {
    await draw(createElement("div", null, createElement(RxStateNote, { status: "revoked", reason: "wrong_medicine_or_dose", lang: "te" }), createElement(RxStateNote, { status: "superseded", lang: "en" }), createElement(RxStateNote, { status: "signed", lang: "en" })));
    const notes = [...host.querySelectorAll('[data-testid="rx-state"]')].map((e) => e.textContent);
    expect(notes).toEqual([`${RX_TEXT.withdrawn[1]}${RX_TEXT.withdrawReason[1]}: ${RX_TEXT.reason_wrong_medicine_or_dose[1]}`, "Replaced by a newer version"]);
  });
});
