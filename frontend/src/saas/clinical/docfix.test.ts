// @vitest-environment jsdom
// M10 docfix (owner UAT 2026-12-18 14:48 CST, review build 46b04e2): Dr Kiran > Notes > Signed and
// Prescriptions > Prescriptions by patient showed "Something went wrong. Please try again." The server now
// returns every row (an unreadable one marked), and the client shapes what it gets before drawing it, so rows
// written by older builds (null or plain-text bodies, missing lists, odd values) never blank a whole list. A row
// that still cannot be drawn shows one line in its place; a record that fails offers Try again.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpClinical } from "./http";
import { DoctorWorkspace, type DoctorTab } from "./DoctorWorkspace";
import { DX_RAW } from "./drText";
import { canAmend } from "./logic";
import { normalizeClinical, normalizeNote, normalizePatient, normalizeRecord, normalizeRx, soapOf } from "./shape";
import type { ClinicalApi, Dashboard, DoctorPatient, Note, PatientRecord, Rx } from "./types";
import type { HttpClient } from "../http";
import { ApiError } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PTS: DoctorPatient[] = [{ patient_id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", scopes: ["notes", "prescriptions"], valid_until: "2026-12-31T18:00:00Z", next_appointment: null }];
const DASH: Dashboard = { todays_appointments: 0, consultations_7d: 1, pending_notes: [], scribe_active: 0, follow_ups_due: 0, follow_ups: [] };

const note = (over: Record<string, unknown>): Note =>
  ({
    id: "n1", encounter_id: "e1", patient_id: "p1", version: 1, supersedes_id: null, status: "signed", provenance: "human", ai_run_id: null,
    body: { subjective: "Fever", objective: "", assessment: "Viral fever", plan: "Fluids" }, approved_by: "u1", signed_by: "u1", signed_at: "2026-12-17T10:00:00Z",
    signature_ref: "h", doctor_name: "Dr Kiran", council: null, registration_number: null, label: "Signed by Dr Kiran", created_at: "2026-12-17T09:00:00Z", is_simulated: false, doctor_edited_at: null, ...over,
  }) as Note;
const rx = (over: Record<string, unknown>): Rx =>
  ({
    id: "r1", encounter_id: "e1", patient_id: "p1", status: "signed", provenance: "human", diagnosis: "Viral fever", advice: "", rule_check_passed: true, checks_acknowledged: true,
    signed_by: "u1", signed_at: "2026-12-17T10:00:00Z", signature_ref: "h", doctor_name: "Dr Kiran", council: "SYNTH", registration_number: "SYN-D1", mode_used: "video", follow_up: false,
    items: [{ id: "i1", medicine_id: "m1", name_as_written: "paracetamol", strength: "500 mg", dose_text: "1 tablet", frequency_text: "Once a day", duration_days: 3, instructions: null, tm_list_at_issue: "O", provenance: "human", doctor_reviewed: true }],
    label: "Signed by Dr Kiran", is_simulated: false, ...over,
  }) as Rx;
/** A record as the live review API can return it: versions, a replaced note, rows from older builds. */
const liveRecord = (over: Record<string, unknown> = {}): PatientRecord =>
  ({
    patient: { id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", language: "en" },
    areas: { reports: true, medicines: false, notes: true, prescriptions: true },
    encounters: [{ id: "e1", mode_used: "video", status: "closed", started_at: "2026-12-17T09:00:00Z", doctor_name: "Dr Kiran", mine: true, follow_up: false, recording_consent: false }],
    notes: [
      note({ id: "n2", version: 2, supersedes_id: "n1", body: { subjective: "Fever 3 days", assessment: "Viral fever, day 3" } }),
      note({ id: "n1", status: "amended", label: "Replaced by a newer signed version" }),
      note({ id: "n0", body: null, label: null, version: null }), // body null (older build)
      note({ id: "n9", body: "Plain text note from an older build", signed_at: null }),
      note({ id: "n8", body: {}, unreadable: true }),
    ],
    prescriptions: [rx({}), rx({ id: "r2", items: null, diagnosis: null }), rx({ id: "r3", diagnosis: "", unreadable: true })],
    care_plan: null, problems: undefined, vitals: [], attachments: [],
    ...over,
  }) as unknown as PatientRecord;

describe("docfix: shaping live rows", () => {
  it("a note body of any stored shape becomes SOAP text", () => {
    expect(soapOf(null)).toEqual({});
    expect(soapOf(["a"])).toEqual({});
    expect(soapOf("Plain")).toEqual({ subjective: "Plain" });
    expect(soapOf({ subjective: 5, plan: ["Rest"], assessment: null, language: "en" })).toEqual({ subjective: "5", plan: '["Rest"]', assessment: null, language: "en" });
    const n = normalizeNote(note({ body: null, label: null, version: "2", doctor_name: undefined }));
    expect(n.body).toEqual({});
    expect(n.label).toBe("");
    expect(n.version).toBe(2);
    expect(n.unreadable).toBe(false);
  });
  it("a prescription always has an items list and text fields", () => {
    const r = normalizeRx(rx({ items: null, diagnosis: null, advice: undefined, label: undefined }));
    expect(r.items).toEqual([]);
    expect([r.diagnosis, r.advice, r.label]).toEqual(["", "", ""]);
    expect(normalizeRx(rx({ items: [null, { id: "x", name_as_written: null }] })).items).toEqual([{ id: "x", name_as_written: "", dose_text: "", frequency_text: "" }]);
  });
  it("a record keeps every row it can, and every list is a list", () => {
    const r = normalizeRecord(liveRecord({ notes: [...liveRecord().notes, null, "x", { status: "signed" }] }));
    expect(r.notes.map((n) => n.id)).toEqual(["n2", "n1", "n0", "n9", "n8"]);
    expect(r.prescriptions.map((x) => x.items.length)).toEqual([1, 0, 1]);
    expect([r.care_plan, r.problems, r.unavailable]).toEqual([[], [], []]);
    expect(r.areas).toEqual({ reports: true, medicines: false, notes: true, prescriptions: true });
    const empty = normalizeRecord({} as PatientRecord);
    expect([empty.notes, empty.prescriptions, empty.encounters]).toEqual([[], [], []]);
    expect(empty.patient.name).toBe("");
    expect(normalizeClinical({ notes: null, prescriptions: [rx({ items: undefined })] } as never).prescriptions[0].items).toEqual([]);
    expect(normalizePatient({ ...PTS[0], name: null, scopes: null } as never)).toMatchObject({ name: "", scopes: [] });
  });
  it("an unreadable signed note is never amended", () => {
    expect(canAmend(note({ unreadable: true }))).toBe(false);
    expect(canAmend(note({}))).toBe(true);
  });
  it("the HTTP adapter shapes the record, the patients list and note replies", async () => {
    const request = vi.fn(async (_m: string, path: string) =>
      path.endsWith("/record") ? liveRecord() : path.startsWith("/doctor/patients") ? { items: [{ ...PTS[0], name: null }] } : { ...note({}), body: null },
    );
    const api = new HttpClinical({ request } as unknown as HttpClient);
    expect((await api.record("t", "p1")).notes[2].body).toEqual({});
    expect((await api.patients("t"))[0].name).toBe("");
    expect((await api.amendNote("t", "n1", { subjective: "", objective: "", assessment: "", plan: "" })).body).toEqual({});
  });
  it("every new line has Telugu and Hindi and no long dash", () => {
    const keys = [
      "This entry could not be shown. The rest of the list is below.",
      "This note could not be opened. It stays on record. Please tell the MedBridge team.",
      "Part of this prescription could not be opened, so its PDF is not offered. Please tell the MedBridge team.",
      "Some parts of this record could not be opened. The rest is shown.",
      "This patient's record could not be opened.",
      "Name not available",
    ];
    for (const k of keys) {
      const row = DX_RAW[k];
      expect(row, k).toBeDefined();
      expect(row[0].length && row[1].length).toBeTruthy();
      for (const s of [k, ...row]) expect(s).not.toMatch(/[\u2013\u2014]/);
    }
  });
});

// ---------------------------------------------------------------- screens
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

function fakeApi(rec: () => Promise<PatientRecord>, pts: DoctorPatient[] = PTS) {
  return {
    offline: true,
    stepUpHint: () => null,
    dashboard: vi.fn(async () => DASH),
    patients: vi.fn(async () => pts),
    record: vi.fn(rec),
    amendNote: vi.fn(),
  } as unknown as ClinicalApi & { record: ReturnType<typeof vi.fn> };
}
function mount(api: ClinicalApi, tab: DoctorTab) {
  act(() => root.render(createElement(DoctorWorkspace, { api, tenant: "t1", lang: "en", tab, setTab: vi.fn(), doctorName: "Dr Kiran", emptyFor: () => "empty" })));
}
async function openFirst(prefix: string) {
  await flush();
  await act(async () => byId(`${prefix}-open`)!.click());
  await flush();
}

describe("docfix: Notes > Signed with live-shaped rows", () => {
  it("draws every signed and replaced version, marks the unreadable one and offers Amend only where it can", async () => {
    const api = fakeApi(async () => normalizeRecord(liveRecord()));
    mount(api, "notes");
    await flush();
    await act(async () => byId("notes-filter-signed")!.click());
    await openFirst("notes-patient");
    const rows = all("notes-signed-row");
    expect(rows.map((r) => r.dataset.status)).toEqual(["signed", "amended", "signed", "signed", "signed"]);
    expect(all("notes-signed-unreadable")).toHaveLength(1);
    expect(all("notes-amend")).toHaveLength(3); // n2, n0, n9: not the replaced n1, not the unreadable n8
    expect(host.textContent).toContain("Viral fever, day 3");
    expect(host.textContent).not.toContain("Something went wrong");
  });
  it("a row that cannot be drawn shows one line; the rest of the list stays", async () => {
    const bad = { ...note({ id: "nx" }), get body(): never { throw new TypeError("broken row"); } };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const api = fakeApi(async () => ({ ...normalizeRecord(liveRecord()), notes: [note({ id: "n2" }), bad as unknown as Note, note({ id: "n3" })] }));
    mount(api, "notes");
    await flush();
    await act(async () => byId("notes-filter-signed")!.click());
    await openFirst("notes-patient");
    expect(all("notes-signed-row")).toHaveLength(2);
    expect(all("notes-signed-unshown")).toHaveLength(1);
    warn.mockRestore();
    err.mockRestore();
  });
  it("a record that fails says so and opens again on Try again", async () => {
    let n = 0;
    const api = fakeApi(async () => {
      n += 1;
      if (n === 1) throw new ApiError(500, "error", "Something went wrong. Please try again.");
      return normalizeRecord(liveRecord());
    });
    mount(api, "notes");
    await flush();
    await act(async () => byId("notes-filter-signed")!.click());
    await openFirst("notes-patient");
    expect(byId("notes-patient-error")!.textContent).toContain("This patient's record could not be opened.");
    await act(async () => byId("notes-patient-error")!.querySelector("button")!.click());
    await flush();
    expect(api.record).toHaveBeenCalledTimes(2);
    expect(all("notes-signed-row").length).toBe(5);
  });
  it("a patient whose name could not be opened is still listed", async () => {
    const api = fakeApi(async () => normalizeRecord(liveRecord()), [{ ...PTS[0], name: "", name_unreadable: true }]);
    mount(api, "notes");
    await flush();
    await act(async () => byId("notes-filter-signed")!.click());
    await flush();
    expect(byId("notes-patient-open")!.textContent).toContain("Name not available");
  });
});

describe("docfix: Prescriptions by patient with live-shaped rows", () => {
  it("lists every prescription; no PDF for the unreadable one; parts that could not be opened are named", async () => {
    const api = fakeApi(async () => normalizeRecord(liveRecord({ unavailable: ["vitals"] })));
    mount(api, "prescriptions");
    await openFirst("rx-patient");
    expect(all("rx-list-row")).toHaveLength(3);
    expect(all("rx-list-pdf")).toHaveLength(2);
    expect(all("rx-list-unreadable")).toHaveLength(1);
    expect(byId("rx-patient-partial")).not.toBeNull();
    expect(host.textContent).toContain("No medicines yet");
  });
});
