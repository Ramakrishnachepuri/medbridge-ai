// M9 restore of the v1.1.1 patient features (medicines, profiles, data rights). One interface, two
// adapters, as in M5: HttpRestore talks to backend/medbridge/saas/restore.py, PgliteRestore (demo only)
// calls the same database functions (0019, 0020, 0021) inside PGlite. The database decides who may do
// what; these types only carry what it returns. Synthetic data only.
import type { MedicineView } from "../../lib/types";
import type { Lang } from "./types";

export type MedOrigin = "typed" | "prescription_photo" | "imported";
export interface MedicineIn {
  name: string;
  strength: string;
  instructions: string;
  times: string[];
  start_on: string;
  end_on: string;
  notes: string;
  origin?: MedOrigin;
}
export interface MedicineRow extends MedicineIn {
  id: string;
  start_on: string;
  end_on: string;
  source: "self" | "prescription" | "imported";
  provenance: string;
  can_edit: boolean;
  reminder_on: boolean;
  created_at: string;
}
export interface MedicineList {
  patient_id: string;
  relation: "owner" | "family";
  can_edit: boolean;
  can_remind: boolean;
  items: MedicineRow[];
}

export type Relationship = "self" | "mother" | "father" | "spouse" | "son" | "daughter" | "grandmother" | "grandfather" | "sibling" | "other";
export const RELATIONSHIPS: Relationship[] = ["self", "mother", "father", "spouse", "son", "daughter", "grandmother", "grandfather", "sibling", "other"];
export interface ProfileIn {
  kind?: "self" | "dependent";
  name: string;
  dob: string;
  age: number | null;
  relationship: Relationship;
  language: Lang;
  sex: "" | "female" | "male" | "other";
  in_india: boolean;
  conditions: string;
  notes: string;
}
export interface ProfileFull extends ProfileIn {
  id: string;
  guardian: boolean;
  age_shown: number | null;
}

export interface ImportPayload {
  format: "fhir" | "v1_backup";
  reports: { legacy_id: string | null; report_date: string; lab_name: string; values: { name: string; value_text: string; unit: string; ref_low: number | null; ref_high: number | null; unreadable: boolean }[] }[];
  medicines: (MedicineIn & { legacy_id: string | null })[];
}
export interface ImportResult {
  reports: number;
  values: number;
  medicines: number;
  skipped: number;
}
export interface EraseResult {
  patient_id: string;
  request_id: string;
  status: "done" | "partially_retained";
  deleted: Record<string, number>;
  kept: string[];
  keep_signed: boolean;
}

export interface RestoreApi {
  medicines(pid: string): Promise<MedicineList>;
  saveMedicine(pid: string, m: MedicineIn, id?: string): Promise<{ id: string }>;
  deleteMedicine(mid: string): Promise<void>;
  setReminder(mid: string, on: boolean, timezone: string): Promise<{ on: boolean; next_at?: string }>;
  /** Uses, side effects and warnings for one medicine name (words only). */
  medicineInfo(query: string): Promise<MedicineView>;
  profile(pid: string): Promise<ProfileFull>;
  createProfile(p: ProfileIn): Promise<{ id: string }>;
  updateProfile(pid: string, p: ProfileIn): Promise<void>;
  importRecords(pid: string, p: ImportPayload): Promise<ImportResult>;
  erasePerson(pid: string): Promise<EraseResult>;
  eraseAll(): Promise<EraseResult[]>;
  /** The owner's setting: keep doctor-signed records when a person deletes their data (default on). */
  keepSigned(): Promise<boolean>;
}
