// M9 restore WP-P (row 6): the profile form uses the v1.1.1 rules (app/data/validate.ts) before the
// database checks again: a name, a date of birth or an age, no future date, 0 to 120 years.
import { describe, expect, it } from "vitest";
import { profileErrors } from "./ProfileSection";
import type { ProfileIn } from "./restoreTypes";

const base: ProfileIn = { kind: "self", name: "Asha (synthetic)", dob: "1964-03-02", age: null, relationship: "self", language: "en", sex: "", in_india: true, conditions: "", notes: "" };

describe("profile rules", () => {
  it("accepts a date of birth, or an age when the date is not known", () => {
    expect(profileErrors(base)).toEqual({});
    expect(profileErrors({ ...base, dob: "", age: 78 })).toEqual({});
  });
  it("needs a name, and an age or a date of birth", () => {
    expect(profileErrors({ ...base, name: " " })).toMatchObject({ name: "err_name_required" });
    expect(profileErrors({ ...base, name: "x".repeat(61) })).toMatchObject({ name: "err_name_long" });
    expect(profileErrors({ ...base, dob: "", age: null })).toMatchObject({ age: "err_age_or_dob" });
  });
  it("refuses a future or impossible date of birth and ages outside 0 to 120", () => {
    expect(profileErrors({ ...base, dob: "2999-01-01" })).toMatchObject({ dob: "err_dob_future" });
    expect(profileErrors({ ...base, dob: "2026-02-30" })).toMatchObject({ dob: "err_dob_invalid" });
    expect(profileErrors({ ...base, dob: "1890-01-01" })).toMatchObject({ dob: "err_dob_old" });
    expect(profileErrors({ ...base, dob: "", age: 121 })).toMatchObject({ age: "err_age_range" });
    expect(profileErrors({ ...base, dob: "", age: Number.NaN })).toMatchObject({ age: "err_age_range" });
  });
  it("a family profile needs a relationship other than yourself", () => {
    expect(profileErrors({ ...base, kind: "dependent", relationship: "self" })).toMatchObject({ relationship: "err_relationship" });
    expect(profileErrors({ ...base, kind: "dependent", relationship: "mother" })).toEqual({});
  });
});
