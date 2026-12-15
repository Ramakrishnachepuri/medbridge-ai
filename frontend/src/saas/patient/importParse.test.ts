// M9 restore WP-D (row 37): backup files are read on this device first. A real v1.1.1 backup (made by the
// v1 Store.exportAll from the v1 synthetic demo family) and a FHIR Bundle shaped like "Download my
// records" turn into the reports and medicines the person can tick; anything else is refused.
import { describe, expect, it } from "vitest";
import { ensureDemo } from "../../app/data/demo";
import { store } from "../../app/data/db";
import { ImportInvalid, parseBackup, payloadFor } from "./importParse";

const PID = "20000000-0000-0000-0000-000000000001";
const fhir = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    { resource: { resourceType: "Patient", id: PID, name: [{ text: "Asha (synthetic)" }] } },
    { resource: { resourceType: "Consent", id: "c1", status: "active" } },
    { resource: { resourceType: "Observation", id: "o1", status: "final", category: [{ coding: [{ code: "laboratory" }] }], code: { text: "Hemoglobin" }, valueQuantity: { value: 11.2, unit: "g/dL" }, referenceRange: [{ low: { value: 12 }, high: { value: 15 } }] } },
    { resource: { resourceType: "Observation", id: "o2", status: "final", category: [{ coding: [{ code: "laboratory" }] }], code: { text: "TSH" }, valueQuantity: { value: 0.1, comparator: "<", unit: "mIU/L" } } },
    { resource: { resourceType: "Observation", id: "o3", status: "final", category: [{ coding: [{ code: "laboratory" }] }], code: { text: "Platelets" }, dataAbsentReason: { text: "unreadable on the report" } } },
    { resource: { resourceType: "DiagnosticReport", id: "d1", status: "final", code: { text: "Sample Lab (synthetic)" }, effectiveDateTime: "2026-11-02", result: [{ reference: "Observation/o1" }, { reference: "Observation/o2" }, { reference: "Observation/o3" }] } },
    { resource: { resourceType: "Observation", id: "v1", status: "final", category: [{ coding: [{ code: "vital-signs" }] }], code: { text: "Pulse" }, valueQuantity: { value: 72 } } },
    {
      resource: {
        resourceType: "MedicationStatement",
        id: "m1",
        status: "active",
        medicationCodeableConcept: { text: "Metformin 500 mg" },
        effectivePeriod: { start: "2026-11-01" },
        dosage: [{ text: "after food", timing: { repeat: { timeOfDay: ["08:00:00", "20:00:00"] } } }],
        note: [{ text: "with water" }],
        extension: [
          { url: "https://medbridge.rsprsai.com/fhir/StructureDefinition/medicine-source", valueCode: "self" },
          { url: "https://medbridge.rsprsai.com/fhir/StructureDefinition/medicine-name", valueString: "Metformin" },
          { url: "https://medbridge.rsprsai.com/fhir/StructureDefinition/medicine-strength", valueString: "500 mg" },
        ],
      },
    },
    { resource: { resourceType: "MedicationStatement", id: "m2", status: "active", medicationCodeableConcept: { text: "Paracetamol" }, extension: [{ url: "https://medbridge.rsprsai.com/fhir/StructureDefinition/medicine-source", valueCode: "prescription" }] } },
    { resource: { resourceType: "MedicationRequest", id: "rx1", status: "active", intent: "order" } },
    { resource: { resourceType: "Appointment", id: "a1", status: "booked" } },
  ],
};

