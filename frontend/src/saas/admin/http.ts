// HttpAdmin: the M4 Clinic and Admin screens against the FastAPI API (/api/v2/admin). Step-up
// re-verifies the authenticator code, which refreshes the session's two-step time on the server.
import type { HttpClient } from "../http";
import { HttpOnboarding } from "../onboarding/api";
import type { AppDocument, ApplicationRow, EmailUsage, OpenPilotSummary, PilotRow } from "./Applications";
import { httpStepUpEmail } from "../shell/stepUpEmail";
import type { AccountActivity, AccountDetails, LifecycleResult, PlatformListResult, ProviderStatusView, RegistrationView } from "./platformModel";
import type { PlatformAdminApiP43, RetentionView, TestDeleteResult, TestPreview } from "./p43Model";
import { CreditsAdminApi, PricingApi } from "../credits/api";
import type { AdminApi, Analytics, CancelReason, AuditFilter, AuditRow, BreakGlass, ChainCheck, Checks, Clinic, ClinicIn, Doctor, DoctorProfileIn, FeatureRequest, Flags, Json, Members, MyInvitation, OpenTimesResult, Overview, Payment, Queue, Schedules, ScheduleIn, Subscription, TenantIn, TenantRow } from "./types";
import type { TesterRow, TestersApi, TestersView } from "../tester/adminText";

