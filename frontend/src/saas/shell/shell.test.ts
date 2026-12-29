// M7 shell logic, navigation, languages and copy rules. Memberships mirror db/seed/0001_synthetic.sql
// and the review accounts (synthetic people only).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Me, Membership, Ws } from "../types";
import { ADMIN_RAW } from "../admin/i18n";
import { RAW as CLINICAL_RAW } from "../clinical/i18n";
import { PATIENT_RAW } from "../patient/i18n";
import { SIGNIN_RAW } from "../signinText";
import { BRAND, copyProblems } from "./copy";
import { allShellTexts, pick, SHELL_TEXT, SOLO_TEXT, TAB_TEXT, TIP_TEXT, WS_TEXT } from "./i18n";
import { SHELL_ICON_NAMES } from "./iconPaths";
import { allTabs, MAX_TABS, MOBILE_SLOTS, mobileSplit, NAV_DEFS, navFor } from "./navConfig";
import { roleBadgeText } from "./roleBadge";
import { CanSee, EmptyState } from "./parts";
import { RoleBadge, WorkspaceShell, WorkspaceSwitcher } from "./WorkspaceShell";
import { authorisedWorkspaces, isSoloPracticeOwner, placesFor, SHELL_WORKSPACES, showClinicPicker, showSwitch, workspaceOfMembership } from "./workspaces";
import { fmtDay, fmtWhen } from "./format";

const T = {
  platform: ["00000000-0000-0000-0000-000000000001", "platform", "MedBridge platform"],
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
  farahReview: me("Dr Farah", [m("clinic", "doctor")], ["doctor"]),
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
    expect(authorisedWorkspaces(P.farahReview)).toEqual(["doctor"]);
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
    for (const p of [P.asha, P.farah, P.farahReview, P.clinicadmin, P.padmin1]) {
      expect(renderToStaticMarkup(createElement(WorkspaceSwitcher, { me: p, current: authorisedWorkspaces(p)[0], onSwitch: () => {} }))).toBe("");
    }
    expect(renderToStaticMarkup(createElement(WorkspaceSwitcher, { me: P.kiran, current: "doctor", onSwitch: () => {} }))).toContain(pick(SHELL_TEXT.switchWorkspace, "en"));
  });
});

describe("regular doctor (Dr Farah) and solo practice owner (Dr Kiran) stay separate", () => {
  it("a plain clinic doctor is not a solo owner and has no admin workspace, tab or note", () => {
    for (const f of [P.farah, P.farahReview]) {
      expect(isSoloPracticeOwner(f)).toBe(false);
      expect(authorisedWorkspaces(f)).not.toContain("clinic_admin");
      expect(authorisedWorkspaces(f)).not.toContain("platform_admin");
      expect(roleBadgeText(f, "doctor").solo).toBe(false);
      expect(roleBadgeText(f, "doctor").info).not.toContain(pick(SHELL_TEXT.soloOwner, "en"));
      const ids = navFor("doctor", ["doctor"]).map((n) => n.id);
      for (const adminTab of ["members", "schedules", "billing", "clinics", "audit", "flags", "breakglass", "organisations"]) expect(ids).not.toContain(adminTab);
    }
  });

  it("only a doctor who is also admin of the same independent practice counts as solo owner", () => {
    expect(isSoloPracticeOwner(P.kiran)).toBe(true);
    expect(isSoloPracticeOwner(P.kiran, T.solo[0])).toBe(true);
    expect(isSoloPracticeOwner(P.kiran, T.clinic[0])).toBe(false);
    expect(isSoloPracticeOwner(me("x", [m("clinic", "doctor"), m("clinic", "tenant_admin")], ["doctor", "admin"]))).toBe(false);
    expect(isSoloPracticeOwner(me("y", [m("solo", "doctor"), m("clinic", "tenant_admin")], ["doctor", "admin"]))).toBe(false);
  });

  it("the solo owner's badge says plainly why they also manage the practice, in both workspaces", () => {
    expect(roleBadgeText(P.kiran, "clinic_admin").info).toContain("You run this practice, so you also manage its settings.");
    expect(roleBadgeText(P.kiran, "doctor").solo).toBe(true);
    expect(roleBadgeText(P.clinicadmin, "clinic_admin").info).toBe(pick(WS_TEXT.clinic_admin.purpose, "en"));
    expect(roleBadgeText(P.kiran, "clinic_admin", undefined, "te").info).toContain(pick(SHELL_TEXT.soloOwner, "te"));
  });

  it("clinic picker appears only for two or more clinics in the same workspace", () => {
    expect(placesFor(P.farah, "doctor").map((p) => p.name)).toEqual(["Synthetic City Clinic", "Synthetic Group Clinic"]);
    expect(showClinicPicker(P.farah, "doctor")).toBe(true);
    expect(showClinicPicker(P.farahReview, "doctor")).toBe(false);
    expect(showClinicPicker(P.kiran, "doctor")).toBe(false);
    expect(showClinicPicker(P.meena, "patient")).toBe(false);
  });
});

