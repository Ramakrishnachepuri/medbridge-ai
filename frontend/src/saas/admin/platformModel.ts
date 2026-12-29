// P4.1 Platform Admin dashboards: the list and card data shapes the server returns, and the pure helpers that
// turn a row into the lines a list shows (kept apart from the components so the views stay component-only).
import type { EmailUsage } from "./Applications";
import type { Lang } from "./i18n";
import { type P41Kind, p41, p41Copy } from "./platformCopy";

/** A moment in plain words in the page language with India time and its zone, such as "29 Dec 2026, 16:05 IST":
 * absolute (never "2 days ago", PLAN.md section 3) and never an ISO date (M7 copy rule). */
export function p41Stamp(iso: string | null | undefined, lang: Lang = "en"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const loc = lang === "te" ? "te-IN" : lang === "hi" ? "hi-IN" : "en-IN";
  const day = new Intl.DateTimeFormat(loc, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return `${day}, ${time} IST`;
}

export type PlatformListKind = P41Kind;
export type PlatformSort = "newest" | "oldest" | "name";
export interface PlatformListParams {
  status: string;
  q: string;
  sort: PlatformSort;
  cursor?: string;
  limit?: number;
}
type Role = { role: string; tenant_name: string; tenant_kind: string; status: string };
export interface AccountRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  is_synthetic: boolean;
  created_at: string;
  last_sign_in: string | null;
  roles: Role[];
  applying: string[];
  pilot: { kind: string; notice_version: string | null; revoked_at: string | null; notice_current?: boolean } | null;
  joined: string;
}
export interface DoctorListRow {
  id: string;
  display_name: string;
  tenant_name: string;
  tenant_kind: string;
  council: string | null;
  registration_number: string | null;
  status: string;
  verified_at: string | null;
  paused_at: string | null;
  is_synthetic: boolean;
  created_at: string;
}
export interface ClinicListRow {
  id: string;
  kind: string;
  name: string;
  slug: string;
  status: string;
  is_synthetic: boolean;
  created_at: string;
  parent_name: string | null;
  members: number;
  doctors: number;
}
export interface ApplicationListRow {
  id: string;
  kind: string;
  email: string;
  name: string | null;
  clinic_name: string | null;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  first_approval: boolean;
}
export type PlatformRow = AccountRow | DoctorListRow | ClinicListRow | ApplicationListRow;
export interface PlatformListResult {
  kind: PlatformListKind;
  status: string;
  items: PlatformRow[];
  counts: Record<string, number>;
  next_cursor: string | null;
}
export interface RegistrationView {
  env: string;
  editable: boolean;
  server: { open_pilot: boolean; invite_pilot: boolean; pilot_open: boolean; ends_at: string | null };
  switch: boolean;
  effective: boolean;
  reason: "open" | "server_off" | "ended" | "switch_off";
  limits: { total: number; max: number; today: number; daily_max: number; day_zone: string };
  email: EmailUsage | null;
}
export interface ProviderRow {
  slot: string;
  service: number;
  service_name: string;
  interface: string;
  adapter: string;
  status: "working" | "mock" | "needs_paid_activation" | "none";
  activation: string;
  available: boolean;
  capabilities: { runs_on?: string; region?: string; cost?: string };
  reason: string;
}
export interface ProviderStatusView {
  env: string;
  items: ProviderRow[];
  counts: Record<string, number>;
  unavailable: number;
}
/** The P4.1 platform admin API: lists everywhere (the demo reads the same database function); registration
 * and provider status only where a server answers (absent in the demo). */
export interface PlatformAdminApi {
  list(t: string, kind: PlatformListKind, p: PlatformListParams): Promise<PlatformListResult>;
  registration?(t: string): Promise<RegistrationView>;
  setRegistration?(t: string, on: boolean, reason: string): Promise<RegistrationView>;
  providers?(t: string): Promise<ProviderStatusView>;
}
export const DEFAULT_STATUS: Record<PlatformListKind, string> = { accounts: "active", doctors: "waiting", clinics: "active", applications: "pending" };
export const statusWord = (s: string, lang: Lang = "en") => (p41Copy(lang).status as Record<string, string>)[s] ?? s;
const roleWord = (r: string, lang: Lang) => (p41Copy(lang).role as Record<string, string>)[r] ?? r;
const kindWord = (k: string, lang: Lang) => (p41Copy(lang).kind as Record<string, string>)[k] ?? k;
export const TONE: Record<string, string> = {
  active: "text-[#1d6b3a]",
  verified: "text-[#1d6b3a]",
  approved: "text-[#1d6b3a]",
  suspended: "text-[#8a4b00]",
  rejected: "text-[#8a4b00]",
  pending: "text-[#5f6166]",
  applied: "text-[#5f6166]",
  under_review: "text-[#5f6166]",
};

