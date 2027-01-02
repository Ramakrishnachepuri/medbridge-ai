// @vitest-environment jsdom
// M10 Phase 2b: the redesigned patient screens against the approved mockups and owner decisions: Home has
// the served modules of the ten in the owner's order (P5.3; four in a build with no optional module on) and
// three short rows (O1) and a new account shows empty lines, never sample data; Records has
// its rows as separate screens (O5); pressing a time opens the confirmation at once with fee, length, place
// and type (O11); the sharing boxes start unticked; Book visit is filled and pressable, and says at the
// consent box what is missing; Delete my data explains the seven retention exceptions (O3), the same words
// as the server; Add a family member starts with nothing chosen and checks on press.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RestoreCtx } from "../restoreParts";
import type { RestoreApi } from "../restoreTypes";
import type { Appointment, BookIn, DirectoryDoctor, PatientApi, PatientHome, Records, Slot } from "../types";
import type { SaasClient } from "../../types";
import { HomeScreen } from "./Home";
import { PrivacyTab } from "./Privacy";
import { RecordsTab } from "./Records";
import { SharingTab } from "./Sharing";
import { EXCEPTIONS_FALLBACK, vt } from "./text";
import { VisitsTab } from "./Visits";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PID = "20000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const qa = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const render = async (el: ReturnType<typeof createElement>) => {
  await act(async () => root.render(el));
  await flush();
  await flush();
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await flush();
};

const home = (over: Partial<PatientHome> = {}): PatientHome => ({ patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, active_consents: 0, family_links: 0, doctors_with_access: 0, emergency_notices: 0, next_appointment: null, ...over });
const records = (over: Partial<Records> = {}): Records => ({ patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [], ...over });
const doctor = (id: string, name: string, next: string | null, over: Partial<DirectoryDoctor> = {}): DirectoryDoctor => ({ id, display_name: name, specialties: ["Pediatrics"], languages: ["en", "te"], council: "Synthetic Council", registration_number: `R-${id}`, organisation: `Clinic ${id}`, cities: ["Hyderabad"], synthetic: true, label: "synthetic_verified", next_slot: next, modes: ["in_person"], bookable: true, person_key: name, ...over });
const slotAt = (id: string, iso: string): Slot => ({ id, starts_at: iso, ends_at: new Date(Date.parse(iso) + 20 * 60_000).toISOString(), mode: "in_person", clinic: "Synthetic City Clinic", city: "Hyderabad", fee_paise: 50000 });

function patientApi(over: Partial<Record<keyof PatientApi, unknown>> = {}): PatientApi {
  return {
    offline: false,
    home: async () => home(),
    records: async () => records(),
    appointments: async () => [],
    directory: async () => ({ items: [doctor("f1", "Dr Farah (synthetic)", "2026-12-17T03:30:00Z"), doctor("f2", "Dr Farah (synthetic)", null, { organisation: "Clinic Two", cities: ["Vijayawada"] }), doctor("k1", "Dr Kiran (synthetic)", "2026-12-17T05:00:00Z", { specialties: ["Internal Medicine"], languages: ["en"] })], drafts: [], synthetic_only: true }),
    slots: async () => [slotAt("s1", "2026-12-17T03:30:00Z"), slotAt("s2", "2026-12-17T08:30:00Z"), slotAt("s3", "2026-12-19T04:30:00Z")],
    familyLinks: async () => [],
    grants: async () => [],
    emergency: async () => ({ country: "IN", numbers: ["112", "108"] }),
    profiles: async () => [],
    people: async () => [],
    ...over,
  } as unknown as PatientApi;
}

