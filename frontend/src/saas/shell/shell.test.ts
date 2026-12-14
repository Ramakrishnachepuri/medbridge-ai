// M7 shell logic and copy rules. Memberships mirror db/seed/0001_synthetic.sql (synthetic people only).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Me, Membership, Ws } from "../types";
import { AI_WRITTEN_NOTE, BRAND, copyProblems, EMPTY, SHELL, SOLO_ONBOARDING, TIP, WS_NAME, WS_PURPOSE } from "./copy";
import { SHELL_ICON_NAMES } from "./iconPaths";
import { MAX_TABS, MOBILE_SLOTS, mobileSplit, NAV, navFor } from "./navConfig";
import { roleBadgeText } from "./roleBadge";
import { CanSee, EmptyState } from "./parts";
import { RoleBadge, WorkspaceShell, WorkspaceSwitcher } from "./WorkspaceShell";
import { authorisedWorkspaces, isSoloPracticeOwner, placesFor, SHELL_WORKSPACES, showClinicPicker, showSwitch, workspaceOfMembership } from "./workspaces";

const T = {
  platform: ["00000000-0000-0000-0000-000000000001", "platform", "RSPRS AI platform"],
  solo: ["00000000-0000-0000-0000-0000000000d1", "independent_doctor", "Synthetic Solo Practice"],
  clinic: ["00000000-0000-0000-0000-0000000000c1", "clinic", "Synthetic City Clinic"],
  org: ["00000000-0000-0000-0000-0000000000e1", "organisation", "Synthetic Health Group"],
  orgclinic: ["00000000-0000-0000-0000-0000000000e2", "clinic", "Synthetic Group Clinic"],
} as const;
const m = (t: keyof typeof T, role: string): Membership => ({ tenant_id: T[t][0], tenant_kind: T[t][1], tenant_name: T[t][2], role, scope: "tenant" });
const me = (name: string, ms: Membership[], workspaces: Ws[]): Me => ({ user_id: name, display_name: name, aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces, memberships: ms });

const P = {
  asha: me("Asha", [m("platform", "patient")], ["patient"]),
  meena: me("Meena", [m("platform", "family_member"), m("platform", "patient")], ["patient", "family"]),
  kiran: me("Dr Kiran", [m("solo", "doctor"), m("solo", "tenant_admin")], ["doctor", "admin"]),
  farah: me("Dr Farah", [m("clinic", "doctor"), m("orgclinic", "doctor")], ["doctor"]),
  clinicadmin: me("Clinic admin", [m("clinic", "tenant_admin")], ["admin"]),
  orgadmin: me("Group admin", [m("org", "tenant_admin")], ["admin"]),
  frontdesk: me("Front desk", [m("clinic", "front_desk")], ["admin"]),
  padmin1: me("Platform admin 1", [m("platform", "platform_admin")], ["admin"]),
  auditor: me("Auditor", [m("platform", "auditor")], ["admin"]),
  stranger: me("Stranger", [m("platform", "patient")], []),
};

describe("authorised workspaces and Switch workspace", () => {
  it("maps each seed person to the workspaces their roles open", () => {
    expect(authorisedWorkspaces(P.asha)).toEqual(["patient"]);
    expect(authorisedWorkspaces(P.meena)).toEqual(["patient", "family"]);
    expect(authorisedWorkspaces(P.kiran)).toEqual(["doctor", "clinic_admin"]);
    expect(authorisedWorkspaces(P.farah)).toEqual(["doctor"]);
    expect(authorisedWorkspaces(P.clinicadmin)).toEqual(["clinic_admin"]);
    expect(authorisedWorkspaces(P.frontdesk)).toEqual(["clinic_admin"]);
    expect(authorisedWorkspaces(P.padmin1)).toEqual(["platform_admin"]);
    expect(authorisedWorkspaces(P.auditor)).toEqual(["platform_admin"]);
  });

  it("shows Switch workspace only to people with two or more authorised workspaces", () => {
    const shown = Object.entries(P).filter(([, p]) => showSwitch(p)).map(([k]) => k);
    expect(shown.sort()).toEqual(["kiran", "meena"]);
  });

  it("never offers a workspace the server does not list for the person", () => {
    expect(authorisedWorkspaces(P.stranger)).toEqual([]);
    const kiranNoAdminPage = { ...P.kiran, workspaces: ["doctor"] as Ws[] };
    expect(authorisedWorkspaces(kiranNoAdminPage)).toEqual(["doctor"]);
    expect(showSwitch(kiranNoAdminPage)).toBe(false);
  });

  it("ignores roles that open no workspace", () => {
    expect(workspaceOfMembership(m("clinic", "someone_new"))).toBeNull();
    expect(workspaceOfMembership(m("clinic", "auditor"))).toBe("clinic_admin");
    expect(workspaceOfMembership(m("platform", "auditor"))).toBe("platform_admin");
  });

  it("renders no switch control at all for single-workspace people", () => {
    for (const p of [P.asha, P.farah, P.clinicadmin, P.padmin1]) {
      expect(renderToStaticMarkup(createElement(WorkspaceSwitcher, { me: p, current: authorisedWorkspaces(p)[0], onSwitch: () => {} }))).toBe("");
    }
    expect(renderToStaticMarkup(createElement(WorkspaceSwitcher, { me: P.kiran, current: "doctor", onSwitch: () => {} }))).toContain(SHELL.switchWorkspace);
  });
});