describe("navigation", () => {
  it("doctor workspace: Today plus the owner's eight sections, no Home or My patients duplicate", () => {
    // M10 Phase 2b: the nine pages keep their ids; Consultations is now the Visit (d-visit-1 to 5) and Clinical notes is Notes (d-notes)
    expect(allTabs("doctor").map((n) => n.label)).toEqual(["Today", "Appointments", "Patients", "Visit", "AI Medical Scribe", "Notes", "Prescriptions", "Follow-ups", "Documents"]);
    const labels = allTabs("doctor").map((n) => n.label.toLowerCase());
    expect(labels).not.toContain("home");
    expect(labels).not.toContain("my patients");
    expect(labels).not.toContain("medical reference"); // in the top bar, one click from every doctor screen
  });

  it("patient workspace has seven tabs (M10 Phase 2b: the Profile page is one, O8); family four (People, Visits, Updates, Profile), with no Home duplicate", () => {
    expect(allTabs("patient").map((n) => n.label)).toEqual(["Home", "Visits", "My health records", "Ask MedBridge", "Family and sharing", "Privacy", "Profile"]);
    expect(allTabs("family").map((n) => n.label)).toEqual(["People", "Visits", "Updates", "Profile"]);
  });

  it("every tab has a known icon, a unique id and label, a one-line purpose and an empty state, in all three languages", () => {
    for (const ws of SHELL_WORKSPACES)
      for (const lang of ["en", "te", "hi"] as const) {
        const items = allTabs(ws, lang);
        expect(items.length).toBeGreaterThan(0);
        expect(items.length).toBeLessThanOrEqual(MAX_TABS);
        expect(new Set(items.map((n) => n.id)).size).toBe(items.length);
        expect(new Set(items.map((n) => n.label)).size).toBe(items.length);
        for (const n of items) {
          expect(SHELL_ICON_NAMES).toContain(n.icon);
          expect(n.purpose.length).toBeGreaterThan(10);
          expect(n.purpose.length).toBeLessThanOrEqual(120);
          expect(/[.।]$/.test(n.purpose), `${ws}.${n.id} ${lang}`).toBe(true);
          expect(n.empty.length).toBeGreaterThan(10);
          // phone bar label: counted in letters as drawn (grapheme clusters), not code units
          expect([...new Intl.Segmenter(lang, { granularity: "grapheme" }).segment(n.short)].length, `${ws}.${n.id} ${lang} short`).toBeLessThanOrEqual(13);
        }
      }
  });

  it("clinic and platform tabs follow the person's role", () => {
    expect(navFor("clinic_admin", ["tenant_admin"]).map((n) => n.id)).toEqual(["home", "appointments", "schedules", "doctors", "members", "clinics", "billing", "analytics", "audit"]);
    expect(navFor("clinic_admin", ["front_desk"]).map((n) => n.id)).toEqual(["home", "appointments", "schedules", "doctors", "clinics"]);
    expect(navFor("clinic_admin", ["billing_admin"]).map((n) => n.id)).toEqual(["home", "appointments", "doctors", "clinics", "billing", "analytics"]);
    expect(navFor("clinic_admin", ["auditor"]).map((n) => n.id)).toEqual(["home", "appointments", "doctors", "audit"]);
    // P4.1 (owner decision 6): Accounts and Applications are their own pages, for platform admins only
    expect(navFor("platform_admin", ["platform_admin"]).map((n) => n.id)).toEqual(["home", "accounts", "applications", "doctors", "organisations", "breakglass", "flags", "members", "audit"]);
    expect(navFor("platform_admin", ["platform_admin"]).map((n) => n.label)).toEqual(["Home", "Accounts", "Applications", "Doctor checks", "Organisations", "Emergency access", "Platform settings", "Platform team", "Activity log"]);
    expect(navFor("platform_admin", ["auditor"]).map((n) => n.id)).toEqual(["home", "doctors", "audit"]);
    expect(navFor("platform_admin", ["platform_support"]).map((n) => n.id)).toEqual(["home", "doctors"]);
    expect(navFor("clinic_admin", ["tenant_admin"]).map((n) => n.label)).toEqual(["Home", "Appointments", "Schedules", "Doctors", "Staff", "Clinic details", "Payments and plan", "Reports", "Activity log"]); // M10 Phase 2b (O9, mockups c-*)
  });

  it("no tab is called feature flags, break-glass, audit log or members any more", () => {
    const all = SHELL_WORKSPACES.flatMap((w) => allTabs(w).map((n) => `${n.label} ${n.purpose}`)).join(" ");
    expect(all).not.toMatch(/feature flag|break-glass|audit log/i);
    expect(SHELL_WORKSPACES.flatMap((w) => allTabs(w).map((n) => n.label))).not.toContain("Members");
  });

  it("phone bottom bar fits five slots: up to five tabs, otherwise four plus More", () => {
    expect(mobileSplit([1, 2, 3])).toEqual({ bar: [1, 2, 3], more: [] });
    expect(mobileSplit([1, 2, 3, 4, 5])).toEqual({ bar: [1, 2, 3, 4, 5], more: [] });
    expect(mobileSplit([1, 2, 3, 4, 5, 6])).toEqual({ bar: [1, 2, 3, 4], more: [5, 6] });
    expect(mobileSplit(allTabs("doctor")).bar.map((n) => n.id)).toEqual(["today", "appointments", "patients", "consultations"]);
    expect(MOBILE_SLOTS).toBe(4);
  });

  it("the tab ids are the page code's ids (one definition, one text entry each)", () => {
    for (const ws of SHELL_WORKSPACES) expect(Object.keys(TAB_TEXT[ws]).sort()).toEqual(NAV_DEFS[ws].map((d) => d.id).sort());
  });
});

