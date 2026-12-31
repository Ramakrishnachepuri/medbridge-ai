// M2 clinical workspace: one interface, two adapters (HttpClinical -> FastAPI /api/v2,
// PgliteClinical -> the demo's in-browser PostgreSQL with the same migrations and RLS).
export interface Soap {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  language?: string;
  transcript_language?: string;
  label?: string;
}
export interface Note {
  id: string;
  encounter_id: string;
  patient_id: string;
  version: number;
  supersedes_id: string | null;
  status: "ai_draft" | "draft" | "approved" | "signed" | "amended" | "discarded";
  provenance: string;
  ai_run_id: string | null;
  body: Partial<Soap>;
  approved_by: string | null;
  signed_by: string | null;
  signed_at: string | null;
  signature_ref: string | null;
  doctor_name: string;
  council: string | null;
  registration_number: string | null;
  label: string;
  created_at: string;
  is_simulated: boolean;
  doctor_edited_at: string | null;
  care_plan_suggestions?: CarePlanSuggestion[];
  /** M10 docfix: the stored body could not be opened; shown as such, never amended from blank. */
  unreadable?: boolean;
}
export interface CarePlanSuggestion {
  kind: string;
  title: string;
  due_days: number | null;
}
export interface RxItem {
  id: string;
  medicine_id: string | null;
  name_as_written: string;
  strength: string | null;
  dose_text: string;
  frequency_text: string;
  duration_days: number | null;
  instructions: string | null;
  tm_list_at_issue: string;
  provenance: string;
  doctor_reviewed: boolean;
}
export interface Rx {
  id: string;
  encounter_id: string;
  patient_id: string;
  status: string;
  provenance: string;
  diagnosis: string;
  advice: string;
  rule_check_passed: boolean;
  checks_acknowledged: boolean;
  signed_by: string | null;
  signed_at: string | null;
  signature_ref: string | null;
  doctor_name: string;
  council: string | null;
  registration_number: string | null;
  mode_used: string | null;
  follow_up: boolean;
  items: RxItem[];
  label: string;
  is_simulated: boolean;
  skipped?: { medicine: string; reason: string }[];
  /** M10 docfix: diagnosis or advice could not be opened; no PDF is built from blank text. */
  unreadable?: boolean;
  /** M10 final (0043): the signed version this one replaces, the newer version that replaced it, why it was withdrawn. */
  supersedes_id?: string | null;
  replaced_by_id?: string | null;
  withdraw_reason?: string | null;
  revoked_at?: string | null;
}
/** M10 track RX: the PDF's opaque, server-signed verification code (GET /prescriptions/{id}/verification). */
export interface RxVerification {
  verify_code: string;
  hash_prefix: string;
  status: string;
  public_verify: boolean;
}
/** M10 track RX: what the patient was told about a signed prescription (doctor only). */
export interface RxNotifyStatus {
  in_app: string | null;
  email: string | null;
  updated_at: string | null;
  delivery_status: boolean;
}
export interface Check {
  kind: "allergy" | "interaction" | "duplicate" | "data_gap";
  severity: string;
  item: string | null;
  message: string;
  source_url: string | null;
}
export interface Med {
  id: string;
  generic_name: string;
  tm_list: string;
  drug_class: string | null;
  default_strength: string | null;
  tag_note: string | null;
}
export interface CarePlanItem {
  id: string;
  kind: string;
  /** The visit it was added in (doctor record; absent in older answers). */
  encounter_id?: string;
  title: string;
  due_on: string | null;
  status: string;
}
export interface Problem {
  id: string;
  encounter_id: string | null;
  description: string;
  code: string | null;
  status: string;
}
export interface Vital {
  id: string;
  kind: string;
  value: number;
  measured_at: string;
  source: string;
}
export interface Encounter {
  id: string;
  mode_used: string;
  status: string;
  started_at: string;
  doctor_name: string;
  mine: boolean;
  follow_up: boolean;
  recording_consent: boolean;
}
export interface Attachment {
  id: string;
  encounter_id: string;
  report_id: string | null;
  report_date: string | null;
  lab_name: string | null;
  note: string | null;
}
export interface DoctorPatient {
  patient_id: string;
  name: string;
  dob: string | null;
  sex: string | null;
  scopes: string[];
  valid_until: string;
  next_appointment: { id: string; kind: string; mode: string; status: string; starts_at: string } | null;
  name_unreadable?: boolean;
}
export interface PatientRecord {
  patient: { id: string; name: string; dob: string | null; sex: string | null; language: string; name_unreadable?: boolean };
  areas: Record<"reports" | "medicines" | "notes" | "prescriptions", boolean>;
  reports?: { id: string; report_date: string; lab_name: string | null }[];
  medicines?: { id: string; name_as_written: string; schedule_text: string | null }[];
  allergies?: { id: string; substance: string; reaction: string | null }[];
  encounters: Encounter[];
  notes: Note[];
  prescriptions: Rx[];
  care_plan: CarePlanItem[];
  problems: Problem[];
  vitals: Vital[];
  attachments: Attachment[];
  /** M10 docfix: parts the server could not return (each comes back empty). */
  unavailable?: string[];
}
export interface Dashboard {
  todays_appointments: number;
  consultations_7d: number;
  pending_notes: { id: string; patient_id: string; status: string }[] | number;
  scribe_active: number;
  follow_ups_due: number;
  follow_ups: { id: string; patient_id: string; title: string; due_on: string }[];
  /** M10 final (gap 5): the doctor's own visits of today with their status; missing on older answers. */
  today?: TodayVisit[];
}
export interface TodayVisit {
  id: string;
  patient_id: string;
  status: string;
  mode: string;
  kind: string;
  starts_at: string;
}
export interface Transcript {
  id: string;
  language: string;
  segments: { speaker: string; text: string; en?: string; tag: string | null }[];
  label: string;
  is_simulated: boolean;
}
export interface AskResult {
  covered: boolean;
  answer: string;
  citations: { n: number; title: string; section: string; url: string }[];
  label: string;
  disclaimer: string;
  retrieval: "faiss" | "keyword";
}
export interface PatientClinical {
  notes: Note[];
  prescriptions: Rx[];
  care_plan: CarePlanItem[];
  problems: Problem[];
  vitals: Vital[];
}
export interface TimelineItem {
  kind: string;
  id: string;
  at: string;
  title: string;
  status: string;
}