describe("p-home (O1)", () => {
  it("the four always-served modules in the owner's order, then the three rows; a new account shows the empty lines and no sample data", async () => {
    const restore = { medicines: async () => ({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [] }) } as unknown as RestoreApi;
    const onNav = vi.fn();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api: patientApi(), pid: PID, lang: "en", onNav, onVisit: () => undefined })));
    expect(q("page-title")!.textContent).toMatch(/^Good (morning|afternoon|evening), Asha$/); // the person's own clock (M9-TZ)
    // P5.3: Ask MedBridge (a menu item) and My family (in Profile) are no longer tiles: no second way to one place
    expect(q("pa-tiles")!.querySelectorAll("button").length).toBe(4);
    expect([...q("pa-tiles")!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Upload Medical Report", "My Health Records", "My Medicines and Reminders", "Book Appointment"]);
    expect(q("pa-tile-ask")).toBeNull();
    expect(q("pa-quick-share")).toBeNull();
    expect(host.textContent).not.toMatch(/What it means/i);
    expect(q("pa-next-empty")!.textContent).toBe("No visit booked yet.");
    expect(q("pa-recent-empty")!.textContent).toContain("No reports yet");
    expect(q("pa-meds-today-empty")!.textContent).toBe("No medicines added yet.");
    expect(host.textContent).not.toMatch(/Sample|HbA1c|Dr Kiran/);
    await click(q("pa-quick-medicines"));
    await click(q("pa-quick-book"));
    await click(q("pa-quick-report"));
    await click(q("pa-tile-records"));
    expect(onNav.mock.calls).toEqual([["records", "medicines"], ["bookings", "book"], ["records", "upload"], ["records"]]);
  });
  it("Message a Doctor: the Messages tile only when the server has messaging on (the four always modules otherwise)", async () => {
    // saas-int: MaD's test follows the P5.3 module registry (owner order; the tile opens through the onOpen hook)
    const restore = { medicines: async () => ({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [] }) } as unknown as RestoreApi;
    const onNav = vi.fn();
    const onOpen = vi.fn();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api: patientApi(), pid: PID, lang: "en", onNav, onVisit: () => undefined, messaging: false, onOpen })));
    expect(q("pa-tiles")!.querySelectorAll("button").length).toBe(4);
    expect(q("pa-tile-messages")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api: patientApi(), pid: PID, lang: "en", onNav, onVisit: () => undefined, messaging: true, onOpen })));
    expect([...q("pa-tiles")!.querySelectorAll("button")].map((b) => b.getAttribute("data-testid"))).toEqual(["pa-quick-report", "pa-tile-records", "pa-tile-messages", "pa-quick-medicines", "pa-quick-book"]);
    expect(q("pa-tile-messages")!.textContent).toBe("Message a Doctor");
    await click(q("pa-tile-messages"));
    expect(onOpen.mock.calls).toEqual([["messages"]]);
    expect(onNav).not.toHaveBeenCalled();
  });
  it("with a visit, a report and medicines: the three short rows say what is next", async () => {
    const restore = { medicines: async () => ({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [{ id: "m", name: "Metformin", times: ["23:59"], start_on: "", end_on: "" }] }) } as unknown as RestoreApi;
    const api = patientApi({
      home: async () => home({ next_appointment: { id: "a1", starts_at: "2026-12-17T05:00:00Z", ends_at: "2026-12-17T05:15:00Z", mode: "video", status: "confirmed", doctor_name: "Dr Kiran (synthetic)", clinic: "Synthetic Solo Practice" } }),
      records: async () => records({ reports: [{ id: "r", report_date: "2026-11-22", lab_name: "Synthetic City Lab", source: "manual", label: "patient_entered", values: [{ name: "HbA1c", value: 7.2, value_text: "7.2", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "" }] }] }),
    });
    const onVisit = vi.fn();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang: "en", onNav: () => undefined, onVisit })));
    expect(q("pa-next-row")!.textContent).toContain("Dr Kiran (synthetic)");
    expect(q("pa-next-row")!.textContent).toContain("India time");
    expect(q("pa-recent-row")!.textContent).toContain("1 outside range");
    expect(q("pa-meds-today-row")!.textContent).toContain("1 medicine");
    await click(q("pa-next-row"));
    expect(onVisit).toHaveBeenCalledWith("a1");
  });
  it("while Home is still reading, the rows are marked loading and only become the pressable rows once their data is there (owner item 6, mobile O1 flake)", async () => {
    const restore = { medicines: async () => ({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [] }) } as unknown as RestoreApi;
    let giveHome: (h: PatientHome) => void = () => undefined;
    let giveRecords: (r: Records) => void = () => undefined;
    const api = patientApi({
      home: () => new Promise<PatientHome>((r) => { giveHome = r; }),
      records: () => new Promise<Records>((r) => { giveRecords = r; }),
    });
    const onVisit = vi.fn();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang: "en", onNav: () => undefined, onVisit })));
    expect(q("pa-next-row")).toBeNull();
    expect(q("pa-recent-row")).toBeNull();
    expect(q("pa-next-loading")!.textContent).toContain("Loading");
    expect(q("pa-next")!.getAttribute("aria-busy")).toBe("true");
    expect(q("pa-next-loading")!.tagName).not.toBe("BUTTON");
    expect(q("pa-recent")!.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      giveHome(home({ next_appointment: { id: "a1", starts_at: "2026-12-17T05:00:00Z", ends_at: "2026-12-17T05:15:00Z", mode: "video", status: "confirmed", doctor_name: "Dr Kiran (synthetic)", clinic: "Synthetic Solo Practice" } }));
      giveRecords(records());
    });
    await flush();
    await flush();
    expect(q("pa-next-loading")).toBeNull();
    expect(q("pa-next")!.hasAttribute("aria-busy")).toBe(false);
    expect(q("pa-recent-empty")).not.toBeNull();
    await click(q("pa-next-row"));
    expect(onVisit).toHaveBeenCalledWith("a1");
  });
  it("today's medicines row is marked loading and is not a button until the medicines arrive (owner item 6, CI #547 crawl)", async () => {
    let giveMeds: (m: unknown) => void = () => undefined;
    const restore = { medicines: () => new Promise((r) => { giveMeds = r; }) } as unknown as RestoreApi;
    const api = patientApi({});
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang: "en", onNav: () => undefined, onVisit: () => undefined })));
    await flush();
    expect(q("pa-meds-today-row")).toBeNull();
    expect(q("pa-meds-today-loading")!.textContent).toContain("Loading");
    expect(q("pa-meds-today-loading")!.tagName).not.toBe("BUTTON");
    expect(q("pa-meds-today")!.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      giveMeds({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [] });
    });
    await flush();
    expect(q("pa-meds-today-loading")).toBeNull();
    expect(q("pa-meds-today")!.hasAttribute("aria-busy")).toBe(false);
  });
});

