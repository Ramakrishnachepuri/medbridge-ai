import { describe, expect, it } from "vitest";
import { DIRECTORY_NOTICE, DOCTORS, LANGUAGES, SPECIALTIES, TEST_AMOUNT_INR } from "./doctors";
import { doctorRoute, isDoctorSearch, specialtyFor } from "./prefill";
import { validateProfileForm, type ProfileInput } from "../data/validate";

// The directory holds exactly the six private draft profiles the owner gave, with only the given facts.
// A fact that was not given is absent (not filled with a placeholder).
const EXPECTED = [
  { name: "Dr. Shiva Prasad", qualifications: "MBBS, MD (Pediatrics)", title: "Senior Consultant", years: 20, specialty: "Pediatrics" },
  { name: "Dr. Soujanya", qualifications: "MBBS (Osmania)", title: "Senior Consultant", years: 20 },
  { name: "Dr. Pranathi", qualifications: "MBBS, DNB (Internal Medicine)", title: "Consultant", specialty: "Internal Medicine" },
  { name: "Dr. Shathragna", qualifications: "MBBS", title: "Consultant" },
  { name: "Dr. Anudeep", qualifications: "MBBS", title: "Consultant", specialty: "Emergency Medicine" },
  { name: "Dr. Karthik", qualifications: "MBBS, MCh", title: "Consultant", specialty: "Neurosurgery" },
];

describe("doctor directory (six private draft profiles)", () => {
  it("has exactly the six given doctors with exactly the given facts", () => {
    expect(DOCTORS.map((d) => d.name)).toEqual(EXPECTED.map((d) => d.name));
    DOCTORS.forEach((d, i) => {
      const { id, languages, ...rest } = d;
      expect(id).toMatch(/^d-[a-z-]+$/);
      expect(rest).toEqual(EXPECTED[i]);
      expect(languages).toEqual(["Telugu", "Hindi", "English"]);
    });
  });
  it("Soujanya and Shathragna have no specialty; no diabetes or fellowship is claimed", () => {
    for (const id of ["d-soujanya", "d-shathragna"]) expect(DOCTORS.find((d) => d.id === id)!.specialty).toBeUndefined();
    expect(JSON.stringify(DOCTORS)).not.toMatch(/diabet|fellowship/i);
  });
  it("invents no other field (fee, rating, city, clinic, hospital, address, registration, photo)", () => {
    const allowed = new Set(["id", "name", "qualifications", "title", "years", "languages", "specialty"]);
    for (const d of DOCTORS) for (const k of Object.keys(d)) expect(allowed.has(k), `${d.name}.${k}`).toBe(true);
    for (const d of DOCTORS) for (const v of Object.values(d)) expect(v, d.name).not.toBeNull();
  });
  it("specialties and languages come only from the given facts", () => {
    expect(SPECIALTIES).toEqual(["Pediatrics", "Internal Medicine", "Emergency Medicine", "Neurosurgery"]);
    expect(LANGUAGES).toEqual(["Telugu", "Hindi", "English"]);
    expect(TEST_AMOUNT_INR).toBeGreaterThan(0);
  });
  it("the draft label is one short line and claims no consent", () => {
    expect(DIRECTORY_NOTICE).toBe("Prototype directory: doctor profiles are drafts pending verification.");
    expect(DIRECTORY_NOTICE).not.toMatch(/consent|owner|—/i);
  });
});

describe("doctor search routing (Home and Voice)", () => {
  it("matches only the new specialties", () => {
    expect(specialtyFor("child doctor")).toBe("Pediatrics");
    expect(specialtyFor("internal medicine")).toBe("Internal Medicine");
    expect(specialtyFor("accident")).toBe("Emergency Medicine");
    expect(specialtyFor("brain surgeon")).toBe("Neurosurgery");
    for (const q of ["diabetes doctor", "sugar", "fever", "general physician", "mbbs", "heart doctor"]) expect(specialtyFor(q), q).toBeNull();
  });
  it("routes a specialty or a name to the doctors, and anything else to nothing (Ask)", () => {
    expect(doctorRoute("child doctor")).toBe("/consult?specialty=Pediatrics");
    expect(doctorRoute("Dr. Karthik")).toBe("/consult/doctor/d-karthik");
    expect(doctorRoute("soujanya")).toBe("/consult/doctor/d-soujanya");
    for (const q of ["heart doctor", "diabetes doctor", "dermatologist", "thyroid"]) expect(doctorRoute(q), q).toBeNull();
    expect(isDoctorSearch("Dr. Shathragna")).toBe(true);
    expect(isDoctorSearch("What is HbA1c?")).toBe(false);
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
