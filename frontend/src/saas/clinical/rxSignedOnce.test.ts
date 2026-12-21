// @vitest-environment jsdom
// CI #243 (Firefox, e2e-review/docfix.spec.ts:157): the signed prescription block was drawn before its check
// code; the code line came one round trip later (GET /verification) above Issue demo PDF and pushed it down
// while the press was going down, so the press was lost. The block must draw once, with its code: whenever
// a button of the signed block is on the screen, the check code line above it is already there.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RxPanel } from "./DoctorClinical";
import type { ClinicalApi, PatientRecord, Rx } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = "yk_YlOFF2FBb6_xvOeRmVw.ly3mXqmnX8L7Vbl9";
const rx = (over: Partial<Rx> = {}): Rx =>
  ({
    id: "r1", encounter_id: "e1", patient_id: "p1", status: "draft", provenance: "human", diagnosis: "Viral fever", advice: "", rule_check_passed: true, checks_acknowledged: false,
    signed_by: null, signed_at: null, signature_ref: null, doctor_name: "Dr Kiran", council: "SYNTH", registration_number: "SYN-D1", mode_used: "video", follow_up: false,
    items: [{ id: "i1", medicine_id: "m1", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Once a day", duration_days: 3, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
    label: "Draft", is_simulated: false, ...over,
  }) as Rx;
const signed = rx({ status: "signed", signed_by: "u1", signed_at: "2026-12-21T19:13:00Z", signature_ref: "ab".repeat(32), label: "Signed by Dr Kiran" });
const record = (list: Rx[]): PatientRecord => ({ patient: { id: "p1", name: "Ravi", dob: null, sex: null, language: "en" }, areas: { reports: true, medicines: true, notes: true, prescriptions: true }, encounters: [], notes: [], prescriptions: list, care_plan: [], problems: [], vitals: [], attachments: [] }) as unknown as PatientRecord;

function later<T>() {
  let resolve!: (v: T) => void;
  const p = new Promise<T>((r) => (resolve = r));
  return { p, resolve };
}

let root: Root | null = null;
let host: HTMLDivElement;
let seen: string[] = [];
let watch: MutationObserver;
const tid = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
// Every DOM state the doctor could see: a signed-block button without the code line above it is a lost press.
const look = () => {
  for (const b of ["rx-issue", "rx-pdf", "rx-withdraw", "rx-replace"]) if (tid(b) && !tid("rx-check-code")) seen.push(`${b} drawn before the check code`);
};
beforeEach(() => {
  seen = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  watch = new MutationObserver(look);
  watch.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterEach(() => {
  watch.disconnect();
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
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("the signed prescription block draws once, with its check code", () => {
  it("signing: the block, its code and Issue demo PDF land together (code answered after the signature)", async () => {
    const code = later<{ verify_code: string; hash_prefix: string; status: string }>();
    const api = { catalog: vi.fn().mockResolvedValue([]), approveRx: vi.fn().mockResolvedValue(signed), rxVerification: vi.fn().mockReturnValue(code.p), withdrawRx: vi.fn(), replaceRx: vi.fn() } as unknown as ClinicalApi;
    let rec = record([rx()]);
    const props = () => ({ api, tenant: "t", eid: "e1", rec, open: true, lang: "en" as const, run });
    // the visit's run: the action, then the record reload, then its result in one tick (ConsultationFlow.run)
    const run = async (f: () => Promise<void | (() => void)>) => {
      const apply = await f();
      rec = record([signed]);
      root!.render(createElement(RxPanel, props()));
      apply?.();
    };
    await draw(createElement(RxPanel, props()));
    await act(async () => tid("rx-approve")!.click());
    await settle();
    expect(tid("rx-signed")).toBeNull();
    expect(tid("rx-issue")).toBeNull();
    await act(async () => code.resolve({ verify_code: CODE, hash_prefix: "ab12", status: "valid" }));
    await settle();
    expect(tid("rx-signed")).not.toBeNull();
    expect(tid("rx-check-code")?.textContent).toBe(CODE);
    expect(tid("rx-issue")).not.toBeNull();
    expect(seen).toEqual([]);
  });
  it("a signed prescription opened later shows Please wait, then the block with its code and buttons at once", async () => {
    const code = later<{ verify_code: string; hash_prefix: string; status: string }>();
    const api = { catalog: vi.fn().mockResolvedValue([]), rxVerification: vi.fn().mockReturnValue(code.p), withdrawRx: vi.fn(), replaceRx: vi.fn() } as unknown as ClinicalApi;
    await draw(createElement(RxPanel, { api, tenant: "t", eid: "e1", rec: record([signed]), open: true, lang: "en", run: async () => undefined }));
    expect(tid("rx-signed-wait")).not.toBeNull();
    expect(tid("rx-issue")).toBeNull();
    await act(async () => code.resolve({ verify_code: CODE, hash_prefix: "ab12", status: "valid" }));
    await settle();
    expect(tid("rx-signed-wait")).toBeNull();
    expect(tid("rx-check-code")?.textContent).toBe(CODE);
    expect(tid("rx-issue")).not.toBeNull();
    expect(api.rxVerification).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });
  it("no check code served (call failed): the block still draws, once, without the code line", async () => {
    const api = { catalog: vi.fn().mockResolvedValue([]), rxVerification: vi.fn().mockRejectedValue(new Error("down")), withdrawRx: vi.fn(), replaceRx: vi.fn() } as unknown as ClinicalApi;
    await draw(createElement(RxPanel, { api, tenant: "t", eid: "e1", rec: record([signed]), open: true, lang: "en", run: async () => undefined }));
    await settle();
    expect(tid("rx-signed-wait")).toBeNull();
    expect(tid("rx-check-code")).toBeNull();
    expect(tid("rx-issue")).not.toBeNull();
  });
});
