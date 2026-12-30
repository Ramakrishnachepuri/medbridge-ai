// P3 (consolidated assessment 2026-12-28, section 6 items 1 and 2): what "My roles" lists. Pure functions over
// GET /api/v2/me (active memberships, and the person's own paused roles by name) and GET /api/v2/onboarding (the
// person's own drafts and applications). This only decides what the screen OFFERS; the server checks every request
// and gives a role only through a platform admin's approval or a clinic's invitation.
import type { Me } from "../types";
import type { Mine, OnboardKind } from "../onboarding/api";
import { authorisedWorkspaces, type ShellWs } from "./workspaces";

export type RoleState = "open" | "active" | "paused" | "review" | "approved" | "rejected" | "draft" | "none";

export interface RoleRow {
  /** Stable id for the row and its test id (ws-role-<id>). */
  id: string;
  ws: ShellWs;
  state: RoleState;
  /** For an application row: which application the action opens. */
  kind?: OnboardKind;
  /** Sent date of a pending application (ISO). */
  date?: string;
  /** Paused role: the clinic that paused it (may be empty when its name is not readable). */
  clinic?: string;
  /** An approved doctor still being verified by two platform admins. */
  verifying?: boolean;
}

const PAUSED_WS: Readonly<Record<string, ShellWs>> = Object.freeze({ patient: "patient", family_member: "family", doctor: "doctor", tenant_admin: "clinic_admin" });
const KIND_WS: Readonly<Record<OnboardKind, ShellWs>> = Object.freeze({ doctor: "doctor", clinic: "clinic_admin" });

/** True when this account holds the role an application of this kind would give (doctor, or a clinic's tenant_admin). */
function holds(me: Pick<Me, "memberships">, kind: OnboardKind): boolean {
  return (me.memberships ?? []).some((m) => (kind === "doctor" ? m.role === "doctor" : m.role === "tenant_admin"));
}

/**
 * The rows, in this order: the workspaces this person may open (the one open now first marked "open"), the roles
 * their clinic paused, then one row per application kind (doctor, clinic) this account does not hold yet: its state
 * (draft, under review, approved, not approved) or "none" (Apply). `mine` undefined means the server does not offer
 * applications (or the person may not apply): no application rows.
 */
export function roleRows(me: Pick<Me, "memberships" | "workspaces" | "suspended_roles">, current: ShellWs, mine?: Mine | null): RoleRow[] {
  const rows: RoleRow[] = [];
  const held = authorisedWorkspaces(me);
  const latest = (k: OnboardKind) => (mine?.applications ?? []).filter((a) => a.kind === k).sort((a, b) => (a.submitted_at < b.submitted_at ? 1 : -1))[0];
  const docApp = latest("doctor");
  for (const w of held) {
    const verifying = w === "doctor" && !!docApp && docApp.status === "approved" && (docApp.doctor_status === "applied" || docApp.doctor_status === "under_review");
    rows.push({ id: w, ws: w, state: w === current ? "open" : "active", ...(verifying ? { verifying } : {}) });
  }
  const paused = new Set<ShellWs>();
  for (const s of me.suspended_roles ?? []) {
    const w = Object.prototype.hasOwnProperty.call(PAUSED_WS, s.role) ? PAUSED_WS[s.role] : undefined;
    if (!w || held.includes(w) || paused.has(w)) continue;
    paused.add(w);
    rows.push({ id: `paused-${w}`, ws: w, state: "paused", clinic: s.tenant_name ?? "" });
  }
  if (!mine) return rows;
  for (const k of ["doctor", "clinic"] as const) {
    const w = KIND_WS[k];
    if (holds(me, k) || held.includes(w) || paused.has(w)) continue;
    const a = latest(k);
    if (a?.status === "pending") rows.push({ id: `apply-${k}`, ws: w, kind: k, state: "review", date: a.submitted_at });
    else if (a?.status === "approved") rows.push({ id: `apply-${k}`, ws: w, kind: k, state: "approved" });
    else if (a?.status === "rejected") rows.push({ id: `apply-${k}`, ws: w, kind: k, state: "rejected" });
    else rows.push({ id: `apply-${k}`, ws: w, kind: k, state: mine.drafts?.[k] ? "draft" : "none" });
  }
  return rows;
}
