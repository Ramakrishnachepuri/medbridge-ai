// Demo-only adapter for the M9 restored patient features: the same database functions the FastAPI
// routes call (0019 medicines, 0020 profiles, 0021 data rights), inside PGlite, as mb_app with the RLS
// context set per transaction. A refusal is audited with outcome "denied", as on the server. Names and
// profile notes are UTF-8 in the demo (no field key in the browser). Medicine information comes from
// the public NIH/FDA services with the bundled saved copy as the fallback (only the name is sent), as
// in the v1 app. A delete needs the same two checks as on the server: a fresh identity check (on this
// practice site the code is shown on screen, there is no email) and the typed word; the database checks
// both again (app.step_up and the word). Synthetic data only.
import type { DemoDb } from "./db";
import { medicines as lookupMedicines } from "../demo/medicines";
import { ApiError } from "../saas/types";
import type { EraseKind, EraseResult, ImportPayload, ImportResult, MedicineIn, MedicineList, ProfileFull, ProfileIn, ReauthStart, RestoreApi, RetentionView } from "../saas/patient/restoreTypes";
import { mapRefusal } from "./pgliteAdmin";

type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const utf8 = (s: string) => (s ? new TextEncoder().encode(s) : null);

function refusal(msg: string): ApiError {
  const line = msg.split("\n")[0];
  if (line.startsWith("consent_required: ")) return new ApiError(403, "consent_required", line.slice(18));
  return mapRefusal(msg);
}

export class PgliteRestore implements RestoreApi {
  /** Practice site: the identity check before a delete (no email here, so the code is shown on screen). */
  private challenge: { id: string; code: string; at: number } | null = null;
  private freshAt = 0;
  constructor(
    private db: DemoDb,
    private userId: string,
  ) {}

  private fresh() {
    return Date.now() - this.freshAt < 5 * 60_000;
  }

