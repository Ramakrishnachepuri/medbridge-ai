// @vitest-environment jsdom
// M10 Phase 2b: the doctor screens (d-today, d-appointments, d-patients, d-visit-1) against a fake clinical API:
// Today's numbers and Needs you, the day strip, the follow-up filter and the chart as its own page, the visit
// header and steps, the permission checked on press (message at the tick box), no video link unless the
// server gives one (flags off: native), initials avatars only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DoctorWorkspace, type DoctorTab } from "./DoctorWorkspace";
import type { ClinicalApi, Dashboard, DoctorPatient, PatientRecord } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const soon = new Date(Date.now() + 2 * 3600_000).toISOString();
const later = new Date(Date.now() + 5 * 3600_000).toISOString();
const PTS: DoctorPatient[] = [
  { patient_id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", scopes: ["reports", "medicines"], valid_until: "2026-12-20T00:00:00Z", next_appointment: { id: "a1", kind: "first", mode: "video", status: "confirmed", starts_at: soon } },
  { patient_id: "p2", name: "Lakshmi P.", dob: null, sex: null, scopes: ["reports"], valid_until: "2026-12-18T00:00:00Z", next_appointment: { id: "a2", kind: "follow_up", mode: "in_person", status: "confirmed", starts_at: later } },
  { patient_id: "p3", name: "Ravi K.", dob: null, sex: null, scopes: [], valid_until: "2026-12-30T00:00:00Z", next_appointment: null },
];
const DASH: Dashboard = { todays_appointments: 6, consultations_7d: 9, pending_notes: [{ id: "n1", patient_id: "p1", status: "ai_draft" }, { id: "n2", patient_id: "p2", status: "draft" }], scribe_active: 0, follow_ups_due: 1, follow_ups: [{ id: "f1", patient_id: "p3", title: "HbA1c recheck", due_on: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) }] };
const REC: PatientRecord = {
  patient: { id: "p1", name: "Asha", dob: "1974-05-01", sex: "female", language: "te" },
  areas: { reports: true, medicines: true, notes: true, prescriptions: true },
  reports: [], medicines: [], allergies: [],
  encounters: [{ id: "e1", mode_used: "video", status: "open", started_at: soon, doctor_name: "Dr Kiran", mine: true, follow_up: false, recording_consent: false }],
  notes: [], prescriptions: [], care_plan: [], problems: [], vitals: [], attachments: [],
};

