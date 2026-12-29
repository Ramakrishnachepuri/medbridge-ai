// M7 navigation per workspace (M7-IA-SPEC.md sections 2 to 6, owner approval 14 Dec): plain tab names,
// an icon, a one-line purpose and an empty state for every tab, in English, Telugu and Hindi
// (i18n.ts). Tab ids are the page code's ids and the test ids (ws-nav-<id>); where a tab kept its job
// but got a plainer name, it kept its id (for example "audit" is now called Activity log).
// Clinic and platform tabs are filtered by role, mirroring role_permissions; the server still refuses
// anything a role may not do, so this list only decides what is offered.
import { GROUP_TEXT, type Lang, pick, TAB_TEXT } from "./i18n";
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
    // M10 Phase 2b: the Profile page itself (account, people, settings rows); Family and sharing and Privacy open from its rows
    { id: "account", icon: "idCard" },
  ],
  family: [
    { id: "people", icon: "users" },
    { id: "visits", icon: "calendar" },
    { id: "updates", icon: "bell" },
    { id: "profile", icon: "idCard" },
  ],
  clinic_admin: [
    { id: "home", icon: "home" },
    { id: "appointments", icon: "calendar" },
    { id: "schedules", icon: "clock", roles: [ADMIN, DESK, ASSIST] },
    { id: "doctors", icon: "stethoscope" },
    { id: "members", icon: "users", roles: [ADMIN] },
    { id: "clinics", icon: "clinic", roles: [ADMIN, DESK, ASSIST, BILL] },
    { id: "billing", icon: "wallet", roles: [ADMIN, BILL] },
    { id: "analytics", icon: "chart", roles: [ADMIN, BILL] },
    { id: "audit", icon: "list", roles: [ADMIN, AUDIT] },
  ],
  platform_admin: [
    { id: "home", icon: "dashboard" },
    // P4.1 (owner decision 6, recommended option): Accounts and Applications are their own items
    { id: "accounts", icon: "idCard", roles: [PADMIN] },
    { id: "applications", icon: "note", roles: [PADMIN] },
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

/** The phone bar shows a short word ("Rx", "Visits"); its accessible name starts with that word and keeps the
 * full name ("Rx, Prescriptions"), so a voice-control user can say what they see (WCAG 2.5.3, axe
 * label-content-name-mismatch, CI #211 iPhone). The same word as the label stays the label alone. */
export function barName(n: Pick<NavEntry, "label" | "short">): string {
  // whole words, as axe compares them: "आपात" is not a word of "आपातकालीन पहुँच" (CI #211, Hindi)
  const words = (s: string) => s.toLocaleLowerCase().split(/[\s,.;:()/-]+/).filter(Boolean);
  const inLabel = new Set(words(n.label));
  return words(n.short).every((w) => inLabel.has(w)) ? n.label : `${n.short}, ${n.label}`;
}

/** Split tabs for the phone bottom bar: up to MOBILE_SLOTS + 1 fit; beyond that, MOBILE_SLOTS + More. */
export function mobileSplit<T>(items: readonly T[]): { bar: T[]; more: T[] } {
  if (items.length <= MOBILE_SLOTS + 1) return { bar: [...items], more: [] };
  return { bar: items.slice(0, MOBILE_SLOTS), more: items.slice(MOBILE_SLOTS) };
}

// ---------------------------------------------------------------- M10 Phase 2a: two-level navigation
// The redesign (NAVIGATION-MAP.md, owner decision O8): level 1 is the phone bottom bar and the side menu,
// at most five items in every workspace; level 2 is a switch on the page. A group holds existing tabs
// (same ids, same pages, same test ids ws-nav-<tab>), so no page changes when its tab moves into a group.
// The platform and clinic Activity log now lives in Settings (O8), the clinic's doctors and staff in Team,
// and the patient's Family and sharing and Privacy in Profile.
export interface NavGroupDef {
  id: string;
  icon: ShellIconName;
  children: readonly string[];
  /** M10 Phase 2b: false when the group's first page lists its other pages as rows (patient Profile), so no switch is drawn. */
  switch?: false;
}
type Level1Def = string | NavGroupDef;

export const NAV_LEVEL1: Readonly<Record<ShellWs, readonly Level1Def[]>> = Object.freeze({
  patient: ["home", "bookings", "ask", "records", { id: "profile", icon: "idCard", children: ["account", "sharing", "privacy"], switch: false }],
  // M10 Phase 2b (O8, NAVIGATION-MAP.md sections 3 and 4): family People, Visits, Updates, Profile; doctor
  // Today, Schedule (appointments, the visit steps, the scribe), Patients (list and chart, follow-ups,
  // documents), Notes, Prescriptions. Every old tab keeps its id, page and test id inside its group.
  family: ["people", "visits", "updates", "profile"],
  doctor: ["today", { id: "schedule", icon: "calendar", children: ["appointments", "consultations", "scribe"] }, { id: "charts", icon: "users", children: ["patients", "followups", "documents"] }, "notes", "prescriptions"],
  clinic_admin: ["home", "appointments", { id: "team", icon: "users", children: ["doctors", "members"] }, "schedules", { id: "settings", icon: "settings", children: ["clinics", "billing", "analytics", "audit"] }],
  // P4.1: Directory holds Accounts, Applications, Organisations and Doctor checks (each its own page and test id),
  // so the platform admin still has five or fewer level-1 items (O8)
  platform_admin: ["home", { id: "directory", icon: "users", children: ["accounts", "applications", "organisations", "doctors"] }, "breakglass", { id: "settings", icon: "settings", children: ["flags", "members", "audit"] }],
});

/** A level-1 menu item: one tab, or a group of tabs shown with a level-2 switch on the page. */
export interface NavEntry extends NavItem {
  /** The tabs this item opens (a group), in order; absent for a plain tab. */
  children?: NavItem[];
  /** The group's pages open from rows on its first page (no level-2 switch). */
  noSwitch?: boolean;
}

/**
 * Level-1 items for the tabs a person may see (`tabs`, from navFor). A group whose tabs are all hidden
 * by role is left out; a group with one visible tab shows that tab itself. Tabs the map does not name
 * keep their place at the end, so nothing offered today can disappear from the menu.
 */
export function groupNav(ws: ShellWs, tabs: readonly NavItem[], lang: Lang = "en"): NavEntry[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const used = new Set<string>();
  const out: NavEntry[] = [];
  for (const d of NAV_LEVEL1[ws]) {
    if (typeof d === "string") {
      const t = byId.get(d);
      if (t) {
        out.push(t);
        used.add(d);
      }
      continue;
    }
    const kids = d.children.map((c) => byId.get(c)).filter((t): t is NavItem => !!t);
    kids.forEach((k) => used.add(k.id));
    if (kids.length === 1) out.push(kids[0]);
    else if (kids.length > 1) {
      const g = GROUP_TEXT[d.id];
      out.push({ id: d.id, icon: d.icon, label: pick(g.label, lang), short: pick(g.short ?? g.label, lang), purpose: pick(g.purpose, lang), empty: "", children: kids, ...(d.switch === false ? { noSwitch: true } : {}) });
    }
  }
  for (const t of tabs) if (!used.has(t.id)) out.push(t);
  return out;
}

/** The level-1 item a tab belongs to (itself, or its group). */
export function entryOf(entries: readonly NavEntry[], tab: string): NavEntry | undefined {
  return entries.find((e) => e.id === tab && !e.children) ?? entries.find((e) => e.children?.some((c) => c.id === tab));
}
