// HttpClient: talks to the FastAPI SaaS API (/api/v2). The access token and the CSRF value live in
// memory only (architecture.md 4.2: never in localStorage, sessionStorage or IndexedDB). The refresh
// token is never visible to JavaScript: the API keeps it in an httpOnly, Secure, SameSite cookie scoped
// to /api/v2/auth (hardening S7). A refresh needs that cookie plus the CSRF value, sent as X-MB-CSRF.
// M9 DEC-7: after a page reload (memory is empty) resume() asks POST /auth/session for the CSRF value
// of the cookie this browser holds (the API answers only an allow-listed Origin), then refreshes once.
// Tabs of one browser share the cookie, so every rotation runs under one Web Lock: two tabs never
// present the same refresh token (which the server would treat as theft and end the session).
import { HttpAdmin } from "./admin/http";
import type { AdminApi } from "./admin/types";
import { HttpClinical } from "./clinical/http";
import { HttpPatient } from "./patient/http";
import { HttpRestore } from "./patient/restoreHttp";
import type { RestoreApi } from "./patient/restoreTypes";
import type { PatientApi } from "./patient/types";
import type { ClinicalApi } from "./clinical/types";
import { answerError, READ_TIMEOUT_MS, readJson, safeFetch } from "./networkError";
import { isStepUpRoute } from "./auth/stepUpRoutes";
import { ApiError, type AccessEvent, type Area, type AreaResult, type Consent, type InAppNotice, type Me, type SaasClient, type WorkspaceHome, type Ws } from "./types";

/** M10 Phase 2a: asks the person to confirm it is them; true once they did (auth/StepUp.tsx). */
export type StepUpAsk = (ctx: { method: string; path: string; tenantId?: string }) => Promise<boolean>;

export interface Tokens {
  access_token: string;
  csrf_token: string;
  aal: string;
  mfa: "not_required" | "enrol_required" | "verify_required" | "done";
  /** Login latency (2026-12-27): what GET /me says, sent along with a finished sign-in or a resume. */
  me?: Me;
}

/** Login latency (2026-12-27): sign-in and session calls (POST /auth/...) wait at most this long for an answer, then
 * say so with a clear message and a Try again button (a sleeping free API wakes in about a minute). */
export const SIGNIN_TIMEOUT_MS = 75_000;

/** The API base URL calls are made against. "" or "/" (M9 S15: the review site with the Render rewrite of
 * /api/* to the API) is the page's own origin; otherwise an absolute URL, trailing slashes removed. */
export function apiBaseUrl(base: string): string {
  return base.trim().replace(/\/+$/, "");
}

export class HttpClient implements SaasClient {
  readonly kind = "http" as const;
  private tokens: Tokens | null = null;
  private rotating: Promise<boolean> | null = null;
  /** Login latency: the GET /me answer that came with the last sign-in or resume, used once (takeMe). */
  private knownMe: Me | null = null;
  private resuming: Promise<boolean> | null = null;
  readonly clinical: ClinicalApi = new HttpClinical(this);
  readonly admin: AdminApi = new HttpAdmin(this);
  readonly patient: PatientApi = new HttpPatient(this);
  readonly restore: RestoreApi = new HttpRestore(this);
  private base: string;
  constructor(base: string = (import.meta.env.VITE_API_BASE as string | undefined) ?? "") {
    this.base = apiBaseUrl(base);
  }

  /**
   * M10 Phase 2a (FR-19): who asks "Confirm it is you" when the server answers step_up_required to one of
   * the calls in auth/stepUpRoutes.ts. Resolves true once the person confirmed; the call then runs once
   * more. Set by StepUpHost (auth/StepUp.tsx); without one the refusal goes to the caller as before.
   */
  private stepUp: StepUpAsk | null = null;
  setStepUp(fn: StepUpAsk | null) {
    this.stepUp = fn;
  }

  /** M10 Phase 2a: take the session tokens of a new sign-in call (accountsApi.ts), in memory only. */
  adopt(t: Tokens) {
    this.tokens = { access_token: t.access_token, csrf_token: t.csrf_token, aal: t.aal, mfa: t.mfa };
    this.knownMe = t.me ?? null;
  }

  /** Login latency (2026-12-27): the GET /me answer that came with the sign-in or resume just done, once; null
   * when there is none (the caller then asks GET /me as before). Memory only, like the tokens. */
  takeMe(): Me | null {
    const m = this.tokens ? this.knownMe : null;
    this.knownMe = null;
    return m;
  }