function fakeApi(extra: Partial<ClinicalApi> = {}) {
  const api = {
    offline: true,
    stepUpHint: () => null,
    stepUp: vi.fn(async () => undefined),
    recordingNotice: vi.fn(async () => ({ title: "Recording this consultation", body: "Synthetic notice.", ai_written: false })),
    dashboard: vi.fn(async () => DASH),
    patients: vi.fn(async () => PTS),
    record: vi.fn(async () => REC),
    openEncounter: vi.fn(async () => "e1"),
    recordingConsent: vi.fn(async () => undefined),
    ...extra,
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
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function mount(api: ClinicalApi, initial: DoctorTab) {
  let tab = initial;
  const setTab = vi.fn((t: DoctorTab) => { tab = t; draw(); });
  const onChart = vi.fn();
  const draw = () => act(() => root.render(createElement(DoctorWorkspace, { api, tenant: "t1", lang: "en", tab, setTab, doctorName: "Dr Kiran", emptyFor: () => "empty", onChart })));
  draw();
  return { setTab, tab: () => tab, onChart };
}

describe("doctor Today", () => {
  it("numbers, Next up with Start visit, Needs you, Later; initials only", async () => {
    const api = fakeApi();
    const m = mount(api, "today");
    await flush();
    expect(byId("kpi-today")!.textContent).toBe("6Visits today");
    expect(byId("kpi-pending")!.textContent).toBe("2Notes to sign");
    expect(byId("dash-patient")!.textContent).toContain("Asha");
    expect(byId("dash-patient")!.textContent).toContain("Online · Reports and medicines shared");
    expect(byId("dr-pending-row")!.textContent).toContain("2 notes waiting for your signature");
    expect(byId("dr-due-row")!.textContent).toContain("Ravi K. due for follow-up");
    expect(byId("dr-sched-row")!.textContent).toContain("Lakshmi P.");
    expect(byId("dr-sched-row")!.textContent).toContain("In clinic");
    expect(host.querySelectorAll("img").length).toBe(0);
    await act(async () => byId("kpi-pending")!.click());
    expect(m.setTab).toHaveBeenLastCalledWith("notes");
  });
});

describe("doctor Schedule and Patients", () => {
  it("the day strip shows today's visits, All shows every visit; Chart and Start on each", async () => {
    const api = fakeApi();
    mount(api, "appointments");
    await flush();
    expect(host.querySelectorAll('[data-testid="appt-row"]').length).toBeGreaterThan(0);
    await act(async () => byId("dr-day-all")!.click());
    expect(host.querySelectorAll('[data-testid="appt-row"]').length).toBe(2);
    expect(byId("appt-open")!.textContent).toBe("Chart");
    expect(byId("appt-start")!.textContent).toBe("Start");
    expect(byId("dr-hours-note")!.textContent).toContain("set by your clinic in Schedules");
  });
  it("Follow-up due filters the list; a patient opens the chart page with a back arrow", async () => {
    const api = fakeApi();
    const m = mount(api, "patients");
    await flush();
    expect(m.onChart).toHaveBeenLastCalledWith(false);
    expect(host.querySelectorAll('[data-testid="pt-row"]').length).toBe(3);
    await act(async () => byId("pt-filter-due")!.click());
    const rows = [...host.querySelectorAll<HTMLElement>('[data-testid="pt-row"]')];
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Ravi K.")]);
    await act(async () => rows[0].click());
    await flush();
    expect(byId("chart-back-header")!.textContent).toContain("Patient chart");
    expect(byId("chart-header")).not.toBeNull();
    expect(m.onChart).toHaveBeenLastCalledWith(true); // the shell hides its heading and level-2 switch (d-chart)
    await act(async () => byId("chart-back-header-back")!.click());
    expect(byId("pt-search")).not.toBeNull();
    expect(m.onChart).toHaveBeenLastCalledWith(false);
  });
  it("leaving Patients closes the chart: coming back shows the list (and the shell's level-2 switch)", async () => {
    const api = fakeApi();
    const m = mount(api, "patients");
    await flush();
    await act(async () => host.querySelector<HTMLElement>('[data-testid="pt-row"]')!.click());
    await flush();
    expect(byId("chart-header")).not.toBeNull();
    expect(m.onChart).toHaveBeenLastCalledWith(true);
    m.setTab("notes");
    await flush();
    m.setTab("patients");
    await flush();
    expect(byId("chart-header")).toBeNull();
    expect(byId("pt-search")).not.toBeNull();
    expect(m.onChart).toHaveBeenLastCalledWith(false);
  });
});

describe("doctor visit", () => {
  it("Start visit opens Visit: name at step 1; Start listening checks the patient's yes on press", async () => {
    const api = fakeApi();
    const m = mount(api, "today");
    await flush();
    await act(async () => byId("dr-next-start")!.click());
    await flush();
    expect(m.tab()).toBe("consultations");
    expect(api.openEncounter).toHaveBeenCalledWith("t1", "p1", "video", "a1");
    expect(byId("consult-back-header")!.textContent).toContain("Visit: Asha");
    expect(byId("consult-steps")!.textContent).toBe("1Permission2Listen3Note4Prescribe5Follow-up");
    expect(byId("consult-join")).toBeNull(); // no join() in this API: native visit, no link
    const save = byId("scribe-consent-save") as HTMLButtonElement;
    expect(save.disabled).toBe(false); // filled, never pale; it checks on press
    await act(async () => save.click());
    expect(byId("scribe-consent-error")!.textContent).toBe("Tick this once Asha has clearly said yes.");
    expect(api.recordingConsent).not.toHaveBeenCalled();
    await act(async () => (byId("scribe-consent-check") as HTMLInputElement).click());
    expect(byId("scribe-consent-error")).toBeNull();
    await act(async () => save.click());
    await flush();
    expect(api.recordingConsent).toHaveBeenCalledWith("t1", "e1", "en");
    expect(byId("consult-step-label")!.textContent).toContain("Step 2 of 5: Listen");
  });
  it("Join video only when the server says the link is open now", async () => {
    const join = vi.fn(async () => ({ appointment_id: "a1", mode: "video", provider: "google_meet", opens_at: soon, closes_at: later, can_join_now: true, join_url: "https://meet.google.com/abc-defg-hij", link_status: "ready" as const }));
    const api = fakeApi({ join });
    mount(api, "today");
    await flush();
    await act(async () => byId("dr-next-start")!.click());
    await flush();
    expect(join).toHaveBeenCalledWith("t1", "a1");
    const a = byId("consult-join") as HTMLAnchorElement;
    expect(a.href).toBe("https://meet.google.com/abc-defg-hij");
    expect(a.rel).toContain("noopener");
  });
});
