// Profile validation. Returns error keys (translated by the UI), never throws.
import type { Profile } from "./model";
import { RELATIONSHIPS } from "./model";
import { ageFromDob, checkDob, isValidIsoDate, MAX_AGE } from "../lib/age";

export type ProfileInput = Pick<Profile, "name" | "age" | "dob" | "relationship" | "language" | "sex" | "conditions" | "notes">;
export type ProfileErrors = Partial<Record<"name" | "age" | "dob" | "relationship" | "language", string>>;

export { ageFromDob, isValidIsoDate, todayIso } from "../lib/age";

export function validateProfile(p: ProfileInput, now = new Date()): ProfileErrors {
  const e: ProfileErrors = {};
  if (!p.name || !p.name.trim()) e.name = "err_name_required";
  else if (p.name.trim().length > 60) e.name = "err_name_long";
  // A typed age that is not a number (such as "-" or "1-2") is wrong, not missing.
  const typedBadAge = typeof p.age === "number" && Number.isNaN(p.age);
  const hasAge = p.age !== null && p.age !== undefined && !Number.isNaN(p.age);
  const hasDob = !!p.dob;
  if (!hasAge && !hasDob && !typedBadAge) e.age = "err_age_or_dob";
  if (typedBadAge || (hasAge && (!Number.isInteger(p.age) || (p.age as number) < 0 || (p.age as number) > MAX_AGE))) e.age = "err_age_range";
  if (hasDob) {
    const c = checkDob(p.dob!, now);
    if (!c.ok) e.dob = c.error;
  }
  if (!RELATIONSHIPS.includes(p.relationship)) e.relationship = "err_relationship";
  if (!["en", "te", "hi"].includes(p.language)) e.language = "err_language";
  return e;
}

/**
 * Checks the profile FORM, where the date of birth is the only age input: it is required (an older
 * profile saved with only an age may keep that age), and the age is worked out from it, so it is
 * never reported wrong on its own. `dobUnreadable` is a half-typed date the browser could not read.
 */
export function validateProfileForm(p: ProfileInput, o: { dobUnreadable?: boolean; legacyAge?: boolean } = {}, now = new Date()): ProfileErrors {
  const e = validateProfile(p, now);
  delete e.age;
  if (o.dobUnreadable && !p.dob) e.dob = "err_dob_invalid";
  else if (!p.dob && !(o.legacyAge && p.age !== null)) e.dob = "err_dob_required";
  return e;
}

/** Age shown for a profile: from DOB when given, else the stored age. */
export function displayAge(p: Pick<Profile, "age" | "dob">, now = new Date()): number | null {
  if (p.dob && isValidIsoDate(p.dob)) return ageFromDob(p.dob, now);
  return p.age;
}
