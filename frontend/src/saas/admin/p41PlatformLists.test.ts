// @vitest-environment jsdom
// P4.1 Platform Admin dashboards: the Accounts, Doctors, Organisations and Applications lists (server-side
// search after 2 characters, status chips with counts, paging), the Public registration card (reason of 5 to
// 200 characters, authenticator code on step_up_required, server setting always wins), the Service status
// panel (no keys or addresses) and where each page sits (Applications decisions left Platform team).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { ApiError } from "../types";
import { AdminSection } from "./AdminWorkspace";
import type { ApplicationsApi } from "./Applications";
import { PlatformListView, ProviderStatus, RegistrationCard } from "./PlatformLists";
import { P41, P41_TABLES, p41Copy } from "./platformCopy";
import { type AccountRow, type ApplicationListRow, type ClinicListRow, DEFAULT_STATUS, type DoctorListRow, type PlatformAdminApi, type PlatformListParams, type PlatformListResult, type ProviderStatusView, type RegistrationView, p41Stamp, rowLines, tilesFor } from "./platformModel";
import type { AdminApi, Overview } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const all = (id: string) => [...el!.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
async function click(id: string) {
  const b = q(id);
  if (!b) throw new Error(`no ${id}`);
  await act(async () => b.click());
  await flush();
}
async function typeIn(id: string, value: string) {
  const input = q(id) as HTMLInputElement | HTMLTextAreaElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const DASH = /[\u2013\u2014]/;

const ACCOUNT: AccountRow = {
  id: "u1",
  email: "asha@example.test",
  display_name: "Asha (synthetic)",
  status: "active",
  is_synthetic: true,
  created_at: "2026-12-20T04:30:00Z",
  last_sign_in: null,
  roles: [
    { role: "patient", tenant_name: "MedBridge platform", tenant_kind: "platform", status: "active" },
    { role: "doctor", tenant_name: "City Clinic", tenant_kind: "clinic", status: "suspended" },
  ],
  applying: ["doctor"],
  pilot: { kind: "patient", notice_version: "v1", revoked_at: null },
  joined: "open_google",
};
const DOCTOR: DoctorListRow = { id: "d1", display_name: "Dr Meera (synthetic)", tenant_name: "City Clinic", tenant_kind: "clinic", council: "TSMC", registration_number: "12345", status: "under_review", verified_at: null, paused_at: null, is_synthetic: true, created_at: "2026-12-21T05:00:00Z" };
const CLINIC: ClinicListRow = { id: "c1", kind: "clinic", name: "City Clinic", slug: "city", status: "active", is_synthetic: true, created_at: "2026-12-19T05:00:00Z", parent_name: null, members: 3, doctors: 2 };
const APP: ApplicationListRow = { id: "a1", kind: "doctor", email: "ravi@example.test", name: "Ravi", clinic_name: null, status: "pending", created_at: "2026-12-22T05:00:00Z", reviewed_at: null, first_approval: true };

/** Every leaf of a nested words table, by its dotted path. */
function leaves(o: unknown, path = ""): [string, string][] {
  if (typeof o === "string") return [[path, o]];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}
const holes = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("P4.1 words in English, Telugu and Hindi (PLAN.md section 13)", () => {
  it("the three tables have the same keys, none empty, the same placeholders, and no dashes", () => {
    const en = leaves(P41_TABLES.en);
    for (const lang of ["te", "hi"] as const) {
      const other = new Map(leaves(P41_TABLES[lang]));
      expect([...other.keys()].sort()).toEqual(en.map(([k]) => k).sort());
      for (const [k, v] of en) {
        const t = other.get(k)!;
        expect(t.trim().length, `${lang} ${k}`).toBeGreaterThan(0);
        expect(holes(t), `${lang} ${k}`).toEqual(holes(v));
        expect(t, `${lang} ${k}`).not.toMatch(DASH);
      }
    }
  });
  it("Telugu and Hindi are written in their own script (only names such as Google and UTC stay in Latin letters)", () => {
    const keepLatin = new Set(["joined.google"]);
    for (const [lang, script] of [["te", /[\u0C00-\u0C7F]/], ["hi", /[\u0900-\u097F]/]] as const)
      for (const [k, v] of leaves(P41_TABLES[lang])) if (!keepLatin.has(k)) expect(v, `${lang} ${k}`).toMatch(script);
  });
  it("an unknown language falls back to English", () => {
    expect(p41Copy("xx" as never)).toBe(P41);
    expect(p41Copy()).toBe(P41);
  });
});

describe("P4.1 list helpers", () => {
  it("each list opens on the status that needs attention", () => {
    expect(DEFAULT_STATUS).toEqual({ accounts: "active", doctors: "waiting", clinics: "active", applications: "pending" });
  });
  it("count tiles come from the server's totals", () => {
    expect(tilesFor("accounts", { total: 7, active: 5, suspended: 2 }).map((x) => [x.id, x.value])).toEqual([["total", 7], ["active", 5], ["inactive", 2]]);
    expect(tilesFor("doctors", { total: 4, waiting: 1, verified: 3 }).map((x) => [x.id, x.value])).toEqual([["total", 4], ["waiting", 1], ["verified", 3]]);
    expect(tilesFor("applications", { total: 5, pending: 2, approved: 2, rejected: 1 }).map((x) => [x.id, x.value])).toEqual([["total", 5], ["pending", 2], ["decided", 3]]);
    expect(tilesFor("clinics", {}).map((x) => x.value)).toEqual([0, 0, 0]);
  });
  it("an account row says its roles in words, how it joined, the pilot and the dates in India time", () => {
    const l = rowLines("accounts", ACCOUNT);
    expect(l.title).toBe("Asha (synthetic) · asha@example.test");
    expect(l.sub).toBe("Patient + Doctor, City Clinic (Suspended) + Doctor applicant · Open sign-up with Google · Pilot patient");
    expect(l.dates).toContain("Registered ");
    expect(l.dates).toContain("No sign-in yet");
    expect(l.test).toBe(true);
    expect(rowLines("accounts", { ...ACCOUNT, roles: [], applying: [], pilot: { ...ACCOUNT.pilot!, revoked_at: "2026-12-23T00:00:00Z" } }).sub).toBe("No role yet · Open sign-up with Google · Pilot access revoked");
  });
  it("rows and tiles in Telugu and Hindi", () => {
    expect(rowLines("accounts", ACCOUNT, "te").sub).toContain("రోగి");
    expect(rowLines("clinics", CLINIC, "hi").sub).toBe("क्लिनिक · 3 सक्रिय सदस्य · 2 डॉक्टर");
    expect(tilesFor("doctors", { total: 1 }, "hi").map((x) => x.label)).toEqual(["कुल", "इंतज़ार में", "सत्यापित"]);
  });
  it("doctor, organisation and application rows", () => {
    expect(rowLines("doctors", DOCTOR).sub).toBe("City Clinic · TSMC 12345");
    expect(rowLines("clinics", CLINIC).sub).toBe("Clinic · 3 active members · 2 doctors");
    const a = rowLines("applications", APP);
    expect(a.sub).toBe("Doctor · First approval given");
    expect(a.test).toBe(false);
    expect(rowLines("applications", { ...APP, status: "approved", reviewed_at: "2026-12-23T05:00:00Z" }).dates).toContain("Decided ");
  });
  it("no screen word has an em or en dash or a code", () => {
    expect(JSON.stringify(P41)).not.toMatch(DASH);
    expect(JSON.stringify(P41)).not.toMatch(/registration\.open_pilot|platform\.list_read|step_up/);
  });
});

function fakeList(pages: Record<string, PlatformListResult[]>) {
  const calls: { kind: string; p: PlatformListParams }[] = [];
  const api: PlatformAdminApi = {
    list: vi.fn(async (_t, kind, p) => {
      calls.push({ kind, p });
      const key = `${p.status}|${p.q}`;
      const list = pages[key] ?? [{ kind, status: p.status, items: [], counts: { total: 0 }, next_cursor: null }];
      return list[Number(p.cursor ?? 0) ? 1 : 0];
    }),
  };
  return { api, calls };
}

describe("P4.1 PlatformListView", () => {
  it("opens on Pending applications with counts on the chips, then pages with Show more", async () => {
    const page1: PlatformListResult = { kind: "applications", status: "pending", items: [APP], counts: { total: 3, pending: 2, approved: 1, rejected: 0 }, next_cursor: "25" };
    const page2: PlatformListResult = { ...page1, items: [{ ...APP, id: "a2", email: "kiran@example.test", name: "Kiran" }], next_cursor: null };
    const { api, calls } = fakeList({ "pending|": [page1, page2] });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "applications", title: "Applications", testId: "p41-applications" }));
    expect(calls[0]).toEqual({ kind: "applications", p: { status: "pending", q: "", sort: "newest", cursor: undefined } });
    expect(q("p41-applications-chip-pending")!.textContent).toBe("Pending 2");
    expect(q("p41-applications-chip-pending")!.getAttribute("aria-pressed")).toBe("true");
    expect(q("p41-applications-chip-all")!.textContent).toBe("All");
    expect(q("p41-applications-tile-decided")!.textContent).toContain("1");
    expect(all("p41-applications-row")).toHaveLength(1);
    await click("p41-applications-more");
    expect(calls[1].p.cursor).toBe("25");
    expect(all("p41-applications-row").map((r) => r.textContent)).toEqual([expect.stringContaining("ravi@example.test"), expect.stringContaining("kiran@example.test")]);
    expect(q("p41-applications-more")).toBeNull();
  });
  it("search goes to the server only after typing stops, and only with 2 or more characters", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { api, calls } = fakeList({ "active|": [{ kind: "accounts", status: "active", items: [ACCOUNT], counts: { total: 1, active: 1 }, next_cursor: null }] });
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts" })));
    await act(async () => vi.advanceTimersByTimeAsync(350));
    expect(calls).toHaveLength(1);
    await typeIn("p41-accounts-search", "a");
    expect(q("p41-accounts-search-short")).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(350));
    expect(calls).toHaveLength(1);
    await typeIn("p41-accounts-search", "as");
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await typeIn("p41-accounts-search", "ash");
    await act(async () => vi.advanceTimersByTimeAsync(350));
    expect(calls).toHaveLength(2);
    expect(calls[1].p).toMatchObject({ status: "active", q: "ash" });
    expect(q("p41-accounts-none")).not.toBeNull();
    // a status chip asks the server again with the same search
    await act(async () => q("p41-accounts-chip-suspended")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(calls[2].p).toMatchObject({ status: "suspended", q: "ash" });
  });
  it("a refused read shows the server's words", async () => {
    const api: PlatformAdminApi = { list: async () => Promise.reject(new ApiError(403, "forbidden", "Only platform admins can see this.")) };
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "doctors", title: "All doctors", testId: "p41-doctors" }));
    expect(q("p41-doctors-error")!.textContent).toBe("Only platform admins can see this.");
    expect(all("p41-doctors-row")).toHaveLength(0);
  });
  it("a server without the P4.1 routes (404) draws no list and no error", async () => {
    const api: PlatformAdminApi = { list: async () => Promise.reject(new ApiError(404, "not_found", "not found")) };
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "clinics", title: "All organisations", testId: "p41-clinics" }));
    expect(q("p41-clinics")).toBeNull();
    expect(el!.querySelector("[role=alert]")).toBeNull();
  });
});

