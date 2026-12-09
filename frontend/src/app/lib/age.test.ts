import { describe, expect, it } from "vitest";
import { validateProfile, type ProfileInput } from "../data/validate";
import { ageFromDob, checkDob, computedAge, isValidIsoDate, MAX_AGE, todayIso } from "./age";

// Local dates (month is 0-based in the Date constructor).
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0);
const now = at(2026, 12, 9);
const base: ProfileInput = { name: "Ravi", age: null, dob: null, relationship: "father", language: "en", sex: null, conditions: "", notes: "" };

describe("ageFromDob / computedAge", () => {
  it("birthday today counts the new year", () => {
    expect(ageFromDob("1960-12-09", now)).toBe(66);
    expect(computedAge("1960-12-09", now)).toBe(66);
  });
  it("birthday tomorrow is not counted yet", () => expect(computedAge("1960-12-10", now)).toBe(65));
  it("birthday yesterday is counted", () => expect(computedAge("1960-12-08", now)).toBe(66));
  it("birthday later in the year and earlier in the year", () => {
    expect(computedAge("1990-01-01", now)).toBe(36);
    expect(computedAge("1990-12-31", now)).toBe(35);
  });
  it("born today is 0", () => expect(computedAge("2026-12-09", now)).toBe(0));
  it("29 February: treated as 1 March in a year without 29 February", () => {
    expect(computedAge("2000-02-29", at(2026, 2, 28))).toBe(25);
    expect(computedAge("2000-02-29", at(2026, 3, 1))).toBe(26);
    // in a leap year the birthday is the 29th itself
    expect(computedAge("2000-02-29", at(2028, 2, 28))).toBe(27);
    expect(computedAge("2000-02-29", at(2028, 2, 29))).toBe(28);
  });
  it("a future date gives no age and the future error", () => {
    expect(computedAge("2026-12-10", now)).toBeNull();
    expect(checkDob("2026-12-10", now)).toEqual({ ok: false, error: "err_dob_future" });
    expect(checkDob("2099-01-01", now)).toEqual({ ok: false, error: "err_dob_future" });
  });
  it.each(["", "2026-02-30", "2025-02-29", "1990-13-01", "1990-1-1", "abc", "09/12/1990"])("invalid date %j gives no age", (s) => {
    expect(computedAge(s, now)).toBeNull();
    if (s) expect(checkDob(s, now)).toEqual({ ok: false, error: "err_dob_invalid" });
  });
  it("null and undefined give no age", () => {
    expect(computedAge(null, now)).toBeNull();
    expect(computedAge(undefined, now)).toBeNull();
  });
  it("over 120 is rejected, exactly 120 is accepted", () => {
    expect(MAX_AGE).toBe(120);
    expect(computedAge("1906-12-09", now)).toBe(120);
    expect(computedAge("1905-12-10", now)).toBe(120); // 121st birthday is tomorrow
    expect(computedAge("1905-12-09", now)).toBeNull(); // 121 today
    expect(checkDob("1905-12-09", now)).toEqual({ ok: false, error: "err_dob_old" });
  });
  it("helpers", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(todayIso(now)).toBe("2026-12-09");
  });
});

describe("profile age rules (unchanged limits)", () => {
  it("a date of birth alone is enough", () => expect(validateProfile({ ...base, dob: "1958-03-14" }, now)).toEqual({}));
  it("an age alone is enough", () => expect(validateProfile({ ...base, age: 45 }, now)).toEqual({}));
  it("neither is an error", () => expect(validateProfile(base, now).age).toBe("err_age_or_dob"));
  it("typed age keeps the 0 to 120 whole-number rule", () => {
    for (const age of [-1, 121, 4.5]) expect(validateProfile({ ...base, age }, now).age).toBe("err_age_range");
    for (const age of [0, 120]) expect(validateProfile({ ...base, age }, now)).toEqual({});
  });
  it("a typed age that is not a number is a range error, not 'missing'", () => {
    expect(validateProfile({ ...base, age: NaN }, now).age).toBe("err_age_range");
  });
  it("future, impossible and over-120 dates of birth are errors", () => {
    expect(validateProfile({ ...base, dob: "2026-12-10" }, now).dob).toBe("err_dob_future");
    expect(validateProfile({ ...base, dob: "2026-02-30" }, now).dob).toBe("err_dob_invalid");
    expect(validateProfile({ ...base, dob: "1890-01-01" }, now).dob).toBe("err_dob_old");
  });
  // The profile form has never had an 18+ rule for the account holder ("self"): 18+ is the AI
  // service's usage notice on the Ask page (health.min_age). This keeps that behaviour as it was.
  it("the account holder ('self') under 18 is accepted by the profile rules, as before", () => {
    expect(validateProfile({ ...base, relationship: "self", age: 17 }, now)).toEqual({});
    expect(validateProfile({ ...base, relationship: "self", dob: "2010-01-01" }, now)).toEqual({});
    expect(computedAge("2008-12-10", now)).toBe(17);
    expect(computedAge("2008-12-09", now)).toBe(18);
  });
});
