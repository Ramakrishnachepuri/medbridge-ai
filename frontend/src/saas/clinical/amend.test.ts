// @vitest-environment jsdom
// M10 G7 (d-sign, d-notes, FEATURE-PRESERVATION "Signed notes cannot change; amendments"): a doctor amends a
// signed note. Notes > Signed shows Amend on a signed version, which adds one amendment draft (the signed text,
// every part sent) and opens the visit at its note step; a second press opens that same draft. In the visit, a
// signed note offers "Amend this note"; the draft says which signed version it replaces; a replaced version is
// marked as replaced and offers no Amend. Telugu and Hindi carry every new line.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DoctorWorkspace, type DoctorTab } from "./DoctorWorkspace";
import { DX_RAW } from "./drText";
import { amendBodyOf, canAmend, currentNoteOf, openAmendmentOf } from "./logic";
import type { ClinicalApi, Dashboard, DoctorPatient, Note, PatientRecord, Soap } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PTS: DoctorPatient[] = [{ patient_id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", scopes: ["notes"], valid_until: "2026-12-31T18:00:00Z", next_appointment: null }];
const DASH: Dashboard = { todays_appointments: 0, consultations_7d: 1, pending_notes: [], scribe_active: 0, follow_ups_due: 0, follow_ups: [] };
const BODY: Soap = { subjective: "Cough (synthetic)", objective: "Chest clear", assessment: "Viral cough", plan: "Rest" };

function note(over: Partial<Note>): Note {
  return {
    id: "n1", encounter_id: "e1", patient_id: "p1", version: 1, supersedes_id: null, status: "signed", provenance: "human", ai_run_id: null,
    body: { ...BODY }, approved_by: "u1", signed_by: "u1", signed_at: "2026-12-17T10:00:00Z", signature_ref: "h1", doctor_name: "Dr Kiran",
    council: null, registration_number: null, label: "Signed by Dr Kiran", created_at: "2026-12-17T09:00:00Z", is_simulated: false, doctor_edited_at: null, ...over,
  };
}

function fakeApi(notes: Note[]) {
  const rec = (): PatientRecord => ({
    patient: { id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", language: "en" },
    areas: { reports: false, medicines: false, notes: true, prescriptions: false },
    reports: [], medicines: [], allergies: [],
    encounters: [{ id: "e1", mode_used: "in_person", status: "closed", started_at: "2026-12-17T09:00:00Z", doctor_name: "Dr Kiran", mine: true, follow_up: false, recording_consent: false }],
    notes: notes.map((n) => ({ ...n, body: { ...n.body } })), prescriptions: [], care_plan: [], problems: [], vitals: [], attachments: [],
  });
  const api = {
    offline: true,
    stepUpHint: () => null,
    stepUp: vi.fn(async () => undefined),
    recordingNotice: vi.fn(async () => ({ title: "Recording", body: "Synthetic notice.", ai_written: false })),
    dashboard: vi.fn(async () => DASH),
    patients: vi.fn(async () => PTS),
    record: vi.fn(async () => rec()),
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
      n.signed_at = "2026-12-18T10:00:00Z";
      const old = notes.find((x) => x.id === n.supersedes_id);
      if (old) old.status = "amended";
      return { ...n };
    }),
  };
  return api as unknown as ClinicalApi & typeof api;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 120)); });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

function mount(api: ClinicalApi, initial: DoctorTab, lang: "en" | "te" | "hi" = "en") {
  let tab = initial;
  const setTab = vi.fn((t: DoctorTab) => { tab = t; draw(); });
  const draw = () => act(() => root.render(createElement(DoctorWorkspace, { api, tenant: "t1", lang, tab, setTab, doctorName: "Dr Kiran", emptyFor: () => "empty" })));
  draw();
  return { setTab, tab: () => tab };
}
async function openSigned() {
  await flush();
  await act(async () => byId("notes-filter-signed")!.click());
  await flush();
  await act(async () => byId("notes-patient-open")!.click());
  await flush();
}

describe("G7 amend helpers", () => {
  it("the newest live version is the one a visit opens; only a signed note can be amended", () => {
    const v1 = note({ status: "amended" });
    const v2 = note({ id: "n2", version: 2, supersedes_id: "n1", status: "signed" });
    const v3 = note({ id: "n3", version: 3, supersedes_id: "n2", status: "draft" });
    expect(currentNoteOf([v3, v1, v2], "e1")?.id).toBe("n3");
    expect(currentNoteOf([v1, v2], "e1")?.id).toBe("n2");
    expect(currentNoteOf([v1], "e1")).toBeNull();
    expect(currentNoteOf([v2], "other")).toBeNull();
    expect(openAmendmentOf([v1, v2, v3], "n2")?.id).toBe("n3");
    expect(openAmendmentOf([v1, v2], "n2")).toBeNull();
    expect(canAmend(v2)).toBe(true);
    expect([v1, v3, null, undefined].map(canAmend)).toEqual([false, false, false, false]);
    expect(amendBodyOf({ assessment: "x" })).toEqual({ subjective: "", objective: "", assessment: "x", plan: "" });
  });
  it("every new line has Telugu and Hindi, and no line uses a long dash", () => {
    const keys = ["Amend this note", "Amend", "Open the amendment", "Replaced by a newer version", "This is an amendment to signed version {n}. Change what is needed, then sign it. The signed version stays on record and is marked as replaced."];
    for (const k of keys) {
      const row = DX_RAW[k];
      expect(row, k).toBeDefined();
      expect(row[0].length && row[1].length).toBeTruthy();
      for (const s of [k, ...row]) expect(s).not.toMatch(/[\u2013\u2014]/);
    }
  });
});

