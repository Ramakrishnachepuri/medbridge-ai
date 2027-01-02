// M5 Patient and Family workspace: one interface, two adapters. HttpPatient talks to the FastAPI routes
// (backend/medbridge/saas/patient.py); PglitePatient (demo only) calls the same pt_* / fam_* database
// functions inside PGlite. The database functions decide who may see or do what.
import type { RecordsApi } from "../records/api";

export type Lang = "en" | "te" | "hi";

export interface Profile {
  id: string;
  name: string;
  dob: string | null;
  sex: string | null;
  language: string;
  in_india: boolean;
  guardian: boolean;
}
export interface NextAppt {
  id: string;
  starts_at: string;
  ends_at: string;
  mode: string;
  status: string;
  doctor_name: string;
  clinic: string;
}
export interface PatientHome {
  patient_id: string;
  relation: "owner" | "family";
  my_scopes: string[] | null;
  show_name: boolean;
  name: string | null;
  in_india: boolean;
  reports: number | null;
  medicines: number | null;
  prescriptions: number | null;
  next_appointment: NextAppt | null;
  active_consents: number | null;
  family_links: number | null;
  doctors_with_access: number | null;
  emergency_notices: number | null;
  /** M10 final (gap 3): emergency access requests the person can still refuse (owner only; absent from an older server). */
  emergency_waiting?: number | null;
}
export interface ReportValue {
  /** M9 reports (0017): the value's id (to correct it), its lab catalog id, and whether it was corrected. */
  id?: string;
  test_id?: string | null;
  comparator?: "<" | ">" | null;
  corrected?: boolean;
  name: string;
  value: number | null;
  value_text: string;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  unreadable: boolean;
  flag: "low" | "normal" | "high" | "unknown";
  provenance: string;
}
export interface Report {
  id: string;
  report_date: string;
  lab_name: string | null;
  source: string;
  /** patient_entered (typed), device_ocr_confirmed (read on the device and confirmed), sample_data (seeded, made up). */
  label: string;
  values: ReportValue[];
  /** wire-ux 5.7: the document analysis this report came from, once saas-wire-docs serves analyses (may be absent). */
  analysis_id?: string | null;
}
export interface Medicine {
  id: string;
  name_as_written: string;
  schedule_text: string;
  source: string;
  start_on: string | null;
  end_on: string | null;
}
export interface SignedRx {
  id: string;
  status: string;
  signed_at: string;
  doctor_name: string;
  registration: string;
  items: number;
}
/** A part that is not shared is null ("not shared with you"), never an empty list. */
export interface Records {
  patient_id: string;
  relation: "owner" | "family";
  my_scopes: string[] | null;
  reports: Report[] | null;
  medicines: Medicine[] | null;
  prescriptions: SignedRx[] | null;
}
export interface ReportValueIn {
  name: string;
  value_text: string;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  unreadable: boolean;
  /** M9 reports: what the device reader matched and whether the person changed what it read. */
  ref_text?: string;
  test_id?: string;
  edited?: boolean;
}
export interface ReportIn {
  report_date: string;
  lab_name: string;
  /** Where the values were read on the device. The file itself never leaves the device. */
  source?: "manual" | "pdf" | "image";
  values: ReportValueIn[];
}
/** A correction of one saved value. */
export interface ValueFix {
  name: string;
  value_text: string;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  unreadable: boolean;
}
export interface ConsentRow {
  id: string;
  tenant_id: string;
  tenant_name: string;
  purpose: string;
  scopes: string[];
  notice_version: string;
  language: string;
  given_at: string;
  withdrawn_at: string | null;
  given_by_me: boolean;
  title: string | null;
  used_by: number;
}
export interface Grant {
  id: string;
  tenant_name: string;
  doctor_name: string;
  role: string;
  scopes: string[];
  source: string;
  valid_from: string;
  valid_until: string;
  state: "active" | "upcoming" | "ended" | "revoked";
  revoked_at: string | null;
}
export interface FamilyLink {
  id: string;
  member_name: string;
  member_email: string;
  relationship: string;
  scopes: string[];
  is_nri: boolean;
  status: string;
  invited_at: string;
  revoked_at: string | null;
  consent_live: boolean;
}
export interface Person {
  id: string;
  patient_id: string;
  relationship: string;
  scopes: string[];
  status: "invited" | "active";
  is_nri: boolean;
  invited_at: string;
  show_name: boolean;
  name: string | null;
  next_appointment: NextAppt | null;
}
export interface AccessEvent {
  id: number;
  occurred_at: string;
  action: string;
  outcome: string;
  actor_kind: "doctor" | "family" | "clinic" | "platform" | "emergency" | "system";
  actor_name: string | null;
  relationship: string | null;
  roles: string | null;
  organisation: string | null;
  break_glass_id: string | null;
}
export interface EmergencyNotice {
  id: string;
  reason: string;
  /** null while the request waits for a second admin (M10 final). */
  approved_at: string | null;
  expires_at: string | null;
  reviewed_at: string | null;
  notified_at: string | null;
  /** M10 final (gap 3): "waiting" for a second admin, or "refused" by the person; absent on an older server. */
  state: "active" | "ended" | "reviewed" | "waiting" | "refused";
  created_at?: string;
  refused_at?: string | null;
  can_refuse?: boolean;
  reads: number;
}
export interface AccessHistory {
  events: AccessEvent[];
  emergency: EmergencyNotice[];
}
export interface DirectoryDoctor {
  id: string;
  display_name: string;
  specialties: string[];
  languages: string[];
  council: string | null;
  registration_number: string | null;
  organisation: string;
  cities: string[];
  synthetic: boolean;
  label: "verified" | "synthetic_verified";
  next_slot: string | null;
  modes: string[];
  bookable: true;
  /** M10 Phase 1 (migration 0028): the same for every place one doctor works; one card per person. */
  person_key?: string;
}
export interface DraftDoctor {
  id: string;
  name: string;
  qualifications: string;
  title?: string;
  years?: number;
  languages?: string[];
  specialty?: string;
  label: "draft";
  label_text: string;
  bookable: false;
}
export interface Directory {
  items: DirectoryDoctor[];
  drafts: DraftDoctor[];
  environment: string;
  synthetic_only: boolean;
}
export interface Slot {
  id: string;
  starts_at: string;
  ends_at: string;
  mode: string;
  clinic: string | null;
  city: string | null;
  fee_paise: number | null;
}
export interface Appointment {
  id: string;
  patient_id: string;
  doctor_id: string;
  doctor_name: string;
  organisation: string;
  clinic: string | null;
  city: string | null;
  starts_at: string;
  ends_at: string;
  mode: string;
  status: string;
  kind: string;
  fee_paise: number | null;
  booked_by: "me" | "patient" | "family" | "clinic";
  booked_by_me: boolean;
  rebooked_from: string | null;
  cancelled_at: string | null;
  /** M10 final (gap 2): why the clinic cancelled (doctor_unavailable, clinic_closed, patient_asked, emergency, other). */
  cancel_reason?: string | null;
  can_cancel: boolean;
  can_rebook: boolean;
  replayed?: boolean;
}
export interface BookIn {
  slot_id: string;
  consent: boolean;
  language: Lang;
  reason: string;
  share_reports: boolean;
  share_medicines: boolean;
}
export interface AskAnswer {
  kind: "library" | "not_covered" | "private" | "emergency" | "refusal" | "guidance";
  private: boolean;
  ai_used: boolean;
  answer: string;
  citations: { n: number; title: string; section: string; url: string }[];
  language: Lang;
  language_note: string | null;
  /** Only on an emergency answer: the country whose numbers it names (null: not known). */
  emergency_country?: string | null;
  /** M9 parity #25: answered together with an earlier question of the conversation (a follow-up). */
  followup?: boolean;
}
/** M9 parity: what Ask sends besides the question. Never a value from the person's reports. */
export interface AskOpts {
  /** The country the person confirmed on this device (a code of data/emergency.json, or "other"); none: the profile rule. */
  country?: string | null;
  /** The person's earlier general questions in this conversation, newest last (at most 6). Questions only. */
  history?: string[];
}
export interface EmergencyNumbers {
  country: string | null;
  numbers: string[];
}