describe("English, Telugu and Hindi", () => {
  it("every shell string has all three languages, none empty and none left in English", () => {
    const texts = allShellTexts();
    expect(texts.length).toBeGreaterThan(150);
    for (const { key, t } of texts) {
      expect(t.length, key).toBe(3);
      for (const x of t) expect(x.trim().length, key).toBeGreaterThan(0);
      expect(t[1], `${key} te`).not.toBe(t[0]);
      expect(t[2], `${key} hi`).not.toBe(t[0]);
      expect(/[\u0C00-\u0C7F]/.test(t[1]), `${key} has Telugu script`).toBe(true);
      expect(/[\u0900-\u097F]/.test(t[2]), `${key} has Devanagari script`).toBe(true);
    }
  });

  it("the AI-written note is there for Telugu and Hindi and says English is the reference", () => {
    expect(SHELL_TEXT.aiNote[0]).toBe("");
    for (const i of [1, 2]) {
      expect(SHELL_TEXT.aiNote[i]).toContain("AI-written");
      expect(SHELL_TEXT.aiNote[i]).toContain("English is the reference");
    }
  });

  it("the admin, patient, clinical and sign-in tables have the same three languages for every key", () => {
    for (const [name, raw] of [["admin", ADMIN_RAW], ["patient", PATIENT_RAW], ["clinical", CLINICAL_RAW], ["signin", SIGNIN_RAW]] as const) {
      for (const [k, v] of Object.entries(raw as Record<string, readonly string[]>)) {
        expect(v.length, `${name}.${k}`).toBe(3);
        if (k === "langNote" || k === "aiNote") continue; // English shows no note
        for (const x of v) expect(x.trim().length, `${name}.${k}`).toBeGreaterThan(0);
        expect(v[1], `${name}.${k} te`).not.toBe(v[0]);
        expect(v[2], `${name}.${k} hi`).not.toBe(v[0]);
      }
    }
  });
});

describe("copy rules", () => {
  const strings = (): string[] => [
    ...allShellTexts().flatMap((x) => [...x.t]),
    ...SHELL_TEXT.aiNote,
    ...Object.values(TIP_TEXT).flat(),
    ...Object.values(SOLO_TEXT).flat(),
    ...Object.values(ADMIN_RAW).flat(),
    ...Object.values(PATIENT_RAW).flat(),
    ...Object.values(CLINICAL_RAW).flat(),
    ...Object.values(SIGNIN_RAW).flat(),
  ];

  it("has no technical words, ids, codes, em dashes or compliance claims in any language", () => {
    const bad = strings().map((s) => [s, copyProblems(s)] as const).filter(([, p]) => p.length);
    expect(bad).toEqual([]);
  });

  it("the checker itself catches each banned kind", () => {
    for (const s of ["Pick a tenant", "Scopes", "RLS on", "Break-glass", "Email adapter: mock", "Download CSV", "HIPAA compliant", "a \u2014 b", "id 10000000-0000-0000-0000-000000000001", "Feature flags", "glucose_mg_dl 142", "scribe.enabled", "2026-12-14: Follow-up", "8:00:00 am", "signature hash", "first consultation (TPG)", "PGlite"]) {
      expect(copyProblems(s).length, s).toBeGreaterThan(0);
    }
    expect(copyProblems("You run this practice, so you also manage its settings.")).toEqual([]);
    expect(copyProblems("Mon 14 Dec, 1:30 pm")).toEqual([]);
  });

  it("keeps the brand", () => {
    expect(BRAND).toEqual({ name: "MedBridge" }); // BRAND-01 (owner 2026-12-16): no tagline
  });
});

