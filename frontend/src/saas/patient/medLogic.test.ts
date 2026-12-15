// M9 restore WP-M: the pure medicine helpers (calendar file, checks, prescription rows, info query).
import { describe, expect, it } from "vitest";
import { deviceTz, icsName, infoQuery, medErrors, medIcs, rxToMedicines } from "./medLogic";
import type { MedicineRow } from "./restoreTypes";

const row = (p: Partial<MedicineRow> = {}): MedicineRow => ({
  id: "m1", name: "Metformin (synthetic)", strength: "500 mg", instructions: "1-0-1 after food", times: ["08:00", "20:00"], start_on: "2026-12-01", end_on: "2026-12-31", notes: "",
  source: "self", provenance: "human", can_edit: true, reminder_on: false, created_at: "2026-12-01", ...p,
});

describe("medicine helpers", () => {
  it("checks the name and the dates like the database does", () => {
    expect(medErrors({ ...row(), name: " x " })).toEqual({ name: "med_err_name" });
    expect(medErrors({ ...row(), start_on: "2026-12-10", end_on: "2026-12-01" })).toEqual({ dates: "med_err_dates" });
    expect(medErrors(row())).toEqual({});
  });

  it("makes one daily event per time from the start to the end date, with the doctor's words only", () => {
    const ics = medIcs(row(), "Asha", new Date("2026-12-14T10:00:00Z"));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("DTSTART:20261201T080000");
    expect(ics).toContain("DTSTART:20261201T200000");
    expect(ics.match(/RRULE:FREQ=DAILY;UNTIL=20261231T235959/g)).toHaveLength(2);
    expect(ics).toContain("SUMMARY:Metformin (synthetic) 500 mg (Asha)");
    expect(ics).toContain("As prescribed by the doctor: 1-0-1 after food");
    expect(ics).toContain("It does not change or check doses");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(medIcs(row({ end_on: "" }), "")).not.toContain("UNTIL");
    expect(() => medIcs(row({ times: [] }), "Asha")).toThrow();
    expect(icsName(row())).toBe("Metformin-synthetic-reminders.ics");
  });

  it("adds only the ticked prescription lines, marked as read from a photo", () => {
    const base = { strength: "10 mg", instructions: "", line: "", confidence: 90, suggestion: null, flags: [] as never[] };
    const out = rxToMedicines([{ ...base, name: "Atorvastatin", on: true }, { ...base, name: "Unclear", on: false }, { ...base, name: "  ", on: true }]);
    expect(out).toEqual([{ name: "Atorvastatin", strength: "10 mg", instructions: "", times: [], start_on: "", end_on: "", notes: "", origin: "prescription_photo" }]);
  });

  it("looks up only a words-only medicine name (brand names map to the generic)", () => {
    expect(infoQuery("Dolo 650")).toMatchObject({ query: "acetaminophen", brand: "dolo", generic: "paracetamol" });
    expect(infoQuery("Metformin 500 mg").query).toBe("metformin");
    expect(infoQuery("123").query).toBeNull();
    expect(deviceTz()).toMatch(/\w/);
  });
});
