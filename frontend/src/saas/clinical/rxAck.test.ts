// @vitest-environment jsdom
// CI #222 (UAT fix integration, firefox docfix 2): the doctor ticked "I have reviewed these checks" while the
// safety checks action was still finishing (its record reload not back yet). The box looked ready, but the
// result line then arrived above it and moved the page, and the press was lost: the box stayed unticked.
// While a visit action is on its way the box (and the panel's fields) now take no input and show "Please
// wait"; once it is back the tick takes and is kept across record reloads and across leaving the step.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RxPanel, type RxReview } from "./DoctorClinical";
import { pt } from "./pending";
import type { ClinicalApi, PatientRecord, Rx } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rx = (over: Partial<Rx> = {}): Rx =>
  ({
    id: "r1", encounter_id: "e1", patient_id: "p1", status: "draft", provenance: "human", diagnosis: "Raised blood pressure", advice: "", rule_check_passed: null, checks_acknowledged: false,
    items: [{ id: "i1", medicine_id: "m1", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Twice a day", duration_days: 5, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
    label: "Draft, not approved", is_simulated: false, ...over,
  }) as Rx;
const record = (list: Rx[]): PatientRecord => ({ patient: { id: "p1", name: "Asha", dob: null, sex: null, language: "en" }, areas: { reports: true, medicines: false, notes: true, prescriptions: true }, encounters: [], notes: [], prescriptions: list, care_plan: [], problems: [], vitals: [], attachments: [] }) as unknown as PatientRecord;
const CHECKS = [{ kind: "data_gap", message: "The patient's medicines and allergies are not shared with you.", source_url: null }];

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
const tid = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

/** The visit around the panel: one action at a time; each action ends after the record reload (held here). */
function harness(api: ClinicalApi) {
  let release: () => void = () => undefined;
  let hold = false;
  const ctl = { step: (() => undefined) as (s: boolean) => void, reload: () => undefined as void, holdNextReload: () => { hold = true; }, release: () => release() };
  function Visit() {
    const [pending, setPending] = useState<string | null>(null);
    const [rec, setRec] = useState(record([rx()]));
    const [onStep, setOnStep] = useState(true);
    const [review, setReview] = useState<RxReview | null>(null);
    ctl.step = setOnStep;
    ctl.reload = () => setRec(record([rx()]));
    // like the visit's run (CI #236): the action's result (apply) lands with the reloaded record
    const run = async (f: () => Promise<void | (() => void)>, key = "action") => {
      setPending(key);
      try {
        const apply = await f();
        if (hold) {
          hold = false;
          await new Promise<void>((r) => (release = r));
        }
        setRec(record([rx()]));
        if (apply) apply();
      } finally {
        setPending(null);
      }
    };
    return onStep ? createElement(RxPanel, { api, tenant: "t", eid: "e1", rec, open: true, run, pending, lang: "en", review, onReview: setReview }) : null;
  }
  return { Visit, ctl };
}

describe("CI #222: the reviewed-checks tick", () => {
  it("takes no input and says Please wait while the checks action is still finishing, then the tick takes and is sent", async () => {
    const approveRx = vi.fn().mockResolvedValue(rx({ status: "signed" }));
    const api = { catalog: vi.fn().mockResolvedValue([]), checks: vi.fn().mockResolvedValue(CHECKS), approveRx } as unknown as ClinicalApi;
    const { Visit, ctl } = harness(api);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Visit)));
    await flush();
    ctl.holdNextReload();
    await act(async () => tid("rx-run-checks")!.click());
    await flush();
    // the checks answered, the record reload is not back: nothing of the result is shown yet (CI #236: the
    // result lands with the reloaded record, so it never shows half ready), and the panel takes no input
    expect(host.querySelectorAll('[data-testid="rx-check"]').length).toBe(0);
    expect(tid("rx-ack")).toBeNull();
    expect(tid("rx-run-checks")!.getAttribute("aria-busy")).toBe("true");
    expect(tid("rx-run-checks")!.textContent).toContain(pt("en", "wait"));
    expect(tid("rx-diagnosis")!.readOnly).toBe(true);
    expect((tid("rx-med") as unknown as HTMLSelectElement).disabled).toBe(true);
    await act(async () => ctl.release());
    await flush();
    expect(host.querySelectorAll('[data-testid="rx-check"]').length).toBe(1);
    expect(tid("rx-ack")!.disabled).toBe(false);
    expect(tid("rx-ack-wait")).toBeNull();
    await act(async () => tid("rx-ack")!.click());
    expect(tid("rx-ack")!.checked).toBe(true);
    await act(async () => tid("rx-approve")!.click());
    await flush();
    expect(approveRx).toHaveBeenCalledWith("t", "r1", true);
  });

  it("a ticked box stays ticked after a record reload, after leaving the step and coming back, and after the same checks run again", async () => {
    const api = { catalog: vi.fn().mockResolvedValue([]), checks: vi.fn().mockResolvedValue(CHECKS) } as unknown as ClinicalApi;
    const { Visit, ctl } = harness(api);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Visit)));
    await flush();
    await act(async () => tid("rx-run-checks")!.click());
    await flush();
    await act(async () => tid("rx-ack")!.click());
    expect(tid("rx-ack")!.checked).toBe(true);
    await act(async () => ctl.reload());
    expect(tid("rx-ack")!.checked).toBe(true);
    await act(async () => ctl.step(false));
    expect(tid("rx-panel")).toBeNull();
    await act(async () => ctl.step(true));
    await flush();
    expect(tid("rx-ack")?.checked).toBe(true);
    await act(async () => tid("rx-run-checks")!.click());
    await flush();
    expect(tid("rx-ack")!.checked).toBe(true);
  });

  it("checks that found something new need a new tick", async () => {
    const checks = vi.fn().mockResolvedValueOnce(CHECKS).mockResolvedValueOnce([...CHECKS, { kind: "duplicate", message: "Paracetamol is on the list twice.", source_url: null }]);
    const api = { catalog: vi.fn().mockResolvedValue([]), checks } as unknown as ClinicalApi;
    const { Visit } = harness(api);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Visit)));
    await flush();
    await act(async () => tid("rx-run-checks")!.click());
    await flush();
    await act(async () => tid("rx-ack")!.click());
    await act(async () => tid("rx-run-checks")!.click());
    await flush();
    expect(host.querySelectorAll('[data-testid="rx-check"]').length).toBe(2);
    expect(tid("rx-ack")!.checked).toBe(false);
  });
});
