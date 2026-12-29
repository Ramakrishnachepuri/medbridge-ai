// @vitest-environment jsdom
// M10 Phase 2a (O8, NAVIGATION-MAP.md): at most five level-1 menu items in every workspace for every role;
// the Activity log moves into Settings (platform and clinic) without being lost; every tab a role sees
// today is still reachable (as an item or inside its group); the level-2 switch opens the grouped tabs.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { Me } from "../types";
import { GROUP_TEXT } from "./i18n";
import { entryOf, groupNav, mobileSplit, NAV_DEFS, NAV_LEVEL1, navFor } from "./navConfig";
import { SHELL_WORKSPACES, type ShellWs } from "./workspaces";
import { WorkspaceShell } from "./WorkspaceShell";

const ROLES: Record<ShellWs, string[][]> = {
  patient: [["patient"]],
  family: [["family_member"]],
  doctor: [["doctor"]],
  clinic_admin: [["tenant_admin"], ["front_desk"], ["doctor_assistant"], ["billing_admin"], ["auditor"], ["tenant_admin", "billing_admin"]],
  platform_admin: [["platform_admin"], ["platform_support"], ["auditor"]],
};

describe("two-level navigation", () => {
  it("every workspace and role: five or fewer level-1 items on the phone bar, nothing offered today is lost", () => {
    for (const ws of SHELL_WORKSPACES)
      for (const roles of ROLES[ws]) {
        const tabs = navFor(ws, roles);
        const entries = groupNav(ws, tabs);
        expect(mobileSplit(entries).bar.length + (mobileSplit(entries).more.length ? 1 : 0), `${ws} ${roles}`).toBeLessThanOrEqual(5);
        const reach = entries.flatMap((e) => (e.children ? e.children.map((c) => c.id) : [e.id]));
        expect(reach.sort(), `${ws} ${roles}`).toEqual(tabs.map((t) => t.id).sort());
      }
  });
  it("O8: the platform admin has five items and the Activity log sits in Settings with flags and the team", () => {
    const e = groupNav("platform_admin", navFor("platform_admin", ["platform_admin"]));
    // P4.1: Directory holds Accounts, Applications, Organisations and Doctor checks, still five items (O8)
    expect(e.map((x) => x.id)).toEqual(["home", "directory", "breakglass", "settings"]);
    expect(e[1].label).toBe("Directory");
    expect(e[1].children!.map((c) => c.id)).toEqual(["accounts", "applications", "organisations", "doctors"]);
    expect(entryOf(e, "applications")!.id).toBe("directory");
    expect(entryOf(e, "doctors")!.id).toBe("directory");
    expect(e.length).toBeLessThanOrEqual(5);
    expect(e[3].label).toBe("Settings");
    expect(e[3].children!.map((c) => c.id)).toEqual(["flags", "members", "audit"]);
    expect(entryOf(e, "audit")!.id).toBe("settings");
  });
  it("an auditor of the platform sees the Activity log directly (one tab in Settings needs no switch)", () => {
    const e = groupNav("platform_admin", navFor("platform_admin", ["auditor"]));
    expect(e.map((x) => x.id)).toEqual(["home", "doctors", "audit"]);
    expect(e.every((x) => !x.children)).toBe(true);
  });
  it("clinic admin: Home, Appointments, Team (doctors, staff), Schedules, Settings (details, payments, reports, activity log)", () => {
    // M10 Phase 2b (O9, mockups c-*): Home keeps the overview, five items in all (O8)
    const e = groupNav("clinic_admin", navFor("clinic_admin", ["tenant_admin"]));
    expect(e.map((x) => x.id)).toEqual(["home", "appointments", "team", "schedules", "settings"]);
    expect(e.map((x) => x.label)).toEqual(["Home", "Appointments", "Team", "Schedules", "Settings"]);
    expect(e.map((x) => x.short)).toEqual(["Home", "Visits", "Team", "Hours", "Settings"]);
    expect(e[2].children!.map((c) => c.id)).toEqual(["doctors", "members"]);
    expect(e[4].children!.map((c) => c.id)).toEqual(["clinics", "billing", "analytics", "audit"]);
    // front desk: no staff list, so Team is just Doctors; Settings is just Clinic details
    expect(groupNav("clinic_admin", navFor("clinic_admin", ["front_desk"])).map((x) => x.id)).toEqual(["home", "appointments", "doctors", "schedules", "clinics"]);
  });
  it("patient: Home, Visits, Ask, Records, Profile (its page, Family and sharing, Privacy; rows on the page, no switch)", () => {
    const e = groupNav("patient", navFor("patient", ["patient"]));
    expect(e.map((x) => x.id)).toEqual(["home", "bookings", "ask", "records", "profile"]);
    expect(e[4].children!.map((c) => c.id)).toEqual(["account", "sharing", "privacy"]);
    expect(e[4].noSwitch).toBe(true);
    // the clinic and platform groups keep their level-2 switch
    expect(groupNav("clinic_admin", navFor("clinic_admin", ["tenant_admin"])).every((x) => !x.noSwitch)).toBe(true);
    expect(mobileSplit(e).more).toEqual([]);
  });
  it("M10 Phase 2b doctor: Today, Schedule (appointments, visit, scribe), Patients (list, follow-ups, documents), Notes, Prescriptions", () => {
    const e = groupNav("doctor", navFor("doctor", ["doctor"]));
    expect(e.map((x) => x.id)).toEqual(["today", "schedule", "charts", "notes", "prescriptions"]);
    expect(e.map((x) => x.label)).toEqual(["Today", "Schedule", "Patients", "Notes", "Prescriptions"]);
    expect(e.map((x) => x.short)).toEqual(["Today", "Schedule", "Patients", "Notes", "Rx"]);
    expect(e[1].children!.map((c) => c.id)).toEqual(["appointments", "consultations", "scribe"]);
    expect(e[2].children!.map((c) => c.id)).toEqual(["patients", "followups", "documents"]);
    expect(entryOf(e, "consultations")!.id).toBe("schedule");
    expect(entryOf(e, "documents")!.id).toBe("charts");
    expect(mobileSplit(e).more).toEqual([]);
    // without the clinical part (Today and Patients only) the Patients group is the plain tab, as before
    const plain = groupNav("doctor", navFor("doctor", ["doctor"]).filter((t) => ["today", "patients"].includes(t.id)));
    expect(plain.map((x) => x.id)).toEqual(["today", "patients"]);
  });
  it("M10 Phase 2b family: People, Visits, Updates, Profile on the phone bar, no More", () => {
    const e = groupNav("family", navFor("family", ["family_member"]));
    expect(e.map((x) => x.id)).toEqual(["people", "visits", "updates", "profile"]);
    expect(e.map((x) => x.label)).toEqual(["People", "Visits", "Updates", "Profile"]);
    expect(mobileSplit(e).more).toEqual([]);
  });
  it("the map names only tabs that exist, once each, and every group has words in three languages", () => {
    for (const ws of SHELL_WORKSPACES) {
      const ids = NAV_LEVEL1[ws].flatMap((d) => (typeof d === "string" ? [d] : d.children));
      expect(new Set(ids).size, ws).toBe(ids.length);
      for (const id of ids) expect(NAV_DEFS[ws].some((d) => d.id === id), `${ws}.${id}`).toBe(true);
      for (const d of NAV_LEVEL1[ws]) if (typeof d !== "string") expect(GROUP_TEXT[d.id], d.id).toBeTruthy();
    }
    for (const g of Object.values(GROUP_TEXT)) for (const s of [...g.label, ...g.purpose]) expect(s.trim().length).toBeGreaterThan(0);
  });
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
});
const me = { user_id: "u", display_name: "Platform admin 1", memberships: [{ tenant_id: "t", tenant_name: "MedBridge platform", tenant_kind: "platform", role: "platform_admin" }], workspaces: ["admin"] } as unknown as Me;