  private async call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, retried = false, stepped = false): Promise<T> {
    const h: Record<string, string> = { ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    // Only the auth endpoints send or receive the refresh cookie.
    const credentials: RequestCredentials = path.startsWith("/auth/") ? "include" : "omit";
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), credentials }, method === "GET" ? READ_TIMEOUT_MS : path.startsWith("/auth/") ? SIGNIN_TIMEOUT_MS : undefined);
    const json = await readJson(r);
    const data = json ?? {};
    if (r.status === 401 && !retried && this.tokens && !path.startsWith("/auth/") && (await this.refresh())) {
      return this.call<T>(method, path, body, headers, true, stepped); // access token expired: one silent refresh
    }
    if (r.status === 403 && data.error === "step_up_required" && !stepped && this.stepUp && isStepUpRoute(method, path)) {
      // M10 Phase 2a: confirm it is you, then the same call once more (never a loop)
      if (await this.stepUp({ method, path, tenantId: headers["X-MB-Tenant"] })) return this.call<T>(method, path, body, headers, retried, true);
    }
    const bad = answerError(r, json);
    if (bad) throw bad;
    return data as T;
  }

  /** UAT 2026-12-19 (owner item 5): the service country for the staff emergency line (public, no sign-in). */
  async serviceCountry(): Promise<string | null> {
    return (await this.call<{ country: string | null }>("GET", "/emergency/service")).country ?? null;
  }

  /** M16 UAT-02: a suggested country from the edge (GET /emergency/detect, CF-IPCountry; public, nothing stored).
   * WS3 (N3.1, PLAN D5, $0): through the web site's /api rewrite the API refuses the header (the edge saw Render's
   * address, not the visitor's), so with VITE_DETECT_ORIGIN set (the API host, e.g. https://medbridge-saas-api.onrender.com)
   * the browser asks the API host directly: a plain GET, no cookie, no custom header (no preflight; the API's CORS
   * already allows the web origin). Any failure falls back to the same-origin call, which may answer null; the
   * person still confirms or changes the country before any number is shown. */
  async detectCountry(): Promise<string | null> {
    const direct = await detectDirect(detectOrigin());
    if (direct !== undefined) return direct;
    return (await this.call<{ country: string | null }>("GET", "/emergency/detect")).country ?? null;
  }

  /** One tab of this browser at a time touches the refresh cookie (Web Locks; plain call where absent). */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    return locks && typeof locks.request === "function" ? (locks.request("mb-auth-session", fn) as Promise<T>) : fn();
  }

  /** The CSRF value for the refresh cookie this browser holds now (POST /auth/session, Origin-checked). */
  private async currentCsrf(): Promise<string> {
    return (await this.call<{ csrf_token: string }>("POST", "/auth/session")).csrf_token;
  }

  /** Rotate the session with the httpOnly refresh cookie. False (and signed out) when it fails. */
  async refresh(): Promise<boolean> {
    if (!this.tokens) return false;
    // one rotation at a time in this tab: parallel 401s share it
    this.rotating ??= this.exclusive(() => this.rotate()).finally(() => (this.rotating = null));
    return this.rotating;
  }

  private async rotate(): Promise<boolean> {
    try {
      this.tokens = await this.call<Tokens>("POST", "/auth/refresh", undefined, { "X-MB-CSRF": this.tokens?.csrf_token ?? "" });
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "csrf_failed") {
        // another tab of this browser rotated the cookie since this tab's last token: use the current one
        try {
          this.tokens = await this.call<Tokens>("POST", "/auth/refresh", undefined, { "X-MB-CSRF": await this.currentCsrf() });
          return true;
        } catch {
          /* signed out below */
        }
      }
      this.tokens = null;
      return false;
    }
  }

  /** M9 DEC-7: after a page load, continue the session the refresh cookie belongs to. False when there is
   * none (signed out, expired, revoked): the page shows its sign-in. MFA state comes from the server, so
   * a session that has not passed its authenticator step resumes at that step, never past it. */
  async resume(): Promise<boolean> {
    this.resuming ??= this.exclusive(async () => {
      if (this.tokens) return true;
      try {
        // Login latency (2026-12-27): one call (/auth/resume: the /auth/session Origin rule, then the same
        // rotation as /auth/refresh, plus what GET /me says) instead of /auth/session, /auth/refresh and /me
        const r = await this.call<Tokens>("POST", "/auth/resume");
        this.adopt(r);
        return true;
      } catch (e) {
        if (!(e instanceof ApiError && (e.status === 404 || e.status === 405))) {
          this.tokens = null;
          return false;
        }
      }
      try {
        // an API without /auth/resume (older release): the two calls as before
        this.tokens = await this.call<Tokens>("POST", "/auth/refresh", undefined, { "X-MB-CSRF": await this.currentCsrf() });
        return true;
      } catch {
        this.tokens = null;
        return false;
      }
    }).finally(() => (this.resuming = null));
    return this.resuming;
  }

  /** Used by the M2 clinical adapter. */
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T> {
    return this.call<T>(method, path, body, tenantId ? { "X-MB-Tenant": tenantId } : {});
  }

  /** P5.L records library: a JSON call with extra headers (X-MB-Query, Idempotency-Key) and no tenant; the same
   *  silent refresh and "Confirm it is you" step as every other call. */
  requestWith<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.call<T>(method, path, body, headers);
  }

  /** M4 admin adapter: extra headers (Idempotency-Key). */
  send<T>(method: string, path: string, body: unknown, tenantId: string, headers: Record<string, string>): Promise<T> {
    return this.call<T>(method, path, body, { "X-MB-Tenant": tenantId, ...headers });
  }

  /** M4 audit export: a text (CSV) response with the same auth as JSON calls. */
  async text(path: string, tenantId: string, retried = false): Promise<string> {
    const h: Record<string, string> = { "X-MB-Tenant": tenantId };
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method: "GET", headers: h, credentials: "omit" }, READ_TIMEOUT_MS);
    if (r.status === 401 && !retried && this.tokens && (await this.refresh())) return this.text(path, tenantId, true);
    if (!r.ok) throw answerError(r, await readJson(r))!;
    if (/text\/html/i.test(r.headers?.get?.("content-type") ?? "")) throw answerError(r, null)!;
    return r.text();
  }

  /** M13 supporting documents: send one file as the request body (its own type), same auth as JSON calls.
   *  CI #259 (2026-12-23, iPhone 13 / WebKit): a Blob body is streamed from the file by WebKit and reached the
   *  request with no bytes in view; the file is now read into memory first (at most 2 MB, checked on the page) and
   *  those exact bytes are sent, the same on every browser and again on the one retry after a refresh. A file that
   *  can no longer be read (moved, or an iOS picker copy gone) fails here, before any request.
   *  P5.L: ``extra`` headers (X-MB-Meta, Idempotency-Key) go with the file and again on the one retry. */
  async upload<T>(path: string, file: Blob, contentType: string, retried = false, bytes?: ArrayBuffer, extra: Record<string, string> = {}): Promise<T> {
    const body = bytes ?? (await file.arrayBuffer());
    const h: Record<string, string> = { ...extra, "Content-Type": contentType };
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method: "POST", headers: h, body, credentials: "omit" });
    if (r.status === 401 && !retried && this.tokens && (await this.refresh())) return this.upload<T>(path, file, contentType, true, body, extra);
    const json = await readJson(r);
    const bad = answerError(r, json);
    if (bad) throw bad;
    return (json ?? {}) as T;
  }

  /** M13 supporting documents: one file back as a Blob (the applicant's own, or a platform admin's view). */
  async file(path: string, tenantId?: string, retried = false): Promise<Blob> {
    const h: Record<string, string> = tenantId ? { "X-MB-Tenant": tenantId } : {};
    if (this.tokens) h.Authorization = `Bearer ${this.tokens.access_token}`;
    const r = await safeFetch(`${this.base}/api/v2${path}`, { method: "GET", headers: h, credentials: "omit" }, READ_TIMEOUT_MS);
    if (r.status === 401 && !retried && this.tokens && (await this.refresh())) return this.file(path, tenantId, true);
    if (!r.ok) throw answerError(r, await readJson(r))!;
    return r.blob();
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
  /** Ends the session on the server and clears its cookies, so a reload stays signed out. Sends the access
   * token and the CSRF header: either one is enough, so an expired access token or another tab's rotation
   * cannot leave the session alive. Never throws: the page always returns to its sign-in. */
  async signOut() {
    try {
      await this.exclusive(async () => {
        try {
          await this.call("POST", "/auth/logout", undefined, this.tokens ? { "X-MB-CSRF": this.tokens.csrf_token } : {});
        } catch {
          this.tokens = null; // no expired bearer on the second try
          await this.call("POST", "/auth/logout", undefined, { "X-MB-CSRF": await this.currentCsrf() });
        }
      });
    } catch {
      /* nothing left to end (no cookie), or offline */
    } finally {
      this.tokens = null;
      this.knownMe = null;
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

/** WS3 (N3.1): the API host for the country suggestion, from the build (VITE_DETECT_ORIGIN); null when unset, not
 * https (localhost allowed for tests), or the page's own origin. */
export function detectOrigin(raw: string | undefined = import.meta.env.VITE_DETECT_ORIGIN as string | undefined, here: string = typeof location !== "undefined" ? location.origin : ""): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return null;
    return u.origin === here ? null : u.origin;
  } catch {
    return null;
  }
}

/** One direct GET of /api/v2/emergency/detect on the API host: the two-letter code, null when the API has none, or
 * undefined when it could not be asked (no origin, network, timeout, a refusal or an unexpected answer). */
export async function detectDirect(origin: string | null, f: typeof fetch = fetch, ms = 5000): Promise<string | null | undefined> {
  if (!origin) return undefined;
  try {
    const r = await f(`${origin}/api/v2/emergency/detect`, { method: "GET", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(ms) });
    if (!r.ok) return undefined;
    const c = ((await r.json()) as { country?: unknown }).country;
    if (c === null) return null;
    return typeof c === "string" && /^[A-Z]{2}$/.test(c) ? c : undefined;
  } catch {
    return undefined;
  }
}
