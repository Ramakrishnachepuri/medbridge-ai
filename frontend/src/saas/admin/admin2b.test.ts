// @vitest-environment jsdom
// M10 Phase 2b: the redesigned clinic admin and platform admin screens (mockups c-* and x-*), driven with a
// fake API: Home's numbers and what needs attention (O9), the queue's day and doctor choice and the cancel
// sheet, the invite form checked on press with the message at the field, the staff sign-in reset (only when
// the server offers it), the clinic details checked on Save, and the platform's Add organisation. Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminOverview, AdminSection, FrontDesk } from "./AdminWorkspace";
import type { AdminApi, Clinic, Members, Overview, Queue, TenantRow } from "./types";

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
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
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
async function type(input: HTMLInputElement | null, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input!, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function fake(known: Partial<AdminApi>): AdminApi {
  const base: Partial<AdminApi> = { offline: true, stepUpHint: () => null, staffReset: undefined, ...known }; // like the demo client: no staff reset unless given
  return new Proxy(base, { get: (o, k) => (k in o ? o[k as keyof AdminApi] : () => new Promise(() => {})) }) as AdminApi;
}
const OV: Overview = { tenant: { id: "t", name: "Synthetic City Clinic", kind: "clinic", status: "active", is_synthetic: true, parent_name: null }, roles: ["tenant_admin"], platform: false, members: 4, open_invites: 1, clinics: 1, doctors: { verified: 2, under_review: 1 }, appointments_today: 3, checked_in_today: 1, break_glass_waiting: null, break_glass_to_review: null, tenants: null };

describe("Home (c-home, x-home)", () => {
  it("clinic: today's numbers open their page; doctors waiting and invitations need attention", async () => {
    const nav = vi.fn();
    await mount(createElement(AdminOverview, { o: OV, lang: "en", onNav: nav }));
    expect(q("kpi-today")!.textContent).toContain("3");
    expect(q("kpi-invites")!.textContent).toContain("1");
    await click(q("kpi-today")!.querySelector("button"));
    expect(nav).toHaveBeenLastCalledWith("appointments");
    expect(q("adm-needs-doctors")!.textContent).toContain("1 doctor is waiting for checks");
    await click(q("adm-needs-invites"));
    expect(nav).toHaveBeenLastCalledWith("members");
    expect(q("kpi-tenants")).toBeNull(); // platform numbers only on the platform
  });
  it("platform: organisations, checks waiting and emergency requests; nothing waiting says so", async () => {
    await mount(createElement(AdminOverview, { o: { ...OV, platform: true, tenants: 3, doctors: { verified: 5 }, open_invites: 0, break_glass_waiting: 0, break_glass_to_review: 0 }, lang: "te" }));
    expect(q("kpi-tenants")!.textContent).toContain("3");
    expect(q("kpi-today")).toBeNull();
    expect(q("adm-needs-none")!.textContent).toBe("మీ కోసం ఏదీ ఎదురుచూడటం లేదు.");
  });
});

const QUEUE: Queue = {
  day: "2026-12-17",
  timezone: "Asia/Kolkata",
  items: [
    { id: "a1", starts_at: "2026-12-17T03:30:00Z", ends_at: "2026-12-17T03:50:00Z", doctor_name: "Dr Farah (synthetic)", mode: "in_clinic", kind: "first", status: "confirmed", token: null, checked_in_at: null, can_check_in: true, can_no_show: true, can_cancel: true },
    { id: "a2", starts_at: "2026-12-17T04:30:00Z", ends_at: "2026-12-17T04:50:00Z", doctor_name: "Dr Rao (synthetic)", mode: "video", kind: "follow_up", status: "checked_in", token: "C-5", checked_in_at: "2026-12-17T04:20:00Z", can_check_in: false, can_no_show: false, can_cancel: false },
  ],
} as unknown as Queue;

describe("Appointments (c-queue, c-cancel)", () => {
  it("Today and Tomorrow pick the day, the doctor choice filters, no patient names", async () => {
    const days: (string | undefined)[] = [];
    await mount(createElement(FrontDesk, { api: fake({ queue: async (_t: string, d?: string) => (days.push(d), QUEUE) }), t: "t", lang: "en" }));
    expect(all("queue-row")).toHaveLength(2);
    expect(q("queue-today")!.getAttribute("aria-pressed")).toBe("true");
    await click(q("queue-tomorrow"));
    expect(days[days.length - 1]).not.toBe(days[0]);
    const pickDoc = q<HTMLSelectElement>("queue-doctor")!;
    await act(async () => {
      pickDoc.value = "Dr Rao (synthetic)";
      pickDoc.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(all("queue-row")).toHaveLength(1);
    expect(q("queue-row")!.textContent).toContain("Dr Rao (synthetic)");
    expect(q("queue-token")!.textContent).toBe("C-5");
  });
  it("a day or doctor the person picks brings that day's first visit, or No visits, just on screen (CI #182, 390x664)", async () => {
    const seen: string[] = [];
    const spy = vi.fn(function (this: HTMLElement) {
      seen.push(this.dataset.testid ?? this.tagName);
    });
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy as unknown as typeof was;
    try {
      let answer: (x: Queue) => void = () => {};
      // the page opens on today's India date from the real clock, so "today" is the first day asked for (not
      // QUEUE.day: after 18:30 UTC India is already on the next date); any other day waits for answer()
      let today: string | undefined;
      const queue = (_t: string, d?: string) => {
        today ??= d;
        return d !== today ? new Promise<Queue>((r) => (answer = r)) : Promise.resolve(QUEUE);
      };
      await mount(createElement(FrontDesk, { api: fake({ queue }), t: "t", lang: "en" }));
      expect(all("queue-row")).toHaveLength(2);
      expect(spy).not.toHaveBeenCalled(); // opening the page moves nothing
      q("queue-tomorrow")!.focus();
      await click(q("queue-tomorrow"));
      expect(spy).not.toHaveBeenCalled(); // not before tomorrow's answer is in
      await act(async () => answer({ ...QUEUE, day: "2026-12-18", items: [] }));
      await flush();
      expect(seen).toEqual(["queue-empty"]);
      expect(spy).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest" });
      expect(document.activeElement).toBe(q("queue-tomorrow")); // focus stays on the day pressed
      await click(q("queue-today"));
      expect(seen).toEqual(["queue-empty", "queue-row"]);
      const pickDoc = q<HTMLSelectElement>("queue-doctor")!;
      await act(async () => {
        pickDoc.value = "Dr Rao (synthetic)";
        pickDoc.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await flush();
      expect(seen).toEqual(["queue-empty", "queue-row", "queue-row"]);
      expect(q("queue-row")!.textContent).toContain("Dr Rao (synthetic)");
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });
  it("Cancel opens one sheet; Keep changes nothing; Cancel visit cancels and the result shows at the row", async () => {
    const calls: string[][] = [];
    await mount(createElement(FrontDesk, { api: fake({ queue: async () => QUEUE, setAppointmentStatus: async (_t: string, id: string, s: string, r?: string) => void calls.push(r ? [id, s, r] : [id, s]) }), t: "t", lang: "en" }));
    await click(q("queue-cancel"));
    const sheet = q("queue-cancel-confirm")!;
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.textContent).toContain("Dr Farah (synthetic)");
    await click(q("queue-cancel-no"));
    expect(q("queue-cancel-confirm")).toBeNull();
    expect(calls).toEqual([]);
    await click(q("queue-cancel"));
    // M10 final (gap 2): Cancel visit without a reason says so at the reasons and sends nothing
    await click(q("queue-cancel-yes"));
    expect(q("queue-why-missing")!.textContent).toBe("Please pick a reason. The patient sees it.");
    expect(calls).toEqual([]);
    await click(q("queue-why-doctor_unavailable"));
    expect(q("queue-why-missing")).toBeNull();
    await click(q("queue-cancel-yes"));
    expect(calls).toEqual([["a1", "cancelled_by_clinic", "doctor_unavailable"]]);
    expect(q("adm-ok", all("queue-row")[0])!.textContent).toContain("Cancelled");
  });
});

const MEMBERS: Members = {
  members: [
    { membership_id: "m1", user_id: "u1", display_name: "Clinic admin (synthetic)", email: "admin@example.test", role: "tenant_admin", status: "active", since: "2026-12-01", is_me: true, mfa_on: true },
    { membership_id: "m2", user_id: "u2", display_name: "Priya S. (synthetic)", email: "priya@example.test", role: "front_desk", status: "active", since: "2026-12-01", is_me: false, mfa_on: true },
  ],
  invitations: [],
} as unknown as Members;

describe("Team, Staff (c-staff, c-invite)", () => {
  it("Invite is pressable at once; pressing it with nothing typed says what is missing at each field and sends nothing", async () => {
    const invites: [string, string][] = [];
    await mount(createElement(AdminSection, { api: fake({ members: async () => MEMBERS, invite: async (_t: string, e: string, r: string) => (invites.push([e, r]), {}) }), tenant: "t", tab: "members", lang: "en", roles: ["tenant_admin"], overview: OV }));
    expect(all("member-row")).toHaveLength(2);
    expect(q("adm-members")!.querySelector("img")).toBeNull(); // O6
    await click(q("invite-open"));
    expect(q<HTMLButtonElement>("invite-send")!.disabled).toBe(false);
    await click(q("invite-send"));
    expect(q("invite-email-error")!.textContent).toBe("Enter their email address.");
    expect(q("invite-role-error")!.textContent).toBe("Choose what they will do.");
    expect(invites).toEqual([]);
    await type(q<HTMLInputElement>("invite-email"), "nisha@example.test");
    await click(q("invite-role-doctor_assistant"));
    expect(q("invite-email-error")).toBeNull();
    await click(q("invite-send"));
    expect(invites).toEqual([["nisha@example.test", "doctor_assistant"]]);
    expect(q("adm-ok", q("invite-form")!)!.textContent).toContain("nisha@example.test");
    // a doctor is a doctor only (the role says so)
    expect(q("invite-form")!.textContent).toContain("Doctor workspace only, never clinic admin");
  });
  it("Reset sign-in appears only when the server offers it, asks for a reason and the identity check, then resets at the row", async () => {
    const resets: unknown[][] = [];
    await mount(createElement(AdminSection, { api: fake({ members: async () => MEMBERS, staffReset: { available: async () => true, reset: async (...a: unknown[]) => (resets.push(a), "ok") } }), tenant: "t", tab: "members", lang: "en", roles: ["tenant_admin"], overview: OV }));
    const rows = all("member-row");
    expect(q("member-reset", rows[0])).toBeNull(); // never your own
    await click(q("member-reset", rows[1]));
    await click(q("member-reset-yes"));
    expect(q("member-reset-reason-error")).not.toBeNull();
    expect(q("member-reset-checked-error")).not.toBeNull();
    expect(resets).toEqual([]);
    await type(q<HTMLInputElement>("member-reset-reason"), "Lost phone with the authenticator");
    await click(q("member-reset-checked"));
    await click(q("member-reset-yes"));
    expect(resets).toEqual([["t", "u2", "Lost phone with the authenticator", true]]);
    expect(q("adm-ok", all("member-row")[1])!.textContent).toContain("sign-in is reset");
  });
  it("no Reset sign-in when the server does not offer it (flags off) or the client has no such call", async () => {
    await mount(createElement(AdminSection, { api: fake({ members: async () => MEMBERS, staffReset: { available: async () => false, reset: async () => "" } }), tenant: "t", tab: "members", lang: "en", roles: ["tenant_admin"], overview: OV }));
    expect(all("member-reset")).toHaveLength(0);
    act(() => root?.unmount());
    el?.remove();
    await mount(createElement(AdminSection, { api: fake({ members: async () => MEMBERS }), tenant: "t", tab: "members", lang: "en", roles: ["tenant_admin"], overview: OV }));
    expect(all("member-reset")).toHaveLength(0);
  });
});

describe("Clinic details (c-details)", () => {
  it("Save with the name cleared shows the message at the field and saves nothing", async () => {
    const saves: unknown[] = [];
    const CITY = { id: "c1", name: "Synthetic City Clinic", city: "Hyderabad", state_code: "TG", timezone: "Asia/Kolkata", status: "active", opening_hours: { "1": ["09:00", "13:00"] }, default_fee_paise: 30000, modes: ["video"], front_desk_phone: null, token_prefix: "C", doctors: [] } as unknown as Clinic;
    await mount(createElement(AdminSection, { api: fake({ clinics: async () => [CITY], saveClinic: async (...a: unknown[]) => (saves.push(a), "c1") }), tenant: "t", tab: "clinics", lang: "en", roles: ["tenant_admin"], overview: OV }));
    await click(q("clinic-edit"));
    await type(q<HTMLInputElement>("clinic-name"), "");
    await type(q<HTMLInputElement>("clinic-state"), "T");
    await click(q("clinic-save"));
    expect(q("clinic-name-error")!.textContent).toBe("Enter the clinic's name.");
    expect(q("clinic-state-error")!.textContent).toBe("Two letters, for example TG.");
    expect(q("clinic-name")!.getAttribute("aria-invalid")).toBe("true");
    expect(saves).toEqual([]);
  });
});

describe("Organisations (x-orgs, x-org-new)", () => {
  it("Add opens the form; Create checks the name, web name and the solo question; Pause asks at the row", async () => {
    const made: unknown[] = [];
    const status: unknown[] = [];
    const ORG = { id: "o1", name: "Synthetic City Clinic", kind: "clinic", status: "active", is_synthetic: true, parent_name: null, plan: "pilot_free", members: 4, doctors: 2 } as unknown as TenantRow;
    await mount(createElement(AdminSection, { api: fake({ tenants: async () => [ORG], createTenant: async (_t: string, x: unknown) => (made.push(x), "o2"), setTenantStatus: async (...a: unknown[]) => void status.push(a) }), tenant: "p", tab: "organisations", lang: "en", roles: ["platform_admin"], overview: { ...OV, platform: true } }));
    expect(q("org-form")).toBeNull();
    await click(q("org-add"));
    await click(q("org-create"));
    expect(q("org-name-error")).not.toBeNull();
    expect(q("org-slug-error")).not.toBeNull();
    await click(q("org-kind-independent_doctor"));
    await type(q<HTMLInputElement>("org-name"), "Synthetic Eye Care");
    await type(q<HTMLInputElement>("org-slug"), "synthetic-eye-care");
    await click(q("org-create"));
    expect(q("org-solo-error")!.textContent).toBe("Choose Yes or No.");
    expect(made).toEqual([]);
    await click(q("org-solo-no"));
    await click(q("org-create"));
    expect(made).toEqual([{ kind: "independent_doctor", name: "Synthetic Eye Care", slug: "synthetic-eye-care", parent_id: null }]);
    await click(q("org-status"));
    expect(status).toEqual([]);
    await click(q("org-status-yes"));
    expect(status).toEqual([["p", "o1", "suspended"]]);
  });
});
