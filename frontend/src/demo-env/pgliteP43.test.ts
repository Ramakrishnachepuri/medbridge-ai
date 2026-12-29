// @vitest-environment node
// P4.3: the demo runs Delete test data and the retention sweep through the same database functions the API calls
// (migration 0059: adm_test_delete_preview, adm_test_delete, adm_retention_view, adm_retention_sweep, and the Test
// tag in adm_platform_list), in PGlite on the real migrations and the synthetic seed. Fresh authenticator code,
// suspended accounts only, the typed words, the digest recomputed, the close path, audit rows with counts only.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate, PERSONAS } from "./pglite";
import { PgliteAdmin } from "./pgliteAdmin";
import { DEMO_STEP_UP_CODE } from "./pgliteClinical";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const all = [...PERSONAS.admin, ...PERSONAS.patient, ...PERSONAS.family, ...PERSONAS.doctor];
const uid = (id: string) => all.find((p) => p.id === id)!.user_id;
let db: PGlite;
const as = (id: string) => new PgliteAdmin(db, uid(id));
const P = { status: "", q: "", sort: "newest" as const };
const WHY = "synthetic demo check";

async function fresh(id: string) {
  const a = as(id);
  await a.stepUp(DEMO_STEP_UP_CODE);
  return a;
}
async function lastAudit(action: string) {
  return (await db.query<{ outcome: string; details: Record<string, unknown> }>("SELECT outcome, details FROM mb.audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1", [action])).rows[0];
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("P4.3 Delete test data in the demo (PGlite, same database functions as the API)", () => {
  it("the account list carries the Test tag from the verified rule and says Delete test data is on here", async () => {
    const r = (await as("padmin1").platform.list(PLATFORM, "accounts", { ...P, status: "all" })) as unknown as { items: { id: string; test: string | null; deletable: boolean }[]; test_deletion: boolean };
    expect(r.test_deletion).toBe(true);
    const ravi = r.items.find((x) => x.id === uid("ravi"))!;
    expect(ravi.test).not.toBeNull();
    expect(ravi.deletable).toBe(false); // active
    expect(r.items.find((x) => x.id === uid("padmin1"))!.test).toBeNull(); // platform staff never carry the tag
  });

  it("an active test account previews as not deletable and gets no token", async () => {
    const p = await as("padmin1").platform.testPreview!(PLATFORM, [uid("ravi")]);
    expect(p.deletable).toBe(false);
    expect(p.token).toBeNull();
    expect(p.accounts[0].verified).toBe(true);
    expect(p.phrases.en).toBe("DELETE 1 TEST ACCOUNT");
    expect((await lastAudit("test_data.preview")).details).toMatchObject({ rows: 1, deletable: false });
  });

  it("after Suspend: needs a fresh code and the typed words, then closes the account through the close path", async () => {
    const ravi = uid("ravi");
    const a = await fresh("padmin1");
    await a.platform.lifecycle!(PLATFORM, "accounts", ravi, "suspend", WHY);
    const p = await a.platform.testPreview!(PLATFORM, [ravi]);
    expect(p.deletable).toBe(true);
    expect(p.token).toBeTruthy();
    await expect(as("padmin1").platform.testDelete!(PLATFORM, [ravi], p.token!, p.phrases.en, WHY)).rejects.toMatchObject({ status: 403, code: "step_up_required" });
    await expect(a.platform.testDelete!(PLATFORM, [ravi], p.token!, "DELETE", WHY)).rejects.toMatchObject({ message: expect.stringMatching(/type the words/i) });
    await expect(a.platform.testDelete!(PLATFORM, [ravi], "0".repeat(32), p.phrases.en, WHY)).rejects.toMatchObject({ message: expect.stringMatching(/changed since the preview/i) });
    expect(await a.platform.testDelete!(PLATFORM, [ravi], p.token!, p.phrases.te, WHY)).toMatchObject({ ok: true, deleted: 1, left: 0 });
    const u = (await db.query<{ status: string; email: string }>("SELECT status::text, email::text FROM mb.users WHERE id = $1", [ravi])).rows[0];
    expect(u).toEqual({ status: "deleted", email: `${ravi}@closed.invalid` });
    const done = await lastAudit("test_data.delete");
    expect(done.outcome).toBe("success");
    expect(JSON.stringify(done.details)).not.toMatch(/@/);
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.deletion_tombstones WHERE user_id = $1", [ravi])).rows[0].n).toBe(1);
  });

  it("a platform admin cannot delete themselves or the other admin, and a non-admin cannot preview", async () => {
    const a = await fresh("padmin1");
    const p = await a.platform.testPreview!(PLATFORM, [uid("padmin2")]);
    expect(p.deletable).toBe(false);
    expect(p.accounts[0].checks.not_platform_staff).toBe(false);
    await expect(as("meena").platform.testPreview!(PLATFORM, [uid("padmin1")])).rejects.toMatchObject({ status: 403 });
  });

  it("the retention sweep: counts, a fresh code, then one audit row with the count", async () => {
    expect(await as("padmin1").platform.retention!(PLATFORM)).toMatchObject({ due: 0 });
    await expect(as("padmin1").platform.retentionSweep!(PLATFORM, WHY)).rejects.toMatchObject({ status: 403, code: "step_up_required" });
    const a = await fresh("padmin1");
    expect(await a.platform.retentionSweep!(PLATFORM, WHY)).toEqual({ ok: true, erased: 0 });
    expect((await lastAudit("retention.sweep")).details).toMatchObject({ erased: 0, reason: WHY });
  });
});
