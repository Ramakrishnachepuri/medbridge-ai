// M10 docfix: shape what the clinical API returns before any screen draws it (live review rows from several builds).
import type { DoctorPatient, Note, PatientClinical, PatientRecord, Rx, RxItem, Soap } from "./types";
// ---------------- M10 docfix: live-shaped rows (owner UAT 2026-12-18) ----------------
// The review database holds rows written by several builds. A screen must draw every row it is given, so
// what the API returns is shaped once, here, before any list renders it: arrays are arrays, a note body is an
// object of text parts, a prescription has an items list. One odd row never blanks a whole list.
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const txt = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
const SOAP_KEYS = ["subjective", "objective", "assessment", "plan"] as const;

/** A note body of any stored shape as SOAP text (a bare string was an older plain-text note). */
export function soapOf(b: unknown): Partial<Soap> {
  if (typeof b === "string") return { subjective: b };
  if (!b || typeof b !== "object" || Array.isArray(b)) return {};
  const out: Record<string, unknown> = { ...(b as Record<string, unknown>) };
  for (const k of SOAP_KEYS) if (out[k] !== undefined && out[k] !== null && typeof out[k] !== "string") out[k] = txt(out[k]);
  return out as Partial<Soap>;
}
export function normalizeNote(n: Note): Note {
  const raw = n as Partial<Note> & Record<string, unknown>;
  return {
    ...n,
    version: Number.isFinite(Number(raw.version)) ? Number(raw.version) : 1,
    supersedes_id: raw.supersedes_id ?? null,
    body: soapOf(raw.body),
    label: txt(raw.label),
    signed_at: raw.signed_at ?? null,
    doctor_name: txt(raw.doctor_name),
    unreadable: raw.unreadable === true,
  };
}
export function normalizeRx(r: Rx): Rx {
  const raw = r as Partial<Rx> & Record<string, unknown>;
  return {
    ...r,
    diagnosis: txt(raw.diagnosis),
    advice: txt(raw.advice),
    label: txt(raw.label),
    signed_at: raw.signed_at ?? null,
    doctor_name: txt(raw.doctor_name),
    items: arr<RxItem>(raw.items).filter((i) => i && typeof i === "object").map((i) => ({ ...i, name_as_written: txt(i.name_as_written), dose_text: txt(i.dose_text), frequency_text: txt(i.frequency_text) })),
    unreadable: raw.unreadable === true,
  };
}
export function normalizePatient(p: DoctorPatient): DoctorPatient {
  return { ...p, name: txt(p.name), scopes: arr<string>(p.scopes), next_appointment: p.next_appointment ?? null };
}
export function normalizeRecord(r: PatientRecord): PatientRecord {
  const raw = (r ?? {}) as Partial<PatientRecord>;
  const areas = (raw.areas ?? {}) as Partial<PatientRecord["areas"]>;
  return {
    ...(raw as PatientRecord),
    patient: { ...(raw.patient as PatientRecord["patient"]), name: txt(raw.patient?.name) },
    areas: { reports: areas.reports === true, medicines: areas.medicines === true, notes: areas.notes === true, prescriptions: areas.prescriptions === true },
    encounters: arr(raw.encounters),
    notes: arr<Note>(raw.notes).filter((n) => n && typeof n === "object" && n.id).map(normalizeNote),
    prescriptions: arr<Rx>(raw.prescriptions).filter((x) => x && typeof x === "object" && x.id).map(normalizeRx),
    care_plan: arr(raw.care_plan),
    problems: arr(raw.problems),
    vitals: arr(raw.vitals),
    attachments: arr(raw.attachments),
    unavailable: arr<string>(raw.unavailable),
  };
}
export function normalizeClinical(c: PatientClinical): PatientClinical {
  const raw = (c ?? {}) as Partial<PatientClinical>;
  return {
    ...(raw as PatientClinical),
    notes: arr<Note>(raw.notes).filter((n) => n && typeof n === "object" && n.id).map(normalizeNote),
    prescriptions: arr<Rx>(raw.prescriptions).filter((x) => x && typeof x === "object" && x.id).map(normalizeRx),
    care_plan: arr(raw.care_plan),
    problems: arr(raw.problems),
    vitals: arr(raw.vitals),
  };
}
