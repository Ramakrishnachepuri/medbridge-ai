// @vitest-environment node
// P4.1: the demo reads the Platform Admin lists through the same adm_platform_list (migration 0057) the API
// calls, in PGlite on the real migrations and the synthetic seed: platform admins only, default statuses,
// search of 2 to 64 characters, paging as an offset cursor, one audit row per read without the search text.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate, PERSONAS } from "./pglite";
import { PgliteAdmin } from "./pgliteAdmin";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const uid = (id: string) => PERSONAS.admin.find((p) => p.id === id)!.user_id;
let db: PGlite;
const as = (id: string) => new PgliteAdmin(db, uid(id));
const P = { status: "", q: "", sort: "newest" as const };

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("P4.1 platform lists in the demo (PGlite, same database function as the API)", () => {
  it("platform admin: each list opens on its default status with counts, and pages", async () => {
    const a = as("padmin1");
    const acc = await a.platform.list(PLATFORM, "accounts", P);
    expect(acc.status).toBe("active");
    expect(acc.items.length).toBeGreaterThan(0);
    expect(acc.counts.total).toBeGreaterThanOrEqual(acc.counts.active);
    expect(acc.items.every((r) => (r as { status: string }).status === "active")).toBe(true);
    expect((await a.platform.list(PLATFORM, "doctors", P)).status).toBe("waiting");
    const cl = await a.platform.list(PLATFORM, "clinics", P);
    expect(cl.status).toBe("active");
    expect(JSON.stringify(cl.items)).not.toMatch(/"kind":"platform"/);
    expect((await a.platform.list(PLATFORM, "applications", P)).status).toBe("pending");
    // paging: ten per page, the cursor is the next offset, the pages do not overlap
    const all = await a.platform.list(PLATFORM, "accounts", { ...P, status: "all", limit: 10 });
    if (all.counts.total > 10) {
      expect(all.next_cursor).toBe("10");
      const two = await a.platform.list(PLATFORM, "accounts", { ...P, status: "all", limit: 10, cursor: all.next_cursor! });
      const ids = new Set(all.items.map((r) => (r as { id: string }).id));
      expect(two.items.some((r) => ids.has((r as { id: string }).id))).toBe(false);
    } else expect(all.next_cursor).toBeNull();
  });

  it("search needs 2 to 64 characters, matches names and emails, and the audit row keeps only its length", async () => {
    const a = as("padmin1");
    await expect(a.platform.list(PLATFORM, "accounts", { ...P, q: "a" })).rejects.toMatchObject({ status: 409 });
    const r = await a.platform.list(PLATFORM, "accounts", { ...P, status: "all", q: "admin" });
    expect(r.items.length).toBeGreaterThan(0);
    for (const x of r.items as { email: string; display_name: string }[]) expect(`${x.email} ${x.display_name}`.toLowerCase()).toContain("admin");
    const audit = await db.query<{ details: Record<string, unknown> }>("SELECT details FROM mb.audit_log WHERE action = 'platform.list_read' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details).toMatchObject({ status: "all", search: true, search_length: 5 });
    expect(JSON.stringify(audit.rows[0].details)).not.toContain("admin");
  });

  it("nobody else reads them: a clinic admin and the platform auditor are refused", async () => {
    await expect(as("clinicadmin").platform.list(CLINIC, "accounts", P)).rejects.toMatchObject({ status: 403 });
    await expect(as("auditor").platform.list(PLATFORM, "accounts", P)).rejects.toMatchObject({ status: 403 });
  });
});
