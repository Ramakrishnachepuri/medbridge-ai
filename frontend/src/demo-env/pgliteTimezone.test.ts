// @vitest-environment node
// M9-TZ: the demo database on a FIXED clock. PGlite's now() reads Date.now(), so the test sets the
// instant: the seed moment in the window that broke CI run 49589711882 (16:45 UTC), then India's midnight
// (18:29:59 / 18:30:00 UTC), and checks that the seeded visit, the front desk's "today" and the doctor's
// "today" all follow that one clock in the clinic's zone, and that the database's slot rule for the days
// the US clocks change is the browser's (zone.ts daySlots).
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CLINIC_TZ, dayIn, daySlots, seedVisitStart } from "../saas/shell/zone";
import { migrate, PERSONAS } from "./pglite";
import { PgliteAdmin } from "./pgliteAdmin";
import { PgliteClinical } from "./pgliteClinical";
import { followPageClock } from "./workerProtocol";

const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const APPT = "13000000-0000-0000-0000-000000000001";
const SLOT = "12000000-0000-0000-0000-000000000001";
const Z = (s: string) => Date.parse(s);
const SEED_AT = Z("2026-12-15T16:45:00Z"); // 22:15 in India
let clock = SEED_AT;
let db: PGlite;
const real = Date.now.bind(Date);

beforeAll(async () => {
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db); // no seedNow: the seed takes the database's own now(), which is the fixed clock
}, 90_000);
afterAll(() => {
  vi.restoreAllMocks();
});

const one = async <T,>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0].v;
const uid = (ws: "admin" | "doctor", id: string) => PERSONAS[ws].find((p) => p.id === id)!.user_id;

describe("demo database on a fixed clock", () => {
  it("the database's clock is the test's", async () => {
    clock = SEED_AT;
    expect(await one<string>("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS v")).toBe("2026-12-15 16:45:00");
  });

  it("the seeded visit is the clinic's hour at the seed moment + 2 hours, from one clock (seed 0005)", async () => {
    const start = await one<Date>("SELECT starts_at AS v FROM mb.slots WHERE id = $1", [SLOT]);
    expect(start.getTime()).toBe(seedVisitStart(SEED_AT));
    expect(start.toISOString()).toBe("2026-12-15T18:30:00.000Z");
    expect(dayIn(start, CLINIC_TZ)).toBe("2026-12-16"); // the day the specs open in the queue
    // every 0004 open time is on India's calendar of that same moment: Dr Farah d=1 m=0 at 15:00 on 16 Dec
    expect((await one<Date>("SELECT starts_at AS v FROM mb.slots WHERE id = '12000000-0000-0000-0000-000000000510'")).toISOString()).toBe("2026-12-16T09:30:00.000Z");
  });

  it("the front desk's today turns over at India's midnight, not UTC's", async () => {
    const fd = new PgliteAdmin(db, uid("admin", "frontdesk"));
    clock = Z("2026-12-15T18:29:59Z");
    let q = await fd.queue(CLINIC);
    expect([q.day, q.timezone]).toEqual(["2026-12-15", "Asia/Kolkata"]);
    expect(q.items.map((i) => i.id)).not.toContain(APPT);
    clock = Z("2026-12-15T18:30:00Z");
    q = await fd.queue(CLINIC);
    expect(q.day).toBe("2026-12-16");
    expect(q.items.map((i) => i.id)).toContain(APPT);
  });

  it("the doctor's today counts the visit from India's midnight", async () => {
    const farah = new PgliteClinical(db, uid("doctor", "farah"));
    clock = Z("2026-12-15T18:29:59Z"); // the visit (00:00 on 16 Dec) is tomorrow in India
    expect((await farah.dashboard(CLINIC)).todays_appointments).toBe(0);
    clock = Z("2026-12-15T18:30:00Z");
    expect((await farah.dashboard(CLINIC)).todays_appointments).toBe(1);
    clock = Z("2026-12-15T23:00:00Z"); // still 16 Dec in India (04:30) while UTC is 15 Dec
    expect((await farah.dashboard(CLINIC)).todays_appointments).toBe(1);
  });

  it.each([
    ["2026-03-08", "01:00", "04:00", 30, "America/New_York"],
    ["2026-03-08", "01:00", "02:30", 30, "America/Chicago"],
    ["2026-11-01", "00:00", "03:00", 30, "America/New_York"],
    ["2026-11-01", "00:00", "03:00", 20, "America/Chicago"],
    ["2026-12-16", "09:00", "10:00", 20, "Asia/Kolkata"],
  ])("schedule_day_slots %s %s-%s every %i min in %s is the browser's daySlots", async (day, a, b, m, tz) => {
    const rows = (await db.query<{ s: Date; e: Date }>("SELECT starts_at AS s, ends_at AS e FROM mb.schedule_day_slots($1::date, $2::time, $3::time, $4, $5) ORDER BY 1", [day, a, b, m, tz])).rows;
    const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    expect(rows.map((r) => [r.s.getTime(), r.e.getTime()])).toEqual(daySlots(day, min(a), min(b), m, tz).map((r) => [r.starts_at, r.ends_at]));
  });
});

describe("the database worker follows the page's clock", () => {
  it("moves its clock when the page's differs by a second or more, and only then", () => {
    const target = { now: () => 0 };
    const t0 = real();
    expect(followPageClock(t0 + 3_600_000, () => t0, target)).toBe(3_600_000);
    expect(target.now()).toBe(t0 + 3_600_000);
    const untouched = { now: () => 42 };
    expect(followPageClock(t0 + 300, () => t0, untouched)).toBe(300);
    expect(untouched.now()).toBe(42);
  });
});
