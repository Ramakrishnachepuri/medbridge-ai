// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): the signed-in person's own doctor or clinic application
// (backend onboarding.py, migration 0054). A 404 means the server does not offer onboarding.
import type { HttpClient } from "../http";

export type OnboardKind = "doctor" | "clinic";
export type Details = Record<string, unknown>;

export interface MyApplication {
  id: string;
  kind: OnboardKind;
  status: "pending" | "approved" | "rejected";
  submitted_at: string;
  decided_at: string | null;
  role: string | null;
  doctor_status: string | null;
  membership: boolean;
  invitation_waiting: boolean;
}

export interface Mine {
  email: string;
  mfa_enrolled: boolean;
  drafts: Partial<Record<OnboardKind, { details: Details; updated_at: string }>>;
  applications: MyApplication[];
}

export type DocLabel = "registration_certificate" | "degree_certificate" | "identity_proof" | "clinic_licence" | "other";
export interface MyDocument {
  id: string;
  label: DocLabel;
  content_type: "application/pdf" | "image/jpeg" | "image/png";
  bytes: number;
  created_at?: string;
  sent: boolean;
}
export const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const DOC_MAX_BYTES = 2 * 1024 * 1024;
export const DOC_MAX_COUNT = 5;

export interface OnboardingApi {
  mine(): Promise<Mine>;
  documents?(kind: OnboardKind): Promise<MyDocument[]>;
  addDocument?(kind: OnboardKind, label: DocLabel, file: File): Promise<MyDocument>;
  removeDocument?(id: string): Promise<void>;
  openDocument?(id: string): Promise<Blob>;
  save(kind: OnboardKind, details: Details): Promise<void>;
  submit(kind: OnboardKind, acceptTerms: boolean): Promise<void>;
  /** P2 (owner decision 7): the pilot's emailed code sign-in is on (GET /auth/options email_code_signin), so the
   * screens say "a code from your email" instead of "set up an authenticator app". Optional; absent means false. */
  emailCode?(): Promise<boolean>;
}

export class HttpOnboarding implements OnboardingApi {
  constructor(private h: HttpClient) {}
  mine() {
    return this.h.request<Mine>("GET", "/onboarding");
  }
  async save(kind: OnboardKind, details: Details) {
    await this.h.request("PUT", `/onboarding/${kind}`, { details });
  }
  async submit(kind: OnboardKind, acceptTerms: boolean) {
    await this.h.request("POST", `/onboarding/${kind}/submit`, { accept_terms: acceptTerms });
  }
  async emailCode() {
    return (await this.h.request<{ email_code_signin?: boolean }>("GET", "/auth/options"))?.email_code_signin === true;
  }
  async documents(kind: OnboardKind) {
    return (await this.h.request<{ items: MyDocument[] }>("GET", `/onboarding/${kind}/documents`)).items;
  }
  addDocument(kind: OnboardKind, label: DocLabel, file: File) {
    return this.h.upload<MyDocument>(`/onboarding/${kind}/documents?label=${label}`, file, file.type);
  }
  async removeDocument(id: string) {
    await this.h.request("DELETE", `/onboarding/documents/${encodeURIComponent(id)}`);
  }
  openDocument(id: string) {
    return this.h.file(`/onboarding/documents/${encodeURIComponent(id)}`);
  }
}
