// M9 WP-O: the seed's clock (seedClock.ts) names the queue day the seed really used, including the
// half hour from 16:30 to 17:00 UTC when "now + 2 hours" is already the next India day (CI 49594370019).
import { describe, expect, it } from "vitest";
import { indiaDay, seededFarahVisitDay, seededFarahVisitStart, truncHourUtc } from "./seedClock";

describe("seedClock", () => {
  it("rounds down to the UTC hour like date_trunc('hour', now())", () => {
    expect(truncHourUtc(new Date("2026-12-15T16:56:41.123Z")).toISOString()).toBe("2026-12-15T16:00:00.000Z");
    expect(seededFarahVisitStart(new Date("2026-12-15T16:56:41Z")).toISOString()).toBe("2026-12-15T18:00:00.000Z");
  });

  it("keeps the visit on Tue 15 Dec in India at 16:56 UTC, where now + 2 h already says Wed 16 Dec", () => {
    const at = new Date("2026-12-15T16:56:00Z");
    expect(seededFarahVisitDay(at)).toBe("2026-12-15"); // 18:00 UTC = 11:30 pm IST
    expect(indiaDay(new Date(at.getTime() + 2 * 3600_000))).toBe("2026-12-16"); // the old, wrong day
  });

  it("moves to the next India day once the rounded hour + 2 h passes India midnight", () => {
    expect(seededFarahVisitDay(new Date("2026-12-15T16:29:59Z"))).toBe("2026-12-15"); // 18:00 UTC
    expect(seededFarahVisitDay(new Date("2026-12-15T17:00:00Z"))).toBe("2026-12-16"); // 19:00 UTC = 00:30 IST
    expect(seededFarahVisitDay(new Date("2026-12-15T18:45:00Z"))).toBe("2026-12-16");
  });
});