const REG: RegistrationView = {
  env: "pilot",
  editable: true,
  server: { open_pilot: true, invite_pilot: true, pilot_open: true, ends_at: "2027-01-31T18:29:00Z" },
  switch: true,
  effective: true,
  reason: "open",
  limits: { total: 4, max: 100, today: 1, daily_max: 20, day_zone: "Asia/Kolkata" },
  email: null,
};
const STEP = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null };

describe("P4.1 RegistrationCard", () => {
  it("shows the server setting, the switch and what the homepage does; closing needs a reason and the authenticator code", async () => {
    let asked = 0;
    const setRegistration = vi.fn(async (_t: string, on: boolean, reason: string) => {
      asked += 1;
      if (asked === 1) throw new ApiError(403, "step_up_required", "Confirm it is you.");
      return { ...REG, switch: on, effective: on, reason: on ? "open" : "switch_off", _r: reason } as RegistrationView;
    });
    const api: PlatformAdminApi = { list: vi.fn(), registration: async () => REG, setRegistration };
    await mount(createElement(RegistrationCard, { api, t: "p1", stepApi: STEP }));
    expect(q("p41-reg-server")!.textContent).toBe("On");
    expect(q("p41-reg-switch")!.textContent).toBe("On");
    expect(q("p41-reg-effective")!.textContent).toBe("Open");
    expect(q("p41-reg-limits")!.textContent).toContain("Accounts 4 of 100");
    await click("p41-reg-toggle");
    await typeIn("p41-reg-reason-input", "bad");
    await click("p41-reg-yes");
    expect(q("p41-reg-reason-error")).not.toBeNull();
    expect(setRegistration).not.toHaveBeenCalled();
    await typeIn("p41-reg-reason-input", "pause for the review week");
    await click("p41-reg-yes");
    expect(setRegistration).toHaveBeenCalledWith("p1", false, "pause for the review week");
    expect(q("stepup-dialog")).not.toBeNull();
    await typeIn("stepup-code", "123456");
    await act(async () => (q("stepup-dialog")!.querySelector("form") as HTMLFormElement).requestSubmit());
    await flush();
    expect(STEP.stepUp).toHaveBeenCalledWith("123456");
    expect(setRegistration).toHaveBeenCalledTimes(2);
    expect(q("p41-reg-switch")!.textContent).toBe("Off");
    expect(q("p41-reg-effective")!.textContent).toBe("Closed");
    expect(q("p41-reg-ok")!.textContent).toBe("New sign-ups are closed.");
    expect(q("p41-reg-reason")!.textContent).toBe("Closed by the admin switch.");
  });
  it("the server setting wins: closed by the server even with the switch on; read-only where the server says so", async () => {
    const api: PlatformAdminApi = { list: vi.fn(), registration: async () => ({ ...REG, editable: false, server: { ...REG.server, open_pilot: false }, effective: false, reason: "server_off" }), setRegistration: vi.fn() };
    await mount(createElement(RegistrationCard, { api, t: "p1", stepApi: STEP }));
    expect(q("p41-reg-switch")!.textContent).toBe("On");
    expect(q("p41-reg-effective")!.textContent).toBe("Closed");
    expect(q("p41-reg-reason")!.textContent).toBe("Closed by the server setting. The admin switch cannot open it.");
    expect(q("p41-reg-toggle")).toBeNull();
    expect(q("p41-reg-readonly")).not.toBeNull();
  });
  it("draws in Telugu when the workspace is in Telugu", async () => {
    await mount(createElement(RegistrationCard, { api: { list: vi.fn(), registration: async () => REG, setRegistration: vi.fn() }, t: "p1", stepApi: STEP, lang: "te" }));
    expect(q("p41-registration")!.textContent).toContain("పబ్లిక్ రిజిస్ట్రేషన్");
    expect(q("p41-reg-effective")!.textContent).toBe("తెరిచి ఉంది");
    expect(q("p41-reg-toggle")!.textContent).toBe("కొత్త సైన్ అప్‌లను మూసివేయండి");
  });
  it("is not drawn where the server has no such route (404) or the API has none (demo)", async () => {
    await mount(createElement(RegistrationCard, { api: { list: vi.fn(), registration: async () => Promise.reject(new ApiError(404, "not_found", "Not found")) }, t: "p1" }));
    expect(q("p41-registration")).toBeNull();
    act(() => root?.unmount());
    await mount(createElement(RegistrationCard, { api: { list: vi.fn() }, t: "p1" }));
    expect(q("p41-registration")).toBeNull();
  });
});

