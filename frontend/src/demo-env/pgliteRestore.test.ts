// @vitest-environment node
// M9 restore: the demo adapter on the real migrations + seed in PGlite. The same database functions the
// API calls (0019 medicines, 0020 profiles, 0021 data rights) decide here too. Synthetic data only.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { PglitePatient } from "./pglitePatient";
import { PgliteRestore } from "./pgliteRestore";
import { PgliteClient } from "./pglite";
import { parseBackup } from "../saas/patient/importParse";

const ASHA = "10000000-0000-0000-0000-000000000001";
const MEENA = "10000000-0000-0000-0000-000000000003";
const STRANGER = "10000000-0000-0000-0000-00000000000c";
const P_ASHA = "20000000-0000-0000-0000-000000000001";
const LINK = "31000000-0000-0000-0000-000000000001";
let db: PGlite;
const rs = (u: string) => new PgliteRestore(db, u);
/** The identity check, as the person does it on the practice site (the code is shown on screen). */
async function fresh(u: string) {
  const r = rs(u);
  const st = await r.reauthStart();
  await r.reauthVerify(st.challenge_id!, st.demo_code!);
  return r;
}
const med = { name: "Metformin (synthetic)", strength: "500 mg", instructions: "1-0-1 after food", times: ["20:00", "08:00"], start_on: "", end_on: "", notes: "" };

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 90_000);

describe("restored medicines in the demo (PGlite)", () => {
  it("owner adds, edits, lists and deletes; every change is audited", async () => {
    const { id } = await rs(ASHA).saveMedicine(P_ASHA, med);
    let l = await rs(ASHA).medicines(P_ASHA);
    expect(l.items.find((m) => m.id === id)).toMatchObject({ strength: "500 mg", times: ["08:00", "20:00"], can_edit: true });
    await rs(ASHA).saveMedicine(P_ASHA, { ...med, strength: "1000 mg", end_on: "2027-01-31" }, id);
    l = await rs(ASHA).medicines(P_ASHA);
    expect(l.items.find((m) => m.id === id)).toMatchObject({ strength: "1000 mg", end_on: "2027-01-31" });
    await expect(rs(ASHA).saveMedicine(P_ASHA, { ...med, start_on: "2027-02-01", end_on: "2027-01-01" })).rejects.toMatchObject({ status: 409 });
    await rs(ASHA).deleteMedicine(id);
    expect((await rs(ASHA).medicines(P_ASHA)).items.some((m) => m.id === id)).toBe(false);
    const n = await db.query<{ action: string }>("SELECT action FROM mb.audit_log WHERE action LIKE 'medicine.%' ORDER BY id");
    expect(n.rows.map((r) => r.action)).toEqual(expect.arrayContaining(["medicine.add", "medicine.update", "medicine.delete"]));
  });

  it("a stranger sees nothing; family needs the medicines scopes", async () => {
    await expect(rs(STRANGER).medicines(P_ASHA)).rejects.toMatchObject({ status: 404 });
    await expect(rs(MEENA).medicines(P_ASHA)).rejects.toMatchObject({ status: 403 });
    await new PglitePatient(db, ASHA).setScopes(LINK, ["view_summary", "view_medicines"]);
    const l = await rs(MEENA).medicines(P_ASHA);
    expect([l.relation, l.can_edit, l.can_remind]).toEqual(["family", false, false]);
    await expect(rs(MEENA).saveMedicine(P_ASHA, med)).rejects.toMatchObject({ status: 403 });
  });

  it("in-app reminders turn on, fire into the person's notices without the medicine name, and turn off", async () => {
    const { id } = await rs(ASHA).saveMedicine(P_ASHA, med);
    const on = await rs(ASHA).setReminder(id, true, "Asia/Kolkata");
    expect(on.on).toBe(true);
    await db.query("UPDATE mb.reminders SET next_fire_at = now() - interval '1 hour' WHERE medication_id = $1", [id]);
    await rs(ASHA).medicines(P_ASHA); // opening the medicines fires due reminders
    const notes = await db.query<{ subject: string; body: string }>("SELECT subject, body FROM mb.notification_outbox WHERE template = 'medicine_reminder'");
    expect(notes.rows).toHaveLength(1);
    expect(notes.rows[0].body).not.toContain("Metformin");
    expect((await rs(ASHA).setReminder(id, false, "Asia/Kolkata")).on).toBe(false);
  });
});