/** M10 track RX: "Email when a new prescription is ready" (GET/PUT /patient/{pid}/rx-email). */
export interface RxEmailPref {
  on: boolean;
  opted_out_at: string | null;
  suppressed: boolean;
  available: boolean;
}
/** P5.5 connected history (GET /patient/{pid}/history, SAAS_FLAG_CONNECTED_HISTORY). An area the reader may not see is null. */
export interface HistoryPoint {
  date: string;
  value: number;
  value_text: string;
  flag: "low" | "normal" | "high" | "unknown";
  report_id: string | null;
  corrected: boolean;
}
export interface HistoryTrend {
  test_id: string | null;
  name: string;
  unit: string;
  points: HistoryPoint[];
  direction: "higher" | "lower" | "same";
  latest: HistoryPoint;
}
export interface HistoryEvent {
  kind: "report" | "prescription" | "medicine" | "visit";
  id: string | null;
  date: string;
  title: string;
  source: string;
  values?: number;
  outside_range?: number;
  unclear?: number;
  items?: number;
  mode?: string;
  status?: string;
  upcoming?: boolean;
}
export interface HistoryMedicine {
  id: string | null;
  name: string;
  schedule: string;
  source: "doctor_confirmed" | "self" | "photo" | "imported";
  start_on: string | null;
  end_on: string | null;
}
export interface ConnectedHistory {
  patient_id: string;
  relation: "owner" | "family";
  shared: { reports: boolean; prescriptions: boolean; medicines: boolean; visits: boolean };
  events: HistoryEvent[];
  trends: HistoryTrend[] | null;
  medicines: HistoryMedicine[] | null;
  undated_medicines: number | null;
}
export interface PatientApi {
  readonly offline: boolean;
  /** P5.5 connected history (optional: the demo client does not serve it). available() reads GET /auth/options. */
  history?: { available(): Promise<boolean>; get(pid: string): Promise<ConnectedHistory> };
  /** P5.L My Health Records library (records.py, flag SAAS_FLAG_RECORDS_LIBRARY): set only by the HTTP client; the
   *  demo keeps its six Records rows. The screens show the library only when GET /patient/{pid}/storage answers. */
  readonly library?: RecordsApi;
  /** M10 track RX (optional: the demo client does not serve it) */
  rxEmail?(pid: string): Promise<RxEmailPref>;
  setRxEmail?(pid: string, on: boolean, language: string): Promise<RxEmailPref>;
  profiles(): Promise<Profile[]>;
  home(pid: string): Promise<PatientHome>;
  records(pid: string): Promise<Records>;
  addReport(pid: string, r: ReportIn): Promise<{ id: string; values: number }>;
  /** M9 reports: correct one saved value, remove a report saved by mistake. */
  correctValue(valueId: string, v: ValueFix): Promise<{ id: string; flag: string; changed: string[] }>;
  deleteReport(reportId: string): Promise<void>;
  addMedicine(pid: string, name: string, schedule: string): Promise<{ id: string }>;
  consents(pid: string): Promise<ConsentRow[]>;
  giveConsent(pid: string, purpose: string, lang: Lang): Promise<void>;
  withdrawConsent(cid: string): Promise<void>;
  grants(pid: string): Promise<Grant[]>;
  revokeGrant(gid: string): Promise<void>;
  familyLinks(pid: string): Promise<FamilyLink[]>;
  invite(pid: string, email: string, relationship: string, scopes: string[], isNri: boolean, lang: Lang): Promise<{ id: string }>;
  setScopes(linkId: string, scopes: string[]): Promise<void>;
  revokeLink(linkId: string): Promise<void>;
  accessHistory(pid: string): Promise<AccessHistory>;
  /** M10 final (gap 3): refuse an emergency access request (or end one that is open). */
  refuseEmergency(id: string): Promise<void>;
  people(): Promise<Person[]>;
  accept(linkId: string): Promise<void>;
  directory(specialty?: string, language?: string): Promise<Directory>;
  slots(doctorId: string, days?: number): Promise<Slot[]>;
  appointments(pid: string): Promise<Appointment[]>;
  book(pid: string, b: BookIn, key: string): Promise<Appointment>;
  cancel(apptId: string): Promise<void>;
  /** M10 (scheduling.py GET /api/v2/appointments/{id}/join): the video link, only once it is open. A build
   * without the endpoint (the demo environment) has no join, and the visit shows no Join button. */
  join?(apptId: string): Promise<{ can_join_now: boolean; join_url: string | null }>;
  rebook(apptId: string, b: BookIn, key: string): Promise<Appointment>;
  ask(question: string, lang: Lang, opts?: AskOpts): Promise<AskAnswer>;
  emergency(): Promise<EmergencyNumbers>;
  /** P5.2 Which Doctor (optional: the demo client does not serve it). Available only when GET /auth/options says
   * which_doctor, so a build with the flag off never asks a route that answers 404. */
  whichDoctorAvailable?(): Promise<boolean>;
  /** WS6 CA-1: which clinical areas this account may see explained (GET /clinical/approvals); absent: none */
  clinicalApprovals?(): Promise<Record<string, boolean>>;
  whichDoctorOptions?(lang: Lang): Promise<import("./whichDoctor/types").WdOptions>;
  whichDoctor?(pid: string, body: import("./whichDoctor/types").WdRequest, key: string): Promise<import("./whichDoctor/types").WdCard>;
  whichDoctorOutcome?(pid: string, sessionId: string, outcome: "booked" | "dismissed"): Promise<{ id: string; outcome: string }>;
  /** P5.V Voice Health Assistant (optional). Available only when GET /auth/options says voice_assistant. */
  voiceAvailable?(): Promise<boolean>;
  voiceOptions?(lang: Lang): Promise<import("./voiceAssistant/types").VaOptions>;
  /** P5.4 Upload Prescription and Scan Medicine (optional: the demo client does not serve them). True only when GET
   * /auth/options says medicine_reads and records_library, so a build with the flag off shows neither Home tile. */
  medicineReadsAvailable?(): Promise<boolean>;
  voiceTurn?(pid: string, body: import("./voiceAssistant/types").VaTurnIn): Promise<import("./voiceAssistant/types").VaTurn>;
  voiceFinish?(pid: string, body: { state: import("./voiceAssistant/types").VaState; language: string }, key: string): Promise<import("./voiceAssistant/types").VaFinish>;
  voiceOutcome?(pid: string, sessionId: string, outcome: "booked" | "dismissed"): Promise<{ id: string; outcome: string }>;
  voiceSummarySave?(pid: string, sessionId: string, body: { consent: true; state: import("./voiceAssistant/types").VaState; language: string }): Promise<import("./voiceAssistant/types").VaSummary>;
  voiceSummaryDelete?(pid: string, sessionId: string): Promise<import("./voiceAssistant/types").VaSummary>;
}

/** Family scopes a patient can share (the same list as family_links.scopes in 0001). */
export const SHARE_SCOPES = ["view_summary", "view_reports", "view_medicines", "view_prescriptions", "view_appointments", "manage_records", "manage_medicines", "book_appointments"] as const;

/** M7: six patient tabs. Consents and access history live on Privacy; Health Passport and My Care
 * Journey live inside My health records (nothing was removed, see m7/FEATURE-INVENTORY.md). */
export type PatientTab = "home" | "bookings" | "records" | "ask" | "sharing" | "privacy" | "account" | "messages" | "credits";
export const PATIENT_TABS: PatientTab[] = ["home", "bookings", "records", "ask", "sharing", "privacy"];