describe("one date and time style", () => {
  it("shows India time without seconds or ISO dates", () => {
    const now = new Date("2026-12-14T03:00:00Z");
    expect(fmtWhen("2026-12-14T08:00:00Z", now)).toBe("Mon 14 Dec, 1:30 pm");
    expect(fmtDay("2026-12-15", now)).toBe("Tue 15 Dec");
    expect(fmtDay("2027-01-04", now)).toBe("Mon 4 Jan 2027");
    expect(copyProblems(fmtWhen("2026-12-14T08:00:00Z", now))).toEqual([]);
  });
});

describe("rendered shell", () => {
  const shell = (p: Me, ws: Parameters<typeof navFor>[0], roles: string[], lang: "en" | "te" | "hi" = "en", tenantId?: string) =>
    renderToStaticMarkup(createElement(WorkspaceShell, { me: p, ws, page: ws === "clinic_admin" || ws === "platform_admin" ? "admin" : ws, lang, onLang: () => {}, langIds: { bar: "b", select: "s", note: "n" }, tenantId, places: placesFor(p, ws), onTenant: () => {}, items: navFor(ws, roles, lang), tab: navFor(ws, roles)[0].id, onTab: () => {}, onSwitch: () => {}, children: "content" }));

  it("draws the brand once, the role badge and no image tags", () => {
    const html = shell(P.farah, "doctor", ["doctor"], "en", T.clinic[0]);
    expect(html.split('data-testid="ws-brand">MedBridge').length - 1).toBe(1); // the header says MedBridge in every build (M12 follow-up 2026-12-22, WORKSPACE_BRAND); page titles say MedBridge alone (brand.test.ts)
    expect((html.match(/>MedBridge( AI)?</g) ?? []).length).toBe(1);
    expect(html).toContain('data-testid="ws-brand">MedBridge</span>'); // never "MedBridge AI" in the SaaS workspace, in any build
    expect(html).not.toMatch(/Powered by|RSPRS/); // BRAND-01: MedBridge alone in the header
    expect(html).toContain('data-testid="role-badge"');
    expect(html).toContain('data-testid="ws-chip">Doctor<');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Switch workspace");
    expect(html).not.toContain("role-solo-note");
    expect(html).toContain('data-testid="ws-tenant"'); // Dr Farah works at two clinics
    expect(html).toContain("Your day at a glance and what needs you next.");
  });

  it("Dr Kiran sees Switch workspace and the plain solo-owner sentence; Telugu has no AI note in the menu and header (O10)", () => {
    const html = shell(P.kiran, "doctor", ["doctor"], "en", T.solo[0]);
    expect(html).toContain("Switch workspace");
    expect(html).toContain('data-testid="role-solo-note"');
    expect(html).toContain("You run this practice, so you also manage its settings.");
    const te = shell(P.kiran, "clinic_admin", ["tenant_admin"], "te", T.solo[0]);
    expect(te).not.toContain(pick(SHELL_TEXT.aiNote, "te")); // M10 O10: no AI-written notice in ordinary navigation
    expect(te).toContain(pick(WS_TEXT.clinic_admin.name, "te"));
  });

  it("role badge, empty state and can-see line render plain text", () => {
    expect(renderToStaticMarkup(createElement(RoleBadge, { me: P.kiran, ws: "clinic_admin" }))).toContain("Clinic admin");
    const e = renderToStaticMarkup(createElement(EmptyState, { icon: "calendar", text: pick(TAB_TEXT.doctor.appointments.empty, "en") }));
    expect(e).toContain("No visits booked yet.");
    const c = renderToStaticMarkup(createElement(CanSee, { items: ["Reports", "Visits"], notShared: ["Medicines"] }));
    expect(c).toContain("You can see:");
    expect(c).toContain("Not shared: Medicines");
  });
});