/** M10 Phase 4 (/api/v2/appointments/{id}/join): the video link of an online visit, only while it is open. */
export interface JoinInfo {
  appointment_id: string;
  mode: string;
  provider: string;
  opens_at: string;
  closes_at: string;
  can_join_now: boolean;
  join_url: string | null;
  link_status: "ready" | "none" | "pending";
}
/** Pilot email code sign-in (SAAS_FLAG_EMAIL_CODE_SIGNIN): the step-up check by an emailed code. */
export interface StepUpEmailApi {
  available(): Promise<boolean>;
  send(): Promise<void>;
  verify(code: string): Promise<void>;
}
export interface ClinicalApi {
  readonly offline: boolean; // true in the PGlite demo (keyword retrieval, demo step-up)
  stepUpHint(): string | null;
  /** Join video for a visit (server-side Meet or Jitsi when its flag is on; native visits have no link). Absent in the demo. */
  join?(t: string, apptId: string): Promise<JoinInfo>;
  stepUp(code: string): Promise<void>;
  /** Pilot email code sign-in: confirm a step-up with a code emailed to the account (absent in the demo). */
  stepUpEmail?: StepUpEmailApi;
  recordingNotice(lang: string): Promise<{ title: string; body: string; ai_written: boolean }>;
  dashboard(t: string): Promise<Dashboard>;
  /** M10 final (gap 6): Schedule > My hours, the signed-in doctor's own hours at this clinic (read only). */
  myHours(t: string): Promise<MyHours>;
  patients(t: string, q?: string): Promise<DoctorPatient[]>;
  record(t: string, pid: string): Promise<PatientRecord>;
  /** P5.V (6.9): consented voice summaries the person shared (dates only); null when the voice feature is off (absent in the demo). */
  voiceSummaries?(t: string, pid: string): Promise<VoiceSummaryItem[] | null>;
  /** wire-ux (2.13): files patients shared with this doctor from their records library (GET /doctor/shared-documents,
   * audited on the server, active consented grants only); null when the library is not served (absent in the demo). */
  sharedDocuments?(t: string): Promise<SharedGrant[] | null>;
  /** wire-ux (2.13): one shared file (GET /documents/{id}/content through the grant; each open is audited). */
  sharedDocumentContent?(t: string, docId: string, download?: boolean): Promise<Blob>;
  /** P5.V (6.9): read one consented voice summary (audited on the server; absent in the demo). */
  voiceSummary?(t: string, pid: string, sid: string): Promise<{ id: string; text: string; summary_consent_at: string | null; language: string }>;
  openEncounter(t: string, pid: string, mode: string, appointmentId?: string | null): Promise<string>;
  closeEncounter(t: string, eid: string): Promise<void>;
  recordingConsent(t: string, eid: string, language: string): Promise<void>;
  withdrawRecording(t: string, eid: string): Promise<void>;
  transcript(t: string, eid: string, scriptId: string, source: "mock_script" | "browser_audio_mock", seconds: number): Promise<Transcript>;
  noteDraft(t: string, eid: string): Promise<Note>;
  manualNote(t: string, eid: string, body: Soap): Promise<Note>;
  saveNote(t: string, nid: string, body: Soap): Promise<Note>;
  approveNote(t: string, nid: string): Promise<Note>;
  amendNote(t: string, nid: string, body: Soap): Promise<Note>;
  /** True when the server already had this item on the note (UAT fix: kept once). */
  addCarePlan(t: string, eid: string, noteId: string, kind: string, title: string, dueOn: string | null): Promise<boolean | void>;
  /** UAT fix: remove a care plan item while its note is unsigned (absent on older or offline builds). */
  removeCarePlan?(t: string, id: string): Promise<void>;
  /** UAT fix: how long the last authenticator check stays fresh (absent on older or offline builds). */
  stepUpStatus?(t: string): Promise<{ fresh: boolean; seconds_left: number }>;
  addProblem(t: string, eid: string, description: string, code: string): Promise<void>;
  addVital(t: string, eid: string, kind: string, value: number): Promise<void>;
  attach(t: string, eid: string, reportId: string, note: string): Promise<void>;
  catalog(t: string): Promise<Med[]>;
  createRx(t: string, eid: string, diagnosis: string): Promise<Rx>;
  aiRx(t: string, eid: string): Promise<Rx>;
  reviewRx(t: string, rid: string): Promise<Rx>;
  updateRx(t: string, rid: string, diagnosis: string, advice: string): Promise<Rx>;
  addItem(t: string, rid: string, item: { medicine_id: string; dose: string; frequency: string; days: number | null }): Promise<Rx>;
  reviewItem(t: string, rid: string, iid: string, edits?: { dose?: string; frequency?: string }): Promise<Rx>;
  checks(t: string, rid: string): Promise<Check[]>;
  approveRx(t: string, rid: string, acknowledge: boolean): Promise<Rx>;
  issueRx(t: string, rid: string, sha256hex: string, bytes: number): Promise<Rx>;
  verifyRx(t: string, rid: string, hash: string): Promise<boolean>;
  ask(t: string, question: string): Promise<AskResult>;
  patientClinical(t: string, pid: string): Promise<PatientClinical>;
  carePlanStatus(t: string, id: string, status: string): Promise<void>;
  timeline(t: string, pid: string): Promise<TimelineItem[]>;
  /** M10 track RX (optional: the demo and mocked clients may not serve them) */
  rxVerification?(t: string, rid: string): Promise<RxVerification>;
  rxNotifyStatus?(t: string, rid: string): Promise<RxNotifyStatus>;
  redeemRxLink?(t: string, token: string): Promise<{ prescription_id: string; patient_id: string }>;
  /** M10 final (0043): the signing doctor withdraws (reason from a fixed list) or replaces a signed prescription */
  withdrawRx?(t: string, rid: string, reason: string): Promise<Rx>;
  replaceRx?(t: string, rid: string): Promise<Rx>;
}

