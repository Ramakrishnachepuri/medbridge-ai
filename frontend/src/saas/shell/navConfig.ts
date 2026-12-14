// M7 navigation per workspace (M7-IA-SPEC.md sections 2 to 6): plain tab names, an icon and a one-line
// purpose for every tab. Clinic tabs are filtered by the person's clinic role, mirroring the server's
// role_permissions (admin/nav.ts adminTabs); the server still refuses anything a role may not do.
import type { ShellIconName } from "./iconPaths";
import type { ShellWs } from "./workspaces";

export interface NavItem {
  id: string;
  icon: ShellIconName;
  label: string;
  /** Short label for the mobile bottom bar; same word as `label` or a plain shortening of it. */
  short?: string;
  purpose: string;
  /** Clinic admin only: the clinic roles that see this tab. Omitted means every role of the workspace. */
  roles?: readonly string[];
}

const ADMIN = "tenant_admin", DESK = "front_desk", ASSIST = "doctor_assistant", BILL = "billing_admin", AUDIT = "auditor";

export const NAV: Readonly<Record<ShellWs, readonly NavItem[]>> = Object.freeze({
  doctor: [
    { id: "today", icon: "dashboard", label: "Today", purpose: "Your day at a glance and what needs you next." },
    { id: "appointments", icon: "calendar", label: "Appointments", purpose: "Your visits for today and the coming days. Start a consultation from here." },
    { id: "patients", icon: "users", label: "Patients", purpose: "People who have shared their records with you, and what you can see." },
    { id: "consultations", icon: "stethoscope", label: "Consultations", purpose: "Visits in progress and finished, step by step from listening to follow-up." },
    { id: "scribe", icon: "mic", label: "AI Medical Scribe", short: "Scribe", purpose: "Records the conversation with the patient's permission and writes a draft note for you to check." },
    { id: "notes", icon: "note", label: "Clinical notes", short: "Notes", purpose: "Every note you wrote or signed. AI drafts wait here for your review." },
    { id: "prescriptions", icon: "pill", label: "Prescriptions", purpose: "Prescriptions you issued, safety checks, and checking a printed one." },
    { id: "followups", icon: "timeline", label: "Follow-ups", purpose: "Who should come back, and when." },
    { id: "documents", icon: "folder", label: "Documents", purpose: "Reports and files patients have shared with you." },
  ],
  patient: [
    { id: "home", icon: "home", label: "Home", purpose: "Your next visit, today's medicines and quick actions." },
    { id: "visits", icon: "calendar", label: "Visits", purpose: "Book, change or cancel visits with your doctors." },
    { id: "records", icon: "folder", label: "My health records", short: "Records", purpose: "Reports, medicines, prescriptions and your doctors' notes in one place." },
    { id: "ask", icon: "chat", label: "Ask MedBridge", short: "Ask", purpose: "General health questions with trusted sources. Not medical advice." },
    { id: "sharing", icon: "users", label: "Family and sharing", short: "Sharing", purpose: "Choose which family members, caregivers and doctors can see your records." },
    { id: "privacy", icon: "shield", label: "Privacy", purpose: "Who opened your records, your permissions, and download your records." },
  ],
  family: [
    { id: "people", icon: "users", label: "People I care for", short: "People", purpose: "Everyone who shared their records with you. Open a person to help them." },
    { id: "visits", icon: "calendar", label: "Upcoming visits", short: "Visits", purpose: "Visits for the people you care for, in India time and your time." },
    { id: "updates", icon: "bell", label: "Updates", purpose: "New reports, visit changes and messages about the people you care for." },
  ],
  clinic_admin: [
    { id: "today", icon: "dashboard", label: "Today at the clinic", short: "Today", purpose: "Today's queue: check patients in and see what needs attention.", roles: [ADMIN, DESK, ASSIST, BILL] },
    { id: "schedules", icon: "calendar", label: "Schedules", purpose: "Doctors' weekly hours, open times for booking, and days off.", roles: [ADMIN, DESK, ASSIST] },
    { id: "doctors", icon: "stethoscope", label: "Doctors", purpose: "Doctors at your clinic and where their verification stands.", roles: [ADMIN, DESK, ASSIST, BILL, AUDIT] },
    { id: "staff", icon: "users", label: "Staff and invitations", short: "Staff", purpose: "Invite staff, change roles and pause access.", roles: [ADMIN] },
    { id: "details", icon: "clinic", label: "Clinic details", short: "Clinic", purpose: "Address, hours, fees and how patients can visit. Features on your plan.", roles: [ADMIN, DESK] },
    { id: "payments", icon: "wallet", label: "Payments and plan", short: "Payments", purpose: "Your plan, its limits, and payments received.", roles: [ADMIN, BILL] },
    { id: "reports", icon: "chart", label: "Reports", purpose: "Visit and consultation numbers over time. No patient names.", roles: [ADMIN, BILL] },
    { id: "activity", icon: "list", label: "Activity log", short: "Activity", purpose: "Who did what and when. Nobody can change or delete it.", roles: [ADMIN, AUDIT] },
  ],
  platform_admin: [
    { id: "overview", icon: "dashboard", label: "Overview", purpose: "What needs a platform admin today.", roles: ["platform_admin", "platform_support", AUDIT] },
    { id: "verification", icon: "shield", label: "Doctor verification", short: "Doctors", purpose: "Check registrations. Two different admins must agree.", roles: ["platform_admin"] },
    { id: "organisations", icon: "building", label: "Organisations", purpose: "Clinics, groups and solo practices on MedBridge.", roles: ["platform_admin", "platform_support"] },
    { id: "emergency", icon: "alert", label: "Emergency access", short: "Emergency", purpose: "Urgent, time-limited access to one patient's records, approved by a second admin.", roles: ["platform_admin"] },
    { id: "settings", icon: "settings", label: "Platform settings", short: "Settings", purpose: "Features and service connections. Every change asks for your code.", roles: ["platform_admin"] },
    { id: "team", icon: "users", label: "Platform team", short: "Team", purpose: "Platform admins, support and auditors.", roles: ["platform_admin"] },
    { id: "activity", icon: "list", label: "Activity log", short: "Activity", purpose: "Every action on the platform. Nobody can change or delete it.", roles: ["platform_admin", AUDIT] },
  ],
});

/** Maximum tabs any one person sees in a workspace (owner: no unnecessary tabs). */
export const MAX_TABS = 9;
/** Bottom bar on phones: this many tabs, then "More" when there are more than MOBILE_SLOTS + 1. */
export const MOBILE_SLOTS = 4;

/** The tabs a person sees in a workspace, given their roles in the chosen organisation. */
export function navFor(ws: ShellWs, roles: readonly string[]): NavItem[] {
  return NAV[ws].filter((n) => !n.roles || n.roles.some((r) => roles.includes(r)));
}

/** Split tabs for the phone bottom bar: up to MOBILE_SLOTS + 1 fit; beyond that, MOBILE_SLOTS + More. */
export function mobileSplit<T>(items: readonly T[]): { bar: T[]; more: T[] } {
  if (items.length <= MOBILE_SLOTS + 1) return { bar: [...items], more: [] };
  return { bar: items.slice(0, MOBILE_SLOTS), more: items.slice(MOBILE_SLOTS) };
}
