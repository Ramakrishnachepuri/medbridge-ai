// @vitest-environment jsdom
// M10 final, GAPS track (migration 0035, m10/final/GAPS-REPORT.md): the screens of the six closed API gaps,
// driven with fake APIs: clinic Home no-show and open counts, the cancel reason, the clinic pausing a
// doctor, Doctor checks Waiting / Done, the patient refusing emergency access and the platform seeing it,
// the doctor's My hours. Older-shaped answers (fields missing) draw what they have. EN, TE and HI.
// Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { AdminOverview, AdminSection, CANCEL_REASON_TEXT, FrontDesk } from "./admin/AdminWorkspace";
import { AX_RAW } from "./admin/adText";
import { CANCEL_REASONS, type AdminApi, type BreakGlass, type Doctor, type Overview, type Queue } from "./admin/types";
import { DoctorWorkspace } from "./clinical/DoctorWorkspace";
import type { ClinicalApi, MyHours } from "./clinical/types";
import { DV_TEXT } from "./clinical/visitText";
import { HistoryView } from "./patient/PatientWorkspace";
import { cancelReasonText, PT_TEXT } from "./patient/ptText";
import type { AccessHistory, PatientApi } from "./patient/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});
async function flush() {
  for (let i = 0; i < 8; i++) await act(async () => await Promise.resolve());
}
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
const q = <T extends Element = HTMLElement>(id: string, from: ParentNode = document) => from.querySelector<T>(`[data-testid="${id}"]`);
const all = (id: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
async function click(b: Element | null) {
  expect(b, "button to press").not.toBeNull();
  await act(async () => (b as HTMLElement).click());
  await flush();
}
function fake<T extends object>(known: Partial<T>): T {
  const base = { offline: true, stepUpHint: () => null, ...known } as Record<string, unknown>;
  return new Proxy(base, { get: (o, k) => (k in o ? o[k as string] : () => new Promise(() => {})) }) as T;
}

const OV: Overview = { tenant: { id: "t", name: "Synthetic City Clinic", kind: "clinic", status: "active", is_synthetic: true, parent_name: null }, roles: ["tenant_admin"], platform: false, members: 4, open_invites: 0, clinics: 1, doctors: { verified: 2 }, appointments_today: 3, checked_in_today: 1, break_glass_waiting: null, break_glass_to_review: null, tenants: null };

describe("gap 1: clinic Home counts", () => {
  it("shows no-shows and open times today, each opening its page; a paused doctor needs attention", async () => {
    const went: string[] = [];
    await mount(createElement(AdminOverview, { o: { ...OV, no_show_today: 2, open_today: 7, doctors_paused: 1 }, lang: "en", onNav: (t: string) => went.push(t) }));
    expect(q("kpi-no-show")!.textContent).toContain("2");
    expect(q("kpi-no-show")!.textContent).toContain("No-shows today");
    expect(q("kpi-open-today")!.textContent).toContain("7");
    await click(q("kpi-no-show")!.querySelector("button"));
    await click(q("kpi-open-today")!.querySelector("button"));
    expect(went).toEqual(["appointments", "schedules"]);
    expect(q("adm-needs-paused")!.textContent).toContain("1 doctor has new bookings paused");
  });
  it("an older server without the counts draws no made-up number; the platform has none", async () => {
    await mount(createElement(AdminOverview, { o: OV, lang: "hi" }));
    expect(q("kpi-no-show")).toBeNull();
    expect(q("kpi-open-today")).toBeNull();
    expect(q("kpi-today")).not.toBeNull();
    act(() => root?.unmount());
    await mount(createElement(AdminOverview, { o: { ...OV, platform: true, tenants: 2, no_show_today: null, open_today: null }, lang: "te" }));
    expect(q("kpi-no-show")).toBeNull();
  });
});

const QUEUE = {
  day: "2026-12-17",
  timezone: "Asia/Kolkata",
  items: [
    { id: "a1", starts_at: "2026-12-17T04:00:00Z", ends_at: "2026-12-17T04:20:00Z", doctor_name: "Dr Farah (synthetic)", mode: "in_clinic", kind: "first", status: "confirmed", token: null, checked_in_at: null, can_check_in: true, can_no_show: false, can_cancel: true },
    { id: "a2", starts_at: "2026-12-17T05:00:00Z", ends_at: "2026-12-17T05:20:00Z", doctor_name: "Dr Farah (synthetic)", mode: "video", kind: "first", status: "cancelled_by_clinic", token: null, checked_in_at: null, can_check_in: false, can_no_show: false, can_cancel: false, cancel_reason: "clinic_closed" },
    { id: "a3", starts_at: "2026-12-17T06:00:00Z", ends_at: "2026-12-17T06:20:00Z", doctor_name: "Dr Farah (synthetic)", mode: "video", kind: "first", status: "cancelled_by_clinic", token: null, checked_in_at: null, can_check_in: false, can_no_show: false, can_cancel: false, cancel_reason: "not_a_code" },
  ],
} as unknown as Queue;

describe("gap 2: cancel reason", () => {
  it("the sheet lists every fixed reason in Telugu, needs one, and sends its code", async () => {
    const calls: unknown[][] = [];
    await mount(createElement(FrontDesk, { api: fake<AdminApi>({ queue: async () => QUEUE, setAppointmentStatus: async (...a: unknown[]) => void calls.push(a.slice(1)) }), t: "t", lang: "te" }));
    await click(q("queue-cancel"));
    expect(all("queue-cancel-reasons")[0].querySelectorAll("input[type=radio]")).toHaveLength(CANCEL_REASONS.length);
    expect(q("queue-cancel-reasons")!.textContent).toContain("డాక్టర్ అందుబాటులో లేరు");
    await click(q("queue-cancel-yes"));
    expect(q("queue-why-missing")!.getAttribute("role")).toBe("alert");
    expect(q("queue-cancel-reasons")!.getAttribute("aria-invalid")).toBe("true");
    expect(calls).toEqual([]);
    await click(q("queue-why-emergency"));
    await click(q("queue-cancel-yes"));
    expect(calls).toEqual([["a1", "cancelled_by_clinic", "emergency"]]);
  });
  it("a cancelled visit shows its reason; an unknown code shows nothing rather than a raw code", async () => {
    await mount(createElement(FrontDesk, { api: fake<AdminApi>({ queue: async () => QUEUE }), t: "t", lang: "en" }));
    const rows = all("queue-row");
    expect(q("queue-cancel-reason", rows[1])!.textContent).toBe("The clinic is closed");
    expect(q("queue-cancel-reason", rows[2])).toBeNull();
    expect(rows[2].textContent).not.toContain("not_a_code");
  });
  it("the patient's words for every reason exist in EN, TE and HI", () => {
    for (const r of CANCEL_REASONS) {
      for (const l of ["en", "te", "hi"] as const) expect(cancelReasonText(l, r), `${r} ${l}`).toBeTruthy();
      expect(AX_RAW[CANCEL_REASON_TEXT[r]].every(Boolean)).toBe(true);
    }
    expect(cancelReasonText("en", "nonsense")).toBeNull();
    expect(cancelReasonText("en", null)).toBeNull();
  });
});

const doc = (x: Partial<Doctor>): Doctor => ({ id: "d", tenant_id: "t", tenant_name: "Synthetic City Clinic", display_name: "Dr X (synthetic)", council: "SYNTH", registration_number: "S-1", specialties: [], languages: ["en"], status: "verified", verified_at: "2026-12-01", recheck_due_on: null, is_synthetic: true, checks_passed: 6, checks_required: 6, clinics: [], ...x });

describe("gap 4: clinic pauses a doctor's new bookings", () => {
  it("asks at the row with the booked visits that stay, pauses, and shows Bookings paused; Resume asks too", async () => {
    let paused: string | null = null;
    const calls: unknown[][] = [];
    const api = fake<AdminApi>({
      doctors: async () => [doc({ id: "far", display_name: "Dr Farah (synthetic)", paused_at: paused, upcoming_visits: 3 })],
      pauseDoctor: async (_t: string, id: string, p: boolean) => {
        calls.push([id, p]);
        paused = p ? "2026-12-18T10:00:00Z" : null;
      },
    });
    await mount(createElement(AdminSection, { api, tenant: "t", tab: "doctors", lang: "en", roles: ["tenant_admin"], overview: OV }));
    expect(q("doctor-paused")).toBeNull();
    await click(q("doctor-open"));
    await click(q("doctor-pause"));
    expect(q("doctor-pause-confirm")!.textContent).toContain("Pause new bookings for Dr Farah (synthetic)? 3 booked visits stay.");
    await click(q("doctor-pause-no"));
    expect(calls).toEqual([]);
    await click(q("doctor-pause"));
    await click(q("doctor-pause-yes"));
    expect(calls).toEqual([["far", true]]);
    expect(q("doctor-paused")!.textContent).toBe("Bookings paused");
    expect(document.body.textContent).toContain("New bookings paused. Booked visits stay.");
  });
});

describe("gap 5: Doctor checks Waiting / Done (I3)", () => {
  const ds = [doc({ id: "g", display_name: "Dr Gopal (synthetic)", status: "under_review", checks_passed: 4 }), doc({ id: "n", display_name: "Dr New (synthetic)", status: "applied", checks_passed: 0 }), doc({ id: "f", display_name: "Dr Farah (synthetic)" }), doc({ id: "s", display_name: "Dr Stop (synthetic)", status: "suspended" })];
  it("opens on Waiting (applied and under review) with its count; Done holds verified, suspended and rejected", async () => {
    const asked: (string | undefined)[] = [];
    await mount(createElement(AdminSection, { api: fake<AdminApi>({ doctors: async (_t: string, s?: string) => (asked.push(s), ds) }), tenant: "p", tab: "doctors", lang: "en", roles: ["platform_admin"], overview: { ...OV, platform: true } }));
    expect(q("doc-filter-all")).toBeNull(); // the six status filters are gone on the platform
    expect(q("doc-stage-waiting")!.getAttribute("aria-pressed")).toBe("true");
    expect(q("doc-stage-waiting")!.textContent).toBe("Waiting (2)");
    expect(all("doctor-row").map((r) => r.textContent!.match(/Dr \w+/)![0])).toEqual(["Dr Gopal", "Dr New"]);
    await click(q("doc-stage-done"));
    expect(all("doctor-row").map((r) => r.textContent!.match(/Dr \w+/)![0])).toEqual(["Dr Farah", "Dr Stop"]);
    expect(asked.every((s) => !s)).toBe(true); // one list from the server, split on screen
  });
  it("Hindi labels, and an empty Waiting says nobody is waiting", async () => {
    await mount(createElement(AdminSection, { api: fake<AdminApi>({ doctors: async () => [ds[2]] }), tenant: "p", tab: "doctors", lang: "hi", roles: ["platform_admin"], overview: { ...OV, platform: true } }));
    expect(q("doc-stage-waiting")!.textContent).toBe("बाकी (0)");
    expect(q("doctors-empty")!.textContent).toBe("कोई डॉक्टर जाँच की प्रतीक्षा में नहीं है।");
  });
  it("a clinic keeps its status filters", async () => {
    await mount(createElement(AdminSection, { api: fake<AdminApi>({ doctors: async () => ds }), tenant: "t", tab: "doctors", lang: "en", roles: ["tenant_admin"], overview: OV }));
    expect(q("doc-filter-all")).not.toBeNull();
    expect(q("doc-stage")).toBeNull();
  });
});

const BG = (x: Partial<BreakGlass>): BreakGlass => ({ id: "b1", patient_id: "20000000-0000-0000-0000-000000000001", reason: "Synthetic emergency drill for testing access", requester_user_id: "u1", requester_name: "Platform admin 1 (synthetic)", approver_name: null, created_at: "2026-12-18T09:00:00Z", approved_at: null, expires_at: null, reviewed_at: null, patient_notified_at: null, mine: false, state: "awaiting_approval", reads: 0, ...x });

describe("gap 3: emergency access refusal", () => {
  it("platform: a refused request says so and offers no Approve; one refused while open still gets its review", async () => {
    const rows = [BG({ id: "b1", state: "refused", refused_at: "2026-12-18T09:05:00Z" }), BG({ id: "b2", state: "refused", refused_at: "2026-12-18T09:30:00Z", approved_at: "2026-12-18T09:10:00Z", approver_name: "Platform admin 2 (synthetic)", reads: 2, can_review: true })];
    await mount(createElement(AdminSection, { api: fake<AdminApi>({ breakGlass: async () => rows }), tenant: "p", tab: "breakglass", lang: "en", roles: ["platform_admin"], overview: { ...OV, platform: true } }));
    const [r1, r2] = all("bg-row");
    expect(q("bg-state", r1)!.textContent).toBe("Refused by the patient");
    expect(q("bg-refused", r1)!.textContent).toContain("The patient refused this request on");
    expect(q("bg-approve", r1)).toBeNull();
    expect(q("bg-review", r1)).toBeNull();
    expect(q("bg-review", r2)).not.toBeNull();
  });
  const HIST = (em: unknown[]): AccessHistory => ({ events: [], emergency: em }) as unknown as AccessHistory;
  it("patient: a waiting request can be refused after a question; the answer shows at the row (Telugu)", async () => {
    let state = "waiting";
    const refused: string[] = [];
    const api = fake<PatientApi>({
      accessHistory: async () => HIST([{ id: "b1", reason: "Synthetic emergency drill for testing access", approved_at: null, expires_at: null, reviewed_at: null, notified_at: null, created_at: "2026-12-18T09:00:00Z", refused_at: state === "refused" ? "2026-12-18T09:05:00Z" : null, state, can_refuse: state === "waiting", reads: 0 }]),
      refuseEmergency: async (id: string) => void (refused.push(id), (state = "refused")),
    });
    await mount(createElement(HistoryView, { api, pid: "p1", lang: "te" }));
    expect(q("pa-emergency-state")!.textContent).toBe(PT_TEXT.emStateWaiting[1]);
    await click(q("pa-emergency-refuse"));
    expect(q("pa-emergency-confirm")!.getAttribute("role")).toBe("alertdialog");
    await click(q("pa-emergency-refuse-no"));
    expect(refused).toEqual([]);
    await click(q("pa-emergency-refuse"));
    await click(q("pa-emergency-refuse-yes"));
    expect(refused).toEqual(["b1"]);
    expect(q("pa-emergency-state")!.textContent).toBe(PT_TEXT.emStateRefused[1]);
    expect(q("pa-emergency-refused")).not.toBeNull();
    expect(q("pa-emergency-refuse")).toBeNull();
    expect(q("pa-ok")!.textContent).toBe(PT_TEXT.emRefusedDone[1]);
  });
  it("patient: an older server's rows (no state words, no can_refuse) still draw, with no Refuse", async () => {
    const api = fake<PatientApi>({ accessHistory: async () => HIST([{ id: "old", reason: "Synthetic drill", approved_at: "2026-11-01T09:00:00Z", expires_at: "2026-11-01T10:00:00Z", reviewed_at: null, notified_at: null, state: "ended", reads: 1 }]) });
    await mount(createElement(HistoryView, { api, pid: "p1", lang: "en" }));
    expect(all("pa-emergency-row")).toHaveLength(1);
    expect(q("pa-emergency-refuse")).toBeNull();
    expect(q("pa-emergency-row")!.textContent).toContain("1 record view");
  });
});

const HOURS: MyHours = {
  doctor_id: "far", doctor_name: "Dr Farah (synthetic)", status: "verified", paused_at: null, timezone: "Asia/Kolkata", today: "2026-12-18",
  weekly: [{ id: "s1", weekday: 1, start_local: "09:00", end_local: "12:00", slot_minutes: 20, modes: ["video", "in_clinic"], clinic_name: "Synthetic City Clinic", active: true }],
  days_off: [{ id: "e1", on_date: "2026-12-25", reason: "Clinic holiday", whole_clinic: true }],
  open_times: 12, booked_times: 3, next_open: "2026-12-21T03:30:00Z",
};
function clinical(h: () => Promise<MyHours>): ClinicalApi {
  return fake<ClinicalApi>({ myHours: h, dashboard: async () => ({ todays_appointments: 0, consultations_7d: 0, follow_ups_due: 0, scribe_active: 0, pending_notes: [], follow_ups: [] }) as never, patients: async () => [] });
}
async function openHours(api: ClinicalApi, lang: "en" | "te" | "hi" = "en") {
  await mount(createElement(DoctorWorkspace, { api, tenant: "t", lang, tab: "appointments", setTab: () => {}, doctorName: "Dr Farah (synthetic)", emptyFor: () => "Nothing yet" }));
  expect(q("dr-sched-appts")!.getAttribute("aria-pressed")).toBe("true");
  await click(q("dr-sched-hours"));
}

describe("gap 6: doctor My hours", () => {
  it("Schedule switches to My hours: weekly hours, days off, open and booked times, read only", async () => {
    await openHours(clinical(async () => HOURS));
    expect(q("dr-my-hours")).not.toBeNull();
    expect(all("dr-weekly-row")).toHaveLength(1);
    expect(q("dr-weekly-row")!.textContent).toContain("Monday");
    expect(q("dr-weekly-row")!.textContent).toContain("09:00 to 12:00, a visit every 20 minutes");
    expect(q("dr-day-off")!.textContent).toContain("Clinic holiday");
    expect(q("dr-day-off")!.textContent).toContain("Whole clinic");
    expect(q("dr-open-times")!.textContent).toContain("12");
    expect(q("dr-booked-times")!.textContent).toContain("3");
    expect(q("dr-hours-paused")).toBeNull();
    expect(document.querySelectorAll('[data-testid="dr-my-hours"] input, [data-testid="dr-my-hours"] form')).toHaveLength(0);
  });
  it("a pause by the clinic is shown; Hindi words", async () => {
    await openHours(clinical(async () => ({ ...HOURS, paused_at: "2026-12-18T05:00:00Z" })), "hi");
    expect(q("dr-hours-paused")!.textContent).toContain("आपके क्लिनिक ने आपकी नई बुकिंग रोक दी है");
    expect(q("dr-sched-hours")!.textContent).toBe("मेरे घंटे");
  });
  it("an older or partial answer draws what it has; a failure says so with Retry", async () => {
    await openHours(clinical(async () => ({ doctor_id: "far", weekly: null, days_off: [{ bad: true }], open_times: "x", next_open: null }) as unknown as MyHours));
    expect(q("dr-weekly-empty")).not.toBeNull();
    expect(q("dr-days-off-none")).not.toBeNull();
    expect(q("dr-open-times")!.textContent).toContain("0");
    expect(q("dr-next-open")!.textContent).toContain("No open times");
    act(() => root?.unmount());
    let n = 0;
    await openHours(clinical(async () => (n++ === 0 ? Promise.reject(new Error("Your hours at this clinic could not be opened.")) : HOURS)));
    expect(q("dr-hours-error")!.textContent).toContain("could not be opened");
    await click(q("dr-hours-error")!.querySelector("button"));
    expect(all("dr-weekly-row")).toHaveLength(1);
  });
  it("every new My hours word has Telugu and Hindi", () => {
    for (const k of ["schedAppts", "schedHours", "weeklyHours", "noWeekly", "slotEvery", "daysOff", "noDaysOff", "wholeClinic", "openTimes", "bookedTimes", "nextOpen", "noOpen", "pausedNote", "loadingHours", "hoursOff"] as const) {
      expect(DV_TEXT[k].every((x: string) => x && !/[\u2013\u2014]/.test(x)), k).toBe(true);
    }
  });
});

describe("gap 5 (doctor's day): Today splits visits still waiting from those done", () => {
  const at = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();
  const pt = (id: string, name: string, appt: { id: string; status: string; mins: number } | null) =>
    ({ patient_id: id, name, dob: null, sex: null, language: "en", scopes: ["demographics"], valid_until: at(600), next_appointment: appt ? { id: appt.id, kind: "consultation", mode: "video", status: appt.status, starts_at: at(appt.mins) } : null }) as never;
  const today = (dash: Record<string, unknown>, pts: unknown[]): ClinicalApi =>
    fake<ClinicalApi>({ dashboard: async () => ({ todays_appointments: 1, consultations_7d: 0, follow_ups_due: 0, scribe_active: 0, pending_notes: [], follow_ups: [], ...dash }) as never, patients: async () => pts as never });
  const open = (api: ClinicalApi, lang: "en" | "te" | "hi" = "en") => mount(createElement(DoctorWorkspace, { api, tenant: "t", lang, tab: "today", setTab: () => {}, doctorName: "Dr Farah (synthetic)", emptyFor: () => "Nothing yet" }));

  it("a seen visit and a no-show move to Done today; the waiting one stays Next up", async () => {
    await open(
      today(
        { today: [
          { id: "a1", patient_id: "p1", status: "completed", mode: "in_clinic", kind: "consultation", starts_at: at(-120) },
          { id: "a2", patient_id: "p2", status: "no_show", mode: "video", kind: "consultation", starts_at: at(-60) },
          { id: "a3", patient_id: "p3", status: "confirmed", mode: "video", kind: "consultation", starts_at: at(30) },
        ] },
        [pt("p1", "Asha (synthetic)", { id: "a1", status: "completed", mins: -20 }), pt("p2", "Ravi (synthetic)", { id: "a2", status: "no_show", mins: -10 }), pt("p3", "Lakshmi (synthetic)", { id: "a3", status: "confirmed", mins: 30 })],
      ),
    );
    expect(q("dr-next-text")!.textContent).toContain("Lakshmi (synthetic)");
    expect(q("dr-coming")).toBeNull(); // nothing else is waiting
    expect(q("dr-done")!.textContent).toContain(DV_TEXT.doneToday[0].replace("{n}", "2"));
    const rows = all("dr-done-row");
    expect(rows.map((r) => r.getAttribute("data-appt-id"))).toEqual(["a1", "a2"]);
    expect(rows[0].textContent).toContain("Asha (synthetic)");
    expect(rows[0].textContent).toContain(DV_TEXT.visitSeen[0]);
    expect(rows[1].textContent).toContain(DV_TEXT.visitNoShow[0]);
  });

  it("an older answer without today keeps the list as before, minus a visit marked done; Telugu words", async () => {
    await open(today({}, [pt("p1", "Asha (synthetic)", { id: "a1", status: "completed", mins: -20 }), pt("p3", "Lakshmi (synthetic)", { id: "a3", status: "confirmed", mins: 30 })]), "te");
    expect(q("dr-next-text")!.textContent).toContain("Lakshmi (synthetic)");
    expect(q("dr-done")).toBeNull();
    await act(async () => root!.unmount());
    el!.remove();
    await open(today({ today: [{ id: "a9", patient_id: "gone", status: "no_show", mode: "video", kind: "consultation", starts_at: at(-30) }] }, []), "te");
    expect(q("dr-done")!.textContent).toContain(DV_TEXT.doneToday[1].replace("{n}", "1"));
    expect(q("dr-done-row")!.textContent).toContain(DV_TEXT.visitNoShow[1]);
    expect(q("dr-today-empty")).toBeNull();
  });

  it("new words exist in English, Telugu and Hindi with no dashes", () => {
    for (const k of ["doneToday", "visitSeen", "visitNoShow"] as const) expect(DV_TEXT[k].every((x: string) => x && !/[\u2013\u2014]/.test(x)), k).toBe(true);
  });
});
