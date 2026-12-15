// Demo-only data layer: the REAL db/migrations and the synthetic seed run inside PGlite
// (PostgreSQL compiled to WebAssembly), and every workspace query runs as mb_app with the RLS
// context set by SET LOCAL, exactly like the API. So the policies the demo shows are the same
// policies the server enforces. No network, no account, synthetic data only.
import type { DemoDb } from "./db";
import type { AdminApi } from "../saas/admin/types";
import type { ClinicalApi } from "../saas/clinical/types";
import { PgliteAdmin } from "./pgliteAdmin";
import { PgliteClinical } from "./pgliteClinical";
import { PglitePatient } from "./pglitePatient";
import { PgliteRestore } from "./pgliteRestore";
import { demoFhirExport } from "./pgliteExport";
import type { RestoreApi } from "../saas/patient/restoreTypes";
import type { PatientApi } from "../saas/patient/types";
export { demoSeedSql, migrate, MIGRATIONS, SEED, SEEDS } from "./migrations";
import { ApiError, type AccessEvent, type Area, type AreaResult, type Consent, type InAppNotice, type Me, type SaasClient, type WorkspaceHome, type Ws } from "../saas/types";

export const PLATFORM = "00000000-0000-0000-0000-000000000001";

export interface Persona {
  id: string;
  label: string;
  user_id: string;
}
// Simulated sign-in for the demo role switcher (synthetic seed users only).
export const PERSONAS: Record<Ws, Persona[]> = {
  patient: [
    { id: "asha", label: "Asha (patient)", user_id: "10000000-0000-0000-0000-000000000001" },
    { id: "ravi", label: "Ravi (patient)", user_id: "10000000-0000-0000-0000-000000000002" },
  ],
  family: [{ id: "meena", label: "Meena (daughter of Asha, lives abroad)", user_id: "10000000-0000-0000-0000-000000000003" }],
  doctor: [
    { id: "farah", label: "Dr Farah (clinic and group clinic)", user_id: "10000000-0000-0000-0000-000000000005" },
    { id: "kiran", label: "Dr Kiran (independent)", user_id: "10000000-0000-0000-0000-000000000004" },
  ],
  admin: [
    { id: "clinicadmin", label: "Clinic admin", user_id: "10000000-0000-0000-0000-000000000006" },
    { id: "orgadmin", label: "Group admin (all group clinics)", user_id: "10000000-0000-0000-0000-000000000007" },
    { id: "frontdesk", label: "Front desk (City Clinic)", user_id: "10000000-0000-0000-0000-000000000008" },
    { id: "billing", label: "Billing admin (City Clinic)", user_id: "10000000-0000-0000-0000-00000000000e" },
    { id: "padmin1", label: "Platform admin", user_id: "10000000-0000-0000-0000-000000000009" },
    { id: "padmin2", label: "Platform admin 2 (second reviewer)", user_id: "10000000-0000-0000-0000-00000000000a" },
    { id: "auditor", label: "Auditor (read only)", user_id: "10000000-0000-0000-0000-00000000000b" },
    { id: "kiran", label: "Dr Kiran (runs his own practice)", user_id: "10000000-0000-0000-0000-000000000004" },
  ],
};

type Row = Record<string, unknown>;

export class PgliteClient implements SaasClient {
  readonly kind = "pglite" as const;
  readonly clinical: ClinicalApi;
  readonly admin: AdminApi;
  readonly patient: PatientApi;
  readonly restore: RestoreApi;
  constructor(
    private db: DemoDb,
    private userId: string,
    private aal: "aal1" | "aal2" = "aal2", // demo personas are treated as having finished two-step sign-in
  ) {
    this.clinical = new PgliteClinical(db, userId);
    this.admin = new PgliteAdmin(db, userId);
    this.patient = new PglitePatient(db, userId);
    this.restore = new PgliteRestore(db, userId);
  }