describe("p-home in Telugu and Hindi (ported from the retired PatientHome tests, M9 parity)", () => {
  const ENGLISH = ["Upcoming appointment", "Recent reports", "Medicines today", "Book a doctor", "Upload report", "My medicines", "Health records", "My family", "Upload Medical Report", "My Health Records", "My Medicines and Reminders", "Book Appointment", "Larger text", "India time", "Your time", "Video", "outside range", "medicine", "Next at", "View all", "Blood test"];
  const full = () => {
    const restore = { medicines: async () => ({ patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [{ id: "m", name: "Metformin", times: ["23:59"], start_on: "", end_on: "" }] }) } as unknown as RestoreApi;
    const api = patientApi({
      home: async () => home({ next_appointment: { id: "a1", starts_at: "Wed 2026-12-16 11:00 PM CST (UTC-06:00)", ends_at: "Wed 2026-12-16 11:15 PM CST (UTC-06:00)", mode: "video", status: "confirmed", doctor_name: "Dr Kiran (synthetic)", clinic: "Synthetic Solo Practice" } }),
      records: async () => records({ reports: [{ id: "r", report_date: "2026-11-22", lab_name: "Synthetic City Lab", source: "manual", label: "patient_entered", values: [{ name: "HbA1c", value: 7.2, value_text: "7.2", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "" }] }] }),
    });
    return { restore, api };
  };
  for (const lang of ["te", "hi"] as const) {
    it(`${lang}: the Home has no hard-coded English, with a visit, a report and medicines`, async () => {
      const { restore, api } = full();
      await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang, onNav: () => undefined, onVisit: () => undefined })));
      const text = q("pa-home")!.textContent!;
      expect(text).toContain("Dr Kiran (synthetic)");
      for (const w of ENGLISH) expect(text, w).not.toContain(w);
    });
  }
  it("en: the upload tile opens the upload screen (PDF, photo or camera live there, O4)", async () => {
    const onNav = vi.fn();
    const { restore, api } = full();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang: "en", onNav, onVisit: () => undefined })));
    expect(q("pa-quick-report")!.textContent).toBe("Upload Medical Report"); // P5.3: the owner's module name
    await click(q("pa-quick-report"));
    expect(onNav).toHaveBeenCalledWith("records", "upload");
  });
  it("the next visit text has room to wrap on a narrow screen (never clipped)", async () => {
    const { restore, api } = full();
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(HomeScreen, { api, pid: PID, lang: "en", onNav: () => undefined, onVisit: () => undefined })));
    const text = q("pa-next-row")!.querySelector("span.min-w-0") as HTMLElement;
    expect(text.className).toContain("flex-1");
    expect(text.innerHTML).not.toContain("truncate");
  });
});

