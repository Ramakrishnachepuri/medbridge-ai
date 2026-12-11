import { describe, expect, it } from "vitest";
import { DOCTORS, LANGUAGES, SPECIALTIES, TEST_AMOUNT_INR } from "./doctors";
import { validateProfileForm, type ProfileInput } from "../data/validate";

// The directory holds exactly the six doctor profiles the owner gave (family, listed with consent), with only the given facts.
const EXPECTED = [
  { name: "Dr. Shiva Prasad", qualifications: "MBBS, MD (Pediatrics)", title: "Senior Consultant – Pediatrics", years: 20, specialty: "Pediatrics" },
  { name: "Dr. Soujanya", qualifications: "MBBS (Osmania), Fellowship in Diabetes", years: 20, specialty: "Diabetes" },
  { name: "Dr. Pranathi", qualifications: "MBBS, DNB (Internal Medicine)", specialty: "Internal Medicine" },
  { name: "Dr. Shathragna", qualifications: "MBBS", specialty: "General (MBBS)" },
  { name: "Dr. Anudeep", qualifications: "MBBS", title: "Emergency Medicine", specialty: "Emergency Medicine" },
  { name: "Dr. Karthik", qualifications: "MBBS, MCh", title: "Neurosurgeon", specialty: "Neurosurgery" },
];

describe("doctor directory (six consented profiles)", () => {
  it("has exactly the six given doctors with exactly the given facts", () => {
    expect(DOCTORS.map((d) => d.name)).toEqual(EXPECTED.map((d) => d.name));
    DOCTORS.forEach((d, i) => {
      const { id, languages, ...rest } = d;
      expect(id).toMatch(/^d-[a-z-]+$/);
      expect(rest).toEqual(EXPECTED[i]);
      expect(languages).toEqual(["Telugu", "Hindi", "English"]);
    });
  });
  it("invents no other field (fee, rating, city, clinic, address, registration, photo)", () => {
    const allowed = new Set(["id", "name", "qualifications", "title", "years", "languages", "specialty"]);
    for (const d of DOCTORS) for (const k of Object.keys(d)) expect(allowed.has(k), `${d.name}.${k}`).toBe(true);
  });
  it("filter values come only from the given facts", () => {
    expect(SPECIALTIES).toEqual(["Pediatrics", "Diabetes", "Internal Medicine", "General (MBBS)", "Emergency Medicine", "Neurosurgery"]);
    expect(LANGUAGES).toEqual(["Telugu", "Hindi", "English"]);
    expect(TEST_AMOUNT_INR).toBeGreaterThan(0);
  });
});

describe("profile form: date of birth is the only age input", () => {
  const now = new Date(2026, 11, 9, 12);
  const base: ProfileInput = { name: "Ravi", age: null, dob: null, relationship: "self", language: "en", sex: null, conditions: "", notes: "" };
  it("requires the date of birth", () => expect(validateProfileForm(base, {}, now)).toEqual({ dob: "err_dob_required" }));
  it("rejects a future, impossible, half-typed or over-120 date", () => {
    expect(validateProfileForm({ ...base, dob: "2026-12-10" }, {}, now).dob).toBe("err_dob_future");
    expect(validateProfileForm({ ...base, dob: "2025-02-29" }, {}, now).dob).toBe("err_dob_invalid");
    expect(validateProfileForm({ ...base, dob: "1990-13-01" }, {}, now).dob).toBe("err_dob_invalid");
    expect(validateProfileForm(base, { dobUnreadable: true }, now).dob).toBe("err_dob_invalid");
    expect(validateProfileForm({ ...base, dob: "1905-12-08" }, {}, now).dob).toBe("err_dob_old");
  });
  it("accepts a real date and never reports the worked-out age on its own", () => {
    expect(validateProfileForm({ ...base, dob: "1960-12-10", age: 65 }, {}, now)).toEqual({});
    expect(validateProfileForm({ ...base, dob: "2026-12-09", age: 0 }, {}, now)).toEqual({});
  });
  it("an older profile with only a saved age may keep it", () => {
    expect(validateProfileForm({ ...base, age: 62 }, { legacyAge: true }, now)).toEqual({});
  });
});
