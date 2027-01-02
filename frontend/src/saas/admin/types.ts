import type { PlatformAdminApi } from "./platformModel";
import type { CreditsAdminApi, PricingApi } from "../credits/api";
import type { StepUpEmailApi } from "../clinical/types";
import type { ApplicationsApi } from "./Applications";
import type { AccountInvitesApi } from "./AccountInvites";
// M4 Clinic and Admin workspace: one interface, two adapters (HttpAdmin -> FastAPI /api/v2/admin,
// PgliteAdmin -> the demo's in-browser PostgreSQL). Both call the same adm_* database functions
// (db/migrations/0013_clinic_admin_workspace.sql), so the rules are the same in both.
import { CLINIC_TZ, dayIn } from "../shell/zone";
import type { TestersApi } from "../tester/adminText";
export type Json = Record<string, unknown>;

export interface Overview {
  tenant: { id: string; name: string; kind: string; status: string; is_synthetic: boolean; parent_name: string | null };
  roles: string[];
  platform: boolean;
  members: number;
  open_invites: number;
  clinics: number;
  doctors: Record<string, number>;
  appointments_today: number;
  checked_in_today: number;
  /** M10 final (gap 1): the clinic's no-shows today and open times still bookable today; null on the platform, absent from an older server. */
  no_show_today?: number | null;
  open_today?: number | null;
  /** Doctors this clinic has paused for new bookings (gap 4). */
  doctors_paused?: number | null;
  break_glass_waiting: number | null;
  break_glass_to_review: number | null;
  tenants: number | null;
}
export interface Member {
  membership_id: string;
  user_id: string;
  display_name: string;
  email: string | null;
  role: string;
  scope: string;
  status: string;
  since: string;
  is_me: boolean;
  mfa_on: boolean;
}
export interface Invitation {
  id: string;
  email: string;
  role: string;
  scope: string;
  status: string;
  expires_at: string;
  created_at: string;
}
export interface Members {
  members: Member[];
  invitations: Invitation[];
}
export interface MyInvitation {
  id: string;
  tenant_id: string;
  tenant_name: string;
  role: string;
  expires_at: string;
}
export interface Clinic {
  id: string;
  name: string;
  city: string;
  state_code: string;
  timezone: string;
  status: string;
  opening_hours: Record<string, [string, string]>;
  default_fee_paise: number | null;
  modes: string[];
  front_desk_phone: string | null;
  token_prefix: string;
  doctors: { id: string; name: string }[];
}
export interface ClinicIn {
  name: string;
  city: string;
  state_code: string;
  timezone?: string;
  opening_hours: Record<string, [string, string]>;
  default_fee_paise: number | null;
  modes: string[];
  front_desk_phone: string | null;
  token_prefix: string;
}
export interface Doctor {
  id: string;
  tenant_id: string;
  tenant_name: string;
  display_name: string;
  council: string | null;
  registration_number: string | null;
  specialties: string[];
  languages: string[];
  status: string;
  verified_at: string | null;
  recheck_due_on: string | null;
  is_synthetic: boolean;
  checks_passed: number;
  checks_required: number;
  clinics: string[];
  /** M10 final (gap 4): set while this clinic has paused the doctor's new bookings. */
  paused_at?: string | null;
  upcoming_visits?: number;
}
export interface DoctorProfileIn {
  council?: string;
  registration_number?: string;
  specialties?: string[];
  languages?: string[];
  clinic_ids?: string[];
}
export interface Check {
  id: string;
  kind: string;
  result: string;
  source_url: string | null;
  note: string | null;
  checked_by: string;
  checked_by_name: string | null;
  checked_at: string;
  second_reviewer: string | null;
  second_reviewer_name: string | null;
  by_me: boolean;
}
export interface Checks {
  doctor_id: string;
  status: string;
  required: string[];
  complete: boolean;
  checks: Check[];
}
export interface Schedule {
  id: string;
  doctor_id: string;
  doctor_name: string;
  doctor_status: string;
  clinic_id: string | null;
  clinic_name: string | null;
  weekday: number;
  start_local: string;
  end_local: string;
  slot_minutes: number;
  modes: string[];
  fee_paise: number | null;
  active: boolean;
}
export interface ScheduleIn {
  doctor_id: string;
  clinic_id: string | null;
  weekday: number;
  start_local: string;
  end_local: string;
  slot_minutes: number;
  modes: string[];
  fee_paise: number | null;
  active: boolean;
}
export interface DayOff {
  id: string;
  doctor_id: string | null;
  doctor_name: string | null;
  clinic_id: string | null;
  on_date: string;
  reason: string;
}
export interface Schedules {
  schedules: Schedule[];
  exceptions: DayOff[];
  open_slots: number;
  doctors: { id: string; name: string; status: string }[];
}
export interface QueueItem {
  id: string;
  starts_at: string;
  ends_at: string;
  doctor_name: string;
  mode: string;
  kind: string;
  status: string;
  token: string | null;
  checked_in_at: string | null;
  can_check_in: boolean;
  can_no_show: boolean;
  can_cancel: boolean;
  /** M10 final (gap 2): why the clinic cancelled (one of CANCEL_REASONS), when it said. */
  cancel_reason?: CancelReason | null;
}
export const CANCEL_REASONS = ["doctor_unavailable", "clinic_closed", "patient_asked", "emergency", "other"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
/** M10 final (gap 5, I3): Doctor checks show two lists. */
export const DOCTOR_STAGE = { waiting: ["applied", "under_review"], done: ["verified", "suspended", "rejected"] } as const;
export interface Queue {
  day: string;
  /** M9-TZ (0027): the clinic's zone; the queue's day and times are in it. */
  timezone?: string;
  items: QueueItem[];
}
export interface Subscription {
  plan_code: string | null;
  plan_name: string | null;
  status: string | null;
  billing_active: false;
  checkout: null;
  note: string;
  features: { key: string; enabled: boolean; limit: number | null }[];
  usage: { doctor_seats: number };
}
export interface Payment {
  id: string;
  created_at: string;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount_paise: number;
  currency: string;
  status: string;
  test_mode: boolean;
  doctor_name: string;
  appointment_at: string;
  refunded_paise: number;
  refunds: { id: string; amount_paise: number; status: string; provider_refund_id: string | null; created_at: string }[];
}
export type Count = number | "<5";
export interface Analytics {
  days: number;
  scope: string;
  suppression: string;
  appointments_by_status: Record<string, Count>;
  appointments_by_mode: Record<string, Count>;
  notes_signed: Count;
  ai_drafts_signed_after_review: Count;
  ai_drafts_discarded: Count;
  prescriptions_signed: Count;
  scribe_minutes: number;
  median_minutes_to_signed_note: number | null;
  median_note: string | null;
}
export interface AuditRow {
  id: number;
  occurred_at: string;
  tenant_id: string;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_roles: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  patient_id: string | null;
  break_glass_id: string | null;
  outcome: string;
  details: Json;
}
export interface AuditFilter {
  action?: string;
  outcome?: string;
  from?: string;
  to?: string;
  actor?: string;
  patient?: string;
  limit?: number;
}
export interface BreakGlass {
  id: string;
  patient_id: string;
  reason: string;
  requester_user_id: string;
  requester_name: string;
  approver_name: string | null;
  created_at: string;
  approved_at: string | null;
  expires_at: string | null;
  reviewed_at: string | null;
  patient_notified_at: string | null;
  mine: boolean;
  /** M10 final (gap 3): "refused" once the patient refused it (refused_at); can_review for the second admin. */
  state: "awaiting_approval" | "active" | "ended" | "reviewed" | "refused";
  refused_at?: string | null;
  can_review?: boolean;
  reads: number;
}
export interface Flag {
  key: string;
  description: string;
  default: unknown;
  environment_value: unknown;
  tenant_value: unknown;
  tenant_overrides: { tenant_id: string; tenant_name: string; value: unknown }[] | null;
  effective: unknown;
}
export interface Flags {
  environment: string;
  editable: boolean;
  items: Flag[];
  /** M17 UAT-09: the real email sender (SAAS_EMAIL_SENDER), read only: on or off and the sender domain, never a key. */
  email_sending?: { sender: "resend" | "capture" | "none"; on: boolean; domain: string | null };
}
/** M7: a clinic's request to the MedBridge team to turn a feature on or off (kept in the activity log). */
export interface FeatureRequest {
  id: number;
  requested_at: string;
  tenant_id: string;
  tenant_name: string;
  key: string;
  wanted: "on" | "off";
  note: string | null;
  by_me: boolean;
}
export interface TenantRow {
  id: string;
  kind: string;
  name: string;
  slug: string;
  status: string;
  is_synthetic: boolean;
  parent_id: string | null;
  parent_name: string | null;
  created_at: string;
  plan: string | null;
  members: number;
  doctors: number;
}
export interface TenantIn {
  kind: "clinic" | "organisation" | "independent_doctor";
  name: string;
  slug: string;
  parent_id: string | null;
}
export interface ChainCheck {
  ok: boolean | null;
  rows: number;
  problems: string[];
  note?: string;
}

export interface StaffResetApi {
  available(): Promise<boolean>;
  /** Resets the person's password and authenticator, signs out every device, and emails them a link. Returns the server's message. */
  reset(t: string, userId: string, reason: string, identityChecked: boolean): Promise<string>;
}
export interface AdminApi {
  readonly offline: boolean;
  /**
   * M10 Phase 2b: staff sign-in reset through an admin (Phase 3 auth track, POST /admin/staff/{uid}/reset-sign-in).
   * Present only where the server may offer it; `available()` asks GET /auth/options (accounts and email on).
   */
  staffReset?: StaffResetApi;
  /** M10 final, access track: the platform admin's account invitations (POST /admin/registration-invites). */
  accountInvites?: AccountInvitesApi;
  applications?: ApplicationsApi;
  /** P4.1: the platform admin's lists (everywhere), registration switch and provider status (servers only). */
  platform?: PlatformAdminApi;
  /** P5.C: the Platform Admin pricing routes; `available()` asks GET /auth/options (credits on). */
  pricing?: PricingApi;
  /** WS4 7.12, 7.13: Platform Admin plans, promo codes and credit changes (credits on). */
  creditsAdmin?: CreditsAdminApi;
  /** Named testers (0071): Platform Admin add, list and revoke (servers only). */
  testers?: TestersApi;
  stepUpHint(): string | null;
  stepUp(code: string): Promise<void>;
  /** Pilot email code sign-in: confirm a step-up with a code emailed to the account. */
  stepUpEmail?: StepUpEmailApi;
  overview(t: string): Promise<Overview>;
  members(t: string): Promise<Members>;
  invite(t: string, email: string, role: string, scope?: string): Promise<Json>;
  revokeInvite(t: string, id: string): Promise<void>;
  setMemberStatus(t: string, membershipId: string, status: "active" | "suspended"): Promise<void>;
  /** M13: Google-first doctor and clinic onboarding (absent on the in-browser demo). */
  readonly onboarding?: import("../onboarding/api").OnboardingApi;
  myInvitations(): Promise<MyInvitation[]>;
  acceptInvitation(id: string): Promise<void>;
  /** P3: the clinic owner adds themself as a doctor of this clinic (POST /admin/members/self-doctor; absent on the demo). */
  selfDoctor?(t: string, council: string, registrationNumber: string): Promise<{ status: string }>;
  clinics(t: string): Promise<Clinic[]>;
  saveClinic(t: string, c: ClinicIn, id?: string): Promise<string>;
  doctors(t: string, status?: string): Promise<Doctor[]>;
  saveDoctorProfile(t: string, id: string, p: DoctorProfileIn): Promise<void>;
  submitDoctor(t: string, id: string): Promise<void>;
  checks(t: string, id: string): Promise<Checks>;
  recordCheck(t: string, id: string, kind: string, result: string, sourceUrl: string | null, note: string | null): Promise<void>;
  verifyDoctor(t: string, id: string): Promise<void>;
  setDoctorStatus(t: string, id: string, status: string, reason: string): Promise<void>;
  schedules(t: string): Promise<Schedules>;
  saveSchedule(t: string, s: ScheduleIn, id?: string): Promise<string>;
  addDayOff(t: string, on_date: string, reason: string, doctor_id: string | null): Promise<void>;
  removeDayOff(t: string, id: string): Promise<void>;
  generateSlots(t: string, weeks: number, scheduleId?: string | null): Promise<{ created: number; weeks: number; skipped_doctors: string[] }>;
  /** UAT 2026-12-19 (migration 0048): open one session's times right after it is saved (absent on the in-browser demo). */
  openTimes?(t: string, scheduleId: string, weeks: number): Promise<OpenTimesResult>;
  /** UAT 2026-12-19 (migration 0048): remove a weekly session; its open, never booked times go with it. */
  removeSchedule?(t: string, scheduleId: string): Promise<{ removed: number; kept_booked: number }>;
  queue(t: string, day?: string): Promise<Queue>;
  checkIn(t: string, apptId: string): Promise<string>;
  setAppointmentStatus(t: string, apptId: string, status: "no_show" | "cancelled_by_clinic", reason?: CancelReason): Promise<void>;
  /** M10 final (gap 4): the clinic admin pauses (or resumes) a doctor's new bookings at this clinic. */
  pauseDoctor(t: string, doctorId: string, paused: boolean): Promise<void>;
  subscription(t: string): Promise<Subscription>;
  payments(t: string): Promise<Payment[]>;
  refund(t: string, paymentId: string, amountPaise: number, reason: string, idempotencyKey: string): Promise<Json>;
  analytics(t: string, days: number): Promise<Analytics>;
  audit(t: string, f: AuditFilter): Promise<AuditRow[]>;
  auditCsv(t: string, f: AuditFilter): Promise<string>;
  auditChain(t: string): Promise<ChainCheck>;
  breakGlass(t: string): Promise<BreakGlass[]>;
  requestBreakGlass(t: string, patientId: string, reason: string): Promise<void>;
  approveBreakGlass(t: string, id: string): Promise<void>;
  endBreakGlass(t: string, id: string): Promise<void>;
  reviewBreakGlass(t: string, id: string): Promise<void>;
  flags(t: string): Promise<Flags>;
  setFlag(t: string, key: string, value: boolean | string, tenantId?: string | null): Promise<void>;
  /** M7 (tracker #7): requests from clinics to change a feature; a clinic sees its own, platform admins all. */
  featureRequests(t: string): Promise<FeatureRequest[]>;
  requestFeatureChange(t: string, key: string, wanted: "on" | "off", note: string): Promise<void>;
  clearFlag(t: string, key: string, tenantId?: string | null): Promise<void>;
  tenants(t: string): Promise<TenantRow[]>;
  createTenant(t: string, x: TenantIn): Promise<string>;
  setTenantStatus(t: string, id: string, status: "active" | "suspended"): Promise<void>;
}

export const ADMIN_ROLES = ["tenant_admin", "platform_admin", "front_desk", "doctor_assistant", "billing_admin", "platform_support", "auditor"];
export const INVITE_ROLES = ["doctor", "doctor_assistant", "front_desk", "tenant_admin", "billing_admin"];
export const PLATFORM_INVITE_ROLES = ["platform_admin", "platform_support", "auditor"];
export const CHECK_KINDS = ["nmr_search", "imr_search", "smc_certificate", "govt_id", "degree", "telemedicine_course", "video_interview", "blacklist_check"];

/** A refund or other one-time action key (sent as the Idempotency-Key header). */
export function newKey(prefix = "ui"): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `${prefix}-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** Plain-text CSV the same way the API builds it (spreadsheet formulas neutralised). */
export function auditCsvText(rows: AuditRow[]): string {
  const cols = ["id", "occurred_at", "tenant_id", "actor_user_id", "actor_name", "actor_roles", "action", "entity_type", "entity_id", "patient_id", "break_glass_id", "outcome", "details"] as const;
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell((r as unknown as Record<string, unknown>)[c])).join(","))].join("\r\n") + "\r\n";
}

/** Adapter options from the flag's own description ("Payment adapter: mock | razorpay_test | ..."), so
 * no adapter name is written into the bundle (scripts/check-bundle.mjs). */
export function flagOptions(f: Flag): string[] | null {
  if (!f.key.startsWith("adapter.")) return null;
  const m = f.description.split(":")[1];
  return m ? m.split("|").map((x) => x.trim()).filter(Boolean) : null;
}

export interface OpenTimesResult {
  created: number;
  removed: number;
  open: number;
  weeks: number;
  first_open: string | null;
  last_open: string | null;
  skipped_doctors: string[];
}

export function rupees(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "Not set";
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export function initials(name: string): string {
  const words = name.replace(/\(.*?\)/g, "").replace(/^Dr\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  const s = (words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "");
  return s.toUpperCase();
}

/** Today's date in India (the clinics are in Asia/Kolkata), as YYYY-MM-DD. */
export function todayIst(now = new Date()): string {
  return dayIn(now, CLINIC_TZ);
}

/** A visit's time on the clinic's clock (India unless the clinic's zone says otherwise). */
export function timeIst(iso: string, tz: string = CLINIC_TZ): string {
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" });
}