const e = encodeURIComponent;
const qs = (f: AuditFilter) =>
  Object.entries(f)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${e(k)}=${e(String(v))}`)
    .join("&");

export class HttpAdmin implements AdminApi {
  readonly offline = false;
  constructor(private h: HttpClient) {
    this.onboarding = new HttpOnboarding(h);
    this.pricing = new PricingApi(h);
    this.creditsAdmin = new CreditsAdminApi(h);
  }
  /** P5.C: Platform Admin pricing (drawn only while GET /auth/options says credits are on). */
  readonly pricing: PricingApi;
  /** WS4 7.12, 7.13: plans, promo codes and credit changes (drawn only while credits are on). */
  readonly creditsAdmin: CreditsAdminApi;
  /** M13: the signed-in person's own doctor or clinic application (404 when the server does not offer it). */
  readonly onboarding: HttpOnboarding;
  // M10 Phase 2b: the admin side of "staff reset through an admin" (backend accounts.py, flag accounts + email)
  readonly staffReset = {
    available: async () => {
      const o = await this.h.request<{ password_reset?: boolean }>("GET", "/auth/options").catch(() => null);
      return Boolean(o?.password_reset);
    },
    reset: async (t: string, userId: string, reason: string, identityChecked: boolean) =>
      (await this.h.request<{ message?: string }>("POST", `/admin/staff/${e(userId)}/reset-sign-in`, { reason, identity_checked: identityChecked }, t)).message ?? "",
  };
  // M10 final, access track: account invitations by a platform admin (registration = invite on the server)
  readonly accountInvites = {
    available: async () => {
      const o = await this.h.request<{ registration?: string; patient_onboarding?: boolean }>("GET", "/auth/options").catch(() => null);
      return { invites: o?.registration === "invite", patients: o?.patient_onboarding === true };
    },
    send: (t: string, email: string, kind: "staff" | "patient") => this.h.request<{ expires_in_days: number }>("POST", "/admin/registration-invites", { email, kind }, t),
  };
  // M12: Work with Us / Partner with Us applications (backend applications.py, flags off by default)
  readonly applications = {
    available: async () => {
      const o = await this.h.request<{ applications?: { doctor?: boolean; clinic?: boolean }; professional_onboarding?: boolean; invite_pilot?: boolean }>("GET", "/auth/options").catch(() => null);
      // M15: the pilot opens Apply as a doctor / clinic (professional onboarding) without the M12 forms
      return Boolean(o?.applications?.doctor || o?.applications?.clinic || o?.professional_onboarding || o?.invite_pilot);
    },
    list: async (t: string) => (await this.h.request<{ items: ApplicationRow[] }>("GET", "/admin/applications", undefined, t)).items,
    decide: (t: string, id: string, decision: "approve" | "reject", note: string) => this.h.request<{ next: string | null }>("POST", `/admin/applications/${e(id)}/decision`, { decision, note }, t),
    documents: async (t: string, id: string) => (await this.h.request<{ items: AppDocument[] }>("GET", `/admin/applications/${e(id)}/documents`, undefined, t)).items,
    openDocument: (t: string, id: string, docId: string) => this.h.file(`/admin/applications/${e(id)}/documents/${e(docId)}`, t),
    // M15: pilot accounts (and M14 test-window patients): list and revoke (platform admin, fresh authenticator code)
    // open pilot (2026-12-27): the rows and the open sign-up limits together
    pilotList: async (t: string) => {
      const r = await this.h.request<{ items: PilotRow[]; open_pilot?: OpenPilotSummary; email?: EmailUsage | null }>("GET", "/admin/pilot/accounts", undefined, t);
      return { items: r.items, open_pilot: r.open_pilot, email: r.email ?? null };
    },
    pilotRevoke: (t: string, id: string) => this.h.request<{ ok: boolean }>("POST", `/admin/pilot/accounts/${e(id)}/revoke`, { reason: "" }, t),
  };
  // Named testers (0071): Platform Admin add, list and revoke
  readonly testers: TestersApi = {
    list: (t) => this.h.request<TestersView>("GET", "/admin/platform/testers", undefined, t),
    add: (t, email, reason, expiresAt) => this.h.request<TesterRow>("POST", "/admin/platform/testers", { email, reason, ...(expiresAt ? { expires_at: expiresAt } : {}) }, t),
    revoke: (t, id, reason) => this.h.request<TesterRow>("POST", `/admin/platform/testers/${e(id)}/revoke`, { reason }, t),
  };
  // P4.1: Platform Admin lists (server-side search, status, sort, paging), registration switch, provider status
  readonly platform: PlatformAdminApiP43 = {
    list: (t, kind, p) => {
      const q = new URLSearchParams({ status: p.status, q: p.q, sort: p.sort, limit: String(p.limit ?? 25), ...(p.cursor ? { cursor: p.cursor } : {}) });
      return this.h.request<PlatformListResult>("GET", `/admin/platform/lists/${e(kind)}?${q.toString()}`, undefined, t);
    },
    registration: (t) => this.h.request<RegistrationView>("GET", "/admin/platform/registration", undefined, t),
    setRegistration: (t, on, reason) => this.h.request<RegistrationView>("PUT", "/admin/platform/registration", { on, reason }, t),
    providers: (t) => this.h.request<ProviderStatusView>("GET", "/admin/platform/providers", undefined, t),
    // P4.2 (0058): record lifecycle, bulk archive, account details and activity
    lifecycle: (t, kind, id, action, reason) => this.h.request<LifecycleResult>("POST", `/admin/platform/lifecycle/${e(kind)}/${e(id)}`, { action, reason }, t),
    bulkArchive: (t, kind, ids, reason) => this.h.request<{ ok: boolean; rows: number; changed: number }>("POST", `/admin/platform/lifecycle/${e(kind)}/bulk-archive`, { ids, reason }, t),
    details: (t, id) => this.h.request<AccountDetails>("GET", `/admin/platform/accounts/${e(id)}`, undefined, t),
    activity: (t, id, cursor) => this.h.request<AccountActivity>("GET", `/admin/platform/accounts/${e(id)}/activity${cursor ? `?cursor=${e(cursor)}` : ""}`, undefined, t),
    // P4.3 (0059): Delete test data (preview, then delete with the preview token) and the retention sweep
    testPreview: (t, ids) => this.h.request<TestPreview>("POST", "/admin/platform/test-data/preview", { ids }, t),
    testDelete: (t, ids, token, phrase, reason) => this.h.request<TestDeleteResult>("POST", "/admin/platform/test-data/delete", { ids, token, phrase, reason }, t),
    retention: (t) => this.h.request<RetentionView>("GET", "/admin/platform/retention", undefined, t),
    retentionSweep: (t, reason) => this.h.request<{ ok: boolean; erased: number }>("POST", "/admin/platform/retention/sweep", { reason }, t),
  };
  stepUpHint() {
    return null;
  }
  async stepUp(code: string) {
    await this.h.mfaVerify(code);
  }
  get stepUpEmail() {
    return httpStepUpEmail(this.h);
  }
  overview(t: string) {
    return this.h.request<Overview>("GET", "/admin/overview", undefined, t);
  }
  members(t: string) {
    return this.h.request<Members>("GET", "/admin/members", undefined, t);
  }
  invite(t: string, email: string, role: string, scope = "tenant") {
    return this.h.request<Json>("POST", "/admin/members/invite", { email, role, scope }, t);
  }
  async revokeInvite(t: string, id: string) {
    await this.h.request("POST", `/admin/invitations/${e(id)}/revoke`, undefined, t);
  }
  async setMemberStatus(t: string, id: string, status: "active" | "suspended") {
    await this.h.request("POST", `/admin/members/${e(id)}/status`, { status }, t);
  }
  async myInvitations() {
    return (await this.h.request<{ items: MyInvitation[] }>("GET", "/me/invitations")).items;
  }
  selfDoctor(t: string, council: string, registrationNumber: string) {
    return this.h.request<{ status: string }>("POST", "/admin/members/self-doctor", { council, registration_number: registrationNumber }, t);
  }
  async acceptInvitation(id: string) {
    await this.h.request("POST", `/me/invitations/${e(id)}/accept`);
  }
  async clinics(t: string) {
    return (await this.h.request<{ items: Clinic[] }>("GET", "/admin/clinics", undefined, t)).items;
  }
  async saveClinic(t: string, c: ClinicIn, id?: string) {
    const r = id ? await this.h.request<{ id: string }>("PUT", `/admin/clinics/${e(id)}`, c, t) : await this.h.request<{ id: string }>("POST", "/admin/clinics", c, t);
    return r.id;
  }
  async doctors(t: string, status = "") {
    return (await this.h.request<{ items: Doctor[] }>("GET", `/admin/doctors?status=${e(status)}`, undefined, t)).items;
  }
  async saveDoctorProfile(t: string, id: string, p: DoctorProfileIn) {
    await this.h.request("PUT", `/admin/doctors/${e(id)}/profile`, p, t);
  }
  async submitDoctor(t: string, id: string) {
    await this.h.request("POST", `/admin/doctors/${e(id)}/submit`, undefined, t);
  }
  checks(t: string, id: string) {
    return this.h.request<Checks>("GET", `/admin/doctors/${e(id)}/checks`, undefined, t);
  }
  async recordCheck(t: string, id: string, check_kind: string, result: string, source_url: string | null, note: string | null) {
    await this.h.request("POST", `/admin/doctors/${e(id)}/verification-checks`, { check_kind, result, source_url, note }, t);
  }
  async verifyDoctor(t: string, id: string) {
    await this.h.request("POST", `/admin/doctors/${e(id)}/verify`, undefined, t);
  }
  async setDoctorStatus(t: string, id: string, status: string, reason: string) {
    await this.h.request("POST", `/admin/doctors/${e(id)}/status`, { status, reason }, t);
  }
  schedules(t: string) {
    return this.h.request<Schedules>("GET", "/admin/schedules", undefined, t);
  }
  async saveSchedule(t: string, s: ScheduleIn, id?: string) {
    const r = id ? await this.h.request<{ id: string }>("PUT", `/admin/schedules/${e(id)}`, s, t) : await this.h.request<{ id: string }>("POST", "/admin/schedules", s, t);
    return r.id;
  }
  async addDayOff(t: string, on_date: string, reason: string, doctor_id: string | null) {
    await this.h.request("POST", "/admin/schedules/exceptions", { on_date, reason, doctor_id }, t);
  }
  async removeDayOff(t: string, id: string) {
    await this.h.request("DELETE", `/admin/schedules/exceptions/${e(id)}`, undefined, t);
  }
  generateSlots(t: string, weeks: number, schedule_id: string | null = null) {
    return this.h.request<{ created: number; weeks: number; skipped_doctors: string[] }>("POST", "/admin/schedules/generate", { weeks, schedule_id }, t);
  }
  openTimes(t: string, scheduleId: string, weeks: number) {
    return this.h.request<OpenTimesResult>("POST", `/admin/schedules/${e(scheduleId)}/open-times`, { weeks }, t);
  }
  removeSchedule(t: string, scheduleId: string) {
    return this.h.request<{ removed: number; kept_booked: number }>("POST", `/admin/schedules/${e(scheduleId)}/remove`, undefined, t);
  }
  queue(t: string, day?: string) {
    return this.h.request<Queue>("GET", `/admin/queue${day ? `?day=${e(day)}` : ""}`, undefined, t);
  }
  async checkIn(t: string, id: string) {
    return (await this.h.request<{ token: string }>("POST", `/admin/appointments/${e(id)}/check-in`, undefined, t)).token;
  }
  async setAppointmentStatus(t: string, id: string, status: "no_show" | "cancelled_by_clinic", reason?: CancelReason) {
    await this.h.request("POST", `/admin/appointments/${e(id)}/status`, reason ? { status, reason } : { status }, t);
  }
  async pauseDoctor(t: string, id: string, paused: boolean) {
    await this.h.request("POST", `/admin/doctors/${e(id)}/pause`, { paused }, t);
  }
  subscription(t: string) {
    return this.h.request<Subscription>("GET", "/admin/subscription", undefined, t);
  }
  async payments(t: string) {
    return (await this.h.request<{ items: Payment[] }>("GET", "/admin/billing/payments", undefined, t)).items;
  }
  refund(t: string, id: string, amount_paise: number, reason: string, key: string) {
    return this.h.send<Json>("POST", `/admin/payments/${e(id)}/refund`, { amount_paise, reason }, t, { "Idempotency-Key": key });
  }
  analytics(t: string, days: number) {
    return this.h.request<Analytics>("GET", `/admin/analytics?days=${days}`, undefined, t);
  }
  async audit(t: string, f: AuditFilter) {
    return (await this.h.request<{ items: AuditRow[] }>("GET", `/admin/audit?${qs(f)}`, undefined, t)).items;
  }
  auditCsv(t: string, f: AuditFilter) {
    return this.h.text(`/admin/audit/export?${qs(f)}`, t);
  }
  auditChain(t: string) {
    return this.h.request<ChainCheck>("GET", "/admin/audit/verify", undefined, t);
  }
  async breakGlass(t: string) {
    return (await this.h.request<{ items: BreakGlass[] }>("GET", "/admin/break-glass", undefined, t)).items;
  }
  async requestBreakGlass(t: string, patient_id: string, reason: string) {
    await this.h.request("POST", "/break-glass", { patient_id, reason }, t);
  }
  async approveBreakGlass(t: string, id: string) {
    await this.h.request("POST", `/break-glass/${e(id)}/approve`, undefined, t);
  }
  async endBreakGlass(t: string, id: string) {
    await this.h.request("POST", `/admin/break-glass/${e(id)}/end`, undefined, t);
  }
  async reviewBreakGlass(t: string, id: string) {
    await this.h.request("POST", `/admin/break-glass/${e(id)}/review`, undefined, t);
  }
  flags(t: string) {
    return this.h.request<Flags>("GET", "/admin/flags", undefined, t);
  }
  async featureRequests(t: string) {
    return (await this.h.request<{ items: FeatureRequest[] }>("GET", "/admin/feature-requests", undefined, t)).items;
  }
  async requestFeatureChange(t: string, key: string, wanted: "on" | "off", note: string) {
    await this.h.request("POST", "/admin/feature-requests", { key, wanted, note }, t);
  }
  async setFlag(t: string, key: string, value: boolean | string, tenant_id: string | null = null) {
    await this.h.request("PUT", `/admin/flags/${e(key)}`, { value, tenant_id }, t);
  }
  async clearFlag(t: string, key: string, tenantId: string | null = null) {
    await this.h.request("DELETE", `/admin/flags/${e(key)}${tenantId ? `?tenant_id=${e(tenantId)}` : ""}`, undefined, t);
  }
  async tenants(t: string) {
    return (await this.h.request<{ items: TenantRow[] }>("GET", "/admin/tenants", undefined, t)).items;
  }
  async createTenant(t: string, x: TenantIn) {
    return (await this.h.request<{ id: string }>("POST", "/admin/tenants", x, t)).id;
  }
  async setTenantStatus(t: string, id: string, status: "active" | "suspended") {
    await this.h.request("POST", `/admin/tenants/${e(id)}/status`, { status }, t);
  }
}
