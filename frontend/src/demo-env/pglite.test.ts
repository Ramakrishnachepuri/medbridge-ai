// @vitest-environment node
// The real migrations + synthetic seed in PGlite, read through the same client the demo uses.
// Proves the in-browser database enforces the same RLS as the server (C2, D4, E2, E5).
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate, PERSONAS, PgliteClient } from "./pglite";

const T = { platform: "00000000-0000-0000-0000-000000000001", clinic: "00000000-0000-0000-0000-0000000000c1", orgclinic: "00000000-0000-0000-0000-0000000000e2" };
const ASHA = "20000000-0000-0000-0000-000000000001";
const uid = (ws: keyof typeof PERSONAS, id: string) => PERSONAS[ws].find((p) => p.id === id)!.user_id;
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("demo database (PGlite) enforces the real RLS", () => {
  it("runs as a non-owner role with forced RLS", async () => {
    const r = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity");
    expect(r.rows[0].n).toBeGreaterThan(30);
  });
  it("patient sees own profile and consents; workspaces come from role permissions", async () => {
    const c = new PgliteClient(db, uid("patient", "asha"), "aal1");
    const me = await c.me();
    expect(me.workspaces).toEqual(["patient"]);
    const home = await c.home("patient", T.platform);
    expect(home.profiles?.map((p) => p.name)).toEqual(["Asha (synthetic)"]);
    expect((await c.consents(ASHA)).length).toBe(3);
  });
  it("doctor: grant applies in its own tenant only (C2)", async () => {
    const c = new PgliteClient(db, uid("doctor", "farah"));
    expect((await c.home("doctor", T.clinic)).patients?.length).toBe(1);
    expect((await c.home("doctor", T.orgclinic)).patients?.length).toBe(0);
    expect((await c.readArea(ASHA, "reports", T.orgclinic)).status).toBe(404);
  });
  it("clinic admin sees appointment metadata only (D4)", async () => {
    const appts = (await new PgliteClient(db, uid("admin", "clinicadmin")).home("admin", T.clinic)).appointments!;
    expect(appts.length).toBe(1);
    expect(Object.keys(appts[0]).sort()).toEqual(["doctor_name", "id", "kind", "mode", "starts_at", "status"]);
    expect((await new PgliteClient(db, uid("admin", "clinicadmin")).readArea(ASHA, "reports", T.clinic)).status).toBe(404);
  });
  it("family member: scope present 200, scope missing 403 (E2); platform admin gets 404", async () => {
    const f = new PgliteClient(db, uid("family", "meena"), "aal1");
    expect((await f.readArea(ASHA, "reports", T.platform)).status).toBe(200);
    expect((await f.readArea(ASHA, "medicines", T.platform)).status).toBe(403);
    expect((await new PgliteClient(db, uid("admin", "padmin1")).readArea(ASHA, "reports", T.platform)).status).toBe(404);
  });
  it("withdrawing consent cuts dependent access at once and shows in access history (E5, M3)", async () => {
    const asha = new PgliteClient(db, uid("patient", "asha"), "aal1");
    const doctor = new PgliteClient(db, uid("doctor", "farah"));
    expect((await doctor.readArea(ASHA, "reports", T.clinic)).status).toBe(200);
    await asha.withdrawConsent("30000000-0000-0000-0000-000000000003");
    expect((await doctor.readArea(ASHA, "reports", T.clinic)).status).toBe(404);
    await asha.withdrawConsent("30000000-0000-0000-0000-000000000002");
    expect((await new PgliteClient(db, uid("family", "meena"), "aal1").readArea(ASHA, "reports", T.platform)).status).toBe(404);
    const hist = await asha.accessHistory(ASHA);
    expect(hist.some((h) => !h.by_me && h.action === "reports.read" && h.outcome === "success")).toBe(true);
  });
  it("audit log stays append-only for the app role", async () => {
    await expect(db.transaction(async (tx) => (await tx.query("SET LOCAL ROLE mb_app"), await tx.query("DELETE FROM mb.audit_log")))).rejects.toThrow();
  });
});
