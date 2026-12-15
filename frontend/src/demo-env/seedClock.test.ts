// Time-of-day RCA (M9 UI-2, CI run 49589711882): the seed puts Dr Farah's visit at the current UTC hour
// rounded down + 2 h; the specs used now + 2 h without the rounding, so between 16:30 and 17:00 UTC they
// looked for the visit on the next India day. These tests run the seed's OWN expression (read from
// db/seed/0001_synthetic.sql) in PGlite at every minute of a day, boundary minutes included, with the
// clock fixed by substitution, and compare it with the helper the specs now use.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { indiaDay, SEED_FARAH_SLOT_ID, seededFarahVisitDay, seededFarahVisitStart } from "./seedClock";

const ROOT = join(import.meta.dirname, "../../..");
const SEED = readFileSync(join(ROOT, "db/seed/0001_synthetic.sql"), "utf8");

/** The starts_at expression of the seeded Dr Farah slot, exactly as the seed file has it. */
function seedStartsAtExpr(): string {
  const row = SEED.split("\n").find((l) => l.includes(`('${SEED_FARAH_SLOT_ID}'`));
  if (!row) throw new Error("seeded Dr Farah slot not found in 0001_synthetic.sql");
  const body = row.trim().replace(/^\(/, "").replace(/\)[,;]?$/, "");
  const cols: string[] = [];
  let cur = "", depth = 0, quoted = false;
  for (const ch of body) {
    if (ch === "'") quoted = !quoted;
    else if (!quoted && ch === "(") depth++;
    else if (!quoted && ch === ")") depth--;
    if (ch === "," && !quoted && depth === 0) { cols.push(cur.trim()); cur = ""; } else cur += ch;
  }
  cols.push(cur.trim());
  return cols[4]; // (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status)
}

/** What the specs computed before the fix. */
const naiveDay = (t: Date) => indiaDay(new Date(t.getTime() + 2 * 3600_000));

let db: PGlite;
let rows: { t: Date; day: string; starts: Date }[];

beforeAll(async () => {
  db = new PGlite();
  const expr = seedStartsAtExpr();
  expect(expr).toMatch(/now\(\)/);
  const at = expr.replaceAll("now()", "t");
  const r = await db.query<{ t: Date; day: string; starts: Date }>(
    `SELECT t, ${at} AS starts, to_char((${at}) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day
       FROM generate_series('2026-12-15 00:00:00+00'::timestamptz, '2026-12-15 23:59:00+00'::timestamptz, interval '1 minute') t`,
  );
  rows = r.rows;
}, 60_000);
afterAll(async () => db?.close());

describe("seed clock (Dr Farah's seeded visit day)", () => {
  it("the seed's session runs in UTC, which date_trunc('hour') depends on", async () => {
    expect((await db.query<{ TimeZone: string }>("SHOW TimeZone")).rows[0].TimeZone).toBe("UTC");
    expect(seedStartsAtExpr()).toBe("date_trunc('hour', now()) + interval '2 hours'");
  });

  it("the helper matches the seed's own expression at every minute of the day", () => {
    expect(rows).toHaveLength(1440);
    for (const r of rows) {
      expect(seededFarahVisitStart(r.t).toISOString(), r.t.toISOString()).toBe(r.starts.toISOString());
      expect(seededFarahVisitDay(r.t), r.t.toISOString()).toBe(r.day);
    }
  });

  it("boundary 16:45 UTC: the seed puts the visit on the same India day, now + 2 h is the next one", () => {
    const t = new Date("2026-12-15T16:45:00Z");
    const seed = rows.find((r) => r.t.getTime() === t.getTime())!;
    expect(seed.day).toBe("2026-12-15"); // 18:00 UTC = 23:30 India time
    expect(seededFarahVisitDay(t)).toBe("2026-12-15");
    expect(naiveDay(t)).toBe("2026-12-16"); // 18:45 UTC = 00:15 India time: the old spec's wrong day
  });

  it("the old computation was wrong exactly from 16:30 to 16:59 UTC (the CI run's window)", () => {
    const wrong = rows.filter((r) => naiveDay(r.t) !== r.day).map((r) => r.t.toISOString().slice(11, 16));
    expect(wrong).toHaveLength(30);
    expect(wrong[0]).toBe("16:30");
    expect(wrong[29]).toBe("16:59");
  });

  it("no spec computes the seeded visit's queue day as now + 2 h again", () => {
    for (const dir of ["frontend/e2e-saas", "frontend/e2e-review"]) {
      for (const f of readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(".ts"))) {
        const src = readFileSync(join(ROOT, dir, f), "utf8");
        expect(/Date\.now\(\)\s*\+\s*2\s*\*\s*3600_?000/.test(src), `${dir}/${f}`).toBe(false);
      }
    }
  });
});