describe("restored profiles in the demo (PGlite)", () => {
  const me = { kind: "self" as const, name: "Stranger (synthetic)", dob: "1990-05-04", age: null, relationship: "self" as const, language: "te" as const, sex: "" as const, in_india: true, conditions: "Thyroid (synthetic)", notes: "" };
  it("a new person makes their profile; it starts empty; edit works; others see nothing", async () => {
    const { id } = await rs(STRANGER).createProfile(me);
    const full = await rs(STRANGER).profile(id);
    expect([full.name, full.conditions, full.kind, full.dob]).toEqual(["Stranger (synthetic)", "Thyroid (synthetic)", "self", "1990-05-04"]);
    const rec = await new PglitePatient(db, STRANGER).records(id);
    expect([rec.reports, rec.medicines, rec.prescriptions]).toEqual([[], [], []]);
    await rs(STRANGER).updateProfile(id, { ...me, name: "Stranger Two (synthetic)", dob: "", age: 40 });
    expect((await rs(STRANGER).profile(id)).age_shown).toBe(40);
    await expect(rs(ASHA).profile(id)).rejects.toMatchObject({ status: 404 });
    await expect(rs(STRANGER).createProfile(me)).rejects.toMatchObject({ status: 409 });
    await expect(rs(STRANGER).createProfile({ ...me, kind: "dependent", relationship: "mother", dob: "2999-01-01" })).rejects.toMatchObject({ status: 409 });
  });
  it("a guardian adds a family profile; the switcher lists it after her own", async () => {
    const { id } = await rs(ASHA).createProfile({ ...me, kind: "dependent", name: "Amma (synthetic)", dob: "", age: 78, relationship: "mother" });
    const list = await new PglitePatient(db, ASHA).profiles();
    expect(list.map((p) => p.id)).toEqual([P_ASHA, id]);
    expect(list[1]).toMatchObject({ guardian: true, name: "Amma (synthetic)" });
    await expect(rs(MEENA).profile(id)).rejects.toMatchObject({ status: 404 });
  });
});