describe("doctors and clinic admin", () => {
  it("a plain clinic doctor is not a solo owner and sees no clinic admin workspace", () => {
    expect(isSoloPracticeOwner(P.farah)).toBe(false);
    expect(authorisedWorkspaces(P.farah)).not.toContain("clinic_admin");
    expect(roleBadgeText(P.farah, "doctor").info).not.toContain(SHELL.soloOwner);
  });

  it("only a doctor who is also admin of the same independent practice counts as solo owner", () => {
    expect(isSoloPracticeOwner(P.kiran)).toBe(true);
    expect(isSoloPracticeOwner(P.kiran, T.solo[0])).toBe(true);
    expect(isSoloPracticeOwner(P.kiran, T.clinic[0])).toBe(false);
    // a doctor at a clinic who is ALSO admin of that clinic is not a solo owner (it is a clinic)
    expect(isSoloPracticeOwner(me("x", [m("clinic", "doctor"), m("clinic", "tenant_admin")], ["doctor", "admin"]))).toBe(false);
    // doctor in one practice, admin in another: not the same practice
    expect(isSoloPracticeOwner(me("y", [m("solo", "doctor"), m("clinic", "tenant_admin")], ["doctor", "admin"]))).toBe(false);
  });

  it("the solo owner's badge says plainly why they also manage the practice", () => {
    expect(roleBadgeText(P.kiran, "clinic_admin").info).toContain("You run this practice, so you also manage its settings.");
    expect(roleBadgeText(P.clinicadmin, "clinic_admin").info).toBe(WS_PURPOSE.clinic_admin);
  });

  it("clinic picker appears only for two or more clinics in the same workspace", () => {
    expect(placesFor(P.farah, "doctor").map((p) => p.name)).toEqual(["Synthetic City Clinic", "Synthetic Group Clinic"]);
    expect(showClinicPicker(P.farah, "doctor")).toBe(true);
    expect(showClinicPicker(P.kiran, "doctor")).toBe(false);
    expect(showClinicPicker(P.meena, "patient")).toBe(false);
  });
});

describe("navigation", () => {
  it("doctor workspace has the eight owner sections plus Today, with no Home / My patients duplicate", () => {
    expect(NAV.doctor.map((n) => n.label)).toEqual(["Today", "Appointments", "Patients", "Consultations", "AI Medical Scribe", "Clinical notes", "Prescriptions", "Follow-ups", "Documents"]);
    const labels = NAV.doctor.map((n) => n.label.toLowerCase());
    expect(labels).not.toContain("home");
    expect(labels).not.toContain("my patients");
  });

  it("every tab has a known icon, a unique id and label, and a one-line purpose ending in a full stop", () => {
    for (const ws of SHELL_WORKSPACES) {
      const items = NAV[ws];
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThanOrEqual(MAX_TABS);
      expect(new Set(items.map((n) => n.id)).size).toBe(items.length);
      expect(new Set(items.map((n) => n.label)).size).toBe(items.length);
      for (const n of items) {
        expect(SHELL_ICON_NAMES).toContain(n.icon);
        expect(n.purpose.length).toBeGreaterThan(10);
        expect(n.purpose.length).toBeLessThanOrEqual(110);
        expect(n.purpose.endsWith(".")).toBe(true);
        expect((n.short ?? n.label).length).toBeLessThanOrEqual(13);
      }
    }
  });

  it("clinic tabs follow the person's clinic role", () => {
    expect(navFor("clinic_admin", ["tenant_admin"]).map((n) => n.id)).toEqual(["today", "schedules", "doctors", "staff", "details", "payments", "reports", "activity"]);
    expect(navFor("clinic_admin", ["front_desk"]).map((n) => n.id)).toEqual(["today", "schedules", "doctors", "details"]);
    expect(navFor("clinic_admin", ["billing_admin"]).map((n) => n.id)).toEqual(["today", "doctors", "payments", "reports"]);
    expect(navFor("clinic_admin", ["auditor"]).map((n) => n.id)).toEqual(["doctors", "activity"]);
    expect(navFor("platform_admin", ["auditor"]).map((n) => n.id)).toEqual(["overview", "activity"]);
    expect(navFor("platform_admin", ["platform_admin"])).toHaveLength(7);
  });

  it("no clinic or platform tab is called feature flags, break-glass or audit log any more", () => {
    const all = SHELL_WORKSPACES.flatMap((w) => NAV[w].map((n) => `${n.label} ${n.purpose}`)).join(" ");
    expect(all).not.toMatch(/feature flag|break-glass|audit log/i);
    const labels = SHELL_WORKSPACES.flatMap((w) => NAV[w].map((n) => n.label));
    expect(labels).not.toContain("Members");
  });

  it("phone bottom bar fits five slots: up to five tabs, otherwise four plus More", () => {
    expect(mobileSplit([1, 2, 3])).toEqual({ bar: [1, 2, 3], more: [] });
    expect(mobileSplit([1, 2, 3, 4, 5])).toEqual({ bar: [1, 2, 3, 4, 5], more: [] });
    expect(mobileSplit([1, 2, 3, 4, 5, 6])).toEqual({ bar: [1, 2, 3, 4], more: [5, 6] });
    expect(mobileSplit(NAV.doctor).bar.map((n) => n.id)).toEqual(["today", "appointments", "patients", "consultations"]);
    expect(MOBILE_SLOTS).toBe(4);
  });
});

