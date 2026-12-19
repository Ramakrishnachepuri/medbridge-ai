// Demo-only clinical adapter: the same SQL the FastAPI clinical routes run, inside PGlite, as
// mb_app (and mb_ai for AI drafts) with the RLS context set per transaction. The database
// triggers and policies make every decision, exactly as on the server. Synthetic data only.
import type { DemoDb } from "./db";
import { askKeyword, draftNoteMock, noteLabel, rxLabel, SCRIPTS, transcribeMock } from "../saas/clinical/logic";
import type { AskResult, Check, ClinicalApi, Dashboard, DoctorPatient, Med, MyHours, Note, PatientClinical, PatientRecord, Rx, Soap, TimelineItem, Transcript } from "../saas/clinical/types";
import { ApiError } from "../saas/types";

type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
export const DEMO_STEP_UP_CODE = "246810";

const NOTE_SQL =
  "SELECT n.id::text, n.encounter_id::text, n.patient_id::text, n.version, n.supersedes_id::text, n.status::text, n.provenance::text, n.ai_run_id::text," +
  " convert_from(n.body_enc, 'UTF8') AS body, n.approved_by_user_id::text AS approved_by, n.signed_by_user_id::text AS signed_by, n.signed_at::text," +
  " n.signature_ref, n.created_at::text, n.is_simulated, n.doctor_edited_at::text, d.display_name AS doctor_name, d.council, d.registration_number FROM clinical_notes n JOIN doctors d ON d.id = n.author_doctor_id";
const RX_SQL =
  "SELECT r.id::text, r.encounter_id::text, r.patient_id::text, r.status::text, r.provenance::text, convert_from(coalesce(r.diagnosis_enc, '\\x'::bytea), 'UTF8') AS diagnosis," +
  " convert_from(coalesce(r.advice_enc, '\\x'::bytea), 'UTF8') AS advice, r.rule_check_passed, r.checks_acknowledged, r.signed_by_user_id::text AS signed_by, r.signed_at::text," +
  " r.signature_ref, r.is_simulated, d.display_name AS doctor_name, d.council, d.registration_number, e.mode_used::text, encounter_is_follow_up(r.encounter_id) AS follow_up" +
  " FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id LEFT JOIN encounters e ON e.id = r.encounter_id";
const ITEM_SQL =
  "SELECT i.id::text, i.prescription_id::text, i.medicine_id::text, i.name_as_written, i.strength, i.dose_text, i.frequency_text, i.duration_days, i.instructions," +
  " i.tm_list_at_issue::text, i.provenance::text, i.doctor_reviewed FROM prescription_items i WHERE i.prescription_id = ANY($1::uuid[]) ORDER BY i.created_at, i.id";
const PROBLEM_SQL = "SELECT id::text, encounter_id::text, description, code, status FROM patient_problems WHERE patient_id = $1 ORDER BY status, created_at DESC";
const VITAL_SQL = "SELECT id::text, kind, value::float8 AS value, measured_at::text, source FROM patient_vitals WHERE patient_id = $1 ORDER BY measured_at DESC LIMIT 200";
const LIVE_REC = "SELECT rc.consent_id::text FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = $1 AND k.withdrawn_at IS NULL ORDER BY rc.created_at DESC LIMIT 1";

function noteRow(r: Row): Note {
  let body = {};
  try {
    body = r.body ? JSON.parse(String(r.body)) : {};
  } catch {
    body = {};
  }
  const n = { ...r, body } as unknown as Note;
  n.label = noteLabel(n);
  return n;
}
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
async function sha(b: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
}

export class PgliteClinical implements ClinicalApi {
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

