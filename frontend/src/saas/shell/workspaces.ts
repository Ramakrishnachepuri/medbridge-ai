// M7 workspace shell: which workspaces a person may open, and what the role badge says.
// Pure functions over GET /api/v2/me. This only decides what the screen OFFERS; the server still
// checks every request (RLS, role_permissions, step-up), so nothing here is access control.
import type { Me, Membership, Ws } from "../types";

/** The five workspaces as people see them (the admin page serves two of them). */
export type ShellWs = "patient" | "family" | "doctor" | "clinic_admin" | "platform_admin";
export const SHELL_WORKSPACES: readonly ShellWs[] = Object.freeze(["patient", "family", "doctor", "clinic_admin", "platform_admin"]);

/** Page (WorkspaceApp `ws`) each shell workspace lives on. */
export const PAGE_OF: Readonly<Record<ShellWs, Ws>> = Object.freeze({ patient: "patient", family: "family", doctor: "doctor", clinic_admin: "admin", platform_admin: "admin" });

/** Clinic staff roles that open the Clinic admin workspace (same set as WS_ROLES.admin minus platform roles). */
export const CLINIC_ROLES: readonly string[] = Object.freeze(["tenant_admin", "front_desk", "doctor_assistant", "billing_admin"]);
export const PLATFORM_ROLES: readonly string[] = Object.freeze(["platform_admin", "platform_support"]);

const isPlatformTenant = (m: Membership) => m.tenant_kind === "platform";

/** The shell workspace one membership opens, or null when it opens none. */
export function workspaceOfMembership(m: Membership): ShellWs | null {
  if (m.role === "patient") return "patient";
  if (m.role === "family_member") return "family";
  if (m.role === "doctor") return "doctor";
  if (CLINIC_ROLES.includes(m.role)) return "clinic_admin";
  if (PLATFORM_ROLES.includes(m.role)) return "platform_admin";
  if (m.role === "auditor") return isPlatformTenant(m) ? "platform_admin" : "clinic_admin";
  return null;
}

/**
 * Workspaces this person is authorised for: one per distinct workspace their memberships open, kept
 * only when the server also lists the page that serves it, in the fixed SHELL_WORKSPACES order.
 */
export function authorisedWorkspaces(me: Pick<Me, "memberships" | "workspaces">): ShellWs[] {
  const got = new Set<ShellWs>();
  for (const m of me.memberships ?? []) {
    const w = workspaceOfMembership(m);
    if (w && (me.workspaces ?? []).includes(PAGE_OF[w])) got.add(w);
  }
  return SHELL_WORKSPACES.filter((w) => got.has(w));
}

/** Switch workspace is shown only to people with two or more authorised workspaces. */
export function showSwitch(me: Pick<Me, "memberships" | "workspaces">): boolean {
  return authorisedWorkspaces(me).length >= 2;
}

/**
 * A solo practice owner: doctor AND clinic admin in the same independent-doctor practice. This is the
 * only case where one person is both, and it is set up on purpose (seed d1 / onboarding answer "yes").
 */
export function isSoloPracticeOwner(me: Pick<Me, "memberships">, tenantId?: string): boolean {
  const byTenant = new Map<string, Set<string>>();
  for (const m of me.memberships ?? []) {
    if (m.tenant_kind !== "independent_doctor") continue;
    if (tenantId && m.tenant_id !== tenantId) continue;
    const s = byTenant.get(m.tenant_id) ?? new Set<string>();
    s.add(m.role);
    byTenant.set(m.tenant_id, s);
  }
  return [...byTenant.values()].some((s) => s.has("doctor") && s.has("tenant_admin"));
}

/** Organisations (by id and name) where this person holds a role that opens the given workspace. */
export function placesFor(me: Pick<Me, "memberships">, ws: ShellWs): { id: string; name: string; roles: string[] }[] {
  const seen = new Map<string, { id: string; name: string; roles: string[] }>();
  for (const m of me.memberships ?? []) {
    if (workspaceOfMembership(m) !== ws) continue;
    const e = seen.get(m.tenant_id) ?? { id: m.tenant_id, name: m.tenant_name, roles: [] };
    if (!e.roles.includes(m.role)) e.roles.push(m.role);
    seen.set(m.tenant_id, e);
  }
  return [...seen.values()];
}

/** Clinic picker only when the same workspace exists in two or more organisations (never for patients/family). */
export function showClinicPicker(me: Pick<Me, "memberships">, ws: ShellWs): boolean {
  return (ws === "doctor" || ws === "clinic_admin") && placesFor(me, ws).length >= 2;
}