  private tx<T>(fn: (q: Q) => Promise<T>, stepUp = false): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE mb_app");
      await tx.query("SET LOCAL search_path = mb, public");
      await tx.query("SELECT set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.aal', 'aal1', true), set_config('app.break_glass', '', true), set_config('app.step_up', $3, true)", [this.userId, PLATFORM, stepUp && this.fresh() ? "on" : "off"]);
      return fn(async (sql, params) => (await tx.query<Row>(sql, params)).rows);
    });
  }

  private async call<T>(action: string, sql: string, params: unknown[] = [], before?: string, stepUp = false): Promise<T> {
    try {
      return await this.tx(async (q) => {
        if (before) await q(before);
        return (await q(`SELECT ${sql} AS r`, params))[0].r as T;
      }, stepUp);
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

  // ---------------- WP-M medicines ----------------
  medicines(pid: string) {
    return this.call<MedicineList>("medicines.read", "pt_medicines($1)", [pid], "SELECT pt_reminders_fire()");
  }
  saveMedicine(pid: string, m: MedicineIn, id?: string) {
    return this.call<{ id: string }>("medicine.save", "pt_medicine_save($1, $2, $3::jsonb)", [pid, id ?? null, JSON.stringify(m)]);
  }
  async deleteMedicine(mid: string) {
    await this.call("medicine.delete", "pt_medicine_delete($1)", [mid]);
  }
  setReminder(mid: string, on: boolean, timezone: string) {
    return this.call<{ on: boolean; next_at?: string }>("reminder.set", "pt_reminder_set($1, $2, $3)", [mid, on, timezone]);
  }
  async medicineInfo(query: string) {
    const q = query.trim().toLowerCase();
    if (!/^[a-z][a-z -]{1,59}$/.test(q)) throw new ApiError(422, "query_not_allowed", "Type only the medicine name, in letters.");
    const r = await lookupMedicines([q]);
    const v = r.medicines[0];
    await this.tx((x) => x("SELECT adm_audit(platform_tenant(), 'medicine_info.lookup', 'medicine_info', NULL, $1::jsonb)", [JSON.stringify({ found: Boolean(v?.found), origin: v?.origin })])).catch(() => undefined);
    return v;
  }

  // ---------------- WP-P profiles ----------------
  async profile(pid: string): Promise<ProfileFull> {
    const p = await this.call<Omit<ProfileFull, "name" | "conditions" | "notes">>("patient.profile", "pt_profile_get($1)", [pid]);
    const enc = await this.tx(async (q) => (await q("SELECT convert_from(display_name_enc, 'UTF8') AS name, CASE WHEN notes_enc IS NULL THEN '' ELSE convert_from(notes_enc, 'UTF8') END AS notes FROM patients WHERE id = $1", [pid]))[0]);
    const extra = enc?.notes ? (JSON.parse(String(enc.notes)) as { conditions?: string; notes?: string }) : {};
    return { ...p, name: String(enc?.name ?? ""), conditions: extra.conditions ?? "", notes: extra.notes ?? "" };
  }
  private notesBlob(p: ProfileIn) {
    return p.conditions.trim() || p.notes.trim() ? utf8(JSON.stringify({ conditions: p.conditions.trim(), notes: p.notes.trim() })) : null;
  }
  private body(p: ProfileIn) {
    const { name: _n, conditions: _c, notes: _x, ...rest } = p;
    void [_n, _c, _x]; // the name and notes travel as their own (sealed on the server) values
    return JSON.stringify(rest);
  }
  async createProfile(p: ProfileIn) {
    const id = crypto.randomUUID();
    return this.call<{ id: string }>("patient.create", "pt_profile_create($1, $2::jsonb, $3, $4)", [id, this.body(p), utf8(p.name.trim()) ?? new Uint8Array(), this.notesBlob(p)]);
  }
  async updateProfile(pid: string, p: ProfileIn) {
    await this.call("patient.update", "pt_profile_update($1, $2::jsonb, $3, $4)", [pid, this.body(p), utf8(p.name.trim()) ?? new Uint8Array(), this.notesBlob(p)]);
  }

  // ---------------- WP-D data rights ----------------
  importRecords(pid: string, p: ImportPayload) {
    return this.call<ImportResult>("record.import", "pt_import($1, $2::jsonb)", [pid, JSON.stringify(p)]);
  }
  async reauthStart(): Promise<ReauthStart> {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    this.challenge = { id: crypto.randomUUID(), code, at: Date.now() };
    return { method: "email_code", challenge_id: this.challenge.id, demo_code: code };
  }
  async reauthVerify(challengeId: string, code: string) {
    const c = this.challenge;
    const ok = !!c && c.id === challengeId && c.code === code.trim() && Date.now() - c.at < 10 * 60_000;
    await this.tx((q) => q("SELECT adm_audit(platform_tenant(), 'session.reauth', 'auth', ctx_user()::text, '{}'::jsonb, NULL, $1)", [ok ? "success" : "denied"])).catch(() => undefined);
    if (!ok) throw new ApiError(400, "code_invalid", "That code is not right.");
    this.challenge = null;
    this.freshAt = Date.now();
  }
  /** Throws inside the async call, so a refusal is a rejected promise like every other refusal. */
  private gate(): void {
    if (!this.fresh()) throw new ApiError(403, "step_up_required", "Please confirm it is you again before deleting.");
  }
  async eraseItems(pid: string, kinds: EraseKind[], word: string) {
    this.gate();
    return this.call<EraseResult>("patient.erase_items", "pt_erase_items($1, $2::text[], $3)", [pid, kinds, word], undefined, true);
  }
  async erasePerson(pid: string, word: string) {
    this.gate();
    return this.call<EraseResult>("patient.erase", "pt_erase_person($1, $2)", [pid, word], undefined, true);
  }
  async eraseAll(word: string) {
    this.gate();
    return this.call<EraseResult[]>("patient.erase_all", "pt_erase_all($1)", [word], undefined, true);
  }
  async closeAccount(word: string) {
    this.gate();
    return this.call<{ closed: boolean }>("account.close", "pt_close_account($1)", [word], undefined, true);
  }
  async retention(): Promise<RetentionView> {
    const v = await this.call<{ marked: number; max_days: number | null }>("data_rights.read", "pt_retention_view()");
    return { kept_records: Number(v.marked ?? 0), keep_days: v.max_days ?? null };
  }
}