  /** One transaction as `role` with the request context. Trigger refusals become ApiError 409. */
  private async as<T>(tenant: string, fn: (q: Q) => Promise<T>, role: "mb_app" | "mb_ai" = "mb_app"): Promise<T> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE ${role}`);
        await tx.query("SET LOCAL search_path = mb, public");
        await tx.query(
          "SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.aal', 'aal2', true), set_config('app.break_glass', '', true), set_config('app.step_up', $3, true)",
          [this.userId, tenant, this.fresh() ? "on" : "off"],
        );
        return fn(async (sql, params) => (await tx.query<Row>(sql, params)).rows);
      });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      if (/row-level security|permission denied/.test(msg)) throw new ApiError(403, "forbidden", "You do not have access to this.");
      if (/not found/.test(msg)) throw new ApiError(404, "not_found", "Not found.");
      throw new ApiError(409, "refused", msg.split("\n")[0]);
    }
  }
  private audit(q: Q, action: string, entity: string, id: string | null, patient: string | null, details: unknown = {}) {
    return q(
      "INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, entity_id, patient_id, details) VALUES (ctx_tenant(), ctx_user(), (SELECT string_agg(role_code, ',') FROM memberships WHERE user_id = ctx_user() AND status = 'active'), $1, $2, $3, $4, $5::jsonb)",
      [action, entity, id, patient, JSON.stringify(details)],
    );
  }
  private async encounter(q: Q, eid: string) {
    const r = await q("SELECT e.id::text, e.tenant_id::text, e.patient_id::text, e.doctor_id::text, e.status::text, (d.user_id = ctx_user()) AS mine FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.id = $1", [eid]);
    if (!r.length) throw new ApiError(404, "not_found", "Not found.");
    return r[0] as { id: string; tenant_id: string; patient_id: string; doctor_id: string; status: string; mine: boolean };
  }
  private async rx(q: Q, rid: string): Promise<Rx> {
    const r = await q(`${RX_SQL} WHERE r.id = $1`, [rid]);
    if (!r.length) throw new ApiError(404, "not_found", "Not found.");
    const out = r[0] as unknown as Rx;
    out.items = (await q(ITEM_SQL, [[rid]])) as unknown as Rx["items"];
    out.label = rxLabel(out);
    return out;
  }
  private async note(q: Q, nid: string): Promise<Note> {
    const r = await q(`${NOTE_SQL} WHERE n.id = $1`, [nid]);
    if (!r.length) throw new ApiError(404, "not_found", "Not found.");
    return noteRow(r[0]);
  }
  private async withItems(q: Q, rows: Row[]): Promise<Rx[]> {
    const rx = rows as unknown as Rx[];
    const items = rx.length ? await q(ITEM_SQL, [rx.map((r) => r.id)]) : [];
    for (const r of rx) {
      r.items = items.filter((i) => i.prescription_id === r.id) as unknown as Rx["items"];
      r.label = rxLabel(r);
    }
    return rx;
  }

  recordingNotice(lang: string) {
    return this.as("00000000-0000-0000-0000-000000000001", async (q) => {
      const r = await q("SELECT title, body, ai_written FROM consent_notices WHERE purpose = 'consult_recording' AND language = $1::lang_code ORDER BY version DESC LIMIT 1", [lang]);
      return (r[0] ?? { title: "", body: "", ai_written: false }) as { title: string; body: string; ai_written: boolean };
    });
  }
  /** M10 final (gap 6): the same database function the API calls. */
  myHours(t: string): Promise<MyHours> {
    return this.as(t, async (q) => (await q("SELECT dr_my_hours() AS r"))[0].r as unknown as MyHours);
  }
  dashboard(t: string): Promise<Dashboard> {
    return this.as(t, async (q) => {
      const d = (
        await q(
          "SELECT (SELECT count(*)::int FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.doctor_id = my_doctor_id() AND zone_day(s.starts_at, ctx_tz()) = ctx_today() AND a.status IN ('confirmed','checked_in','in_progress')) AS todays_appointments," +
            " (SELECT count(*)::int FROM encounters e WHERE e.doctor_id = my_doctor_id() AND e.started_at >= now() - interval '7 days') AS consultations_7d," +
            " (SELECT count(*)::int FROM encounters e WHERE e.doctor_id = my_doctor_id() AND e.status = 'open' AND EXISTS (SELECT 1 FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = e.id AND k.withdrawn_at IS NULL)) AS scribe_active," +
            " (SELECT count(*)::int FROM care_plan_items cp WHERE cp.tenant_id = ctx_tenant() AND cp.kind = 'follow_up' AND cp.status = 'open' AND cp.due_on <= ctx_today() + 14) AS follow_ups_due",
        )
      )[0] as unknown as Dashboard;
      d.pending_notes = (await q("SELECT id::text, patient_id::text, status::text FROM clinical_notes WHERE author_doctor_id = my_doctor_id() AND status IN ('ai_draft','draft') ORDER BY created_at")) as unknown as Dashboard["follow_ups"] & Dashboard["pending_notes"];
      d.follow_ups = (await q("SELECT id::text, patient_id::text, title, due_on::text FROM care_plan_items WHERE tenant_id = ctx_tenant() AND kind = 'follow_up' AND status = 'open' AND due_on IS NOT NULL ORDER BY due_on LIMIT 200")) as unknown as Dashboard["follow_ups"];
      await this.audit(q, "doctor.dashboard", "dashboard", null, null);
      return d;
    });
  }

  patients(t: string, query = ""): Promise<DoctorPatient[]> {
    return this.as(t, async (q) => {
      const s = query.trim().slice(0, 60);
      // M9: one row per patient (one grant per booked visit), as clinical.py doctor_patients
      const rows = await q(
        "WITH live AS (SELECT patient_id, scopes, valid_until FROM access_grants WHERE grantee_user_id = ctx_user() AND tenant_id = ctx_tenant() AND status = 'active' AND now() >= valid_from AND now() < valid_until)" +
          " SELECT l.patient_id::text, convert_from(p.display_name_enc, 'UTF8') AS name, p.dob::text, p.sex," +
          " (SELECT array_agg(DISTINCT sc ORDER BY sc) FROM live l2, unnest(l2.scopes) sc WHERE l2.patient_id = l.patient_id) AS scopes, max(l.valid_until)::text AS valid_until," +
          " (SELECT row_to_json(x) FROM (SELECT a.id, a.kind, a.mode, a.status, s.starts_at FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.patient_id = l.patient_id AND a.doctor_id = my_doctor_id() AND a.status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded') AND zone_day(s.starts_at, ctx_tz()) >= ctx_today() ORDER BY s.starts_at LIMIT 1) x) AS next_appointment" +
          " FROM live l JOIN patients p ON p.id = l.patient_id WHERE has_grant(l.patient_id, 'demographics') AND ($1 = '' OR convert_from(p.display_name_enc, 'UTF8') ILIKE '%' || $1 || '%')" +
          " GROUP BY l.patient_id, p.id ORDER BY 2",
        [s],
      );
      await this.audit(q, "doctor.patients.list", "patient", null, null, { count: rows.length });
      return rows as unknown as DoctorPatient[];
    });
  }

  record(t: string, pid: string): Promise<PatientRecord> {
    return this.as(t, async (q) => {
      const p = await q("SELECT id::text, convert_from(display_name_enc, 'UTF8') AS name, dob::text, sex, language::text FROM patients WHERE id = $1", [pid]);
      if (!p.length) throw new ApiError(404, "not_found", "Not found.");
      const areas = {} as PatientRecord["areas"];
      for (const a of ["reports", "medicines", "notes", "prescriptions"] as const) areas[a] = Boolean((await q("SELECT can_read($1, $2) AS ok", [pid, a]))[0].ok);
      const out = { patient: p[0], areas } as unknown as PatientRecord;
      if (areas.reports) out.reports = (await q("SELECT id::text, report_date::text, lab_name FROM reports WHERE patient_id = $1 ORDER BY report_date DESC", [pid])) as PatientRecord["reports"];
      if (areas.medicines) {
        out.medicines = (await q("SELECT id::text, name_as_written, schedule_text FROM patient_medications WHERE patient_id = $1 ORDER BY created_at", [pid])) as PatientRecord["medicines"];
        out.allergies = (await q("SELECT id::text, substance, reaction FROM patient_allergies WHERE patient_id = $1", [pid])) as PatientRecord["allergies"];
      }
      out.encounters = (await q(
        "SELECT e.id::text, e.mode_used::text, e.status::text, e.started_at::text, d.display_name AS doctor_name, (d.user_id = ctx_user()) AS mine, encounter_is_follow_up(e.id) AS follow_up," +
          " EXISTS (SELECT 1 FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = e.id AND k.withdrawn_at IS NULL) AS recording_consent FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.patient_id = $1 ORDER BY e.started_at DESC",
        [pid],
      )) as unknown as PatientRecord["encounters"];
      out.notes = (await q(`${NOTE_SQL} WHERE n.patient_id = $1 ORDER BY n.created_at DESC, n.version DESC`, [pid])).map(noteRow);
      out.prescriptions = await this.withItems(q, await q(`${RX_SQL} WHERE r.patient_id = $1 ORDER BY r.created_at DESC`, [pid]));
      out.care_plan = (await q("SELECT id::text, kind, title, due_on::text, status FROM care_plan_items WHERE patient_id = $1 ORDER BY due_on NULLS LAST, created_at", [pid])) as unknown as PatientRecord["care_plan"];
      out.problems = (await q(PROBLEM_SQL, [pid])) as unknown as PatientRecord["problems"];
      out.vitals = (await q(VITAL_SQL, [pid])) as unknown as PatientRecord["vitals"];
      out.attachments = (await q("SELECT a.id::text, a.encounter_id::text, a.report_id::text, r.report_date::text, r.lab_name, a.note FROM encounter_attachments a LEFT JOIN reports r ON r.id = a.report_id WHERE a.patient_id = $1 ORDER BY a.created_at", [pid])) as unknown as PatientRecord["attachments"];
      await this.audit(q, "patient.read", "patient", pid, pid, { view: "doctor_record" });
      return out;
    });
  }

  openEncounter(t: string, pid: string, mode: string, appt?: string | null) {
    return this.as(t, async (q) => {
      const r = await q("INSERT INTO encounters (tenant_id, patient_id, doctor_id, appointment_id, mode_used, consent_basis, identity_checked, age_checked) VALUES (ctx_tenant(), $1, my_doctor_id(), $2, $3, 'explicit', true, true) RETURNING id::text", [pid, appt ?? null, mode]);
      await this.audit(q, "encounter.open", "encounter", String(r[0].id), pid, { mode });
      return String(r[0].id);
    });
  }
  async closeEncounter(t: string, eid: string) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      await q("UPDATE encounters SET status = 'closed', ended_at = now() WHERE id = $1", [eid]);
      await this.audit(q, "encounter.close", "encounter", eid, e.patient_id);
    });
  }
  async recordingConsent(t: string, eid: string, language: string) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const c = await q(
        "INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) SELECT ctx_tenant(), p.id, coalesce(p.owner_user_id, p.guardian_user_id), 'consult_recording', '{}', (SELECT max(n.version) FROM consent_notices n WHERE n.purpose = 'consult_recording' AND n.language = $1::lang_code), $1::lang_code, 'verbal_recorded_by_doctor' FROM patients p WHERE p.id = $2 RETURNING id::text",
        [language, e.patient_id],
      );
      await q("INSERT INTO recording_consents (tenant_id, encounter_id, patient_id, consent_id, recorded_by_user_id) VALUES (ctx_tenant(), $1, $2, $3, ctx_user())", [eid, e.patient_id, c[0].id]);
      await this.audit(q, "scribe.consent", "consent", String(c[0].id), e.patient_id, { encounter: eid, language });
    });
  }
  async withdrawRecording(t: string, eid: string) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("UPDATE consents SET withdrawn_at = now() WHERE id IN (SELECT consent_id FROM recording_consents WHERE encounter_id = $1) AND withdrawn_at IS NULL RETURNING id", [eid]);
      await this.audit(q, "scribe.withdraw", "encounter", eid, e.patient_id, { withdrawn: r.length, transcript_deleted: true });
    });
  }
  transcript(t: string, eid: string, scriptId: string, source: "mock_script" | "browser_audio_mock", seconds: number): Promise<Transcript> {
    const tr = transcribeMock(scriptId);
    return this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const rc = await q(LIVE_REC, [eid]);
      if (!rc.length) throw new ApiError(409, "refused", "Record the patient's consent to recording first.");
      const seg = enc(tr.segments);
      const run = await q(
        "INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, model_version, is_simulated, consent_id, input_sha256, audio_seconds, outcome) VALUES (ctx_tenant(), ctx_user(), $1, $2, 'scribe_transcribe', 'personal', 'mock', 'scripted', '1', true, $3, $4, $5, 'ok') RETURNING id::text",
        [e.patient_id, eid, rc[0].consent_id, await sha(seg), seconds],
      );
      const r = await q(
        "INSERT INTO scribe_transcripts (tenant_id, encounter_id, patient_id, consent_id, ai_run_id, language, source, script_id, segments_enc, audio_seconds) VALUES (ctx_tenant(), $1, $2, $3, $4, $5::lang_code, $6, $7, $8, $9) RETURNING id::text",
        [eid, e.patient_id, rc[0].consent_id, run[0].id, tr.language, source, scriptId, seg, seconds],
      );
      await this.audit(q, "scribe.transcribe", "transcript", String(r[0].id), e.patient_id, { provider: "mock", model: "scripted", version: "1", simulated: true, audio_kept: false });
      return { id: String(r[0].id), language: tr.language, segments: tr.segments, label: "Simulated transcript (scripted, demo only), audio not kept", is_simulated: true };
    });
  }
  private async latestTranscript(t: string, eid: string) {
    return this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      if (!e.mine || e.status !== "open") throw new ApiError(409, "refused", "Only the treating doctor drafts on an open consultation.");
      const r = await q("SELECT consent_id::text, language::text, script_id, convert_from(segments_enc, 'UTF8') AS seg FROM scribe_transcripts WHERE encounter_id = $1 ORDER BY created_at DESC LIMIT 1", [eid]);
      if (!r.length) throw new ApiError(409, "refused", "There is no transcript for this consultation yet.");
      return { e, consent_id: String(r[0].consent_id), language: String(r[0].language), script_id: String(r[0].script_id), segments: JSON.parse(String(r[0].seg)) };
    });
  }
  async noteDraft(t: string, eid: string): Promise<Note> {
    const tr = await this.latestTranscript(t, eid);
    const raw = enc(draftNoteMock(tr));
    const nid = await this.as(
      t,
      async (q) => {
        const run = await q(
          "INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, model_version, is_simulated, consent_id, input_sha256, outcome) VALUES ($1, $2, $3, $4, 'scribe_note', 'personal', 'mock', 'soap-mock', '1', true, $5, $6, 'ok') RETURNING id::text",
          [tr.e.tenant_id, this.userId, tr.e.patient_id, eid, tr.consent_id, await sha(raw)],
        );
        const n = await q("INSERT INTO clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, ai_run_id, body_enc) VALUES ($1,$2,$3,$4,'ai_draft','ai',$5,$6) RETURNING id::text", [tr.e.tenant_id, eid, tr.e.patient_id, tr.e.doctor_id, run[0].id, raw]);
        return String(n[0].id);
      },
      "mb_ai",
    );
    return this.as(t, async (q) => {
      await this.audit(q, "note.ai_draft.create", "note", nid, tr.e.patient_id, { provider: "mock", model: "soap-mock", version: "1", simulated: true });
      const n = await this.note(q, nid);
      n.care_plan_suggestions = SCRIPTS.find((s) => s.id === tr.script_id)?.care_plan ?? [];
      return n;
    });
  }
  manualNote(t: string, eid: string, body: Soap) {
    return this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, body_enc) VALUES ($1,$2,$3,$4,'draft','human',$5) RETURNING id::text", [e.tenant_id, eid, e.patient_id, e.doctor_id, enc({ ...body, language: "en" })]);
      await this.audit(q, "note.create", "note", String(r[0].id), e.patient_id);
      return this.note(q, String(r[0].id));
    });
  }
  saveNote(t: string, nid: string, body: Soap) {
    return this.as(t, async (q) => {
      const n = await this.note(q, nid);
      const r = await q("UPDATE clinical_notes SET status = 'draft', body_enc = $1 WHERE id = $2 RETURNING id", [enc({ ...n.body, ...body }), nid]);
      if (!r.length) throw new ApiError(403, "forbidden", "You do not have access to this.");
      await this.audit(q, "note.edit", "note", nid, n.patient_id);
      return this.note(q, nid);
    });
  }
  approveNote(t: string, nid: string) {
    if (!this.fresh()) return Promise.reject(new ApiError(403, "step_up_required", "Please enter your authenticator code again."));
    return this.as(t, async (q) => {
      const n = await this.note(q, nid);
      const h = await q("SELECT note_approve_sign($1) AS h", [nid]);
      await this.audit(q, "note.approve_sign", "note", nid, n.patient_id, { hash: h[0].h, method: "demo_hash" });
      return this.note(q, nid);
    });
  }
  amendNote(t: string, nid: string, body: Soap) {
    return this.as(t, async (q) => {
      const n = await this.note(q, nid);
      const r = await q("SELECT note_amend($1, $2)::text AS id", [nid, enc({ ...body, language: "en" })]);
      await this.audit(q, "note.amend", "note", String(r[0].id), n.patient_id, { supersedes: nid });
      return this.note(q, String(r[0].id));
    });
  }
  async addCarePlan(t: string, eid: string, noteId: string, kind: string, title: string, dueOn: string | null) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO care_plan_items (tenant_id, patient_id, encounter_id, note_id, kind, title, due_on, created_by_user_id) VALUES (ctx_tenant(), $1, $2, $3, $4, $5, $6, ctx_user()) RETURNING id::text", [e.patient_id, eid, noteId, kind, title, dueOn]);
      await this.audit(q, "care_plan.add", "care_plan", String(r[0].id), e.patient_id);
    });
  }
  async addProblem(t: string, eid: string, description: string, code: string) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO patient_problems (tenant_id, patient_id, encounter_id, description, code, recorded_by_user_id) VALUES (ctx_tenant(), $1, $2, $3, nullif($4, ''), ctx_user()) RETURNING id::text", [e.patient_id, eid, description, code]);
      await this.audit(q, "problem.add", "problem", String(r[0].id), e.patient_id);
    });
  }
  async addVital(t: string, eid: string, kind: string, value: number) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO patient_vitals (tenant_id, patient_id, encounter_id, kind, value, source, recorded_by_user_id) VALUES (ctx_tenant(), $1, $2, $3, $4, 'doctor', ctx_user()) RETURNING id::text", [e.patient_id, eid, kind, value]);
      await this.audit(q, "vital.add", "vital", String(r[0].id), e.patient_id, { kind });
    });
  }
  async attach(t: string, eid: string, reportId: string, note: string) {
    await this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO encounter_attachments (tenant_id, encounter_id, patient_id, report_id, note, attached_by_user_id) VALUES (ctx_tenant(), $1, $2, $3, nullif($4, ''), ctx_user()) RETURNING id::text", [eid, e.patient_id, reportId, note]);
      await this.audit(q, "attachment.add", "attachment", String(r[0].id), e.patient_id);
    });
  }
  catalog(t: string) {
    return this.as(t, async (q) => (await q("SELECT id::text, generic_name, tm_list::text, drug_class, default_strength, tag_note FROM medicine_catalog ORDER BY generic_name")) as unknown as Med[]);
  }
  createRx(t: string, eid: string, diagnosis: string) {
    return this.as(t, async (q) => {
      const e = await this.encounter(q, eid);
      const r = await q("INSERT INTO prescriptions (tenant_id, encounter_id, patient_id, doctor_id, status, provenance, diagnosis_enc) VALUES ($1,$2,$3,$4,'draft','human', nullif(convert_to($5,'UTF8'), '\\x'::bytea)) RETURNING id::text", [e.tenant_id, eid, e.patient_id, e.doctor_id, diagnosis.trim()]);
      await this.audit(q, "rx.draft.create", "prescription", String(r[0].id), e.patient_id);
      return this.rx(q, String(r[0].id));
    });
  }
  async aiRx(t: string, eid: string): Promise<Rx> {
    const tr = await this.latestTranscript(t, eid);
    const sugg = SCRIPTS.find((s) => s.id === tr.script_id)?.suggested ?? [];
    const skipped: { medicine: string; reason: string }[] = [];
    const rid = await this.as(
      t,
      async (q) => {
        const run = await q("INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, model_version, is_simulated, consent_id, input_sha256, outcome) VALUES ($1,$2,$3,$4,'rx_suggest','personal','mock','rx-mock','1',true,$5,$6,'ok') RETURNING id::text", [tr.e.tenant_id, this.userId, tr.e.patient_id, eid, tr.consent_id, await sha(enc(sugg))]);
        const r = await q("INSERT INTO prescriptions (tenant_id, encounter_id, patient_id, doctor_id, status, provenance, ai_run_id) VALUES ($1,$2,$3,$4,'ai_draft','ai',$5) RETURNING id::text", [tr.e.tenant_id, eid, tr.e.patient_id, tr.e.doctor_id, run[0].id]);
        for (const s of sugg) {
          await q("SAVEPOINT item");
          try {
            await q("INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, strength, dose_text, frequency_text, duration_days, tm_list_at_issue, provenance, ai_run_id) SELECT $1, $2, m.id, m.generic_name, m.default_strength, $3, $4, $5, 'not_listed', 'ai', $6 FROM medicine_catalog m WHERE lower(m.generic_name) = lower($7)", [tr.e.tenant_id, r[0].id, s.dose, s.frequency, s.days, run[0].id, s.generic]);
            await q("RELEASE SAVEPOINT item");
          } catch (e) {
            await q("ROLLBACK TO SAVEPOINT item");
            skipped.push({ medicine: s.generic, reason: (e instanceof Error ? e.message : String(e)).split("\n")[0] });
          }
        }
        return String(r[0].id);
      },
      "mb_ai",
    );
    return this.as(t, async (q) => {
      await this.audit(q, "rx.ai_draft.create", "prescription", rid, tr.e.patient_id, { provider: "mock", model: "rx-mock", version: "1", simulated: true, skipped: skipped.length });
      return { ...(await this.rx(q, rid)), skipped };
    });
  }
  reviewRx(t: string, rid: string) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      await q("UPDATE prescriptions SET status = 'draft' WHERE id = $1 AND status = 'ai_draft'", [rid]);
      await this.audit(q, "rx.review", "prescription", rid, r.patient_id);
      return this.rx(q, rid);
    });
  }
  updateRx(t: string, rid: string, diagnosis: string, advice: string) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      await q("UPDATE prescriptions SET diagnosis_enc = nullif(convert_to($1,'UTF8'), '\\x'::bytea), advice_enc = nullif(convert_to($2,'UTF8'), '\\x'::bytea) WHERE id = $3", [diagnosis.trim(), advice.trim(), rid]);
      await this.audit(q, "rx.edit", "prescription", rid, r.patient_id);
      return this.rx(q, rid);
    });
  }
  addItem(t: string, rid: string, it: { medicine_id: string; dose: string; frequency: string; days: number | null }) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      await q("INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, strength, dose_text, frequency_text, duration_days, tm_list_at_issue, provenance, doctor_reviewed) SELECT ctx_tenant(), $1, m.id, m.generic_name, m.default_strength, $2, $3, $4, 'not_listed', 'human', true FROM medicine_catalog m WHERE m.id = $5", [rid, it.dose, it.frequency, it.days, it.medicine_id]);
      await this.audit(q, "rx.item.add", "prescription", rid, r.patient_id);
      return this.rx(q, rid);
    });
  }
  reviewItem(t: string, rid: string, iid: string, edits: { dose?: string; frequency?: string } = {}) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      await q("UPDATE prescription_items SET doctor_reviewed = true, dose_text = coalesce($3, dose_text), frequency_text = coalesce($4, frequency_text) WHERE id = $1 AND prescription_id = $2", [iid, rid, edits.dose ?? null, edits.frequency ?? null]);
      await this.audit(q, "rx.item.review", "prescription", rid, r.patient_id);
      return this.rx(q, rid);
    });
  }
  checks(t: string, rid: string) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      const c = (await q("SELECT rx_checks($1) AS c", [rid]))[0].c as Check[];
      await this.audit(q, "rx.checks", "prescription", rid, r.patient_id, { count: c.length });
      return c;
    });
  }
  approveRx(t: string, rid: string, ack: boolean) {
    if (!this.fresh()) return Promise.reject(new ApiError(403, "step_up_required", "Please enter your authenticator code again."));
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      const h = await q("SELECT rx_approve_sign($1, $2) AS h", [rid, ack]);
      await this.audit(q, "rx.approve_sign", "prescription", rid, r.patient_id, { hash: h[0].h, acknowledged: ack });
      await this.audit(q, "notify.simulated", "prescription", rid, r.patient_id, { text: "Your doctor has signed a prescription. Open MedBridge to see it." });
      return this.rx(q, rid);
    });
  }
  issueRx(t: string, rid: string, hex: string, bytes: number) {
    return this.as(t, async (q) => {
      const r = await this.rx(q, rid);
      const d = await q("SELECT rx_issue_demo($1, decode($2, 'hex'), $3)::text AS d", [rid, hex, bytes]);
      await this.audit(q, "rx.issue_demo", "prescription", rid, r.patient_id, { document: d[0].d, pdf_sha256: hex });
      return this.rx(q, rid);
    });
  }
  verifyRx(t: string, rid: string, hash: string) {
    return this.as(t, async (q) => Boolean((await q("SELECT rx_verify($1, $2) AS ok", [rid, hash.slice(0, 64)]))[0].ok));
  }
  async ask(t: string, question: string): Promise<AskResult> {
    const res = askKeyword(question);
    await this.as(t, async (q) => {
      await q("INSERT INTO ai_runs (tenant_id, user_id, purpose, lane, provider, model, model_version, input_sha256, outcome) VALUES (ctx_tenant(), ctx_user(), 'ask', 'non_personal', 'keyword', 'bm25', 'medlineplus-corpus-2026-12', $1, $2)", [await sha(new TextEncoder().encode(question)), res.covered ? "ok" : "refused"]);
      await this.audit(q, "assistant.ask", "assistant", null, null, { provider: "keyword", covered: res.covered, citations: res.citations.length });
    });
    return res;
  }
  patientClinical(t: string, pid: string): Promise<PatientClinical> {
    return this.as(t, async (q) => {
      const notes = (await q(`${NOTE_SQL} WHERE n.patient_id = $1 AND n.status IN ('signed','amended') ORDER BY n.signed_at DESC`, [pid])).map(noteRow);
      const prescriptions = await this.withItems(q, await q(`${RX_SQL} WHERE r.patient_id = $1 AND r.status IN ('signed','issued','revoked','superseded') ORDER BY r.signed_at DESC`, [pid]));
      const care_plan = (await q("SELECT id::text, kind, title, due_on::text, status FROM care_plan_items WHERE patient_id = $1 ORDER BY due_on NULLS LAST, created_at", [pid])) as unknown as PatientClinical["care_plan"];
      const problems = (await q(PROBLEM_SQL, [pid])) as unknown as PatientClinical["problems"];
      const vitals = (await q(VITAL_SQL, [pid])) as unknown as PatientClinical["vitals"];
      await this.audit(q, "clinical.read", "patient", pid, pid, { notes: notes.length, prescriptions: prescriptions.length });
      return { notes, prescriptions, care_plan, problems, vitals };
    });
  }
  async carePlanStatus(t: string, id: string, status: string) {
    await this.as(t, async (q) => {
      const r = await q("UPDATE care_plan_items SET status = $1 WHERE id = $2 RETURNING patient_id::text", [status, id]);
      if (!r.length) throw new ApiError(403, "forbidden", "You do not have access to this.");
      await this.audit(q, "care_plan.status", "care_plan", id, String(r[0].patient_id), { status });
    });
  }
  timeline(t: string, pid: string): Promise<TimelineItem[]> {
    return this.as(t, async (q) => {
      const rows = await q(
        "SELECT * FROM (SELECT 'consultation' AS kind, e.id::text, e.started_at AS at, d.display_name || ', ' || e.mode_used AS title, e.status::text AS status FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.patient_id = $1" +
          " UNION ALL SELECT 'note', n.id::text, coalesce(n.signed_at, n.created_at), 'Clinical note v' || n.version, n.status::text FROM clinical_notes n WHERE n.patient_id = $1 AND n.status <> 'discarded'" +
          " UNION ALL SELECT 'prescription', r.id::text, coalesce(r.signed_at, r.created_at), 'Prescription', r.status::text FROM prescriptions r WHERE r.patient_id = $1 AND r.status <> 'discarded'" +
          " UNION ALL SELECT 'report', r.id::text, r.report_date::timestamptz, coalesce(r.lab_name, 'Report'), 'confirmed' FROM reports r WHERE r.patient_id = $1" +
          " UNION ALL SELECT 'problem', x.id::text, x.created_at, x.description, x.status FROM patient_problems x WHERE x.patient_id = $1" +
          " UNION ALL SELECT 'vital', v.id::text, v.measured_at, v.kind || ' ' || v.value::text, v.source FROM patient_vitals v WHERE v.patient_id = $1" +
          " UNION ALL SELECT 'care_plan', cp.id::text, coalesce(cp.due_on::timestamptz, cp.created_at), cp.title, cp.status FROM care_plan_items cp WHERE cp.patient_id = $1) t ORDER BY at DESC LIMIT 300",
        [pid],
      );
      await this.audit(q, "timeline.read", "patient", pid, pid, { count: rows.length });
      return rows.map((r) => ({ ...r, at: String(r.at) })) as unknown as TimelineItem[];
    });
  }
}