/** M10 final (gap 6): GET /doctor/my-hours (dr_my_hours, migration 0035). Lists may be missing on an older server. */
export interface MyHours {
  doctor_id: string;
  doctor_name: string;
  status: string;
  paused_at: string | null;
  timezone: string;
  today: string;
  weekly: { id: string; weekday: number; start_local: string; end_local: string; slot_minutes: number; modes: string[]; clinic_name: string | null; active: boolean }[];
  days_off: { id: string; on_date: string; reason: string; whole_clinic: boolean }[];
  open_times: number;
  booked_times: number;
  next_open: string | null;
}

/** P5.V (6.9): one consented voice summary in the doctor's list (no text; the text is read one at a time). */
/** wire-ux (2.13): one active sharing of library files with this doctor (records.py shared_with_me). */
export interface SharedGrant {
  grant_id: string;
  patient_id: string;
  valid_until: string;
  documents: SharedDoc[];
}
export interface SharedDoc {
  id: string;
  patient_id: string;
  folder_key: string | null;
  mime: string;
  bytes: number;
  page_count: number | null;
  doc_date: string | null;
  uploaded_at: string;
  title: string;
  hospital: string;
  doctor: string;
}

export interface VoiceSummaryItem {
  id: string;
  created_at: string;
  summary_consent_at: string | null;
  language: string;
  specialty: string | null;
  urgency: string | null;
}
