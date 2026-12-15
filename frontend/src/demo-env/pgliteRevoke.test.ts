// @vitest-environment node
// M9 revoke (migration 0024) in PGlite: the practice site runs the same migrations, so a revocation made in
// the demo writes the same append-only revocation record, the demo's API role cannot read it, and the restore
// gate and replay behave as on PostgreSQL (tests_saas/test_m9_revoke_backup.py). Synthetic data only.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { PglitePatient } from "./pglitePatient";

const ASHA = "10000000-0000-0000-0000-000000000001";
const GRANT_FARAH = "32000000-0000-0000-0000-000000000001";
const LINK_MEENA = "31000000-0000-0000-0000-000000000001";
const CONSENT_STORAGE = "30000000-0000-0000-0000-000000000001";
let db: PGlite;

const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0]?.v;

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("revocation records and the restore gate (PGlite, same migrations as the API)", () => {
  it("each revocation in the demo writes one record, and the demo's API role cannot read or write them", async () => {
    const asha = new PglitePatient(db, ASHA);
    await asha.revokeGrant(GRANT_FARAH);
    await asha.revokeLink(LINK_MEENA);
    await asha.withdrawConsent(CONSENT_STORAGE);
    const rows = (await db.query<{ kind: string; target_id: string; revoked_by: string }>("SELECT kind, target_id, revoked_by FROM mb.revocation_records ORDER BY recorded_at")).rows;
    expect(rows).toEqual([
      { kind: "access_grant", target_id: GRANT_FARAH, revoked_by: ASHA },
      { kind: "family_link", target_id: LINK_MEENA, revoked_by: ASHA },
      { kind: "consent", target_id: CONSENT_STORAGE, revoked_by: ASHA },
    ]);
    await expect(db.query("UPDATE mb.revocation_records SET revoked_by = NULL")).rejects.toThrow(/append-only/);
    await expect(
      db.transaction(async (tx) => {
        await tx.query("SET LOCAL ROLE mb_app");
        await tx.query("SELECT count(*) FROM mb.revocation_records");
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("a sealed copy opens only through the replay, which re-applies the records and changes nothing a second time", async () => {
    const ledger = await one<Record<string, unknown>>(
      "SELECT jsonb_build_object('format', 'medbridge-restore-ledger', 'version', 1, 'tombstones', '[]'::jsonb," +
        " 'revocations', (SELECT jsonb_agg(jsonb_build_object('id', id, 'tenant_id', tenant_id, 'kind', kind, 'target_id', target_id, 'patient_id', patient_id, 'revoked_at', revoked_at, 'revoked_by', revoked_by)) FROM mb.revocation_records)) AS v",
    );
    await db.query("INSERT INTO mb_gate.restore_seal (id) VALUES (1)");
    expect(await one<boolean>("SELECT mb.restore_gate_open() AS v")).toBe(false);
    await expect(db.query("SELECT mb.restore_replay($1::jsonb)", [JSON.stringify({ format: "x" })])).rejects.toThrow(/not a MedBridge restore ledger/);
    expect(await one<boolean>("SELECT mb.restore_gate_open() AS v")).toBe(false);
    const out = await one<{ gate: string; was_sealed: boolean; revocations: Record<string, number> }>("SELECT mb.restore_replay($1::jsonb) AS v", [JSON.stringify(ledger)]);
    expect([out?.gate, out?.was_sealed, out?.revocations.skipped, out?.revocations.applied]).toEqual(["open", true, 3, 0]);
    expect(await one<boolean>("SELECT mb.restore_gate_open() AS v")).toBe(true);
    expect(await one<number>("SELECT mb.restore_unreplayed() AS v")).toBe(0);
    expect(await one<string>("SELECT status::text AS v FROM mb.access_grants WHERE id = $1", [GRANT_FARAH])).toBe("revoked");
  });
});
