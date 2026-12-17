// @vitest-environment node
// M4: the admin screens' demo adapter on the real migrations + seed in PGlite. The same adm_* database
// functions the API calls decide here too: two-person doctor verification, front desk without patient
// data, idempotent refunds, demo-only adapter flags, small-count suppression and tenant isolation.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate, PERSONAS } from "./pglite";
import { mapRefusal, PgliteAdmin } from "./pgliteAdmin";
import { DEMO_STEP_UP_CODE } from "./pgliteClinical";

const T = { platform: "00000000-0000-0000-0000-000000000001", clinic: "00000000-0000-0000-0000-0000000000c1", solo: "00000000-0000-0000-0000-0000000000d1", orgclinic: "00000000-0000-0000-0000-0000000000e2" };
const GOPAL = "40000000-0000-0000-0000-0000000000e3";
const APPT = "13000000-0000-0000-0000-000000000001";
const PAY = "15000000-0000-0000-0000-000000000001";
const uid = (id: string) => PERSONAS.admin.find((p) => p.id === id)!.user_id;
let db: PGlite;
const as = (id: string) => new PgliteAdmin(db, uid(id));
async function fresh(id: string) {
  const a = as(id);
  await a.stepUp(DEMO_STEP_UP_CODE);
  return a;
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("admin demo adapter (PGlite, same database functions as the API)", () => {
  it("maps database refusals like the API", () => {
    expect(mapRefusal("forbidden: you do not have access to this").status).toBe(403);
    expect(mapRefusal("not_found: no such doctor").status).toBe(404);
    expect(mapRefusal("step_up_required: please enter your authenticator code again").code).toBe("step_up_required");
    expect(mapRefusal("entitlement_missing: the plan allows 1 doctor seat(s)").code).toBe("entitlement_missing");
    // M10 BRAND-01: no "RSPRS AI" reaches a screen through a database refusal
    expect(mapRefusal("forbidden: only RSPRS AI platform admins can do this").message).toBe("Only MedBridge platform admins can do this.");
    expect(mapRefusal("forbidden: platform roles are given by RSPRS AI only").message).toBe("Platform roles are given by MedBridge only.");
    const r = mapRefusal("refused: the session must end after it starts");
    expect([r.status, r.message]).toEqual([409, "The session must end after it starts."]);
  });

  it("front desk sees the day's queue without patient data and checks in with a token (D4)", async () => {
    const fd = as("frontdesk");
    const day = (await db.query<{ d: string }>("SELECT to_char((s.starts_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS d FROM mb.appointments a JOIN mb.slots s ON s.id = a.slot_id WHERE a.id = $1", [APPT])).rows[0].d;
    const q = await fd.queue(T.clinic, day);
    const text = JSON.stringify(q);
    expect(q.items.map((i) => i.id)).toContain(APPT);
    expect(text).not.toMatch(/Asha|Ravi|Meena|20000000-0000-0000-0000-00000000000/);
    expect(await fd.checkIn(T.clinic, APPT)).toBe("C-1");
    await expect(fd.checkIn(T.clinic, APPT)).rejects.toMatchObject({ status: 409 });
    await expect(fd.checkIn(T.clinic, "13000000-0000-0000-0000-000000000002")).rejects.toMatchObject({ status: 404 });
    await expect(as("billing").queue(T.clinic)).rejects.toMatchObject({ status: 403 });
  });

  it("doctor verification needs every check and a different second reviewer (K1, K2)", async () => {
    const p1 = await fresh("padmin1");
    const p2 = await fresh("padmin2");
    await expect(p2.verifyDoctor(T.platform, GOPAL)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("2 check(s)") });
    await p1.recordCheck(T.platform, GOPAL, "telemedicine_course", "pass", null, null);
    await p1.recordCheck(T.platform, GOPAL, "blacklist_check", "pass", "https://example.test/synthetic/list", "Not listed");
    await expect(p1.verifyDoctor(T.platform, GOPAL)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("second reviewer") });
    await expect(as("padmin2").verifyDoctor(T.platform, GOPAL)).rejects.toMatchObject({ code: "step_up_required" });
    await p2.verifyDoctor(T.platform, GOPAL);
    const ds = await p2.doctors(T.platform, "verified");
    expect(ds.find((d) => d.id === GOPAL)?.checks_passed).toBe(6);
    // a clinic admin cannot record checks
    await expect(as("clinicadmin").recordCheck(T.clinic, GOPAL, "degree", "pass", null, null)).rejects.toMatchObject({ status: 403 });
  });

  it("refunds are idempotent, limited to what was paid, and need the billing role (L2)", async () => {
    const b = await fresh("billing");
    const r1 = await b.refund(T.clinic, PAY, 10000, "Synthetic goodwill refund", "demo-key-0001");
    expect(r1.status).toBe("processed");
    const r2 = await b.refund(T.clinic, PAY, 10000, "Synthetic goodwill refund", "demo-key-0001");
    expect([r2.id, r2.replay]).toEqual([r1.id, true]);
    await expect(b.refund(T.clinic, PAY, 50000, "Too much refund", "demo-key-0002")).rejects.toMatchObject({ status: 409 });
    expect((await b.payments(T.clinic))[0]).toMatchObject({ status: "partially_refunded", refunded_paise: 10000 });
    const sub = await b.subscription(T.clinic);
    expect([sub.billing_active, sub.checkout]).toEqual([false, null]);
    await expect((await fresh("clinicadmin")).refund(T.clinic, PAY, 100, "Not allowed here", "demo-key-0003")).rejects.toMatchObject({ status: 403 });
  });

  it("flags: platform admin only, demo uses mock adapters only, every change audited (L4, L5)", async () => {
    await expect((await fresh("clinicadmin")).setFlag(T.clinic, "scribe.enabled", true)).rejects.toMatchObject({ status: 403 });
    const p = await fresh("padmin1");
    await expect(p.setFlag(T.platform, "adapter.payment", "razorpay_test")).rejects.toMatchObject({ message: expect.stringContaining("mock adapters") });
    await p.setFlag(T.platform, "scribe.enabled", true, T.clinic);
    const mine = await as("clinicadmin").flags(T.clinic);
    expect(mine.editable).toBe(false);
    expect(mine.items.find((f) => f.key === "scribe.enabled")?.effective).toBe(true);
    expect((await as("orgadmin").flags(T.orgclinic)).items.find((f) => f.key === "scribe.enabled")?.effective).toBe(false);
    const audit = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.audit_log WHERE action = 'flag.set' AND outcome = 'success'")).rows[0].n;
    expect(audit).toBe(1);
  });

  it("analytics are counts only with small counts suppressed; isolation between tenants", async () => {
    const a = await as("clinicadmin").analytics(T.clinic, 30);
    expect(JSON.stringify(a)).not.toMatch(/Asha|Ravi|20000000-0000-0000-0000/);
    expect(Object.values(a.appointments_by_status).every((v) => v === "<5" || typeof v === "number")).toBe(true);
    const own = await as("clinicadmin").doctors(T.clinic);
    expect(own.every((d) => d.tenant_id === T.clinic)).toBe(true);
    await expect(as("clinicadmin").members(T.orgclinic)).rejects.toMatchObject({ status: 403 });
    const rows = await as("clinicadmin").audit(T.clinic, { limit: 200 });
    expect(rows.every((r) => r.tenant_id === T.clinic || r.actor_user_id === uid("clinicadmin"))).toBe(true);
  });

  it("refusals are audited with outcome denied", async () => {
    await expect(as("frontdesk").members(T.clinic)).rejects.toMatchObject({ status: 403 });
    const n = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.audit_log WHERE action = 'member.list' AND outcome = 'denied' AND actor_user_id = $1", [uid("frontdesk")])).rows[0].n;
    expect(n).toBeGreaterThanOrEqual(1);
  });
  it("M7: migration 0016 applies in PGlite; a clinic admin asks for a feature change, which changes nothing and is logged (tracker 7)", async () => {
    const applied = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'mb' AND p.proname IN ('adm_feature_request', 'adm_feature_requests')")).rows[0].n;
    expect(applied).toBe(2);
    const overrides = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.flag_overrides")).rows[0].n;
    const before = await overrides();
    const ca = as("clinicadmin");
    await ca.requestFeatureChange(T.clinic, "scribe.enabled", "off", "Synthetic: our doctors prefer typing");
    expect(await overrides()).toBe(before);
    const mine = await ca.featureRequests(T.clinic);
    expect(mine.map((i) => [i.key, i.wanted, i.by_me])).toEqual([["scribe.enabled", "off", true]]);
    await expect(ca.requestFeatureChange(T.clinic, "adapter.payment", "on", "")).rejects.toMatchObject({ status: 404 });
    await expect(as("frontdesk").requestFeatureChange(T.clinic, "scribe.enabled", "off", "")).rejects.toMatchObject({ status: 403 });
    const seen = await as("padmin1").featureRequests(T.platform);
    expect(seen.some((i) => i.tenant_name === "Synthetic City Clinic" && i.key === "scribe.enabled")).toBe(true);
  });
});
