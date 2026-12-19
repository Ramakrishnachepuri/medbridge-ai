// Demo-only patient and family adapter: the same pt_* / fam_* database functions the FastAPI routes call
// (db/migrations/0014_patient_family_workspace.sql), inside PGlite, as mb_app with the RLS context set per
// transaction. A refusal is audited with outcome "denied", as on the server. Synthetic data only.
// Ask runs in this tab: the same privacy guard (a personal question goes to no AI at all), then the
// patient library answer (saas/patient/askLibrary.ts, the port of ask_library.py, keyword retrieval).
import type { DemoDb } from "./db";
import { check as safetyCheck } from "../demo/safety";
import { DOCTORS } from "../app/proto/doctors";
import { sha256hex } from "../saas/clinical/logic";
import { askPatient, followupQuestion } from "../saas/patient/askLibrary";
import { confirmedChoice, countryFor, emergencyNumbers, emergencyText } from "../saas/patient/emergency";
import { ApiError } from "../saas/types";
import { ASK_TEXT, DRAFT_LABEL, LANG_NOTE } from "../saas/patient/i18n";
import { isPrivateQuestion } from "../saas/patient/logic";
import type { AccessHistory, Appointment, AskAnswer, AskOpts, BookIn, EmergencyNumbers, ConsentRow, Directory, FamilyLink, Grant, Lang, PatientApi, PatientHome, Person, Profile, Records, ReportIn, Slot, ValueFix } from "../saas/patient/types";
import { mapRefusal } from "./pgliteAdmin";

type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const ENV = "demo";

function refusal(msg: string): ApiError {
  const line = msg.split("\n")[0];
  if (line.startsWith("consent_required: ")) {
    const rest = line.slice("consent_required: ".length);
    return new ApiError(403, "consent_required", rest.charAt(0).toUpperCase() + rest.slice(1) + (rest.endsWith(".") ? "" : "."));
  }
  return mapRefusal(msg);
}

export class PglitePatient implements PatientApi {
  readonly offline = true;
  constructor(
    private db: DemoDb,
    private userId: string,
  ) {}

