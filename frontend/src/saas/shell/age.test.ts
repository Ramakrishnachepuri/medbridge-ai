// CI #528 (2027-01-01) UAT-01 age defect: one age rule for the profile form, the doctor's views and the database.
// Ages are counted on the calendar day in India (shell/age.ts), the day mb.pt_age counts on (migration 0020).
// Fixed instants only (never now() plus an offset). The same cases are in
// backend/tests_saas/test_uatfix_age_zone.py, which runs them through mb.pt_age with the database clock pinned.
import { describe, expect, it } from "vitest";
import { profileErrors } from "../patient/ProfileSection";
import type { ProfileIn } from "../patient/restoreTypes";
import { AGE_ZONE, ageClock, ageDay, ageYears, ageYearsUnchecked } from "./age";
import { ageOf } from "./format";

const AGE_CASES: ReadonlyArray<readonly [string, string, string, number]> = [
  // [instant (UTC), date of birth, India calendar day, age]
  ["2027-01-01T18:29:59Z", "1970-01-02", "2027-01-01", 56], // 23:59:59 IST on 1 Jan: the birthday has not come
  ["2027-01-01T18:30:00Z", "1970-01-02", "2027-01-02", 57], // 00:00 IST on 2 Jan: the 57th birthday
  ["2027-01-01T19:51:00Z", "1970-01-02", "2027-01-02", 57], // the moment CI #528 failed (13:51 CST, still 1 Jan in the USA)
  ["2027-01-02T05:59:00Z", "1970-01-02", "2027-01-02", 57], // 23:59 CST on 1 Jan: still 57, the India day
  ["2026-12-31T18:30:00Z", "1970-01-01", "2027-01-01", 57], // new year in India before the USA
  ["2027-02-28T18:29:59Z", "2000-02-29", "2027-02-28", 26], // 29 February counts from 1 March in a common year
  ["2027-02-28T18:30:00Z", "2000-02-29", "2027-03-01", 27],
  ["2028-02-28T18:30:00Z", "2000-02-29", "2028-02-29", 28], // and on the 29th itself in a leap year
  ["2027-01-01T18:30:00Z", "2027-01-02", "2027-01-02", 0], // born today in India
];

describe("one age rule: the India calendar day (Asia/Kolkata), the same day as mb.pt_age", () => {
  it("the zone is the clinic zone", () => expect(AGE_ZONE).toBe("Asia/Kolkata"));

  it.each(AGE_CASES)("at %s a date of birth %s: India day %s, age %i", (at, dob, day, age) => {
    const now = new Date(at);
    expect(ageDay(now)).toBe(day);
    expect(ageYears(dob, now)).toBe(age);
    expect(ageYearsUnchecked(dob, now)).toBe(age);
    expect(ageOf(dob, now)).toBe(age); // the doctor's views (shell/format.ts)
    const c = ageClock(now);
    expect([c.getFullYear(), c.getMonth() + 1, c.getDate()]).toEqual(day.split("-").map(Number));
  });

  it("does not depend on the device zone: the CI #528 moment gives 57 whatever TZ the process runs in", () => {
    // 2027-01-01T19:51Z is still 1 January on a device in the USA or on UTC, where the device rule gave 56
    expect(ageYears("1970-01-02", new Date("2027-01-01T19:51:00Z"))).toBe(57);
    expect(ageOf("1970-01-02T00:00:00", new Date("2027-01-01T19:51:00Z"))).toBe(57);
  });

  it("a date of birth that is today in India is not in the future, as the database says", () => {
    const now = new Date("2027-01-01T19:51:00Z");
    expect(ageYears("2027-01-02", now)).toBe(0);
    expect(ageYears("2027-01-03", now)).toBeNull(); // tomorrow in India
    const p: ProfileIn = { kind: "dependent", name: "Lakshmi", dob: "2027-01-02", age: null, relationship: "mother", language: "te", sex: "", in_india: true, conditions: "", notes: "" };
    expect(profileErrors(p, now)).toEqual({});
    expect(profileErrors({ ...p, dob: "2027-01-03" }, now)).toMatchObject({ dob: "err_dob_future" });
  });

  it("the 0 to 120 rule is counted on the India day as well", () => {
    const now = new Date("2027-01-01T18:30:00Z"); // 2 Jan in India
    expect(ageYears("1907-01-02", now)).toBe(120);
    expect(ageYears("1906-01-03", now)).toBe(120); // the 121st birthday is tomorrow in India
    expect(ageYears("1906-01-02", now)).toBeNull(); // 121 today in India
  });

  it("empty and unreadable dates give no age", () => {
    for (const s of [null, undefined, "", "2026-02-30", "abc"]) expect(ageYears(s)).toBeNull();
    expect(ageOf(null)).toBeNull();
    expect(ageOf("abc")).toBeNull();
  });
});
