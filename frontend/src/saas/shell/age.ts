// One age rule for the SaaS front end and the database (CI #528 UAT-01 defect, 2027-01-01): a person's age
// in whole years is counted on the calendar day in India (CLINIC_TZ, Asia/Kolkata), the same day the
// database counts on (mb.pt_age, migration 0020: (now() AT TIME ZONE 'Asia/Kolkata')::date). Before this, the
// profile form counted on the device's own date, so from 00:00 India time to the device's midnight (18:30 to
// 24:00 UTC for a device on UTC) a person whose birthday it was in India saw one age while typing and
// another after saving.
//
// The birthday, 29 February and 0 to 120 rules stay the v1.1.1 ones in app/lib/age.ts (frozen, unchanged):
// this file only hands those rules a clock whose local calendar day is the India day.
import { ageFromDob, computedAge } from "../../app/lib/age";
import { CLINIC_TZ, dayIn } from "./zone";

/** The zone whose calendar day ages are counted on, client and server. */
export const AGE_ZONE = CLINIC_TZ;

/** The India calendar day (YYYY-MM-DD) of an instant: the day ages are counted on. */
export function ageDay(now: Date = new Date()): string {
  return dayIn(now, AGE_ZONE);
}

/** A Date at local noon on the India calendar day of `now`, for the v1.1.1 rules that read Date getters. */
export function ageClock(now: Date = new Date()): Date {
  const [y, m, d] = ageDay(now).split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

/** The age a date of birth makes today in India, or null when it is empty, not real, in the future or over 120. */
export function ageYears(dob: string | null | undefined, now: Date = new Date()): number | null {
  return computedAge(dob, ageClock(now));
}

/** Whole years since a YYYY-MM-DD date of birth on the India day of `now` (no range checks). */
export function ageYearsUnchecked(dob: string, now: Date = new Date()): number {
  return ageFromDob(dob, ageClock(now));
}
