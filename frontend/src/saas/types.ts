// Shared types for the four SaaS workspaces (M1). One client interface, two adapters:
// HttpClient (FastAPI /api/v2, real sign-in) and PgliteClient (demo only, in-browser PostgreSQL).
export type Ws = "patient" | "family" | "doctor" | "admin";
export const WORKSPACES: Ws[] = ["patient", "family", "doctor", "admin"];
export const WS_LABEL: Record<Ws, string> = { patient: "Patient", family: "Family", doctor: "Doctor", admin: "Clinic and platform admin" };

export interface Membership {
  tenant_id: string;
  tenant_name: string;
  tenant_kind: string;
  role: string;
  scope: string;
}
export interface Me {
  user_id: string;
  display_name: string;
  aal: string;
  mfa_required: boolean;
  mfa_satisfied: boolean;
  workspaces: Ws[];
  memberships: Membership[];
  /** P3: the person's own roles paused by a clinic (names only; they open nothing). Absent on older servers and the demo. */
  suspended_roles?: { tenant_name?: string; role: string }[];
}
export interface Consent {
  id: string;
  tenant_id: string;
  purpose: string;
  scopes: string[];
  notice_version: string;
  language: string;
  given_at: string;
  withdrawn_at: string | null;
}
export interface WorkspaceHome {
  workspace: Ws;
  tenant_id: string;
  roles: string[];
  profiles?: { id: string; name: string; dob: string | null }[];
  active_consents?: number;
  people?: { id: string; patient_id: string; relationship: string; scopes: string[]; status: string; is_nri: boolean }[];
  patients?: { patient_id: string; scopes: string[]; valid_until: string; source: string }[];
  appointments?: { id: string; doctor_name: string; mode: string; status: string; kind: string; starts_at: string }[];
  member_count?: number;
  /** Optional parts this server has turned on (Message a Doctor: "messaging"). Absent: none. */
  features?: string[];
}
export type Area = "reports" | "medicines" | "appointments";
export interface AreaResult {
  status: number; // 200, 403 (no access to this part), 404 (no such patient for you)
  items: Record<string, unknown>[];
}
export interface AccessEvent {
  occurred_at: string;
  action: string;
  outcome: string;
  actor_roles: string | null;
  by_me: boolean;
}

/** M6 in-app notices (notification outbox), shown under Updates in every workspace (M7). */
export interface InAppNotice {
  id: string;
  channel: string;
  template: string;
  subject: string;
  body: string;
  status: string;
  created_at: string;
  read_at: string | null;
}

export interface SaasClient {
  readonly kind: "http" | "pglite";
  /** M2 clinical workspace (doctor, patient and family clinical screens). */
  readonly clinical?: import("./clinical/types").ClinicalApi;
  /** M4 Clinic and Admin workspace. */
  readonly admin?: import("./admin/types").AdminApi;
  /** M5 Patient and Family workspace. */
  readonly patient?: import("./patient/types").PatientApi;
  /** M9 restore: medicines, profiles and data rights of v1.1.1 in the patient and family workspaces. */
  readonly restore?: import("./patient/restoreTypes").RestoreApi;
  me(): Promise<Me>;
  home(ws: Ws, tenantId: string): Promise<WorkspaceHome>;
  consents(patientId: string): Promise<Consent[]>;
  withdrawConsent(consentId: string): Promise<void>;
  readArea(patientId: string, area: Area, tenantId: string): Promise<AreaResult>;
  accessHistory(patientId: string): Promise<AccessEvent[]>;
  /** M7: my in-app notices (M6 outbox; RLS shows only my own). */
  notifications?(): Promise<InAppNotice[]>;
  /** M7: download my own record (M6 FHIR export; patient-initiated, owner only). The demo builds the same shape for reports and medicines (M9 restore). */
  exportRecord?(patientId: string): Promise<string>;
  /** UAT 2026-12-19 (owner item 5): the configured service country (GET /emergency/service) for the
   * emergency line of the staff workspaces; absent on the in-browser demo, which is India only. */
  serviceCountry?(): Promise<string | null>;
  /** M16 UAT-02: a SUGGESTED country for the emergency numbers (GET /emergency/detect); the person confirms it. */
  detectCountry?(): Promise<string | null>;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Roles that open each workspace (mirrors role_permissions workspace.* in migration 0003). */
export const WS_ROLES: Record<Ws, string[]> = {
  patient: ["patient"],
  family: ["family_member"],
  doctor: ["doctor"],
  admin: ["tenant_admin", "platform_admin", "front_desk", "doctor_assistant", "billing_admin", "platform_support", "auditor"],
};

export const PURPOSE_LABEL: Record<string, string> = {
  health_record_storage: "Keeping your health records",
  family_sharing: "Sharing with a family member",
  telemedicine_consult: "Consulting a doctor online",
};
export const SCOPE_LABEL: Record<string, string> = {
  view_summary: "See summary",
  view_reports: "See reports",
  view_medicines: "See medicines",
  view_prescriptions: "See prescriptions",
  view_appointments: "See appointments",
  manage_records: "Add records",
  manage_medicines: "Manage medicines",
  book_appointments: "Book appointments",
  pay: "Pay",
  join_consult: "Join consults",
  receive_notifications: "Get reminders",
  ask_ai_on_behalf: "Ask AI for them",
  demographics: "Profile",
  reports: "Reports",
  medicines: "Medicines",
  notes: "Notes",
  prescriptions: "Prescriptions",
  appointments: "Appointments",
};
