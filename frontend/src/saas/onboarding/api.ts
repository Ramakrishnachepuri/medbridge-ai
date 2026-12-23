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

export interface OnboardingApi {
  mine(): Promise<Mine>;
  save(kind: OnboardKind, details: Details): Promise<void>;
  submit(kind: OnboardKind, acceptTerms: boolean): Promise<void>;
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
}
