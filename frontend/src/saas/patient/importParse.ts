// M9 restore WP-D (row 37): read a backup file on this device before anything is added. Two kinds:
//   * a v1.1.1 backup ("Save a backup file" in the original app: app "medbridge-ai", format 1, with
//     profiles, reports and medicines), the same checks as v1 Store.importAll;
//   * a FHIR R4 Bundle, such as "Download my records" here (DiagnosticReport with its Observation
//     values, MedicationStatement for the medicine list).
// The person then ticks what to add and the database checks every value again (pt_import, 0021). The
// file itself is never uploaded. Medicines a doctor prescribed, visits, care plans and notes stay with the
// doctor's record and are not added from a file. Each item keeps the id it had in the file, so loading
// the same file twice adds nothing twice.
import type { ImportPayload } from "./restoreTypes";

export type ImportReport = ImportPayload["reports"][number];
export type ImportMedicine = ImportPayload["medicines"][number];
export interface BackupPerson {
  key: string;
  name: string;
  reports: ImportReport[];
  medicines: ImportMedicine[];
}
export interface ParsedBackup {
  format: ImportPayload["format"];
  people: BackupPerson[];
  /** Items in the file that are not added from a file (doctor's records, empty or too long reports). */
  notAdded: number;
}

export class ImportInvalid extends Error {
  constructor() {
    super("import_invalid");
  }
}

const MAX_VALUES = 60;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const day = (v: unknown) => {
  const s = typeof v === "string" ? v.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
};
const hhmm = (v: unknown) => {
  const s = typeof v === "string" ? v.slice(0, 5) : "";
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Reads the file text. Throws ImportInvalid when it is neither kind of backup, or damaged. */
export function parseBackup(text: string): ParsedBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportInvalid();
  }
  const x = obj(data);
  if (x?.app === "medbridge-ai") return parseV1(x);
  if (x?.resourceType === "Bundle") return parseFhir(x);
  throw new ImportInvalid();
}

// ---------------- v1.1.1 backup ----------------
function parseV1(x: Record<string, unknown>): ParsedBackup {
  if (x.format !== 1 || !Array.isArray(x.profiles) || !Array.isArray(x.reports) || !Array.isArray(x.medicines)) throw new ImportInvalid();
  const people = new Map<string, BackupPerson>();
  for (const p of x.profiles) {
    const o = obj(p);
    if (!o || typeof o.id !== "string" || typeof o.name !== "string") throw new ImportInvalid();
    people.set(o.id, { key: o.id, name: str(o.name, 60) || "?", reports: [], medicines: [] });
  }
  let notAdded = 0;
  for (const r of x.reports) {
    const o = obj(r);
    if (!o || typeof o.profileId !== "string" || !people.has(o.profileId)) throw new ImportInvalid();
    const values = arr(o.results).map((v) => {
      const res = obj(v) ?? {};
      const unreadable = res.unreadable === true || (num(res.value) === null && !str(res.valueText, 40));
      const shown = str(res.valueText, 40) || (num(res.value) !== null ? String(res.value) : "");
      const cmp = res.comparator === "<" || res.comparator === ">" ? res.comparator : "";
      return { name: str(res.name, 80), value_text: unreadable ? "" : shown.startsWith(cmp) ? shown : `${cmp}${shown}`, unit: str(res.unit, 20), ref_low: num(res.refLow), ref_high: num(res.refHigh), unreadable };
    }).filter((v) => v.name);
    if (!day(o.date) || values.length === 0 || values.length > MAX_VALUES) {
      notAdded++;
      continue;
    }
    people.get(o.profileId)!.reports.push({ legacy_id: `v1:${String(o.id ?? "").slice(0, 70)}`, report_date: day(o.date), lab_name: str(o.lab, 120), values });
  }
  for (const m of x.medicines) {
    const o = obj(m);
    if (!o || typeof o.profileId !== "string" || !people.has(o.profileId)) throw new ImportInvalid();
    const s = obj(o.schedule);
    const name = str(o.name, 120);
    if (!name) {
      notAdded++;
      continue;
    }
    people.get(o.profileId)!.medicines.push({
      legacy_id: `v1:${String(o.id ?? "").slice(0, 70)}`,
      name,
      strength: str(o.strength, 40),
      instructions: str(s?.instructions, 200),
      times: arr(s?.times).map(hhmm).filter((t): t is string => !!t).slice(0, 8),
      start_on: day(s?.startDate),
      end_on: day(s?.endDate),
      notes: str(o.notes, 300),
    });
  }
  return { format: "v1_backup", people: [...people.values()], notAdded };
}