describe("P4.1 ProviderStatus", () => {
  it("lists each service with its adapter and availability, and no keys or addresses", async () => {
    const v: ProviderStatusView = {
      env: "pilot",
      items: [
        { slot: "llm", service: 1, service_name: "AI assistant", interface: "LlmProvider", adapter: "groq", status: "working", activation: "free", available: true, capabilities: { runs_on: "external" }, reason: "" },
        { slot: "sms", service: 2, service_name: "Text messages", interface: "SmsProvider", adapter: "none", status: "needs_paid_activation", activation: "paid", available: false, capabilities: {}, reason: "Needs a paid plan." },
      ],
      counts: { working: 1, needs_paid_activation: 1 },
      unavailable: 1,
    };
    await mount(createElement(ProviderStatus, { api: { list: vi.fn(), providers: async () => v }, t: "p1" }));
    expect(q("p41-providers-summary")!.textContent).toBe("1 working, 0 test stand-ins, 1 need paid activation, 1 not available.");
    expect(all("p41-provider-row")).toHaveLength(2);
    expect(q("p41-provider-llm")!.textContent).toBe("Available");
    expect(q("p41-provider-sms")!.textContent).toBe("Not available");
    expect(el!.textContent).toContain("Needs a paid plan.");
    expect(el!.textContent).not.toMatch(/https?:|key=|secret|token/i);
  });
});

