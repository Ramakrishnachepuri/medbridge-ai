// TEST FIXTURE ONLY (M10-LEGACY): frontend/src/app/data/model.ts from tag v1.1.1 (8dfa2d1); only this
// header and the path of the Lang import were changed. Never imported by app code.
// The v2 data model. Everything a person saves belongs to one profile (profileId), and lives
// only in this browser (IndexedDB). The demo family lives in a separate database, so demo data
// and personal data can never mix.
import type { Lang } from "../lib/types";

export type Namespace = "personal" | "demo";
export type Relationship = "self" | "mother" | "father" | "spouse" | "son" | "daughter" | "grandmother" | "grandfather" | "sibling" | "other";
export const RELATIONSHIPS: Relationship[] = ["self", "mother", "father", "spouse", "son", "daughter", "grandmother", "grandfather", "sibling", "other"];
export type Sex = "female" | "male" | "other";
export type Flag = "low" | "normal" | "high" | "unknown";

export type Profile = {
  id: string;
  name: string;
  /** Either an age in years or a date of birth (YYYY-MM-DD). At least one is set. */
  age: number | null;
  dob: string | null;
  relationship: Relationship;
  language: Lang;
  /** Optional, only used to explain which reference range a lab may have printed. */
  sex: Sex | null;
  conditions: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type LabResult = {
  id: string;
  profileId: string;
  reportId: string;
  /** Catalog id (data/lab_catalog.json) when the name is recognised, else null. */
  testId: string | null;
  name: string;
  /** null when the value could not be read. Never guessed. */
  value: number | null;
  valueText: string;
  comparator: "<" | ">" | null;
  unit: string;
  /** The reference range printed on this report. null means the range is not on the report. */
  refLow: number | null;
  refHigh: number | null;
  refText: string | null;
  unreadable: boolean;
  flag: Flag;
};

export type ReportSource = "pdf" | "image" | "manual" | "demo";

export type Report = {
  id: string;
  profileId: string;
  /** Report or collection date, YYYY-MM-DD. */
  date: string;
  lab: string;
  patientName: string;
  source: ReportSource;
  fileName: string;
  results: LabResult[];
  createdAt: string;
};

export type Schedule = {
  /** Times of day as the doctor wrote them, 24h "HH:MM". */
  times: string[];
  /** Free text exactly as on the prescription, for example "after food". */
  instructions: string;
  startDate: string;
  endDate: string;
};

export type Medicine = {
  id: string;
  profileId: string;
  name: string;
  strength: string;
  /** What the doctor prescribed, as the user typed it. MedBridge never suggests or changes this. */
  schedule: Schedule | null;
  notes: string;
  source: "manual" | "search" | "prescription" | "demo";
  createdAt: string;
};

export const newId = () => (typeof globalThis.crypto?.randomUUID === "function" && globalThis.isSecureContext !== false ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
export const nowIso = () => new Date().toISOString();