describe("G7 Notes > Signed: Amend", () => {
  it("adds one amendment with the signed text and opens the visit at its note step; a second press opens the same draft", async () => {
    const notes = [note({})];
    const api = fakeApi(notes);
    const m = mount(api, "notes");
    await openSigned();
    const row = byId("notes-signed-row")!;
    expect(row.dataset.status).toBe("signed");
    expect(byId("notes-amend")!.textContent).toBe("Amend");
    await act(async () => byId("notes-amend")!.click());
    await flush();
    expect(api.amendNote).toHaveBeenCalledTimes(1);
    expect(api.amendNote).toHaveBeenCalledWith("t1", "n1", BODY);
    expect(m.tab()).toBe("consultations");
    expect(byId("consult-step-label")!.textContent).toContain("Step 3 of 5");
    expect(byId("note-amend-draft")!.textContent).toContain("amendment to signed version 1");
    expect((byId("soap-plan") as HTMLTextAreaElement).value).toBe("Rest");
    expect((byId("soap-plan") as HTMLTextAreaElement).readOnly).toBe(false);
    expect(byId("note-approve")).not.toBeNull();
    // back to Notes: the signed version now offers to open the amendment, and pressing it adds nothing
    m.setTab("notes");
    await openSigned();
    expect(byId("notes-amend")!.textContent).toBe("Open the amendment");
    await act(async () => byId("notes-amend")!.click());
    await flush();
    expect(api.amendNote).toHaveBeenCalledTimes(1);
    expect(byId("note-amend-draft")).not.toBeNull();
  });
  it("a replaced version is marked as replaced and has no Amend; the new signed version has one", async () => {
    const notes = [note({ status: "amended", label: "Replaced by a newer signed version" }), note({ id: "n2", version: 2, supersedes_id: "n1" })];
    mount(fakeApi(notes), "notes");
    await openSigned();
    const rows = all("notes-signed-row");
    expect(rows.map((r) => r.dataset.status)).toEqual(["amended", "signed"]);
    expect(rows[0].textContent).toContain("Replaced by a newer version");
    expect(rows[0].querySelector('[data-testid="notes-amend"]')).toBeNull();
    expect(rows[1].querySelector('[data-testid="notes-amend"]')).not.toBeNull();
  });
  it("Telugu and Hindi labels", async () => {
    mount(fakeApi([note({})]), "notes", "te");
    await openSigned();
    expect(byId("notes-amend")!.textContent).toBe(DX_RAW["Amend"][0]);
    act(() => root.unmount());
    root = createRoot(host);
    mount(fakeApi([note({})]), "notes", "hi");
    await openSigned();
    expect(byId("notes-amend")!.textContent).toBe(DX_RAW["Amend"][1]);
  });
});

describe("G7 visit step 3: Amend this note", () => {
  it("signing the amendment replaces the signed version; the new signed note is locked and offers Amend this note", async () => {
    const notes = [note({})];
    const api = fakeApi(notes);
    mount(api, "notes");
    await openSigned();
    await act(async () => byId("notes-amend")!.click());
    await flush();
    const plan = byId("soap-plan") as HTMLTextAreaElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      set.call(plan, "Rest. Review in 1 week.");
      plan.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => byId("note-approve")!.click());
    await flush();
    expect(api.saveNote).toHaveBeenCalledWith("t1", "n2", expect.objectContaining({ plan: "Rest. Review in 1 week." }));
    expect(api.approveNote).toHaveBeenCalledWith("t1", "n2");
    expect(notes.map((n) => n.status)).toEqual(["amended", "signed"]);
    expect(byId("note-signed")!.textContent).toContain("Any change needs an amendment");
    expect((byId("soap-plan") as HTMLTextAreaElement).readOnly).toBe(true);
    expect(byId("note-amend-draft")).toBeNull();
    await act(async () => byId("note-amend")!.click());
    await flush();
    expect(api.amendNote).toHaveBeenLastCalledWith("t1", "n2", { ...BODY, plan: "Rest. Review in 1 week." });
    expect(byId("note-amend-draft")!.textContent).toContain("amendment to signed version 2");
  });
});