describe("P4.1 pages: where each part sits", () => {
  const O: Overview = { tenant: { id: "p1", name: "MedBridge platform", kind: "platform", status: "active", is_synthetic: true, parent_name: null }, roles: ["platform_admin"], platform: true, members: 2, open_invites: 0, clinics: 0, doctors: { verified: 0 }, appointments_today: 0, checked_in_today: 0, break_glass_waiting: 0, break_glass_to_review: 0, tenants: 1 };
  const lists = () => fakeList({}).api;
  it("Applications page: the list and the approve or reject block", async () => {
    const applications: ApplicationsApi = { available: async () => true, list: async () => [], decide: async () => ({ next: null }) };
    const platform = lists();
    const api = { platform, applications } as unknown as AdminApi;
    await mount(createElement(AdminSection, { api, tenant: "p1", tab: "applications", lang: "en", roles: ["platform_admin"], overview: O }));
    expect(q("p41-applications")).not.toBeNull();
    expect(q("applications")).not.toBeNull();
    expect(platform.list).toHaveBeenCalledWith("p1", "applications", expect.objectContaining({ status: "pending" }));
  });
  it("moving from Applications to Organisations starts the Organisations list on Active (a fresh list, not the last page's state)", async () => {
    const platform = lists();
    // the existing Organisations page below the list reads its own organisations (none here)
    const api = { platform, tenants: async () => [] } as unknown as AdminApi;
    const props = { api, tenant: "p1", lang: "en" as const, roles: ["platform_admin"], overview: O };
    await mount(createElement(AdminSection, { ...props, tab: "applications" }));
    await act(async () => q("p41-applications-chip-all")!.click());
    await act(async () => root!.render(createElement(AdminSection, { ...props, tab: "organisations" })));
    await flush();
    expect(platform.list).toHaveBeenLastCalledWith("p1", "clinics", expect.objectContaining({ status: "active" }));
    expect(vi.mocked(platform.list).mock.calls.filter((c) => c[1] === "clinics").every((c) => c[2].status === "active")).toBe(true);
    expect(q("p41-clinics-chip-active")!.getAttribute("aria-pressed")).toBe("true");
  });
  it("Accounts page: the registration card and the accounts list, platform only", async () => {
    const platform: PlatformAdminApi = { ...lists(), registration: async () => REG, setRegistration: vi.fn() };
    const api = { platform, stepUp: vi.fn(), stepUpHint: () => null } as unknown as AdminApi;
    await mount(createElement(AdminSection, { api, tenant: "p1", tab: "accounts", lang: "en", roles: ["platform_admin"], overview: O }));
    expect(q("p41-registration")).not.toBeNull();
    expect(q("p41-accounts")).not.toBeNull();
    act(() => root?.unmount());
    await mount(createElement(AdminSection, { api, tenant: "c1", tab: "accounts", lang: "en", roles: ["tenant_admin"], overview: { ...O, platform: false, roles: ["tenant_admin"] } }));
    expect(q("p41-accounts")).toBeNull();
    expect(q("p41-registration")).toBeNull();
  });
});

