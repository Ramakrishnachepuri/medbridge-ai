// Age from a date of birth. Pure date arithmetic on the calendar date (YYYY-MM-DD) in the device's
// local time zone, so a birthday counts from local midnight, the same day the person sees on their
// phone. Never throws.
//
// Birthdays on 29 February: in a year without 29 February the birthday is treated as 1 March, so a
// person born on 2000-02-29 is still 25 on 2026-02-28 and turns 26 on 2026-03-01. (Day-by-day
// comparison gives exactly this: 28 February is before the 29th, 1 March is after it.)

/** Oldest age the app accepts, for a typed age and for an age worked out from a date of birth. */
export const MAX_AGE = 120;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD (rejects 2026-02-30, 2025-02-29, 1990-13-01). */
export function isValidIsoDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Today's local calendar date as YYYY-MM-DD. */
export function todayIso(now = new Date()): string {
  const y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, "0"), d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Whole years since `dob` on the local date of `now`: one less until this year's birthday has come. */
export function ageFromDob(dob: string, now = new Date()): number {
  const [y, m, d] = dob.split("-").map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age;
}

export type DobCheck = { ok: true; age: number } | { ok: false; error: "err_dob_invalid" | "err_dob_future" | "err_dob_old" };

/** Checks a date of birth and gives the age it makes, or the error key to show. */
export function checkDob(dob: string, now = new Date()): DobCheck {
  if (!isValidIsoDate(dob)) return { ok: false, error: "err_dob_invalid" };
  if (dob > todayIso(now)) return { ok: false, error: "err_dob_future" };
  const age = ageFromDob(dob, now);
  if (age > MAX_AGE) return { ok: false, error: "err_dob_old" };
  return { ok: true, age };
}

/** The age a date of birth makes, or null when the date is empty, not real, in the future or over the limit. */
export function computedAge(dob: string | null | undefined, now = new Date()): number | null {
  if (!dob) return null;
  const c = checkDob(dob, now);
  return c.ok ? c.age : null;
}
