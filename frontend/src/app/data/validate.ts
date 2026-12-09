// Profile validation. Returns error keys (translated by the UI), never throws.
import type { Profile } from "./model";
import { RELATIONSHIPS } from "./model";

export type ProfileInput = Pick<Profile, "name" | "age" | "dob" | "relationship" | "language" | "sex" | "conditions" | "notes">;
export type ProfileErrors = Partial<Record<"name" | "age" | "dob" | "relationship" | "language", string>>;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function todayIso(now = new Date()): string {
  const y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, "0"), d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function ageFromDob(dob: string, now = new Date()): number {
  const [y, m, d] = dob.split("-").map(Number);
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age;
}

export function validateProfile(p: ProfileInput, now = new Date()): ProfileErrors {
  const e: ProfileErrors = {};
  if (!p.name || !p.name.trim()) e.name = "err_name_required";
  else if (p.name.trim().length > 60) e.name = "err_name_long";
  const hasAge = p.age !== null && p.age !== undefined && !Number.isNaN(p.age);
  const hasDob = !!p.dob;
  if (!hasAge && !hasDob) e.age = "err_age_or_dob";
  if (hasAge && (!Number.isInteger(p.age) || (p.age as number) < 0 || (p.age as number) > 120)) e.age = "err_age_range";
  if (hasDob) {
    if (!isValidIsoDate(p.dob!)) e.dob = "err_dob_invalid";
    else if (p.dob! > todayIso(now)) e.dob = "err_dob_future";
    else if (ageFromDob(p.dob!, now) > 120) e.dob = "err_dob_old";
  }
  if (!RELATIONSHIPS.includes(p.relationship)) e.relationship = "err_relationship";
  if (!["en", "te", "hi"].includes(p.language)) e.language = "err_language";
  return e;
}

/** Age shown for a profile: from DOB when given, else the stored age. */
export function displayAge(p: Pick<Profile, "age" | "dob">, now = new Date()): number | null {
  if (p.dob && isValidIsoDate(p.dob)) return ageFromDob(p.dob, now);
  return p.age;
}