describe("p-visit-detail: Join consultation only with a real link", () => {
  const video = (): Appointment => ({ id: "a1", patient_id: PID, doctor_id: "k1", doctor_name: "Dr Kiran (synthetic)", organisation: "Synthetic Solo Practice", clinic: "Synthetic Solo Practice", city: "Hyderabad", starts_at: new Date(Date.now() + 5 * 60_000).toISOString(), ends_at: new Date(Date.now() + 20 * 60_000).toISOString(), mode: "video", status: "confirmed", fee_paise: 50000, cancelled_at: null, can_cancel: true, can_rebook: true }) as unknown as Appointment;
  const open = async (api: PatientApi) => {
    await render(createElement(VisitsTab, { api, pid: PID, lang: "en", initial: "visit:a1", onNav: () => undefined }));
    if (!q("pa-visit")) await click(qa("pa-appt-open")[0] ?? null);
    expect(q("pa-visit")).not.toBeNull();
  };
  it("no join endpoint (demo build): no Join button and no future-feature text", async () => {
    await open(patientApi({ appointments: async () => [video()] }));
    expect(q("pa-join")).toBeNull();
    expect(host.textContent).not.toMatch(/Future feature|Join consultation/);
  });
  it("the server says not open yet: still no button", async () => {
    const join = vi.fn(async () => ({ can_join_now: false, join_url: null }));
    await open(patientApi({ appointments: async () => [video()], join }));
    expect(join).toHaveBeenCalledWith("a1");
    expect(q("pa-join")).toBeNull();
  });
  it("the server hands over the link: Join opens it in a new tab", async () => {
    await open(patientApi({ appointments: async () => [video()], join: async () => ({ can_join_now: true, join_url: "https://meet.google.com/abc-defg-hij" }) }));
    const a = q("pa-join") as HTMLAnchorElement;
    expect(a.tagName).toBe("A");
    expect(a.href).toBe("https://meet.google.com/abc-defg-hij");
    expect(a.target).toBe("_blank");
    expect(a.rel).toContain("noopener");
    expect(a.textContent).toBe("Join consultation");
  });
});

