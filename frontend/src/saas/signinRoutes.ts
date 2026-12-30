// Where the common review sign-in page (build:review, the site root) sends a signed-in user.
// The destinations are a fixed allowlist in code. Nothing here reads the URL (no ?next=, no
// returnTo, no hash), so a crafted link can never choose where a user lands (no open redirect).
// The roles come from the server (GET /api/v2/me); the server still checks every request, so this
// mapping only picks a page and is never the access control.
import type { Me, Ws } from "./types";

export type DestId = "patient" | "family" | "doctor" | "clinic_admin" | "platform_admin";
export type AdminSection = "clinic" | "platform";

export interface Dest {
  id: DestId;
  ws: Ws;
  /** Same-origin path of a workspace page. Always one of ALLOWED_PATHS. */
  path: "/patient.html" | "/family.html" | "/doctor.html" | "/admin.html";
  section?: AdminSection;
}

/** The only places the sign-in page ever sends anyone, in the order a role chooser lists them. */
export const DESTINATIONS: readonly Dest[] = Object.freeze([
  { id: "patient", ws: "patient", path: "/patient.html" },
  { id: "family", ws: "family", path: "/family.html" },
  { id: "doctor", ws: "doctor", path: "/doctor.html" },
  { id: "clinic_admin", ws: "admin", path: "/admin.html", section: "clinic" },
  { id: "platform_admin", ws: "admin", path: "/admin.html", section: "platform" },
] as const);

export const ALLOWED_PATHS: readonly string[] = Object.freeze(["/patient.html", "/family.html", "/doctor.html", "/admin.html"]);

/** Server role code -> destination. Roles not listed here open no page from the sign-in screen. */
export const ROLE_DEST: Readonly<Record<string, DestId>> = Object.freeze({
  patient: "patient",
  family_member: "family",
  doctor: "doctor",
  tenant_admin: "clinic_admin",
  platform_admin: "platform_admin",
});

/**
 * The destinations this user may open: one per distinct role the server says they hold, kept only
 * when the server also lists the matching workspace, in the fixed DESTINATIONS order.
 */
export function destinationsFor(me: Pick<Me, "memberships" | "workspaces">): Dest[] {
  const ids = new Set<DestId>();
  for (const m of me.memberships ?? []) {
    const id = Object.prototype.hasOwnProperty.call(ROLE_DEST, m.role) ? ROLE_DEST[m.role] : undefined;
    if (id) ids.add(id);
  }
  return DESTINATIONS.filter((d) => ids.has(d.id) && (me.workspaces ?? []).includes(d.ws));
}

/** The same-origin href for a destination: an allowlisted path plus, for admin, a fixed section. */
export function hrefFor(d: Dest): string {
  const known = DESTINATIONS.find((x) => x.id === d.id);
  if (!known) throw new Error("unknown destination");
  return known.section ? `${known.path}#${known.section}` : known.path;
}

/**
 * After accepting a clinic's invitation on a workspace page (NoAccess > Invitations for you): the page of the
 * role just accepted when it is another workspace (a doctor invited as staff lands on admin.html, and opens
 * doctor.html), or undefined to stay on this page and reload it. Always an allowlisted same-origin href.
 */
export function pageAfterAccept(role: string, current: Ws): string | undefined {
  const id = Object.prototype.hasOwnProperty.call(ROLE_DEST, role) ? ROLE_DEST[role] : undefined;
  const d = id ? DESTINATIONS.find((x) => x.id === id) : undefined;
  return d && d.ws !== current ? hrefFor(d) : undefined;
}

/**
 * M10 final: after Continue with Google came back to the one fixed workspace page (SAAS_GOOGLE_SIGNIN_REDIRECT_URI,
 * /patient.html on production): undefined to stay when this page is one of the person's workspaces (or they have
 * none yet: the page shows "no access" and the invitations), else the first of their own pages in the fixed
 * DESTINATIONS order. Nothing comes from the URL; always an allowlisted same-origin href.
 */
export function pageAfterGoogle(me: Pick<Me, "memberships" | "workspaces">, current: Ws): string | undefined {
  const dests = destinationsFor(me);
  if (!dests.length || dests.some((d) => d.ws === current)) return undefined;
  return hrefFor(dests[0]);
}

/**
 * GAPS (a), P3-5: the workspace page an application journey (Work with Us or Partner with Us, "doctor" or "clinic")
 * opens on after sign-in, so the application opens by itself as after the email sign-in, also for a person with two
 * or more workspaces (no role chooser first) and after Google's redirect. `current` (the page Google returned to) when
 * it is one of the person's pages without an admin section, or they have no page yet (its no-access screen opens the
 * application); else their first page without an admin section; else the patient page. Always an allowlisted
 * same-origin path; the caller adds the fixed fragment (shell/applyIntent.ts). Nothing comes from the URL.
 */
export function pageForApply(me: Pick<Me, "memberships" | "workspaces">, current?: Ws): "/patient.html" | "/family.html" | "/doctor.html" | "/admin.html" {
  const plain = destinationsFor(me).filter((d) => !d.section);
  const here = DESTINATIONS.find((d) => d.ws === current && !d.section);
  if (here && (destinationsFor(me).length === 0 || plain.some((d) => d.ws === current))) return here.path;
  return plain[0]?.path ?? "/patient.html";
}

/** The admin section a page hash asks for, only when it is one of the two fixed values. */
export function adminSectionFrom(hash: string): AdminSection | undefined {
  return hash === "#clinic" ? "clinic" : hash === "#platform" ? "platform" : undefined;
}

/** The admin-page tenant a section should open first: the one where the user holds that role. */
export function tenantForSection<T extends { id: string; roles: string[] }>(tenants: T[], section: AdminSection | undefined): string {
  const role = section === "platform" ? "platform_admin" : section === "clinic" ? "tenant_admin" : undefined;
  return (role ? tenants.find((t) => t.roles.includes(role))?.id : undefined) ?? tenants[0]?.id ?? "";
}

/** Workspace names for page titles (M7: "Admin and Clinic" is retired). */
export const DEST_TITLE: Readonly<Record<DestId, string>> = Object.freeze({ patient: "Patient", family: "Family member", doctor: "Doctor", clinic_admin: "Clinic admin", platform_admin: "Platform admin" });
