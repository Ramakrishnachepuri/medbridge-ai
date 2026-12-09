import { describe, expect, it } from "vitest";
import { ageFromDob, displayAge, validateProfile, type ProfileInput } from "./validate";

const now = new Date(2026, 11, 7);
const base: ProfileInput = { name: "Lakshmi Devi", age: 62, dob: null, relationship: "mother", language: "te", sex: null, conditions: "", notes: "" };

describe("validateProfile", () => {
  it("accepts a normal profile", () => expect(validateProfile(base, now)).toEqual({}));
  it("requires a name", () => expect(validateProfile({ ...base, name: "  " }, now).name).toBe("err_name_required"));
  it("requires age or dob", () => expect(validateProfile({ ...base, age: null }, now).age).toBe("err_age_or_dob"));
  it.each([0, 120])("accepts boundary age %i", (age) => expect(validateProfile({ ...base, age }, now)).toEqual({}));
  it.each([-1, 121, 2.5, NaN])("rejects age %s", (age) => {
    const e = validateProfile({ ...base, age }, now);
    expect(e.age).toBeDefined();
  });
  it("rejects a future dob and impossible dates", () => {
    expect(validateProfile({ ...base, age: null, dob: "2026-12-08" }, now).dob).toBe("err_dob_future");
    expect(validateProfile({ ...base, age: null, dob: "2026-02-30" }, now).dob).toBe("err_dob_invalid");
    expect(validateProfile({ ...base, age: null, dob: "1890-01-01" }, now).dob).toBe("err_dob_old");
    expect(validateProfile({ ...base, age: null, dob: "2026-12-07" }, now)).toEqual({});
  });
  it("computes age from dob around the birthday", () => {
    expect(ageFromDob("1960-12-07", now)).toBe(66);
    expect(ageFromDob("1960-12-08", now)).toBe(65);
    expect(displayAge({ age: 10, dob: "1960-12-08" }, now)).toBe(65);
  });
});