describe("copy rules", () => {
  const strings = (): string[] => [
    BRAND.name,
    BRAND.tagline,
    AI_WRITTEN_NOTE,
    ...Object.values(WS_NAME),
    ...Object.values(WS_PURPOSE),
    ...Object.values(SHELL),
    ...Object.values(SOLO_ONBOARDING),
    ...Object.values(EMPTY),
    ...Object.values(TIP),
    ...SHELL_WORKSPACES.flatMap((w) => NAV[w].flatMap((n) => [n.label, n.short ?? "", n.purpose])),
  ];

  it("has no technical words, ids, em dashes or compliance claims", () => {
    const bad = strings().map((s) => [s, copyProblems(s)] as const).filter(([, p]) => p.length);
    expect(bad).toEqual([]);
  });

  it("the checker itself catches each banned kind", () => {
    for (const s of ["Pick a tenant", "Scopes", "RLS on", "Break-glass", "Email adapter: mock", "Download CSV", "HIPAA compliant", "a \u2014 b", "id 10000000-0000-0000-0000-000000000001", "Feature flags"]) {
      expect(copyProblems(s).length, s).toBeGreaterThan(0);
    }
    expect(copyProblems("You run this practice, so you also manage its settings.")).toEqual([]);
  });

  it("keeps the brand and every workspace has an empty state per tab", () => {
    expect(BRAND).toEqual({ name: "MedBridge", tagline: "Powered by RSPRS AI" });
    for (const w of SHELL_WORKSPACES) for (const n of NAV[w]) expect(EMPTY[`${w}.${n.id}`], `${w}.${n.id}`).toBeTruthy();
  });
});

describe("rendered shell", () => {
  it("draws the brand once, the role badge and no image tags", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceShell, { me: P.farah, ws: "doctor", where: "Synthetic City Clinic", items: navFor("doctor", ["doctor"]), tab: "today", onTab: () => {}, onSwitch: () => {}, children: "content" }));
    expect(html.split(">MedBridge<").length - 1).toBe(1);
    expect(html).toContain("Powered by RSPRS AI");
    expect(html).toContain('data-testid="role-badge"');
    expect(html).toContain(">Doctor<");
    expect(html).not.toContain("<img");
    expect(html).not.toContain(SHELL.switchWorkspace);
    expect(html).toContain("Your day at a glance and what needs you next.");
  });

  it("role badge, empty state and can-see line render plain text", () => {
    expect(renderToStaticMarkup(createElement(RoleBadge, { me: P.kiran, ws: "clinic_admin", where: "Synthetic Solo Practice" }))).toContain("Clinic admin");
    const e = renderToStaticMarkup(createElement(EmptyState, { icon: "calendar", text: EMPTY["doctor.today"] }));
    expect(e).toContain("No appointments today.");
    const c = renderToStaticMarkup(createElement(CanSee, { items: ["Reports", "Visits"], notShared: ["Medicines"] }));
    expect(c).toContain("You can see:");
    expect(c).toContain("Not shared: Medicines");
  });
});
