// Demo-only admin adapter: the same adm_* database functions the FastAPI admin routes call, inside
// PGlite, as mb_app with the RLS context set per transaction (two-step sign-in treated as done for the
// demo personas). A refusal is audited with outcome "denied", as on the server. Synthetic data only.
import type { DemoDb } from "./db";
import { ApiError } from "../saas/types";
import type { AdminApi, Analytics, CancelReason, AuditFilter, AuditRow, BreakGlass, ChainCheck, Checks, Clinic, ClinicIn, Doctor, DoctorProfileIn, FeatureRequest, Flags, Json, Members, MyInvitation, Overview, Payment, Queue, Schedules, ScheduleIn, Subscription, TenantIn, TenantRow } from "../saas/admin/types";
import { auditCsvText } from "../saas/admin/types";
import type { AccountActivity, AccountDetails, LifecycleResult, PlatformListKind, PlatformListResult } from "../saas/admin/platformModel";
import type { PlatformAdminApiP43, RetentionView, TestDeleteResult, TestPreview } from "../saas/admin/p43Model";
import { DEMO_STEP_UP_CODE } from "./pgliteClinical";

type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
const PLATFORM = "00000000-0000-0000-0000-000000000001";
/** P4.2: list name -> record kind in admin_record_state (as LIFECYCLE_KINDS in medbridge/saas/platform_admin.py) */
const LIFE_KIND: Record<PlatformListKind, string> = { accounts: "account", clinics: "clinic", doctors: "doctor", applications: "application" };
const PREFIX: Record<string, [number, string]> = {
  forbidden: [403, "forbidden"],
  not_found: [404, "not_found"],
  step_up_required: [403, "step_up_required"],
  entitlement_missing: [403, "entitlement_missing"],
  protected: [409, "protected_account"], // P4.2 (0058): the owner's protected platform admin accounts
  rate_limited: [429, "rate_limited"],
};

/** Same mapping as medbridge.saas.admin._map: 'prefix: message' -> status, code, sentence. */
export function mapRefusal(msg: string): ApiError {
  // M10 BRAND-01: refusals written in the database before the rename say "RSPRS AI"; a screen says MedBridge
  const line = msg.split("\n")[0].replace(/RSPRS AI platform/g, "MedBridge platform").replace(/RSPRS AI/g, "MedBridge");
  const i = line.indexOf(": ");
  const head = i > 0 ? line.slice(0, i) : "";
  const rest = i > 0 ? line.slice(i + 2) : line;
  const text = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + (s.endsWith(".") ? "" : ".");
  if (PREFIX[head]) return new ApiError(PREFIX[head][0], PREFIX[head][1], text(rest));
  if (/row-level security|permission denied/.test(line)) return new ApiError(403, "forbidden", "You do not have access to this.");
  if (head === "refused") return new ApiError(409, "refused", text(rest));
  if (/violates|invalid input/.test(line)) return new ApiError(409, "invalid", "That change is not allowed.");
  return new ApiError(409, "refused", text(line));
}

export class PgliteAdmin implements AdminApi {
  readonly offline = true;
  private stepUpAt = 0;
  constructor(
    private db: DemoDb,
    private userId: string,
  ) {}

  stepUpHint() {
    return `Demo authenticator code: ${DEMO_STEP_UP_CODE} (simulated; a real sign-in uses your authenticator app)`;
  }
  async stepUp(code: string) {
    if (code.trim() !== DEMO_STEP_UP_CODE) throw new ApiError(400, "mfa_invalid", "That code is not right.");
    this.stepUpAt = Date.now();
  }
  private fresh() {
    return Date.now() - this.stepUpAt < 5 * 60_000;
  }