  private async tx<T>(fn: (q: Q) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE mb_app");
      await tx.query("SET LOCAL search_path = mb, public");
      await tx.query("SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.aal', 'aal1', true), set_config('app.break_glass', '', true), set_config('app.step_up', 'off', true)", [this.userId, PLATFORM]);
      return fn(async (sql, params) => (await tx.query<Row>(sql, params)).rows);
    });
  }

  private async call<T>(action: string, sql: string, params: unknown[] = []): Promise<T> {
    try {
      return await this.tx(async (q) => (await q(`SELECT ${sql} AS r`, params))[0].r as T);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const err = refusal(e instanceof Error ? e.message : String(e));
      await this.tx((q) =>
        q("INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, outcome, details) VALUES ($1, ctx_user(), (SELECT string_agg(role_code, ',') FROM memberships WHERE user_id = ctx_user() AND status = 'active'), $2, 'patient', 'denied', $3::jsonb)", [
          PLATFORM,
          action,
          JSON.stringify({ reason: err.code, status: err.status }),
        ]),
      ).catch(() => undefined);
      throw err;
    }
  }

  /** Names are UTF-8 in the demo (no field key in the browser); RLS decides which ones can be read. */
  private names(ids: string[]): Promise<Record<string, string>> {
    if (!ids.length) return Promise.resolve({});
    return this.tx(async (q) => Object.fromEntries((await q("SELECT id::text, convert_from(display_name_enc, 'UTF8') AS name FROM patients WHERE id = ANY($1::uuid[])", [ids])).map((r) => [r.id as string, r.name as string])));
  }

  async profiles() {
    const items = await this.call<Omit<Profile, "name">[]>("patient.profiles", "pt_profiles()");
    const n = await this.names(items.map((i) => i.id));
    return items.map((i) => ({ ...i, name: n[i.id] ?? "" }));
  }
  async home(pid: string) {
    const h = await this.call<PatientHome>("patient.home", "pt_home($1)", [pid]);
    // M10 final (gap 3): the same extra count the API adds (patient.py home)
    const waiting = await this.call<number | null>("patient.home", "pt_emergency_waiting($1)", [pid]);
    return { ...h, emergency_waiting: waiting, name: h.show_name ? ((await this.names([pid]))[pid] ?? null) : null };
  }
  records(pid: string) {
    return this.call<Records>("patient.records", "pt_records($1)", [pid]);
  }
  addReport(pid: string, r: ReportIn) {
    return this.call<{ id: string; values: number }>("report.add", "pt_report_add($1, $2::jsonb)", [pid, JSON.stringify(r)]);
  }
  correctValue(vid: string, v: ValueFix) {
    return this.call<{ id: string; flag: string; changed: string[] }>("report.value.correct", "pt_report_value_correct($1, $2::jsonb)", [vid, JSON.stringify(v)]);
  }
  async deleteReport(rid: string) {
    await this.call("report.delete", "pt_report_delete($1)", [rid]);
  }
  addMedicine(pid: string, name: string, schedule: string) {
    return this.call<{ id: string }>("medicine.add", "pt_medicine_add($1, $2, $3)", [pid, name, schedule]);
  }
  consents(pid: string) {
    return this.call<ConsentRow[]>("consent.list", "pt_consents($1)", [pid]);
  }
  async giveConsent(pid: string, purpose: string, lang: Lang) {
    await this.call("consent.give", "pt_consent_give($1, $2, $3)", [pid, purpose, lang]);
  }
  async withdrawConsent(cid: string) {
    await this.call("consent.withdraw", "pt_consent_withdraw($1)", [cid]);
  }
  grants(pid: string) {
    return this.call<Grant[]>("grant.list", "pt_grants($1)", [pid]);
  }
  async revokeGrant(gid: string) {
    await this.call("grant.revoke", "pt_grant_revoke($1)", [gid]);
  }
  familyLinks(pid: string) {
    return this.call<FamilyLink[]>("family.list", "pt_family_links($1)", [pid]);
  }
  invite(pid: string, email: string, relationship: string, scopes: string[], isNri: boolean, lang: Lang) {
    return this.call<{ id: string }>("family.invite", "pt_family_invite($1, $2, $3, $4::text[], $5, $6)", [pid, email, relationship, scopes, isNri, lang]);
  }
  async setScopes(id: string, scopes: string[]) {
    await this.call("family.scopes", "pt_family_scopes($1, $2::text[])", [id, scopes]);
  }
  async revokeLink(id: string) {
    await this.call("family.revoke", "pt_family_revoke($1)", [id]);
  }
  accessHistory(pid: string) {
    return this.call<AccessHistory>("access_history.read", "pt_access_history($1)", [pid]);
  }
  async refuseEmergency(id: string) {
    await this.call("break_glass.refuse", "pt_emergency_refuse($1)", [id]);
  }
  async people() {
    const items = await this.call<Person[]>("family.people", "fam_people()");
    const n = await this.names(items.filter((i) => i.show_name).map((i) => i.patient_id));
    return items.map((i) => ({ ...i, name: n[i.patient_id] ?? null }));
  }
  async accept(id: string) {
    await this.call("family.accept", "fam_accept($1)", [id]);
  }
  async directory(specialty = "", language = ""): Promise<Directory> {
    const items = await this.call<Directory["items"]>("directory.read", "pt_directory($1, $2, $3)", [ENV, specialty || null, language || null]);
    // K4 in the demo: the six draft profiles of the v2 prototype, labelled and never bookable.
    const drafts = DOCTORS.map((d) => ({ ...d, label: "draft" as const, label_text: DRAFT_LABEL, bookable: false as const }));
    return { items: items.map((i) => ({ ...i, bookable: true as const })), drafts, environment: ENV, synthetic_only: true };
  }
  slots(doctorId: string, days = 14) {
    return this.call<Slot[]>("directory.slots", "pt_slots($1, $2, $3)", [ENV, doctorId, days]);
  }
  appointments(pid: string) {
    return this.call<Appointment[]>("appointment.list", "pt_appointments($1)", [pid]);
  }
  private reason(text: string): Uint8Array | null {
    return text.trim() ? new TextEncoder().encode(text.trim()) : null;
  }
  book(pid: string, b: BookIn, key: string) {
    const p = { patient_id: pid, slot_id: b.slot_id, idempotency_key: key, consent: b.consent, language: b.language, share_reports: b.share_reports, share_medicines: b.share_medicines };
    return this.call<Appointment>("appointment.book", "pt_book($1, $2::jsonb, $3)", [ENV, JSON.stringify(p), this.reason(b.reason)]);
  }
  async cancel(id: string) {
    await this.call("appointment.cancel", "pt_cancel($1)", [id]);
  }
  rebook(id: string, b: BookIn, key: string) {
    const p = { slot_id: b.slot_id, idempotency_key: key, consent: b.consent, language: b.language, share_reports: b.share_reports, share_medicines: b.share_medicines };
    return this.call<Appointment>("appointment.rebook", "pt_rebook($1, $2, $3::jsonb, $4)", [ENV, id, JSON.stringify(p), this.reason(b.reason)]);
  }

  /** Same rule as the API (emergency.confirmed / country_for): the country the person confirmed, else the asker's own profile, else one they look after. */
  private async country(choice?: string | null): Promise<string | null> {
    if (choice) return confirmedChoice(choice);
    return this.tx(async (q) => {
      const profs = ((await q("SELECT pt_profiles() AS p"))[0].p ?? []) as { in_india: boolean; guardian: boolean }[];
      const mine = profs.find((x) => !x.guardian) ?? profs[0] ?? null;
      return countryFor(mine ? mine.in_india : null);
    });
  }

  async emergency(): Promise<EmergencyNumbers> {
    const country = await this.country();
    return { country, numbers: emergencyNumbers(country) };
  }

  async ask(question: string, lang: Lang, opts: AskOpts = {}): Promise<AskAnswer> {
    const q = question.split(/\s+/).filter(Boolean).join(" ");
    const earlier = (opts.history ?? []).map((x) => x.split(/\s+/).filter(Boolean).join(" ")).filter(Boolean).slice(-6);
    const base = { language: lang, language_note: lang === "en" ? null : LANG_NOTE, citations: [] as AskAnswer["citations"] };
    const audit = (action: string, details: Record<string, unknown>) =>
      this.tx((x) => x("INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, outcome, details) VALUES ($1, ctx_user(), (SELECT string_agg(role_code, ',') FROM memberships WHERE user_id = ctx_user() AND status = 'active'), $2, 'assistant', 'success', $3::jsonb)", [PLATFORM, action, JSON.stringify(details)]));
    const s = safetyCheck(q);
    if (s.emergency) {
      await audit("assistant.ask", { kind: "emergency", ai_used: false });
      const country = await this.country(opts.country);
      return { ...base, kind: "emergency", private: false, ai_used: false, answer: emergencyText(country, lang), emergency_country: country };
    }
    if (s.scope) {
      await audit("assistant.ask", { kind: "out_of_scope", ai_used: false });
      return { ...base, kind: "refusal", private: false, ai_used: false, answer: ASK_TEXT.scope[lang] };
    }
    if (isPrivateQuestion(q) || earlier.some(isPrivateQuestion)) {
      await audit("assistant.ask_private", { kind: "private", ai_used: false });
      return { ...base, kind: "private", private: true, ai_used: false, answer: ASK_TEXT.private[lang] };
    }
    const follow = followupQuestion(q, earlier);
    const res = askPatient(follow ?? q, lang, await this.country(opts.country));
    if (res.route === "fixed") {
      await audit("assistant.ask", { kind: "guidance", ai_used: false });
      return { ...base, kind: "guidance", private: false, ai_used: false, answer: res.answer, citations: res.citations };
    }
    const hex = await sha256hex(q);
    await this.tx(async (x) => {
      await x("INSERT INTO ai_runs (tenant_id, user_id, purpose, lane, provider, model, model_version, input_sha256, outcome) VALUES (ctx_tenant(), ctx_user(), 'ask', 'non_personal', 'keyword', $3, 'medlineplus-corpus-2026-12', decode($1, 'hex'), $2)", [hex, res.covered ? "ok" : "refused", res.route === "topic" ? "topic-aliases" : "bm25"]);
    });
    await audit("assistant.ask", { kind: "library", covered: res.covered, citations: res.citations.length, followup: follow !== null });
    return { ...base, followup: follow !== null, kind: res.covered ? "library" : "not_covered", private: false, ai_used: true, answer: res.covered ? res.answer : ASK_TEXT.notCovered[lang], citations: res.citations };
  }
}
