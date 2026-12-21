// @vitest-environment jsdom
// Tracker 20 (M9): a diagnosis typed right after "New prescription" must survive.
// CI run 49403819831 a1 [tablet]: the doctor typed the diagnosis, pressed Save, and Approve then said
// "add a diagnosis or provisional diagnosis before approving". Cause: RxPanel copied the server diagnosis
// into the input from a passive useEffect keyed on the prescription id. React runs passive effects after
// paint, so on a slow device the input is already on screen and the doctor can type before that effect
// runs; the effect then reset the typed text to the (empty) server value.
//
// This test reproduces the slow device deterministically, with no timers or sleeps: a Profiler onRender
// callback (commit phase) types into the diagnosis input in the same commit that first shows it, which is exactly
// "input arrives after the DOM is painted but before passive effects run". Before the fix the typed
// value is lost and Save sends ""; after it, Save sends the typed diagnosis.
import { Profiler, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { RxPanel } from "./DoctorClinical";
import type { ClinicalApi, PatientRecord, Rx } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

const TYPED = "Type 2 diabetes (synthetic)";
let root: Root | null = null;
let el: HTMLDivElement | null = null;

afterEach(() => {
  root?.unmount();
  el?.remove();
  root = null;
  el = null;
});

function mkRx(over: Partial<Rx> = {}): Rx {
  return {
    id: "rx-synthetic-1", encounter_id: "enc-1", patient_id: "pat-1", status: "draft", provenance: "human",
    diagnosis: "", advice: "", rule_check_passed: false, checks_acknowledged: false, signed_by: null,
    signed_at: null, signature_ref: null, doctor_name: "Dr Synthetic", council: null, registration_number: null,
    mode_used: null, follow_up: false, items: [], label: "Draft", is_simulated: true, ...over,
  };
}

function setNativeValue(input: HTMLInputElement, v: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, v);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// Types once, during the first commit in which the diagnosis input exists. Profiler.onRender runs in
// React's commit phase, after the DOM is updated and before passive effects (useEffect) run.
function typeOnFirstPaint() {
  const input = document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]');
  if (input && !input.dataset.typed) {
    input.dataset.typed = "1";
    setNativeValue(input, TYPED);
  }
}

/** Drain queued tasks (React scheduler uses macrotasks in jsdom); a fixed number of turns, not a wait for time. */
async function drain(turns = 10) {
  for (let i = 0; i < turns; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("RxPanel diagnosis (tracker 20)", () => {
  it("keeps a diagnosis typed before the panel's effects run, and Save sends it", async () => {
    const saved: string[] = [];
    let server = mkRx();
    const api = {
      catalog: async () => [],
      createRx: async () => server,
      updateRx: async (_t: string, _id: string, diagnosis: string) => {
        saved.push(diagnosis);
        server = { ...server, diagnosis };
        return server;
      },
    } as unknown as ClinicalApi;
    const run = async (f: () => Promise<void | (() => void)>) => { (await f())?.(); };
    const panel = (): ReactElement =>
      createElement(Profiler, { id: "rx", onRender: typeOnFirstPaint },
        createElement(RxPanel, { api, tenant: "t1", eid: "enc-1", rec: null as PatientRecord | null, open: true, run, lang: "en" }));
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    root.render(panel());
    await drain();
    (document.querySelector('[data-testid="rx-new"]') as HTMLButtonElement).click();
    await drain();
    const input = document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!;
    expect(input.dataset.typed).toBe("1");
    expect(input.value).toBe(TYPED);
    (document.querySelector('[data-testid="rx-diagnosis-save"]') as HTMLButtonElement).click();
    await drain();
    expect(saved).toEqual([TYPED]);
    expect(document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!.value).toBe(TYPED);
  });

  it("a later refresh of the same prescription does not overwrite unsaved typing", async () => {
    let server = mkRx({ diagnosis: "" });
    const api = { catalog: async () => [], updateRx: async () => server } as unknown as ClinicalApi;
    const run = async (f: () => Promise<void | (() => void)>) => { (await f())?.(); };
    const rec = (rx: Rx) => ({ prescriptions: [rx], patient: { name: "Synthetic" } }) as unknown as PatientRecord;
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    root.render(createElement(RxPanel, { api, tenant: "t1", eid: "enc-1", rec: rec(server), open: true, run, lang: "en" }));
    await drain();
    const input = document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!;
    setNativeValue(input, TYPED);
    await drain();
    // the parent's record refetch lands with a stale copy (still empty, but a new object and a new label)
    server = { ...server, label: "Draft (refreshed)" };
    root.render(createElement(RxPanel, { api, tenant: "t1", eid: "enc-1", rec: rec(server), open: true, run, lang: "en" }));
    await drain();
    expect(document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!.value).toBe(TYPED);
  });

  it("switching to another prescription shows that prescription's diagnosis", async () => {
    const a = mkRx({ id: "rx-a", diagnosis: "Asthma (synthetic)" });
    const b = mkRx({ id: "rx-b", diagnosis: "Hypertension (synthetic)" });
    const api = { catalog: async () => [] } as unknown as ClinicalApi;
    const run = async (f: () => Promise<void | (() => void)>) => { (await f())?.(); };
    const rec = (rx: Rx) => ({ prescriptions: [rx], patient: { name: "Synthetic" } }) as unknown as PatientRecord;
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    root.render(createElement(RxPanel, { api, tenant: "t1", eid: "enc-1", rec: rec(a), open: true, run, lang: "en" }));
    await drain();
    expect(document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!.value).toBe("Asthma (synthetic)");
    root.render(createElement(RxPanel, { api, tenant: "t1", eid: "enc-1", rec: rec(b), open: true, run, lang: "en" }));
    await drain();
    expect(document.querySelector<HTMLInputElement>('[data-testid="rx-diagnosis"]')!.value).toBe("Hypertension (synthetic)");
  });
});