// ---------------- FHIR R4 Bundle ----------------
const EXT = "https://medbridge.rsprsai.com/fhir/StructureDefinition";
function ext(res: Record<string, unknown>, name: string): string {
  for (const e of arr(res.extension)) {
    const o = obj(e);
    if (o?.url === `${EXT}/${name}`) return String(o.valueString ?? o.valueCode ?? "");
  }
  return "";
}

function parseFhir(x: Record<string, unknown>): ParsedBackup {
  const entries = arr(x.entry);
  if (entries.length > 2000) throw new ImportInvalid();
  const byRef = new Map<string, Record<string, unknown>>();
  const all: Record<string, unknown>[] = [];
  for (const e of entries) {
    const res = obj(obj(e)?.resource);
    if (!res || typeof res.resourceType !== "string" || typeof res.id !== "string") throw new ImportInvalid();
    byRef.set(`${res.resourceType}/${res.id}`, res);
    all.push(res);
  }
  const patients = all.filter((r) => r.resourceType === "Patient");
  if (patients.length !== 1) throw new ImportInvalid();
  const pname = str(obj(arr(patients[0].name)[0])?.text, 60);
  const person: BackupPerson = { key: String(patients[0].id), name: pname || "?", reports: [], medicines: [] };
  let notAdded = 0;
  const used = new Set<string>();
  for (const r of all) {
    if (r.resourceType === "DiagnosticReport") {
      const values: ImportReport["values"] = [];
      for (const ref of arr(r.result)) {
        const key = String(obj(ref)?.reference ?? "");
        const o = byRef.get(key);
        if (!o) continue;
        used.add(key);
        const q = obj(o.valueQuantity);
        const rr = obj(arr(o.referenceRange)[0]);
        const unreadable = !!o.dataAbsentReason || (!q && typeof o.valueString !== "string");
        const cmp = q?.comparator === "<" || q?.comparator === ">" ? String(q.comparator) : "";
        const shown = q && num(q.value) !== null ? `${cmp}${q.value}` : str(o.valueString, 40);
        values.push({ name: str(obj(o.code)?.text ?? obj(arr(obj(o.code)?.coding)[0])?.display, 80), value_text: unreadable ? "" : shown, unit: str(q?.unit ?? obj(rr?.low)?.unit ?? obj(rr?.high)?.unit, 20), ref_low: num(obj(rr?.low)?.value), ref_high: num(obj(rr?.high)?.value), unreadable });
      }
      const date = day(r.effectiveDateTime ?? r.issued);
      const named = values.filter((v) => v.name);
      if (!date || named.length === 0 || named.length > MAX_VALUES) {
        notAdded++;
        continue;
      }
      person.reports.push({ legacy_id: `fhir:${String(r.id).slice(0, 70)}`, report_date: date, lab_name: str(obj(r.code)?.text, 120), values: named });
    } else if (r.resourceType === "MedicationStatement") {
      if (ext(r, "medicine-source") === "prescription") {
        notAdded++; // the doctor's prescription stays with the doctor's record
        continue;
      }
      const dose = obj(arr(r.dosage)[0]);
      const name = str(ext(r, "medicine-name") || obj(r.medicationCodeableConcept)?.text, 120);
      if (!name) {
        notAdded++;
        continue;
      }
      const period = obj(r.effectivePeriod);
      person.medicines.push({
        legacy_id: `fhir:${String(r.id).slice(0, 70)}`,
        name,
        strength: ext(r, "medicine-name") ? str(ext(r, "medicine-strength"), 40) : "",
        instructions: str(dose?.text, 200),
        times: arr(obj(obj(dose?.timing)?.repeat)?.timeOfDay).map(hhmm).filter((t): t is string => !!t).slice(0, 8),
        start_on: day(period?.start),
        end_on: day(period?.end),
        notes: str(obj(arr(r.note)[0])?.text, 300),
      });
    } else if (r.resourceType !== "Patient" && r.resourceType !== "Consent" && !(r.resourceType === "Observation" && used.has(`Observation/${r.id}`))) {
      if (r.resourceType === "Observation" && arr(r.category).some((c) => arr(obj(c)?.coding).some((k) => obj(k)?.code === "laboratory"))) continue; // counted with its report
      notAdded++;
    }
  }
  return { format: "fhir", people: [person], notAdded };
}

/** What the person ticked, as the payload pt_import takes. */
export function payloadFor(format: ImportPayload["format"], person: BackupPerson, reports: Set<string>, medicines: Set<string>): ImportPayload {
  return {
    format,
    reports: person.reports.filter((r) => reports.has(r.legacy_id ?? "")),
    medicines: person.medicines.filter((m) => medicines.has(m.legacy_id ?? "")),
  };
}