describe("P4.1 step-up popup with the pilot emailed code on (found by the P4.1 e2e)", () => {
  it("Use my authenticator app instead stays on the authenticator, though the http API hands out a new email helper on every read", async () => {
    let reads = 0;
    const stepUp = vi.fn(async () => undefined);
    const api = {
      stepUp,
      stepUpHint: () => null,
      get stepUpEmail() {
        reads += 1;
        return { available: async () => true, send: vi.fn(async () => undefined), verify: vi.fn(async () => undefined) };
      },
    };
    const onDone = vi.fn();
    await mount(createElement(StepUpDialog, { api, onDone, onCancel: () => {} }));
    expect(q("stepup-switch")!.textContent).toBe("Use my authenticator app instead");
    expect(q("stepup-code")).toBeNull();
    await click("stepup-switch");
    await flush();
    expect(q("stepup-switch")!.textContent).toBe("Email me a code instead");
    expect(q("stepup-code")).not.toBeNull();
    await typeIn("stepup-code", "123456");
    await act(async () => (q("stepup-dialog")!.querySelector("form") as HTMLFormElement).requestSubmit());
    await flush();
    expect(stepUp).toHaveBeenCalledWith("123456");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(reads).toBe(1);
  });
});

describe("P4.1 dates in plain words (CI #331: M7 copy check found ISO dates on Directory)", () => {
  it("every row date and the registration end date are absolute with IST, never an ISO date, in all three languages", () => {
    const iso = /\b\d{4}-\d{2}-\d{2}\b/;
    expect(p41Stamp("2026-12-29T10:35:00Z", "en")).toBe("29 Dec 2026, 16:05 IST");
    for (const lang of ["en", "te", "hi"] as const) {
      for (const [kind, row] of [["accounts", { ...ACCOUNT, last_sign_in: ACCOUNT.created_at }], ["doctors", DOCTOR], ["clinics", CLINIC], ["applications", { ...APP, reviewed_at: APP.created_at }]] as const) {
        const d = rowLines(kind, row as never, lang).dates;
        expect(d, `${lang} ${kind}`).not.toMatch(iso);
        expect(d, `${lang} ${kind}`).toContain("IST");
        expect(d, `${lang} ${kind}`).toMatch(/2026/);
      }
      expect(p41Stamp("2027-01-31T18:29:00Z", lang)).not.toMatch(iso);
    }
    expect(p41Stamp(null)).toBe("");
    expect(p41Stamp("not a date")).toBe("");
  });
});
