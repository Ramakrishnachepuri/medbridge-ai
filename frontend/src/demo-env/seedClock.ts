// The synthetic seed's clock, in one place for the specs (M9 UI-2, time-of-day RCA).
//
// db/seed/0001_synthetic.sql seeds Dr Farah's booked visit (slot 12000000-...-000000000001) at
//   date_trunc('hour', now()) + interval '2 hours'
// in a UTC session (PGlite and the CI PostgreSQL both run with TimeZone UTC). That is the current
// UTC hour ROUNDED DOWN, plus two hours. The clinic queue is filtered by India date (Asia/Kolkata,
// UTC+05:30), so a spec that wants the visit's queue day must apply the same rounding: plain
// "now + 2 hours" lands on the next India day whenever the UTC time is between 16:30 and 17:00.
//
// No imports: the e2e specs (e2e-saas, e2e-review) and the unit test import this file directly.

/** Hours the seed adds to the rounded-down current hour for the Dr Farah visit. */
export const SEED_FARAH_VISIT_HOURS = 2;

/** The id of the seeded Dr Farah slot (its created_at is the seed's own now()). */
export const SEED_FARAH_SLOT_ID = "12000000-0000-0000-0000-000000000001";

/** date_trunc('hour', t) in a UTC session. */
export function truncHourUtc(t: Date): Date {
  const d = new Date(t.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

/** When the seed puts Dr Farah's visit, for a seed that ran at `seededAt`. */
export function seededFarahVisitStart(seededAt: Date): Date {
  return new Date(truncHourUtc(seededAt).getTime() + SEED_FARAH_VISIT_HOURS * 3600_000);
}

/** YYYY-MM-DD in India time (the clinic queue's day). */
export function indiaDay(t: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** The clinic queue day (India time) that holds the seeded Dr Farah visit, for a seed that ran at `seededAt`. */
export function seededFarahVisitDay(seededAt: Date): string {
  return indiaDay(seededFarahVisitStart(seededAt));
}