/** Count tiles for one list: what the chips count, from the server's totals for the current search. */
export function tilesFor(kind: PlatformListKind, c: Record<string, number>, lang: Lang = "en"): { id: string; label: string; value: number }[] {
  const P41 = p41Copy(lang);
  const n = (k: string) => c[k] ?? 0;
  if (kind === "doctors") return [{ id: "total", label: P41.tiles.total, value: n("total") }, { id: "waiting", label: P41.tiles.waiting, value: n("waiting") }, { id: "verified", label: P41.tiles.verified, value: n("verified") }];
  if (kind === "applications") return [{ id: "total", label: P41.tiles.total, value: n("total") }, { id: "pending", label: P41.tiles.pending, value: n("pending") }, { id: "decided", label: P41.tiles.decided, value: n("approved") + n("rejected") }];
  return [{ id: "total", label: P41.tiles.total, value: n("total") }, { id: "active", label: P41.tiles.active, value: n("active") }, { id: "inactive", label: P41.tiles.inactive, value: n("suspended") }];
}

/** One row's lines: title, the line under it, and the dates (absolute, with the zone). */
export function rowLines(kind: PlatformListKind, r: PlatformRow, lang: Lang = "en"): { title: string; sub: string; dates: string; status: string; test: boolean } {
  const P41 = p41Copy(lang);
  if (kind === "accounts") {
    const a = r as AccountRow;
    const roles = a.roles.map((x) => (x.tenant_kind === "platform" ? roleWord(x.role, lang) : `${roleWord(x.role, lang)}, ${x.tenant_name}`) + (x.status !== "active" ? ` (${statusWord(x.status, lang)})` : ""));
    const applying = a.applying.map((k) => (P41.applying as Record<string, string>)[k] ?? k);
    const parts = [...roles, ...applying];
    const via = (P41.joined as Record<string, string>)[a.joined] ?? a.joined;
    const pilot = a.pilot ? (a.pilot.revoked_at ? P41.revoked : ((P41.pilot as Record<string, string>)[a.pilot.kind] ?? a.pilot.kind)) : null;
    return {
      title: `${a.display_name} · ${a.email}`,
      sub: [parts.length ? parts.join(" + ") : P41.noRole, via, pilot].filter(Boolean).join(" · "),
      dates: `${p41(P41.registered, { when: p41Stamp(a.created_at, lang) })} · ${a.last_sign_in ? p41(P41.lastSignIn, { when: p41Stamp(a.last_sign_in, lang) }) : P41.noSignIn}`,
      status: a.status,
      test: a.is_synthetic,
    };
  }
  if (kind === "doctors") {
    const d = r as DoctorListRow;
    return {
      title: d.display_name,
      sub: [d.tenant_name, [d.council, d.registration_number].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
      dates: p41(P41.added, { when: p41Stamp(d.created_at, lang) }),
      status: d.status,
      test: d.is_synthetic,
    };
  }
  if (kind === "clinics") {
    const k = r as ClinicListRow;
    return {
      title: k.name,
      sub: [kindWord(k.kind, lang), k.parent_name, p41(P41.members, { n: k.members }), p41(P41.doctorsCount, { n: k.doctors })].filter(Boolean).join(" · "),
      dates: p41(P41.added, { when: p41Stamp(k.created_at, lang) }),
      status: k.status,
      test: k.is_synthetic,
    };
  }
  const a = r as ApplicationListRow;
  return {
    title: `${a.name ?? a.email} · ${a.email}`,
    sub: [kindWord(a.kind, lang), a.clinic_name, a.first_approval && a.status === "pending" ? P41.firstApproval : null].filter(Boolean).join(" · "),
    dates: [p41(P41.applied, { when: p41Stamp(a.created_at, lang) }), a.reviewed_at ? p41(P41.decided, { when: p41Stamp(a.reviewed_at, lang) }) : null].filter(Boolean).join(" · "),
    status: a.status,
    test: false,
  };
}
