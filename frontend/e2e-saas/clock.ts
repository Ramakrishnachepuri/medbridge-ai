// M9-TZ: the page's clock for demo specs that look at the seeded visit. The demo database and its seed
// follow the page's clock (WorkerDb sends it to the database worker), so a spec that pins the clock knows
// the exact seed moment and works out the visit's day with the same helper the seed's formula mirrors
// (db/seed/0005_seed_clock.sql, mb.seed_visit_start), never with its own "now + 2 hours".
import type { Page } from "@playwright/test";
import { CLINIC_TZ, dayIn, floorHourIn, seedVisitStart } from "../src/saas/shell/zone";

const pinned = new WeakMap<Page, number>();

/** Five minutes past the clinic's current hour: the seed's hour cannot change while the page boots. */
export function steadyNow(now = Date.now()): number {
  return floorHourIn(now, CLINIC_TZ) + 5 * 60_000;
}

/** Sets the page's clock (time then runs on from there) before the page opens; returns the moment. */
export async function pinClock(page: Page, at: number = steadyNow()): Promise<number> {
  await page.clock.setSystemTime(at);
  pinned.set(page, at);
  return at;
}

/** The clinic's calendar day (YYYY-MM-DD) of the visit seeded at `seedAt`. */
export const seededVisitDay = (seedAt: number): string => dayIn(seedVisitStart(seedAt), CLINIC_TZ);

/** The seeded visit's day for a page whose clock pinClock set (the seed runs when the page opens). */
export function seededVisitDayOf(page: Page): string {
  const at = pinned.get(page);
  if (at === undefined) throw new Error("pinClock(page) first: the seeded visit's day depends on the seed moment");
  return seededVisitDay(at);
}