describe("booking (p-book-1 to p-book-5, O11)", () => {
  it("doctor > location (two places) > date strip and times > a time opens Confirm with fee, length, place and type; sharing unticked; consent checked on press", async () => {
    const book = vi.fn(async (_pid: string, b: BookIn): Promise<Appointment> => ({ id: "new", patient_id: PID, doctor_id: "f1", doctor_name: "Dr Farah (synthetic)", organisation: "Clinic f1", clinic: "Synthetic City Clinic", city: "Hyderabad", starts_at: "2026-12-17T03:30:00Z", ends_at: "2026-12-17T03:50:00Z", mode: "in_person", status: "confirmed", kind: "consult", fee_paise: 50000, booked_by: "me", booked_by_me: true, rebooked_from: null, cancelled_at: null, can_cancel: true, can_rebook: true, ...{ _b: b } }));
    await render(createElement(VisitsTab, { api: patientApi({ book }), pid: PID, lang: "en", initial: "book", onNav: () => undefined }));
    expect(q("page-title")!.textContent).toBe("Book a doctor");
    expect(qa("pa-doctor-name").map((e) => e.textContent)).toEqual(["Dr Farah (synthetic)", "Dr Kiran (synthetic)"]); // one card per doctor
    await click(qa("pa-doctor-times")[0]);
    expect(q("page-title")!.textContent).toBe("Choose a location");
    expect(qa("pa-doctor-place")).toHaveLength(2);
    expect(qa("pa-doctor-place")[1].textContent).toContain("No open times in the next 14 days");
    await click(qa("pa-place-open")[0]);
    await flush();
    expect(q("page-title")!.textContent).toBe("Pick a time");
    expect(qa("pa-day").map((d) => d.getAttribute("data-day"))).toEqual(["2026-12-17", "2026-12-18", "2026-12-19"]);
    expect((qa("pa-day")[1] as HTMLButtonElement).disabled).toBe(true);
    expect(qa("pa-slot").map((s) => s.textContent)).toEqual(["9:00 am", "2:00 pm"]);
    await click(qa("pa-slot")[0]);
    expect(q("page-title")!.textContent).toBe("Confirm visit"); // straight to Confirm, no Continue
    const kv = q("pa-book-summary")!.textContent!;
    for (const w of ["Dr Farah (synthetic)", "Synthetic City Clinic, Hyderabad", "In clinic", "20 minutes", "₹500"]) expect(kv).toContain(w);
    expect((q("pa-book-share-reports") as HTMLInputElement).checked).toBe(false);
    expect((q("pa-book-share-medicines") as HTMLInputElement).checked).toBe(false);
    const submit = q("pa-book-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false); // filled and pressable before the form is complete
    expect(submit.className).toContain("bg-[#800020]");
    await click(submit);
    expect(book).not.toHaveBeenCalled();
    expect(q("pa-book-consent-error")!.textContent).toBe("Tick this box to book the visit.");
    await click(q("pa-book-consent"));
    expect(q("pa-book-consent-error")).toBeNull();
    await click(q("pa-book-submit"));
    expect(book).toHaveBeenCalledTimes(1);
    expect(book.mock.calls[0][1]).toMatchObject({ slot_id: "s1", consent: true, share_reports: false, share_medicines: false });
    expect(q("page-title")!.textContent).toBe("Visit booked");
    expect(q("pa-ok")!.textContent).toContain("Dr Farah (synthetic)");
  });
  it("a doctor with one place goes straight to the times; no open times says so", async () => {
    await render(createElement(VisitsTab, { api: patientApi({ slots: async () => [] }), pid: PID, lang: "en", initial: "book", onNav: () => undefined }));
    await click(qa("pa-doctor-times")[1]);
    expect(q("page-title")!.textContent).toBe("Pick a time");
    expect(q("pa-no-slots")!.textContent).toContain("No open times in the next 14 days");
    // WS3 (N15.2): the way out: Choose another doctor goes back to the list
    expect(q("pa-no-slots-back")!.textContent).toBe("Choose another doctor");
    await click(q("pa-no-slots-back"));
    expect(q("pa-directory")).not.toBeNull();
  });
  it("WS3 N15.2: no verified doctor at all says why and what to do, with a way back; EN, TE, HI", async () => {
    for (const [lang, word] of [["en", "No verified doctor is taking bookings yet."], ["te", "ఇంకా ఏ ధృవీకరించిన డాక్టర్"], ["hi", "अभी कोई सत्यापित डॉक्टर"]] as const) {
      await render(createElement(VisitsTab, { api: patientApi({ directory: async () => ({ items: [], drafts: [], synthetic_only: false }) }), pid: PID, lang, initial: "book", onNav: () => undefined }));
      expect(q("dir-empty-none")!.textContent).toContain(word);
      expect(q("dir-empty")).toBeNull();
      expect(q("dir-empty-none-action")).not.toBeNull();
      expect(q("dir-empty-none")!.textContent).not.toMatch(/[\u2013\u2014]/);
    }
    await click(q("dir-empty-none-action"));
    expect(q("pa-directory")).toBeNull();
  });
  it("WS3 N17.4: the doctor list and the times that could not load say so and Try again loads them again", async () => {
    let n = 0;
    const directory = vi.fn(async () => {
      if (n++ === 0) throw new Error("We could not reach MedBridge. Check your connection.");
      return { items: [doctor("f1", "Dr Farah (synthetic)", null)], drafts: [], synthetic_only: true };
    });
    let m = 0;
    const slots = vi.fn(async () => {
      if (m++ === 0) throw new Error("We could not reach MedBridge. Check your connection.");
      return [];
    });
    await render(createElement(VisitsTab, { api: patientApi({ directory, slots }), pid: PID, lang: "hi", initial: "book", onNav: () => undefined }));
    expect(q("pa-error")!.textContent).toContain("connection");
    expect(q("pa-error-retry")!.textContent).toBe("फिर से कोशिश करें");
    await click(q("pa-error-retry"));
    expect(q("pa-error")).toBeNull();
    expect(qa("pa-doctor")).toHaveLength(1);
    await click(qa("pa-doctor-times")[0]);
    expect(q("pa-error")!.textContent).toContain("connection");
    await click(q("pa-error-retry"));
    expect(q("pa-no-slots")).not.toBeNull();
  });
  it("WS3 N15.2: a search with no match offers Show all doctors, which clears the search", async () => {
    await render(createElement(VisitsTab, { api: patientApi(), pid: PID, lang: "en", initial: "book", onNav: () => undefined }));
    const box = q("dir-search")!.querySelector("input") ?? (q("dir-search") as HTMLInputElement);
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(box, "zzzz no such doctor");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(q("dir-empty")!.textContent).toContain("No doctor matches.");
    expect(qa("pa-doctor")).toHaveLength(0);
    await click(q("dir-empty-action"));
    expect(q("dir-empty")).toBeNull();
    expect(qa("pa-doctor").length).toBeGreaterThan(0);
  });
});

describe("p-records (O5)", () => {
  it("six rows, each opening its own screen with a back arrow", async () => {
    const restore = { medicines: async () => ({ items: [] }) } as unknown as RestoreApi;
    const clinical = {} as never;
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(RecordsTab, { api: patientApi(), clinical, tenant: "t", pid: PID, name: "Asha", lang: "en", onNav: () => undefined })));
    expect(qa("pa-records-hub")[0].querySelectorAll("li").length).toBe(6);
    expect(["reports", "trend", "medicines", "passport", "visit", "care"].every((id) => q(`rec-tab-${id}`))).toBe(true);
    await click(q("rec-tab-reports"));
    expect(q("page-title")!.textContent).toBe("Reports");
    expect(q("pa-reports-empty")).not.toBeNull(); // a new account: empty, never sample reports
    await click(q("pa-back"));
    expect(q("page-title")!.textContent).toBe("My Health Records");
  });
});

