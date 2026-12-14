// M7 navigation per workspace (M7-IA-SPEC.md sections 2 to 6, owner approval 14 Dec): plain tab names,
// an icon, a one-line purpose and an empty state for every tab, in English, Telugu and Hindi
// (i18n.ts). Tab ids are the page code's ids and the test ids (ws-nav-<id>); where a tab kept its job
// but got a plainer name, it kept its id (for example "audit" is now called Activity log).
// Clinic and platform tabs are filtered by role, mirroring role_permissions; the server still refuses
// anything a role may not do, so this list only decides what is offered.
import { type Lang, pick, TAB_TEXT } from "./i18n";
import type { ShellIconName } from "./iconPaths";
import type { ShellWs } from "./workspaces";

export interface NavItem {
  id: string;
  icon: ShellIconName;
  label: string;
  /** Short label for the phone bottom bar; the same word as `label` or a plain shortening of it. */
  short: string;
  purpose: string;
  empty: string;
}
interface NavDef {
  id: string;
  icon: ShellIconName;
  /** Roles that see this tab. Omitted means every role of the workspace. */
  roles?: readonly string[];
}

const ADMIN = "tenant_admin", DESK = "front_desk", ASSIST = "doctor_assistant", BILL = "billing_admin", AUDIT = "auditor";
const PADMIN = "platform_admin", SUPPORT = "platform_support";

export const NAV_DEFS: Readonly<Record<ShellWs, readonly NavDef[]>> = Object.freeze({
  doctor: [
    { id: "today", icon: "dashboard" },
    { id: "appointments", icon: "calendar" },
    { id: "patients", icon: "users" },
    { id: "consultations", icon: "stethoscope" },
    { id: "scribe", icon: "mic" },
    { id: "notes", icon: "note" },
    { id: "prescriptions", icon: "pill" },
    { id: "followups", icon: "timeline" },
    { id: "documents", icon: "folder" },
  ],
  patient: [
    { id: "home", icon: "home" },
    { id: "bookings", icon: "calendar" },
    { id: "records", icon: "folder" },
    { id: "ask", icon: "chat" },
    { id: "sharing", icon: "users" },
    { id: "privacy", icon: "shield" },
  ],
  family: [
    { id: "people", icon: "users" },
    { id: "visits", icon: "calendar" },
    { id: "updates", icon: "bell" },
  ],
  clinic_admin: [
    { id: "appointments", icon: "dashboard" },
    { id: "schedules", icon: "calendar", roles: [ADMIN, DESK, ASSIST] },
    { id: "doctors", icon: "stethoscope" },
    { id: "members", icon: "users", roles: [ADMIN] },
    { id: "clinics", icon: "clinic", roles: [ADMIN, DESK, ASSIST, BILL] },
    { id: "billing", icon: "wallet", roles: [ADMIN, BILL] },
    { id: "analytics", icon: "chart", roles: [ADMIN, BILL] },
    { id: "audit", icon: "list", roles: [ADMIN, AUDIT] },
  ],
  platform_admin: [
    { id: "home", icon: "dashboard" },
    { id: "doctors", icon: "shield" },
    { id: "organisations", icon: "building", roles: [PADMIN] },
    { id: "breakglass", icon: "alert", roles: [PADMIN] },
    { id: "flags", icon: "settings", roles: [PADMIN] },
    { id: "members", icon: "users", roles: [PADMIN] },
    { id: "audit", icon: "list", roles: [PADMIN, AUDIT] },
  ],
});
// platform_support keeps the workspace (Overview and Doctor verification), as before M7.
void SUPPORT;

/** Maximum tabs any one person sees in a workspace (owner: no unnecessary tabs). */
export const MAX_TABS = 9;
/** Bottom bar on phones: this many tabs, then "More" when there are more than MOBILE_SLOTS + 1. */
export const MOBILE_SLOTS = 4;

function item(ws: ShellWs, d: NavDef, lang: Lang): NavItem {
  const t = TAB_TEXT[ws][d.id];
  return { id: d.id, icon: d.icon, label: pick(t.label, lang), short: pick(t.short ?? t.label, lang), purpose: pick(t.purpose, lang), empty: pick(t.empty, lang) };
}

/** Every tab of a workspace (whatever the roles), in the given language. */
export function allTabs(ws: ShellWs, lang: Lang = "en"): NavItem[] {
  return NAV_DEFS[ws].map((d) => item(ws, d, lang));
}

/** The tabs a person sees in a workspace, given their roles in the chosen organisation. */
export function navFor(ws: ShellWs, roles: readonly string[], lang: Lang = "en"): NavItem[] {
  return NAV_DEFS[ws].filter((d) => !d.roles || d.roles.some((r) => roles.includes(r))).map((d) => item(ws, d, lang));
}

/** One tab's text (label, purpose, empty state) in the given language. */
export function tabText(ws: ShellWs, id: string, lang: Lang = "en"): NavItem | null {
  const d = NAV_DEFS[ws].find((x) => x.id === id);
  return d ? item(ws, d, lang) : null;
}

/** Split tabs for the phone bottom bar: up to MOBILE_SLOTS + 1 fit; beyond that, MOBILE_SLOTS + More. */
export function mobileSplit<T>(items: readonly T[]): { bar: T[]; more: T[] } {
  if (items.length <= MOBILE_SLOTS + 1) return { bar: [...items], more: [] };
  return { bar: items.slice(0, MOBILE_SLOTS), more: items.slice(MOBILE_SLOTS) };
}