  /** One transaction as mb_app with the request context, like medbridge.saas.db.tx. */
  private async as<T>(tenant: string, fn: (q: (sql: string, params?: unknown[]) => Promise<Row[]>) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE mb_app");
      await tx.query("SET LOCAL search_path = mb, public");
      await tx.query("SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.aal', $3, true), set_config('app.break_glass', '', true)", [this.userId, tenant, this.aal]);
      return fn(async (sql, params) => (await tx.query<Row>(sql, params)).rows);
    });
  }

  private audit(q: (sql: string, params?: unknown[]) => Promise<Row[]>, tenant: string, action: string, entity: string, patient: string | null, outcome = "success") {
    return q(
      "INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, patient_id, outcome) VALUES ($1, ctx_user(), (SELECT string_agg(role_code, ',') FROM memberships WHERE user_id = ctx_user() AND status = 'active'), $2, $3, $4, $5)",
      [tenant, action, entity, patient, outcome],
    );
  }

  /** M9 restore (row 36): "Download my records" in the demo, owner or guardian only, audited (pgliteExport.ts). */
  async exportRecord(patientId: string): Promise<string> {
    try {
      return await this.as(PLATFORM, async (q) => {
        const out = await demoFhirExport(q, patientId);
        await q("INSERT INTO audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, patient_id, outcome, details) VALUES ($1, ctx_user(), 'fhir.export', 'patient', $2::text, $3::uuid, 'success', $4::jsonb)", [PLATFORM, patientId, patientId, JSON.stringify({ adapter: "demo", counts: out.counts })]);
        return out.text;
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith("forbidden: ")) throw new ApiError(403, "no_access", "Only the person, or the one who looks after their profile, can download the whole record.");
      throw e;
    }
  }

  /** M7: my in-app notices, read under RLS exactly like GET /api/v2/me/notifications. */
  async notifications(): Promise<InAppNotice[]> {
    return this.as(PLATFORM, async (q) => (await q("SELECT pt_reminders_fire()"), await q("SELECT id::text, channel, template, subject, body, status, created_at::text, read_at::text FROM notification_outbox ORDER BY created_at DESC, id LIMIT 50")) as unknown as InAppNotice[]);
  }

  async me(): Promise<Me> {
    return this.as(PLATFORM, async (q) => {
      const ms = await q("SELECT m.tenant_id::text, m.role_code AS role, m.scope::text, r.requires_mfa FROM memberships m JOIN roles r ON r.code = m.role_code WHERE m.user_id = ctx_user() AND m.status = 'active' ORDER BY 1, 2");
      const names = await q("SELECT id::text, name, kind::text FROM tenants");
      const ws = await q("SELECT DISTINCT split_part(rp.permission_code, '.', 2) AS ws FROM role_permissions rp JOIN memberships m ON m.role_code = rp.role_code WHERE m.user_id = ctx_user() AND m.status = 'active' AND rp.permission_code LIKE 'workspace.%' ORDER BY 1");
      const u = await q("SELECT display_name FROM users WHERE id = ctx_user()");
      const tn = new Map(names.map((t) => [t.id as string, t]));
      const memberships = ms.map((m) => ({ tenant_id: m.tenant_id as string, tenant_name: String(tn.get(m.tenant_id as string)?.name ?? "Organisation"), tenant_kind: String(tn.get(m.tenant_id as string)?.kind ?? ""), role: m.role as string, scope: m.scope as string }));
      // the org admin's subtree clinics appear as their own entries
      for (const m of ms.filter((x) => x.scope === "subtree")) {
        const kids = await q("SELECT id::text FROM tenants WHERE parent_tenant_id = $1", [m.tenant_id]);
        for (const k of kids) memberships.push({ tenant_id: k.id as string, tenant_name: String(tn.get(k.id as string)?.name ?? "Clinic"), tenant_kind: "clinic", role: m.role as string, scope: "subtree" });
      }
      const need = ms.some((m) => m.requires_mfa);
      return { user_id: this.userId, display_name: String(u[0]?.display_name ?? ""), aal: this.aal, mfa_required: need, mfa_satisfied: !need || this.aal === "aal2", workspaces: ws.map((w) => w.ws as Ws), memberships };
    });
  }

  async home(ws: Ws, tenant: string): Promise<WorkspaceHome> {
    return this.as(tenant, async (q) => {
      const roles = (await q("SELECT DISTINCT m.role_code FROM memberships m JOIN tenants t ON t.id = $1 WHERE m.user_id = ctx_user() AND m.status = 'active' AND (m.tenant_id = $1 OR (m.scope = 'subtree' AND m.tenant_id = t.parent_tenant_id))", [tenant]).catch(() => [])).map((r) => r.role_code as string);
      const out: WorkspaceHome = { workspace: ws, tenant_id: tenant, roles };
      if (ws === "patient") {
        out.profiles = (await q("SELECT id::text, convert_from(display_name_enc, 'UTF8') AS name, dob::text FROM patients WHERE is_owner(id) AND status = 'active' ORDER BY created_at")) as WorkspaceHome["profiles"];
        out.active_consents = Number((await q("SELECT count(*)::int AS n FROM consents WHERE is_owner(patient_id) AND withdrawn_at IS NULL"))[0].n);
      } else if (ws === "family") {
        out.people = (await q("SELECT id::text, patient_id::text, relationship, scopes, status::text, is_nri FROM family_links WHERE member_user_id = ctx_user() AND status IN ('invited','active') ORDER BY created_at")) as WorkspaceHome["people"];
      } else if (ws === "doctor") {
        out.patients = (await q("SELECT patient_id::text, scopes, valid_until::text, source FROM access_grants WHERE grantee_user_id = ctx_user() AND tenant_id = ctx_tenant() AND status = 'active' AND now() < valid_until AND has_grant(patient_id, 'demographics')")) as WorkspaceHome["patients"];
      } else {
        out.appointments = (await q("SELECT id::text, doctor_name, mode::text, status::text, kind, starts_at::text FROM v_appointments_admin WHERE tenant_id = $1 ORDER BY starts_at", [tenant])) as WorkspaceHome["appointments"];
        out.member_count = Number((await q("SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1", [tenant]))[0].n);
      }
      await this.audit(q, tenant, `workspace.${ws}.open`, "workspace", null);
      return out;
    });
  }

  async consents(patientId: string): Promise<Consent[]> {
    return this.as(PLATFORM, async (q) => (await q("SELECT id::text, tenant_id::text, purpose::text, scopes, notice_version, language::text, given_at::text, withdrawn_at::text FROM consents WHERE patient_id = $1 ORDER BY given_at DESC, purpose", [patientId])) as unknown as Consent[]);
  }

  async withdrawConsent(consentId: string): Promise<void> {
    await this.as(PLATFORM, async (q) => {
      const r = await q("UPDATE consents SET withdrawn_at = now() WHERE id = $1 AND withdrawn_at IS NULL AND is_owner(patient_id) RETURNING patient_id::text", [consentId]);
      if (r.length) await this.audit(q, PLATFORM, "consent.withdraw", "consent", r[0].patient_id as string);
    });
  }

  async readArea(patientId: string, area: Area, tenant: string): Promise<AreaResult> {
    const sql = {
      reports: "SELECT id::text, report_date::text, lab_name FROM reports WHERE patient_id = $1",
      medicines: "SELECT id::text, name_as_written, schedule_text FROM patient_medications WHERE patient_id = $1",
      appointments: "SELECT a.id::text, a.status::text FROM appointments a WHERE a.patient_id = $1",
    }[area];
    return this.as(tenant, async (q) => {
      const rel = await q(
        "SELECT is_owner($1) OR EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = $1 AND f.member_user_id = ctx_user() AND f.status = 'active') OR EXISTS (SELECT 1 FROM access_grants g WHERE g.patient_id = $1 AND g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant() AND g.status = 'active') AS rel",
        [patientId],
      );
      if (!rel[0].rel) {
        await this.audit(q, tenant, `${area}.read`, area, patientId, "denied");
        return { status: 404, items: [] };
      }
      if (!(await q("SELECT can_read($1, $2) AS ok", [patientId, area]))[0].ok) {
        await this.audit(q, tenant, `${area}.read`, area, patientId, "denied");
        return { status: 403, items: [] };
      }
      const items = await q(sql, [patientId]);
      await this.audit(q, tenant, `${area}.read`, area, patientId);
      return { status: 200, items };
    });
  }

  async accessHistory(patientId: string): Promise<AccessEvent[]> {
    return this.as(PLATFORM, async (q) => {
      if (!(await q("SELECT is_owner($1) AS own", [patientId]))[0].own) return [];
      return (await q("SELECT occurred_at::text, action, outcome, actor_roles, (actor_user_id = ctx_user()) AS by_me FROM audit_log WHERE patient_id = $1 ORDER BY id DESC LIMIT 200", [patientId])) as unknown as AccessEvent[];
    });
  }
}