describe("p-delete (O3)", () => {
  it("the four ways to delete, immediate after the check, and the seven exceptions explained before deciding", async () => {
    const restore = { retention: async () => ({ kept_records: 0, keep_days: null }) } as unknown as RestoreApi;
    const client = { patient: patientApi(), exportRecord: async () => "{}" } as unknown as SaasClient;
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(PrivacyTab, { client, pid: PID, name: "Asha", lang: "en", onBack: () => undefined, onChanged: () => undefined, onClosed: () => undefined })));
    expect(qa("pa-privacy")[0].querySelectorAll("li").length).toBe(6);
    await click(q("pa-privacy-row-delete"));
    expect(q("page-title")!.textContent).toBe("Delete my data");
    for (const id of ["dr-open-items", "dr-delete-person", "dr-delete-all", "dr-close-account"]) expect(q(id)).not.toBeNull();
    expect(qa("dr-exception")).toHaveLength(7);
    expect(q("dr-exceptions")!.textContent).toContain("Records a clinic must keep");
    await click(q("dr-delete-all"));
    expect(q("dr-confirm")).not.toBeNull(); // the one confirm step (what goes, what is kept, check it is you, type the word)
  });
  // M10 D-P1B (local UAT 46b04e2): the explanation ("Deleting is immediate ...", "What is kept, and why") comes
  // before the four delete buttons in the page order, in English, Telugu and Hindi.
  for (const lang of ["en", "te", "hi"] as const) {
    it(`the explanation comes before the delete buttons (${lang})`, async () => {
      const restore = { retention: async () => ({ kept_records: 0, keep_days: null }) } as unknown as RestoreApi;
      const client = { patient: patientApi(), exportRecord: async () => "{}" } as unknown as SaasClient;
      await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(PrivacyTab, { client, pid: PID, name: "Asha", lang, onBack: () => undefined, onChanged: () => undefined, onClosed: () => undefined })));
      await click(q("pa-privacy-row-delete"));
      const section = q("dr-section")!;
      const hint = [...section.querySelectorAll("*")].find((e) => e.children.length === 0 && e.textContent === vt(lang, "delImmediate"))!;
      const kept = q("dr-exceptions")!;
      expect(hint, "immediate line").toBeDefined();
      expect(kept.textContent).toContain(vt(lang, "keptTitle"));
      const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(before(hint, kept)).toBe(true);
      for (const id of ["dr-open-items", "dr-delete-person", "dr-delete-all", "dr-close-account"]) {
        expect(before(hint, q(id)!), id).toBe(true);
        expect(before(kept, q(id)!), id).toBe(true);
      }
    });
  }
  it("the server's list is used when offered; the built-in words are the server's words", async () => {
    const src = readFileSync(resolve(process.cwd(), "../backend/medbridge/saas/scheduling.py"), "utf8");
    for (const e of EXCEPTIONS_FALLBACK) {
      expect(src, e.key).toContain(`"key": "${e.key}"`);
      expect(src, e.key).toContain(`"title": "${e.title}"`);
      expect(src, e.key).toContain(`"detail": "${e.detail}"`);
    }
    // UAT P1: a real method that needs its object, as the HTTP adapter does (restoreHttp.ts uses this.h), so a
    // detached call fails here as it did on the review build
    class FakeRestore {
      h = { exceptions: [{ key: "activity_log", title: "x", detail: "y", applies_to: ["erase_all"] }] };
      async deletionExceptions() {
        return { immediate: true, exceptions: this.h.exceptions, note: "" };
      }
    }
    const restore = new FakeRestore() as unknown as RestoreApi;
    const client = { patient: patientApi() } as unknown as SaasClient;
    await render(createElement(RestoreCtx.Provider, { value: restore }, createElement(PrivacyTab, { client, pid: PID, name: "Asha", lang: "en", onBack: () => undefined, onChanged: () => undefined, onClosed: () => undefined })));
    await click(q("pa-privacy-row-delete"));
    expect(qa("dr-exception").map((e) => e.getAttribute("data-key"))).toEqual(["activity_log"]);
  });
});