  private async tx<T>(tenant: string, fn: (q: Q) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE mb_app");
      await tx.query("SET LOCAL search_path = mb, public");
      await tx.query(
        "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.aal', 'aal2', true), set_config('app.break_glass', '', true), set_config('app.step_up', $3, true)",
        [this.userId, tenant, this.fresh() ? "on" : "off"],
      );
      return fn(async (sql, params) => (await tx.query<Row>(sql, params)).rows);
    });
  }

  /** One adm_* call; a refusal becomes an ApiError and an audit row with outcome "denied". */
  private async call<T>(tenant: string, action: string, sql: string, params: unknown[] = []): Promise<T> {
    try {
      return await this.tx(tenant, async (q) => (await q(`SELECT ${sql} AS r`, params))[0].r as T);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const err = mapRefusal(e instanceof Error ? e.message : String(e));
      await this.tx(tenant, (q) =>
        q("INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, outcome, details) VALUES ($1, ctx_user(), (SELECT string_agg(role_code, ',') FROM memberships WHERE user_id = ctx_user() AND status = 'active'), $2, 'admin', 'denied', $3::jsonb)", [
          tenant,
          action,
          JSON.stringify({ reason: err.code, status: err.status }),
        ]),
      ).catch(() => undefined);
      throw err;
    }
  }

  overview(t: string) {
    return this.call<Overview>(t, "admin.overview", "adm_overview()");
  }
  members(t: string) {
    return this.call<Members>(t, "member.list", "adm_members()");
  }
  invite(t: string, email: string, role: string, scope = "tenant") {
    if (!/@example\.test$/i.test(email.trim())) return Promise.reject(new ApiError(422, "email_refused", "We could not send an invitation to that address. Test environments accept only @example.test addresses."));
    // Demo: the invitation email goes to the simulated outbox (nothing leaves the browser).
    return this.call<Json>(t, "member.invite", "adm_invite($1, $2, $3)", [email, role, scope]).then((r) => ({ ...r, email_sent: true, email_note: "Simulated email, demo only" }));
  }
  async revokeInvite(t: string, id: string) {
    await this.call(t, "member.invite_revoke", "adm_invite_revoke($1)", [id]);
  }
  async setMemberStatus(t: string, id: string, status: "active" | "suspended") {
    await this.call(t, "member.status", "adm_member_set_status($1, $2)", [id, status]);
  }
  myInvitations() {
    return this.call<MyInvitation[]>(PLATFORM, "member.invitations", "my_invitations()");
  }
  async acceptInvitation(id: string) {
    await this.call(PLATFORM, "member.invite_accept", "accept_invitation($1)", [id]);
  }
  clinics(t: string) {
    return this.call<Clinic[]>(t, "clinic.list", "adm_clinics()");
  }
  async saveClinic(t: string, c: ClinicIn, id?: string) {
    return (await this.call<{ id: string }>(t, id ? "clinic.update" : "clinic.create", "adm_clinic_save($1::jsonb)", [JSON.stringify({ ...c, id })])).id;
  }
  doctors(t: string, status = "") {
    return this.call<Doctor[]>(t, "doctor.list", "adm_doctors($1)", [status || null]);
  }
  async saveDoctorProfile(t: string, id: string, p: DoctorProfileIn) {
    await this.call(t, "doctor.profile", "adm_doctor_profile($1, $2::jsonb)", [id, JSON.stringify(p)]);
  }
  async submitDoctor(t: string, id: string) {
    await this.call(t, "doctor.submit", "adm_doctor_submit($1)", [id]);
  }
  checks(t: string, id: string) {
    return this.call<Checks>(t, "doctor.checks", "adm_doctor_checks($1)", [id]);
  }
  async recordCheck(t: string, id: string, kind: string, result: string, sourceUrl: string | null, note: string | null) {
    await this.call(t, "doctor.check", "adm_record_check($1, $2, $3, $4, $5)", [id, kind, result, sourceUrl, note]);
  }
  async verifyDoctor(t: string, id: string) {
    this.needFresh();
    await this.call(t, "doctor.verify", "adm_verify_doctor($1)", [id]);
  }
  async setDoctorStatus(t: string, id: string, status: string, reason: string) {
    this.needFresh();
    await this.call(t, "doctor.status", "adm_set_doctor_status($1, $2, $3)", [id, status, reason]);
  }
  schedules(t: string) {
    return this.call<Schedules>(t, "schedule.list", "adm_schedules()");
  }
  async saveSchedule(t: string, s: ScheduleIn, id?: string) {
    return (await this.call<{ id: string }>(t, id ? "schedule.update" : "schedule.create", "adm_schedule_save($1::jsonb)", [JSON.stringify({ ...s, id })])).id;
  }
  async addDayOff(t: string, on_date: string, reason: string, doctor_id: string | null) {
    await this.call(t, "schedule.exception_add", "adm_exception_add($1::jsonb)", [JSON.stringify({ on_date, reason, doctor_id })]);
  }
  async removeDayOff(t: string, id: string) {
    await this.call(t, "schedule.exception_remove", "adm_exception_remove($1)", [id]);
  }
  generateSlots(t: string, weeks: number, scheduleId: string | null = null) {
    return this.call<{ created: number; weeks: number; skipped_doctors: string[] }>(t, "schedule.generate_slots", "adm_generate_slots($1, $2)", [weeks, scheduleId]);
  }
  queue(t: string, day?: string) {
    return this.call<Queue>(t, "appointment.queue", "adm_queue($1::date)", [day ?? null]);
  }
  async checkIn(t: string, id: string) {
    return (await this.call<{ token: string }>(t, "appointment.check_in", "adm_check_in($1)", [id])).token;
  }
  async setAppointmentStatus(t: string, id: string, status: "no_show" | "cancelled_by_clinic", reason?: CancelReason) {
    await this.call(t, "appointment.status", "adm_set_appointment_status($1, $2, $3)", [id, status, reason ?? null]);
  }
  async pauseDoctor(t: string, id: string, paused: boolean) {
    await this.call(t, "doctor.pause", "adm_doctor_pause($1, $2)", [id, paused]);
  }
  subscription(t: string) {
    return this.call<Subscription>(t, "plan.read", "adm_subscription()");
  }
  payments(t: string) {
    return this.call<Payment[]>(t, "payment.list", "adm_payments()");
  }
  async refund(t: string, id: string, amount: number, reason: string, key: string) {
    this.needFresh();
    const r = await this.call<Json>(t, "payment.refund", "adm_refund_begin($1, $2, $3, $4)", [id, amount, key, reason]);
    if (r.status !== "pending") return r;
    // Simulated test-mode provider, demo only: deterministic refund id from the key.
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${String(r.provider_payment_id)}|${amount}|${key}`)));
    const ref = `rfnd_mock_${Array.from(digest.slice(0, 10), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    return this.call<Json>(t, "payment.refund", "adm_refund_finish($1, $2, true)", [r.id, ref]);
  }
  analytics(t: string, days: number) {
    return this.call<Analytics>(t, "analytics.read", "adm_analytics($1)", [days]);
  }
  async audit(t: string, f: AuditFilter) {
    return (await this.call<{ items: AuditRow[] }>(t, "audit.read", "adm_audit_search($1::jsonb)", [JSON.stringify(f)])).items;
  }
  async auditCsv(t: string, f: AuditFilter) {
    const rows = (await this.call<{ items: AuditRow[] }>(t, "audit.export", "adm_audit_search($1::jsonb)", [JSON.stringify({ ...f, limit: 500 })])).items;
    return auditCsvText(rows);
  }
  async auditChain(): Promise<ChainCheck> {
    return { ok: null, rows: 0, problems: [], note: "The independent chain check runs on the server (python -m medbridge.saas.audit_verify). The demo database is rebuilt each time the page opens." };
  }
  breakGlass(t: string) {
    return this.call<BreakGlass[]>(t, "break_glass.list", "adm_break_glass_list()");
  }
  async requestBreakGlass(t: string, patientId: string, reason: string) {
    this.needFresh();
    if (!/^[0-9a-f-]{36}$/i.test(patientId.trim())) throw new ApiError(404, "not_found", "No such patient.");
    if (reason.trim().length < 20) throw new ApiError(422, "invalid", "Please give a reason of at least 20 characters.");
    await this.tx(t, async (q) => {
      if (!(await q("SELECT is_platform_admin() AS ok"))[0].ok) throw new ApiError(403, "forbidden", "You do not have access to this.");
      const r = await q("INSERT INTO break_glass_sessions (tenant_id, patient_id, requester_user_id, reason) VALUES ($1, $2, ctx_user(), $3) RETURNING id::text", [PLATFORM, patientId.trim(), reason.trim()]);
      await q("SELECT adm_audit($1, 'break_glass.request', 'break_glass', $2, '{}'::jsonb, $3::uuid)", [PLATFORM, r[0].id, patientId.trim()]);
    }).catch((e: unknown) => {
      throw e instanceof ApiError ? e : mapRefusal(e instanceof Error ? e.message : String(e));
    });
  }
  async approveBreakGlass(t: string, id: string) {
    this.needFresh();
    await this.tx(t, async (q) => {
      const r = await q("SELECT requester_user_id::text, patient_id::text, approved_at, refused_at FROM break_glass_sessions WHERE id = $1", [id]);
      if (!r.length || r[0].approved_at) throw new ApiError(404, "not_found", "Not found.");
      // M10 final (gap 3): the patient refused it (the API answers the same; the database trigger refuses it too)
      if (r[0].refused_at) throw new ApiError(409, "refused_by_patient", "The patient refused this emergency access request, so it cannot be approved.");
      if (r[0].requester_user_id === this.userId) throw new ApiError(403, "second_approver_required", "A different admin must approve.");
      await q("UPDATE break_glass_sessions SET approver_user_id = ctx_user(), approved_at = now(), expires_at = now() + interval '60 minutes' WHERE id = $1", [id]);
      await q("SELECT adm_audit($1, 'break_glass.approve', 'break_glass', $2, '{}'::jsonb, $3::uuid)", [PLATFORM, id, r[0].patient_id]);
    }).catch((e: unknown) => {
      throw e instanceof ApiError ? e : mapRefusal(e instanceof Error ? e.message : String(e));
    });
  }
  async endBreakGlass(t: string, id: string) {
    await this.call(t, "break_glass.end", "adm_break_glass_end($1)", [id]);
  }
  async reviewBreakGlass(t: string, id: string) {
    this.needFresh();
    await this.call(t, "break_glass.review", "adm_break_glass_review($1)", [id]);
  }
  flags(t: string) {
    return this.call<Flags>(t, "flag.list", "adm_flags('demo')");
  }
  featureRequests(t: string) {
    return this.call<FeatureRequest[]>(t, "feature.request_list", "adm_feature_requests()");
  }
  async requestFeatureChange(t: string, key: string, wanted: "on" | "off", note: string) {
    await this.call(t, "feature.change_requested", "adm_feature_request($1, $2, $3)", [key, wanted, note]);
  }
  async setFlag(t: string, key: string, value: boolean | string, tenantId: string | null = null) {
    this.needFresh();
    await this.call(t, "flag.set", "adm_flag_set($1, 'demo', $2, $3::jsonb)", [key, tenantId, JSON.stringify(value)]);
  }
  async clearFlag(t: string, key: string, tenantId: string | null = null) {
    this.needFresh();
    await this.call(t, "flag.clear", "adm_flag_clear($1, 'demo', $2)", [key, tenantId]);
  }
  tenants(t: string) {
    return this.call<TenantRow[]>(t, "tenant.list", "adm_tenants()");
  }
  // P4.1: the same adm_platform_list the API calls (migration 0057); registration and provider status are
  // server settings, so the demo has none (the cards are not drawn)
  readonly platform: PlatformAdminApiP43 = {
    list: async (t, kind, p) => {
      const r = await this.call<PlatformListResult & { next_offset: number | null }>(t, "platform.list_read", "adm_platform_list($1, $2::jsonb)", [
        kind,
        JSON.stringify({ status: p.status, q: p.q, sort: p.sort, limit: p.limit ?? 25, offset: Number(p.cursor ?? 0) }),
      ]);
      // P4.3: the demo is synthetic only, so Delete test data is on here (the server needs SAAS_FLAG_ADMIN_DELETION)
      return { ...r, ...(kind === "accounts" ? { test_deletion: true } : {}), next_cursor: r.next_offset === null || r.next_offset === undefined ? null : String(r.next_offset) };
    },
    // P4.3: the same adm_test_delete_preview, adm_test_delete, adm_retention_view and adm_retention_sweep the API
    // calls (migration 0059). The server signs the preview's digest into a token for 5 minutes; inside the browser
    // the demo carries the digest itself (the database still recomputes and compares it).
    testPreview: async (t, ids) => {
      if (ids.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) throw new ApiError(404, "not_found", "No such record.");
      const r = await this.call<Omit<TestPreview, "token" | "expires_at"> & { digest: string }>(t, "test_data.preview", "adm_test_delete_preview($1::uuid[])", [ids]);
      const { digest, ...rest } = r;
      return { ...rest, token: r.deletable ? digest : null, expires_at: new Date(Date.now() + 300_000).toISOString() };
    },
    testDelete: async (t, ids, token, phrase, reason) => {
      this.needFresh();
      return this.call<TestDeleteResult>(t, "test_data.delete", "adm_test_delete($1::uuid[], $2, $3, $4)", [ids, token, phrase.trim(), reason.trim()]);
    },
    retention: (t) => this.call<RetentionView>(t, "retention.view", "adm_retention_view()"),
    retentionSweep: async (t, reason) => {
      this.needFresh();
      return this.call<{ ok: boolean; erased: number }>(t, "retention.sweep", "adm_retention_sweep($1)", [reason.trim()]);
    },
    // P4.2: the same adm_lifecycle, adm_lifecycle_bulk, adm_account_details and adm_account_activity the API calls
    // (migration 0058); a change needs a fresh authenticator code, as on the server (the database checks it too)
    lifecycle: async (t, kind, id, action, reason) => {
      this.needFresh();
      const k = LIFE_KIND[kind];
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(404, "not_found", "No such record.");
      return this.call<LifecycleResult>(t, `${k}.${action}`, "adm_lifecycle($1, $2::uuid, $3, $4)", [k, id, action, reason.trim()]);
    },
    bulkArchive: async (t, kind, ids, reason) => {
      this.needFresh();
      if (ids.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) throw new ApiError(404, "not_found", "No such record.");
      return this.call<{ ok: boolean; rows: number; changed: number }>(t, "bulk.archive", "adm_lifecycle_bulk($1, $2::uuid[], $3)", [LIFE_KIND[kind], ids, reason.trim()]);
    },
    details: (t, id) => this.call<AccountDetails>(t, "account.details_read", "adm_account_details($1::uuid)", [id]),
    activity: async (t, id, cursor) => {
      const r = await this.call<{ items: AccountActivity["items"]; next_offset: number | null }>(t, "account.activity_read", "adm_account_activity($1::uuid, $2)", [id, Number(cursor ?? 0)]);
      return { items: r.items, next_cursor: r.next_offset === null || r.next_offset === undefined ? null : String(r.next_offset) };
    },
  };
  async createTenant(t: string, x: TenantIn) {
    this.needFresh();
    return (await this.call<{ id: string }>(t, "tenant.create", "adm_tenant_create($1::jsonb, true)", [JSON.stringify(x)])).id;
  }
  async setTenantStatus(t: string, id: string, status: "active" | "suspended") {
    this.needFresh();
    await this.call(t, "tenant.status", "adm_tenant_set_status($1, $2)", [id, status]);
  }

  /** The API asks for a fresh authenticator code before sensitive actions; so does the demo. */
  private needFresh() {
    if (!this.fresh()) throw new ApiError(403, "step_up_required", "Please enter your authenticator code again.");
  }
}