describe("the shell with a group open", () => {
  it("Settings in the menu is current for the Activity log, and the switch on the page opens the other parts", async () => {
    const opened: string[] = [];
    const render = (tab: string) =>
      createElement(WorkspaceShell, { me, ws: "platform_admin", page: "admin", lang: "en", onLang: () => {}, langIds: { bar: "b", select: "s", note: "n" }, places: [], onTenant: () => {}, items: navFor("platform_admin", ["platform_admin"]), tab, onTab: (id: string) => opened.push(id), children: "content" });
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(render("audit")));
    const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(q("ws-nav-settings")!.getAttribute("aria-current")).toBe("page");
    expect(q("ws-nav-settings")!.getAttribute("data-nav-children")).toBe("flags members audit");
    expect(q("ws-subnav")).not.toBeNull();
    expect(q("ws-nav-audit")!.getAttribute("aria-current")).toBe("page");
    expect(q("page-title")!.textContent).toBe("Activity log");
    await act(async () => q("ws-nav-flags")!.click());
    await act(async () => q("ws-nav-settings")!.click());
    expect(opened).toEqual(["flags", "flags"]); // a group opens its first part
    await act(async () => root!.render(render("home")));
    expect(q("ws-subnav")).toBeNull();
    expect(q("ws-nav-audit")).toBeNull();
    // the header carries the product name and no tagline (BRAND-01; the SaaS pages set "MedBridge" with
    // applySaasBrand, the v1.1.0 production build keeps its own name), and no AI-written note (O10)
    expect(q("ws-brand")!.textContent).toMatch(/^MedBridge( AI)?$/);
    expect(el!.textContent).not.toMatch(/Powered by|RSPRS|AI-written/);
  });
});

describe("M10 Phase 2b: the patient Profile group (no switch) and pages that draw their own title", () => {
  it("Profile is current for Privacy, no level-2 switch is drawn, and heading null leaves the title to the page", async () => {
    const pme = { user_id: "p", display_name: "Asha", memberships: [{ tenant_id: "t", tenant_name: "Clinic", tenant_kind: "clinic", role: "patient" }], workspaces: ["patient"] } as unknown as Me;
    const render = (tab: string, heading?: null) =>
      createElement(WorkspaceShell, { me: pme, ws: "patient", page: "patient", lang: "en", onLang: () => {}, langIds: { bar: "b", select: "s", note: "n" }, places: [], onTenant: () => {}, items: navFor("patient", ["patient"]), tab, onTab: () => {}, heading, children: "content" });
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(render("privacy")));
    const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    expect(q("ws-nav-profile")!.getAttribute("aria-current")).toBe("page");
    expect(q("ws-nav-profile")!.getAttribute("data-nav-children")).toBe("account sharing privacy");
    expect(q("ws-subnav")).toBeNull();
    expect(q("page-title")!.textContent).toBe("Privacy");
    await act(async () => root!.render(render("privacy", null)));
    expect(q("page-header")).toBeNull();
  });
});