describe("restored data rights in the demo (PGlite)", () => {
  const amma = { kind: "dependent" as const, name: "Nani (synthetic)", dob: "", age: 80, relationship: "grandmother" as const, language: "te" as const, sex: "" as const, in_india: true, conditions: "", notes: "" };
  const report = { legacy_id: "v1:demo-r1", report_date: "2026-10-01", lab_name: "Sample Lab (synthetic)", values: [{ name: "Hemoglobin", value_text: "11.2", unit: "g/dL", ref_low: 12, ref_high: 15, unreadable: false }] };
  const imported = { ...med, legacy_id: "v1:demo-m1" };
  it("download my records: the person's own reports and medicines in the standard file, which loads back", async () => {
    const text = await new PgliteClient(db, ASHA).exportRecord(P_ASHA);
    const got = parseBackup(text);
    const rec = await new PglitePatient(db, ASHA).records(P_ASHA);
    expect(got.format).toBe("fhir");
    expect(got.people[0].key).toBe(P_ASHA);
    expect(got.people[0].reports).toHaveLength(rec.reports?.length ?? -1);
    const own = (await rs(ASHA).medicines(P_ASHA)).items.filter((m) => m.source !== "prescription");
    expect(got.people[0].medicines.map((m) => m.name).sort()).toEqual(own.map((m) => m.name).sort());
    await expect(new PgliteClient(db, MEENA).exportRecord(P_ASHA)).rejects.toMatchObject({ status: 403 });
    const a = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.audit_log WHERE action = 'fhir.export' AND patient_id = $1", [P_ASHA]);
    expect(a.rows[0].n).toBe(1);
  });
  it("a confirmed import adds what was ticked once; the same file again adds nothing", async () => {
    const { id } = await rs(ASHA).createProfile(amma);
    expect(await rs(ASHA).importRecords(id, { format: "v1_backup", reports: [report], medicines: [imported] })).toEqual({ reports: 1, values: 1, medicines: 1, skipped: 0 });
    expect(await rs(ASHA).importRecords(id, { format: "v1_backup", reports: [report], medicines: [imported] })).toEqual({ reports: 0, values: 0, medicines: 0, skipped: 2 });
    expect((await new PglitePatient(db, ASHA).records(id)).reports).toHaveLength(1);
    await expect(rs(STRANGER).importRecords(id, { format: "fhir", reports: [report], medicines: [] })).rejects.toMatchObject({ status: 404 });
    await expect(rs(ASHA).importRecords(id, { format: "fhir", reports: [{ ...report, legacy_id: "x", report_date: "2999-01-01" }], medicines: [] })).rejects.toMatchObject({ status: 409 });
  });
  it("every delete needs the identity check (code shown on this practice site) and the typed word", async () => {
    const list0 = await new PglitePatient(db, ASHA).profiles();
    const nani = list0.find((p) => p.name === "Nani (synthetic)")!.id;
    const r = rs(ASHA);
    await expect(r.erasePerson(nani, "DELETE")).rejects.toMatchObject({ status: 403, code: "step_up_required" });
    const st = await r.reauthStart();
    expect(st.method).toBe("email_code");
    expect(st.demo_code).toMatch(/^\d{6}$/);
    await expect(r.reauthVerify(st.challenge_id!, st.demo_code === "000000" ? "111111" : "000000")).rejects.toMatchObject({ status: 400 });
    await r.reauthVerify(st.challenge_id!, st.demo_code!);
    await expect(r.erasePerson(nani, "")).rejects.toMatchObject({ status: 409 });
    await expect(r.erasePerson(nani, "yes")).rejects.toMatchObject({ status: 409 });
    expect((await new PglitePatient(db, ASHA).profiles()).map((p) => p.id)).toContain(nani);
  });
  it("deleting one person removes theirs and nobody else's, and it leaves every list", async () => {
    const list0 = await new PglitePatient(db, ASHA).profiles();
    const nani = list0.find((p) => p.name === "Nani (synthetic)")!.id;
    const ashaMeds = (await rs(ASHA).medicines(P_ASHA)).items.length;
    expect(await rs(ASHA).retention()).toEqual({ kept_records: 0, keep_days: null });
    await expect((await fresh(MEENA)).erasePerson(P_ASHA, "DELETE")).rejects.toMatchObject({ status: 403 });
    const out = await (await fresh(ASHA)).erasePerson(nani, "తొలగించు");
    expect(out).toMatchObject({ status: "done", kept: ["audit"] });
    expect(out.deleted).toMatchObject({ reports: 1, medicines: 1 });
    expect((await new PglitePatient(db, ASHA).profiles()).map((p) => p.id)).not.toContain(nani);
    expect((await rs(ASHA).medicines(P_ASHA)).items).toHaveLength(ashaMeds);
    await expect(rs(ASHA).medicines(nani)).rejects.toMatchObject({ status: 404 });
    const dr = await db.query<{ status: string }>("SELECT status FROM mb.deletion_requests WHERE patient_id = $1", [nani]);
    expect(dr.rows).toEqual([{ status: "done" }]);
  });
  it("deleting parts of the records: only the ticked kind goes", async () => {
    const r = await fresh(ASHA);
    const before = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.reports WHERE patient_id = $1", [P_ASHA]);
    const out = await r.eraseItems(P_ASHA, ["medicines"], "DELETE");
    expect(out.deleted.medicines).toBeGreaterThan(0);
    expect((await rs(ASHA).medicines(P_ASHA)).items.filter((m) => m.source !== "prescription")).toEqual([]);
    const after = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.reports WHERE patient_id = $1", [P_ASHA]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
  it("deleting all my data erases what doctors wrote by default, and the account stays", async () => {
    const res = await (await fresh(ASHA)).eraseAll("DELETE");
    expect(res.map((r) => r.patient_id)).toContain(P_ASHA);
    expect(res.every((r) => r.status === "done")).toBe(true);
    const rx = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.prescriptions WHERE patient_id = $1", [P_ASHA]);
    expect(rx.rows[0].n).toBe(0);
    expect(await new PglitePatient(db, ASHA).profiles()).toEqual([]);
    const u = await db.query<{ status: string }>("SELECT status::text AS status FROM mb.users WHERE id = $1", [ASHA]);
    expect(u.rows[0].status).toBe("active");
  });
  it("permanently deleting the account closes the sign-in too", async () => {
    const r = await fresh(STRANGER);
    await expect(r.closeAccount("")).rejects.toMatchObject({ status: 409 });
    expect((await r.closeAccount("हटाएं")).closed).toBe(true);
    const u = await db.query<{ status: string }>("SELECT status::text AS status FROM mb.users WHERE id = $1", [STRANGER]);
    expect(u.rows[0].status).toBe("deleted");
  });
});