describe("p-family-invite", () => {
  it("nothing chosen at the start; Send says at each field what is missing; then the invitation goes", async () => {
    const invite = vi.fn(async () => ({ id: "l1" }));
    await render(createElement(SharingTab, { api: patientApi({ invite }), pid: PID, lang: "en", onBack: () => undefined }));
    await click(q("pa-invite"));
    expect(q("page-title")!.textContent).toBe("Add a family member");
    expect(q("inv-scopes")!.querySelectorAll('[aria-pressed="true"]').length).toBe(0);
    expect((q("inv-consent") as HTMLInputElement).checked).toBe(false);
    expect((q("inv-send") as HTMLButtonElement).disabled).toBe(false);
    await click(q("inv-send"));
    expect(invite).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Enter their email address.");
    expect(q("inv-scopes-error")).not.toBeNull();
    expect(q("inv-consent-error")).not.toBeNull();
  });
  it("Message a Doctor: Message doctors is offered only when messaging is on, and goes with the invitation", async () => {
    await render(createElement(SharingTab, { api: patientApi(), pid: PID, lang: "en", onBack: () => undefined }));
    await click(q("pa-invite"));
    expect(q("scope-message_doctors")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    const invite = vi.fn(async () => ({ id: "l1" }));
    await render(createElement(SharingTab, { api: patientApi({ invite }), pid: PID, lang: "en", onBack: () => undefined, messaging: true }));
    await click(q("pa-invite"));
    expect(q("scope-message_doctors")!.textContent).toBe("Message doctors");
    expect(q("scope-message_doctors")!.getAttribute("aria-pressed")).toBe("false"); // starts unchosen like the rest
    await click(q("scope-message_doctors"));
    expect(q("scope-message_doctors")!.getAttribute("aria-pressed")).toBe("true");
  });
});
