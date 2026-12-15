// Pure helpers for MedicinesSection (unit tested in medLogic.test.ts).
import { buildIcs, lookupName } from "../../app/lib/meds";
import type { RxCandidate } from "../../app/lib/meds";
import type { MedicineIn, MedicineRow } from "./restoreTypes";

/** Client-side checks, the same rules as pt_medicine_save (the database decides). v1 error keys. */
export function medErrors(m: MedicineIn): { name?: "med_err_name"; dates?: "med_err_dates" } {
  const e: { name?: "med_err_name"; dates?: "med_err_dates" } = {};
  if (m.name.trim().length < 2) e.name = "med_err_name";
  if (m.start_on && m.end_on && m.end_on < m.start_on) e.dates = "med_err_dates";
  return e;
}

/** The v1 calendar file: one daily repeating event per time, from the start to the end date. */
export function medIcs(m: MedicineRow, personName: string, now = new Date()): string {
  return buildIcs({ id: m.id, name: m.name, strength: m.strength, schedule: { times: m.times, instructions: m.instructions, startDate: m.start_on ?? "", endDate: m.end_on ?? "" } }, personName || "MedBridge", now);
}

export const icsName = (m: Pick<MedicineRow, "name">) => `${m.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "medicine"}-reminders.ics`;

/** Ticked prescription-photo rows become medicines to add, read on the device (origin prescription_photo). */
export function rxToMedicines(rows: (RxCandidate & { on: boolean })[]): MedicineIn[] {
  return rows.filter((r) => r.on && r.name.trim()).map((r) => ({ name: r.name.trim(), strength: r.strength.trim(), instructions: r.instructions.trim(), times: [], start_on: "", end_on: "", notes: "", origin: "prescription_photo" }));
}

/** The words-only name sent for medicine information ("Dolo 650" -> acetaminophen). Null when nothing is left. */
export function infoQuery(name: string): { query: string | null; brand: string | null; generic: string; usName: string | null } {
  const ln = lookupName(name);
  const q = ln.query.replace(/[^a-z -]+/g, " ").replace(/\s+/g, " ").trim();
  return { query: /^[a-z][a-z -]{1,59}$/.test(q) ? q : null, brand: ln.brand, generic: ln.generic, usName: ln.usName };
}

/** The browser's time zone for reminders, India time when it cannot be read. */
export function deviceTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
}
