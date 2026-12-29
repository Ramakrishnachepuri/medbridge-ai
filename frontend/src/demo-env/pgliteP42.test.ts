// @vitest-environment node
// P4.2: the demo runs the Platform Admin record lifecycle through the same database functions the API calls
// (migration 0058: adm_lifecycle, adm_lifecycle_bulk, adm_account_details, adm_account_activity, the Archived
// chip in adm_platform_list), in PGlite on the real migrations and the synthetic seed. Fresh authenticator code,
// suspend before archive, never yourself, never a protected account, bulk all or nothing (at most 25), audit rows.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate, PERSONAS } from "./pglite";
import { PgliteAdmin } from "./pgliteAdmin";
import { DEMO_STEP_UP_CODE } from "./pgliteClinical";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const all = [...PERSONAS.admin, ...PERSONAS.patient, ...PERSONAS.family, ...PERSONAS.doctor];
const uid = (id: string) => all.find((p) => p.id === id)!.user_id;
let db: PGlite;
const as = (id: string) => new PgliteAdmin(db, uid(id));
const P = { status: "", q: "", sort: "newest" as const };
const ids = (r: { items: unknown[] }) => r.items.map((x) => (x as { id: string }).id);
const WHY = "synthetic demo check";

async function fresh(id: string) {
  const a = as(id);
  await a.stepUp(DEMO_STEP_UP_CODE);
  return a;
}
async function lastAudit(action: string) {
  return (await db.query<{ outcome: string; details: Record<string, unknown>; entity_id: string | null }>("SELECT outcome, details, entity_id FROM mb.audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1", [action])).rows[0];
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("P4.2 record lifecycle in the demo (PGlite, same database functions as the API)", () => {
  it("a change needs a fresh authenticator code, as on the server", async () => {
    await expect(as("padmin1").platform.lifecycle!(PLATFORM, "accounts", uid("ravi"), "suspend", WHY)).rejects.toMatchObject({ status: 403, code: "step_up_required" });
  });

  it("Suspend, then Archive (Archived chip), Unarchive, Reactivate; each change writes one audit row with the reason", async () => {
    const a = await fresh("padmin1");
    const ravi = uid("ravi");
    await expect(a.platform.lifecycle!(PLATFORM, "accounts", ravi, "archive", WHY)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/suspend it first/i) });
    expect((await lastAudit("account.archive")).outcome).toBe("denied");
    expect(await a.platform.lifecycle!(PLATFORM, "accounts", ravi, "suspend", WHY)).toMatchObject({ ok: true, status: "suspended", changed: true });
    expect(await lastAudit("account.suspend")).toMatchObject({ outcome: "success", entity_id: ravi, details: { from: "active", to: "suspended", reason: WHY } });
    expect(ids(await a.platform.list(PLATFORM, "accounts", { ...P, status: "suspended" }))).toContain(ravi);
    expect(ids(await a.platform.list(PLATFORM, "accounts", P))).not.toContain(ravi);
    await a.platform.lifecycle!(PLATFORM, "accounts", ravi, "archive", WHY);
    const arch = await a.platform.list(PLATFORM, "accounts", { ...P, status: "archived" });
    expect(ids(arch)).toContain(ravi);
    expect(arch.items.find((x) => (x as { id: string }).id === ravi)).toMatchObject({ archived: true, status: "suspended" });
    expect(arch.counts.archived).toBeGreaterThanOrEqual(1);
    expect(ids(await a.platform.list(PLATFORM, "accounts", { ...P, status: "suspended" }))).not.toContain(ravi);
    // archived: no reactivate until it is unarchived
    await expect(a.platform.lifecycle!(PLATFORM, "accounts", ravi, "reactivate", WHY)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/unarchive it first/i) });
    await a.platform.lifecycle!(PLATFORM, "accounts", ravi, "unarchive", WHY);
    expect(ids(await a.platform.list(PLATFORM, "accounts", { ...P, status: "suspended" }))).toContain(ravi);
    expect(await a.platform.lifecycle!(PLATFORM, "accounts", ravi, "reactivate", WHY)).toMatchObject({ status: "active", changed: true });
    expect(ids(await a.platform.list(PLATFORM, "accounts", P))).toContain(ravi);
  });

  it("never your own account; the row says self so the screen hides its actions", async () => {
    const a = await fresh("padmin1");
    await expect(a.platform.lifecycle!(PLATFORM, "accounts", uid("padmin1"), "suspend", WHY)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/your own account/i) });
    const me = (await a.platform.list(PLATFORM, "accounts", { ...P, q: "padmin1" })).items.concat((await a.platform.list(PLATFORM, "accounts", P)).items).find((x) => (x as { id: string }).id === uid("padmin1"));
    expect(me).toMatchObject({ self: true, protected: false });
  });

  it("a protected platform admin account (set only from the owner's terminal) is refused and flagged on its row", async () => {
    const target = uid("padmin2");
    // the web role cannot protect an account
    await expect(
      db.transaction(async (tx) => {
        await tx.query("SET LOCAL ROLE mb_app");
        await tx.query("INSERT INTO mb.admin_record_state (entity_kind, entity_id, protected, protected_at) VALUES ('account', $1, true, now())", [target]);
      }),
    ).rejects.toThrow();
    // the owner's terminal (a transaction-only flag the bootstrap command sets) can
    await db.transaction(async (tx) => {
      await tx.query("SELECT set_config('app.owner_terminal', 'on', true)");
      await tx.query("INSERT INTO mb.admin_record_state (entity_kind, entity_id, protected, protected_at) VALUES ('account', $1, true, now())", [target]);
    });
    const a = await fresh("padmin1");
    await expect(a.platform.lifecycle!(PLATFORM, "accounts", target, "suspend", WHY)).rejects.toMatchObject({ status: 409, code: "protected_account" });
    const row = (await a.platform.list(PLATFORM, "accounts", P)).items.find((x) => (x as { id: string }).id === target);
    expect(row).toMatchObject({ protected: true });
    expect((await a.platform.list(PLATFORM, "accounts", P)) as unknown as { lock_armed: boolean }).toMatchObject({ lock_armed: true });
    expect((await a.platform.details!(PLATFORM, target)).protected).toBe(true);
    // put the demo database back for the tests below (owner's terminal only)
    await db.transaction(async (tx) => {
      await tx.query("SELECT set_config('app.owner_terminal', 'on', true)");
      await tx.query("DELETE FROM mb.admin_record_state WHERE entity_id = $1", [target]);
    });
  });

  it("bulk archive: 1 to 25 rows, all or nothing (a row in the wrong state names itself and nothing changes)", async () => {
    const a = await fresh("padmin1");
    const two = [uid("ravi"), uid("meena")];
    for (const u of two) await a.platform.lifecycle!(PLATFORM, "accounts", u, "suspend", WHY);
    const tooMany = Array.from({ length: 26 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    await expect(a.platform.bulkArchive!(PLATFORM, "accounts", tooMany, WHY)).rejects.toMatchObject({ status: 409 });
    // Asha is still active: the whole request is refused and names her row
    await expect(a.platform.bulkArchive!(PLATFORM, "accounts", [...two, uid("asha")], WHY)).rejects.toMatchObject({ status: 409, message: expect.stringContaining(uid("asha")) });
    expect(ids(await a.platform.list(PLATFORM, "accounts", { ...P, status: "archived" }))).not.toContain(two[0]);
    expect(await a.platform.bulkArchive!(PLATFORM, "accounts", two, WHY)).toMatchObject({ ok: true, rows: 2, changed: 2 });
    expect(await lastAudit("bulk.archive")).toMatchObject({ outcome: "success", details: { rows: 2, changed: 2, reason: WHY } });
    const arch = ids(await a.platform.list(PLATFORM, "accounts", { ...P, status: "archived" }));
    for (const u of two) expect(arch).toContain(u);
  });

  it("applications and doctors are archived only when decided (or rejected, suspended, practice closed); never suspended here", async () => {
    const a = await fresh("padmin1");
    // two synthetic applications (the seed has none): one pending, one rejected by the other platform admin
    const pend = "30000000-0000-0000-0000-0000000000a1";
    const rej = "30000000-0000-0000-0000-0000000000a2";
    await db.query(
      `INSERT INTO mb.onboarding_applications (id, kind, email, details, status, reviewed_by, reviewed_at) VALUES
         ($1, 'doctor', 'p42.pending@example.test', '{"full_name": "P42 Pending (synthetic)"}', 'pending', NULL, NULL),
         ($2, 'doctor', 'p42.rejected@example.test', '{"full_name": "P42 Rejected (synthetic)"}', 'rejected', $3, now())`,
      [pend, rej, uid("padmin2")],
    );
    await expect(a.platform.lifecycle!(PLATFORM, "applications", pend, "archive", WHY)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/decide the application first/i) });
    expect(await a.platform.lifecycle!(PLATFORM, "applications", rej, "archive", WHY)).toMatchObject({ ok: true, archived: true, changed: true });
    const apps = await a.platform.list(PLATFORM, "applications", { ...P, status: "archived" });
    expect(ids(apps)).toEqual([rej]);
    expect(ids(await a.platform.list(PLATFORM, "applications", { ...P, status: "rejected" }))).not.toContain(rej);
    const doc = (await a.platform.list(PLATFORM, "doctors", { ...P, status: "all" })).items[0] as { id: string };
    await expect(a.platform.lifecycle!(PLATFORM, "doctors", doc.id, "suspend", WHY)).rejects.toMatchObject({ status: 409 });
  });

  it("View details (no clinical content) and View activity (newest first, no details values), both audited", async () => {
    const a = await fresh("padmin1");
    const ravi = uid("ravi");
    const d = await a.platform.details!(PLATFORM, ravi);
    expect(d).toMatchObject({ id: ravi, self: false, protected: false });
    expect(Object.keys(d.linked).sort()).toEqual(["applications", "doctor_records", "patient_profiles"]);
    expect(JSON.stringify(d)).not.toMatch(/diagnos|prescri|vitals|note_text/i);
    expect((await lastAudit("account.details_read")).entity_id).toBe(ravi);
    const act = await a.platform.activity!(PLATFORM, ravi);
    expect(act.items.length).toBeGreaterThan(0);
    expect(act.items.map((x) => x.action)).toContain("account.suspend");
    for (const x of act.items) expect(Object.keys(x).sort()).toEqual(["action", "actor", "by_self", "occurred_at", "outcome"]);
    const times = act.items.map((x) => Date.parse(x.occurred_at));
    expect([...times].sort((p, q) => q - p)).toEqual(times);
    expect((await lastAudit("account.activity_read")).entity_id).toBe(ravi);
  });

  it("nobody else changes or reads them: a clinic admin and the platform auditor are refused", async () => {
    const c = await fresh("clinicadmin");
    await expect(c.platform.lifecycle!(CLINIC, "accounts", uid("ravi"), "suspend", WHY)).rejects.toMatchObject({ status: 403 });
    const au = await fresh("auditor");
    await expect(au.platform.lifecycle!(PLATFORM, "accounts", uid("ravi"), "suspend", WHY)).rejects.toMatchObject({ status: 403 });
    await expect(au.platform.details!(PLATFORM, uid("ravi"))).rejects.toMatchObject({ status: 403 });
    await expect(au.platform.activity!(PLATFORM, uid("ravi"))).rejects.toMatchObject({ status: 403 });
  });
});
