// @vitest-environment jsdom
// CI #236 (run 50696387429, Firefox, d860364): Dr Kiran signed the amended note, saw "Signed and locked" and
// pressed Next at once; the visit stayed on step 3 and "New prescription" never came. The signed note was on
// screen as soon as the signature call answered, but the result line ("Note signed.") came one record reload
// later and was revealed (scrolled into view) while the press was going down: the press ended on the page,
// not on Next. Rule now: a visit action's own result, the reloaded record and its result line land in the same
// render, so nothing on the page moves after the result is shown. Each case below holds the record reload
// open and checks that the result is not shown before the line is, then that both arrive together.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DoctorWorkspace } from "./DoctorWorkspace";
import type { ClinicalApi, Dashboard, DoctorPatient, Note, PatientRecord, Rx, Soap } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PTS: DoctorPatient[] = [{ patient_id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", scopes: ["notes"], valid_until: "2026-12-31T12:00:00Z", next_appointment: null }];
const DASH: Dashboard = { todays_appointments: 0, consultations_7d: 1, pending_notes: [], scribe_active: 0, follow_ups_due: 0, follow_ups: [] };
const BODY: Soap = { subjective: "Cough (synthetic)", objective: "Chest clear", assessment: "Viral cough", plan: "Rest" };

function note(over: Partial<Note>): Note {
  return {
    id: "n1", encounter_id: "e1", patient_id: "p1", version: 1, supersedes_id: null, status: "signed", provenance: "human", ai_run_id: null,
    body: { ...BODY }, approved_by: "u1", signed_by: "u1", signed_at: "2026-12-17T10:00:00Z", signature_ref: "h1", doctor_name: "Dr Kiran",
    council: null, registration_number: null, label: "Signed by Dr Kiran", created_at: "2026-12-17T09:00:00Z", is_simulated: false, doctor_edited_at: null, ...over,
  };
}
function mkRx(over: Partial<Rx> = {}): Rx {
  return {
    id: "rx1", encounter_id: "e1", patient_id: "p1", status: "draft", provenance: "human", diagnosis: "", advice: "", rule_check_passed: false,
    checks_acknowledged: false, signed_by: null, signed_at: null, signature_ref: null, doctor_name: "Dr Kiran", council: null, registration_number: null,
    mode_used: null, follow_up: false, items: [], label: "Draft", is_simulated: false, ...over,
  };
}

/** A fake API whose record reload can be held open (hold()), like a slow network after the action answered. */
function fakeApi(notes: Note[]) {
  const rxs: Rx[] = [];
  let gate: Promise<void> | null = null;
  let release: () => void = () => undefined;
  const rec = (): PatientRecord => ({
    patient: { id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", language: "en" },
    areas: { reports: false, medicines: false, notes: true, prescriptions: true },
    reports: [], medicines: [], allergies: [],
    encounters: [{ id: "e1", mode_used: "in_person", status: "open", started_at: "2026-12-17T09:00:00Z", doctor_name: "Dr Kiran", mine: true, follow_up: false, recording_consent: false }],
    notes: notes.map((n) => ({ ...n, body: { ...n.body } })), prescriptions: rxs.map((r) => ({ ...r })), care_plan: [], problems: [], vitals: [], attachments: [],
  });
  const api = {
    offline: true,
    stepUpHint: () => null,
    stepUp: vi.fn(async () => undefined),
    recordingNotice: vi.fn(async () => ({ title: "Recording", body: "Synthetic notice.", ai_written: false })),
    dashboard: vi.fn(async () => DASH),
    patients: vi.fn(async () => PTS),
    catalog: vi.fn(async () => []),
    record: vi.fn(async () => {
      const r = rec();
      if (gate) await gate;
      return r;
    }),
    amendNote: vi.fn(async (_t: string, nid: string, body: Soap) => {
      const old = notes.find((n) => n.id === nid)!;
      const n = note({ id: `n${notes.length + 1}`, version: old.version + 1, supersedes_id: nid, status: "draft", body: { ...body }, signed_at: null, signed_by: null, signature_ref: null, label: "Draft, not signed yet" });
      notes.push(n);
      return n;
    }),
    saveNote: vi.fn(async (_t: string, nid: string, body: Soap) => {
      const n = notes.find((x) => x.id === nid)!;
      n.body = { ...body };
      return { ...n };
    }),
    approveNote: vi.fn(async (_t: string, nid: string) => {
      const n = notes.find((x) => x.id === nid)!;
      n.status = "signed";
      n.label = "Signed by Dr Kiran";
      const old = notes.find((x) => x.id === n.supersedes_id);
      if (old) old.status = "amended";
      return { ...n };
    }),
    createRx: vi.fn(async () => {
      const r = mkRx();
      rxs.push(r);
      return { ...r };
    }),
    hold: () => {
      gate = new Promise<void>((r) => (release = r));
    },
    release: () => {
      gate = null;
      release();
    },
  };
  return api as unknown as ClinicalApi & typeof api;
}

let host: HTMLDivElement;
let root: Root;
let scrolls = 0;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  scrolls = 0;
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => void (scrolls += 1);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

/** Watches every DOM change: the result must never be on the page without its result line. */
function watch(result: string, line: string) {
  const bad: string[] = [];
  const mo = new MutationObserver(() => {
    if (byId(result) && !byId(line)) bad.push(`${result} shown without ${line}: ${byId("consult-error")?.textContent ?? ""}`);
  });
  mo.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
  return { bad, stop: () => mo.disconnect() };
}

async function openAmendment(api: ClinicalApi) {
  let tab: Parameters<typeof DoctorWorkspace>[0]["tab"] = "notes";
  const draw = () => act(() => root.render(createElement(DoctorWorkspace, { api, tenant: "t1", lang: "en", tab, setTab: (t) => ((tab = t), draw()), doctorName: "Dr Kiran", emptyFor: () => "empty" })));
  draw();
  await flush();
  await act(async () => byId("notes-filter-signed")!.click());
  await flush();
  await act(async () => byId("notes-patient-open")!.click());
  await flush();
  await act(async () => byId("notes-amend")!.click());
  await flush();
  expect(byId("note-amend-draft")).not.toBeNull();
}

describe("CI #236: a visit result and its result line arrive in one render", () => {
  it("Sign note: the signed note is not shown while the record reload is on its way, then shows with 'Note signed.'", async () => {
    const api = fakeApi([note({})]);
    await openAmendment(api);
    const w = watch("note-signed", "consult-ok");
    api.hold();
    await act(async () => byId("note-approve")!.click());
    await flush();
    expect(api.approveNote).toHaveBeenCalledTimes(1);
    expect(byId("note-signed")).toBeNull(); // before: shown here, a round trip before its line
    expect(byId("note-approve")!.getAttribute("aria-busy")).toBe("true");
    const before = scrolls;
    await act(async () => api.release());
    await flush();
    expect(byId("note-signed")).not.toBeNull();
    expect(byId("consult-ok")!.textContent).toBe("Note signed.");
    expect(scrolls).toBeGreaterThan(before); // the line is revealed in that same render
    w.stop();
    expect(w.bad).toEqual([]);
  });

  it("Amend this note: the amendment draft opens only together with its result line", async () => {
    const notes = [note({})];
    const api = fakeApi(notes);
    await openAmendment(api);
    await act(async () => byId("note-approve")!.click());
    await flush();
    expect(byId("note-signed")).not.toBeNull();
    const w = watch("note-amend-draft", "consult-ok");
    api.hold();
    await act(async () => byId("note-amend")!.click());
    await flush();
    expect(api.amendNote).toHaveBeenCalledTimes(2);
    expect(byId("note-amend-draft")).toBeNull();
    await act(async () => api.release());
    await flush();
    expect(byId("note-amend-draft")).not.toBeNull();
    expect(byId("consult-ok")).not.toBeNull();
    w.stop();
    expect(w.bad).toEqual([]);
  });

  it("New prescription: the diagnosis field opens only together with 'Prescription saved.'", async () => {
    const api = fakeApi([note({})]);
    await openAmendment(api);
    await act(async () => byId("note-approve")!.click());
    await flush();
    await act(async () => byId("consult-next")!.click());
    await flush();
    expect(byId("rx-new")).not.toBeNull();
    const w = watch("rx-diagnosis", "consult-ok");
    api.hold();
    await act(async () => byId("rx-new")!.click());
    await flush();
    expect(api.createRx).toHaveBeenCalledTimes(1);
    expect(byId("rx-diagnosis")).toBeNull();
    await act(async () => api.release());
    await flush();
    expect(byId("rx-diagnosis")).not.toBeNull();
    expect(byId("consult-ok")!.textContent).toBe("Prescription saved.");
    w.stop();
    expect(w.bad).toEqual([]);
  });

  // M16 UAT-05 (local tablet crawl, 2026-12-25): a double tap on New prescription; the first tap clears "Note
  // signed." and the page moves up, so the second tap landed on "Skip, no prescription needed" and left step 4.
  it("Back and Next are off while a visit action runs, so a double tap cannot leave the step", async () => {
    const api = fakeApi([note({})]);
    await openAmendment(api);
    await act(async () => byId("note-approve")!.click());
    await flush();
    await act(async () => byId("consult-next")!.click());
    await flush();
    expect(byId("rx-new")).not.toBeNull();
    api.hold();
    await act(async () => byId("rx-new")!.click());
    await flush();
    expect((byId("consult-next") as HTMLButtonElement).disabled).toBe(true);
    expect((byId("consult-back") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => byId("consult-next")!.click());
    await flush();
    expect(byId("consult-step-label")!.textContent).toContain("4");
    await act(async () => api.release());
    await flush();
    expect(byId("rx-diagnosis")).not.toBeNull();
    expect(byId("consult-step-label")!.textContent).toContain("4");
    expect((byId("consult-next") as HTMLButtonElement).disabled).toBe(false);
    expect((byId("consult-back") as HTMLButtonElement).disabled).toBe(false);
  });
});