describe("backup files read on this device", () => {
  it("reads a real v1.1.1 backup: every person, their reports and medicines, with ids kept", async () => {
    await ensureDemo();
    const dump = JSON.parse(JSON.stringify(await store("demo").exportAll()));
    const got = parseBackup(JSON.stringify(dump));
    expect(got.format).toBe("v1_backup");
    expect(got.people.map((p) => p.name)).toEqual(dump.profiles.map((p: { name: string }) => p.name));
    const reports = got.people.flatMap((p) => p.reports);
    const withValues = dump.reports.filter((r: { results: unknown[] }) => r.results.length > 0 && r.results.length <= 60);
    expect(reports.length).toBe(withValues.length);
    expect(reports.length + got.notAdded).toBeGreaterThanOrEqual(dump.reports.length);
    expect(reports.every((r) => r.legacy_id?.startsWith("v1:") && /^\d{4}-\d{2}-\d{2}$/.test(r.report_date) && r.values.length > 0)).toBe(true);
    const meds = got.people.flatMap((p) => p.medicines);
    expect(meds.length).toBe(dump.medicines.length);
    expect(meds.every((m) => m.times.every((t) => /^\d\d:\d\d$/.test(t)))).toBe(true);
    // a value that could not be read stays unreadable, never guessed
    const unread = dump.reports.flatMap((r: { results: { unreadable: boolean }[] }) => r.results).filter((v: { unreadable: boolean }) => v.unreadable).length;
    expect(reports.flatMap((r) => r.values).filter((v) => v.unreadable).length).toBeGreaterThanOrEqual(unread);
    expect(reports.flatMap((r) => r.values).filter((v) => v.unreadable).every((v) => v.value_text === "")).toBe(true);
  });

  it("refuses what v1 refused: wrong app, wrong format, a report for a person not in the file, not JSON", async () => {
    await ensureDemo();
    const dump = JSON.parse(JSON.stringify(await store("demo").exportAll()));
    expect(() => parseBackup("{not json")).toThrow(ImportInvalid);
    expect(() => parseBackup(JSON.stringify({ hello: 1 }))).toThrow(ImportInvalid);
    expect(() => parseBackup(JSON.stringify({ ...dump, format: 2 }))).toThrow(ImportInvalid);
    expect(() => parseBackup(JSON.stringify({ ...dump, reports: [{ ...dump.reports[0], profileId: "ghost" }] }))).toThrow(ImportInvalid);
  });

  it("reads a FHIR Bundle: lab reports with their values, the person's own medicines, nothing a doctor wrote", () => {
    const got = parseBackup(JSON.stringify(fhir));
    expect(got.format).toBe("fhir");
    expect(got.people).toHaveLength(1);
    const p = got.people[0];
    expect(p.name).toBe("Asha (synthetic)");
    expect(p.reports).toEqual([
      {
        legacy_id: "fhir:d1",
        report_date: "2026-11-02",
        lab_name: "Sample Lab (synthetic)",
        values: [
          { name: "Hemoglobin", value_text: "11.2", unit: "g/dL", ref_low: 12, ref_high: 15, unreadable: false },
          { name: "TSH", value_text: "<0.1", unit: "mIU/L", ref_low: null, ref_high: null, unreadable: false },
          { name: "Platelets", value_text: "", unit: "", ref_low: null, ref_high: null, unreadable: true },
        ],
      },
    ]);
    expect(p.medicines).toEqual([{ legacy_id: "fhir:m1", name: "Metformin", strength: "500 mg", instructions: "after food", times: ["08:00", "20:00"], start_on: "2026-11-01", end_on: "", notes: "with water" }]);
    // the prescription line, the doctor's prescription, the visit and the pulse reading are not added from a file
    expect(got.notAdded).toBe(4);
  });

  it("refuses a Bundle without exactly one person", () => {
    expect(() => parseBackup(JSON.stringify({ ...fhir, entry: fhir.entry.filter((e) => e.resource.resourceType !== "Patient") }))).toThrow(ImportInvalid);
    expect(() => parseBackup(JSON.stringify({ ...fhir, entry: [...fhir.entry, { resource: { resourceType: "Patient", id: "p2" } }] }))).toThrow(ImportInvalid);
  });

  it("adds only what was ticked", () => {
    const got = parseBackup(JSON.stringify(fhir));
    const pl = payloadFor(got.format, got.people[0], new Set(["fhir:d1"]), new Set());
    expect(pl.format).toBe("fhir");
    expect(pl.reports.map((r) => r.legacy_id)).toEqual(["fhir:d1"]);
    expect(pl.medicines).toEqual([]);
  });
});
