// HttpClient: talks to the FastAPI SaaS API (/api/v2). The access token lives in memory only
// (architecture.md 4.2: no tokens in localStorage for doctor and admin apps). The refresh token is
// never visible to JavaScript: the API keeps it in an httpOnly, Secure, SameSite cookie scoped to
// /api/v2/auth (hardening S7). A refresh needs that cookie plus the CSRF value the API returned
// with the last token response (kept in memory), sent as the X-MB-CSRF header.
import { HttpAdmin } from "./admin/http";
import type { AdminApi } from "./admin/types";
import { HttpClinical } from "./clinical/http";
import { HttpPatient } from "./patient/http";
import { HttpRestore } from "./patient/restoreHttp";
import type { RestoreApi } from "./patient/restoreTypes";
import type { PatientApi } from "./patient/types";
import type { ClinicalApi } from "./clinical/types";
import { safeFetch } from "./networkError";
import { ApiError, type AccessEvent, type Area, type AreaResult, type Consent, type InAppNotice, type Me, type SaasClient, type WorkspaceHome, type Ws } from "./types";

export interface Tokens {
  access_token: string;
  csrf_token: string;
  aal: string;
  mfa: "not_required" | "enrol_required" | "verify_required" | "done";
}

export class HttpClient implements SaasClient {
  readonly kind = "http" as const;
  private tokens: Tokens | null = null;
  readonly clinical: ClinicalApi = new HttpClinical(this);
  readonly admin: AdminApi = new HttpAdmin(this);
  readonly patient: PatientApi = new HttpPatient(this);
  readonly restore: RestoreApi = new HttpRestore(this);
  constructor(private base: string = (import.meta.env.VITE_API_BASE as string | undefined) ?? "") {}

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, retried = false): Promise<T> {
    const h: Record<string, string> = { ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    // Only the auth endpoints send or receive the refresh cookie.
    const credentials: RequestCredentials = path.startsWith("/auth/") ? "include" : "omit";
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), credentials });
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (r.status === 401 && !retried && this.tokens && !path.startsWith("/auth/") && (await this.refresh())) {
      return this.call<T>(method, path, body, headers, true); // access token expired: one silent refresh
    }
    if (!r.ok) throw new ApiError(r.status, String(data.error ?? "error"), String(data.message ?? "Something went wrong. Please try again."));
    return data as T;
  }

  /** Rotate the session with the httpOnly refresh cookie. False (and signed out) when it fails. */
  async refresh(): Promise<boolean> {
    if (!this.tokens) return false;
    try {
      this.tokens = await this.call<Tokens>("POST", "/auth/refresh", undefined, { "X-MB-CSRF": this.tokens.csrf_token });
      return true;
    } catch {
      this.tokens = null;
      return false;
    }
  }

  /** Used by the M2 clinical adapter. */
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T> {
    return this.call<T>(method, path, body, tenantId ? { "X-MB-Tenant": tenantId } : {});
  }

  /** M4 admin adapter: extra headers (Idempotency-Key). */
  send<T>(method: string, path: string, body: unknown, tenantId: string, headers: Record<string, string>): Promise<T> {
    return this.call<T>(method, path, body, { "X-MB-Tenant": tenantId, ...headers });
  }

  /** M4 audit export: a text (CSV) response with the same auth as JSON calls. */
  async text(path: string, tenantId: string, retried = false): Promise<string> {
    const h: Record<string, string> = { "X-MB-Tenant": tenantId };
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method: "GET", headers: h, credentials: "omit" });
    if (r.status === 401 && !retried && this.tokens && (await this.refresh())) return this.text(path, tenantId, true);
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiError(r.status, String(data.error ?? "error"), String(data.message ?? "Something went wrong. Please try again."));
    }
    return r.text();
  }

  get signedIn(): boolean {
    return this.tokens !== null;
  }
  get mfaState(): Tokens["mfa"] | null {
    return this.tokens?.mfa ?? null;
  }

  startOtp(email: string) {
    return this.call<{ challenge_id: string; expires_in: number }>("POST", "/auth/otp/start", { email });
  }
  async verifyOtp(challengeId: string, code: string) {
    this.tokens = await this.call<Tokens>("POST", "/auth/otp/verify", { challenge_id: challengeId, code, device_label: navigator.userAgent.slice(0, 60) });
    return this.tokens;
  }
  /** Review site (SAAS_ENV=review): email + password + authenticator code, checked together. */
  async reviewLogin(email: string, password: string, code: string) {
    this.tokens = await this.call<Tokens>("POST", "/auth/review/login", { email, password, code, device_label: navigator.userAgent.slice(0, 60) });
    return this.tokens;
  }
  mfaEnrol() {
    return this.call<{ secret: string; otpauth_uri: string }>("POST", "/auth/mfa/enrol");
  }
  async mfaVerify(code: string) {
    this.tokens = await this.call<Tokens>("POST", "/auth/mfa/verify", { code });
    return this.tokens;
  }
  async signOut() {
    try {
      await this.call("POST", "/auth/logout");
    } finally {
      this.tokens = null;
    }
  }

  me() {
    return this.call<Me>("GET", "/me");
  }
  home(ws: Ws, tenantId: string) {
    return this.call<WorkspaceHome>("GET", `/workspaces/${ws}`, undefined, { "X-MB-Tenant": tenantId });
  }
  async consents(patientId: string) {
    return (await this.call<{ items: Consent[] }>("GET", `/consents?patient_id=${encodeURIComponent(patientId)}`)).items;
  }
  async withdrawConsent(consentId: string) {
    await this.call("POST", `/consents/${encodeURIComponent(consentId)}/withdraw`);
  }
  async readArea(patientId: string, area: Area, tenantId: string): Promise<AreaResult> {
    try {
      const r = await this.call<{ items: Record<string, unknown>[] }>("GET", `/patients/${encodeURIComponent(patientId)}/${area}`, undefined, { "X-MB-Tenant": tenantId });
      return { status: 200, items: r.items };
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return { status: e.status, items: [] };
      throw e;
    }
  }
  async accessHistory(patientId: string) {
    return (await this.call<{ items: AccessEvent[] }>("GET", `/patients/${encodeURIComponent(patientId)}/access-history`)).items;
  }
  async notifications() {
    return (await this.call<{ items: InAppNotice[] }>("GET", "/me/notifications")).items;
  }
  async exportRecord(patientId: string) {
    return JSON.stringify(await this.call<unknown>("GET", `/patients/${encodeURIComponent(patientId)}/fhir`), null, 2);
  }
}
