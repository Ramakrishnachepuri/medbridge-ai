// M10 Phase 3: the API client for the new sign-in and account routes (backend/medbridge/saas/accounts.py,
// scheduling.py). Wiring only: the redesigned screens (a-signin, a-code, a-passkey, a-create*, a-forgot*)
// come in Phase 2 and call these functions. Every route sits behind a server flag that is OFF by default;
// options() tells the screen which choices to draw, and a 404 from a route means "not offered here".
//
// Security rules kept here (the server enforces them too):
// * nothing secret is stored: the access token goes to the caller's in-memory adopt(); the refresh and
//   "known browser" values are httpOnly cookies the page never sees;
// * a code or link token is never read from a response (the API never sends one); the flow id that a
//   link needs is kept by the caller in memory for the browser that asked;
// * passkeys: user verification is required by the server; this file only converts between the JSON the
//   API speaks and the ArrayBuffers navigator.credentials wants (no extra library).

import type { Me } from "../types";

export interface Requester {
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T>;
}

export interface SignInOptions {
  /** mode (M10 INTEG): "redirect" = OpenID Connect code flow through MedBridge's server (no Google script on
   * the page); "script" = Google's own script in the page. Older servers send no mode: treated as "script". */
  google: { enabled: boolean; client_id: string | null; mode?: "redirect" | "script" | null };
  registration: "off" | "invite" | "public";
  password_sign_in: boolean;
  password_reset: boolean;
  passkeys: { enabled: boolean; rp_id: string | null };
  google_calendar: boolean;
  /** M10 INTEG: a Meet link for video visits (with Google Calendar), and the $0 fallback (the doctor's own room link). */
  google_meet?: boolean;
  video_fallback?: "none" | "doctor_link";
  /** M13: Google-first doctor and clinic onboarding (SAAS_FLAG_PROFESSIONAL_ONBOARDING); older servers send nothing. */
  professional_onboarding?: boolean;
  /** M14: a time-boxed, allow-listed patient sign-up test window is open on production (never the list). */
  patient_signup_window?: boolean;
  invite_pilot?: boolean; // M15: the invite-only pilot is open (never the list)
  /** Open pilot (2026-12-27): anyone may create a patient account or apply as a doctor or clinic, until open_pilot_until. */
  open_pilot?: boolean;
  open_pilot_until?: string | null;
  /** Open pilot: the server asks for a Cloudflare Turnstile token on the step that can create an account (optional). */
  turnstile?: boolean;
  /** Pilot email code sign-in (2026-12-27): every sign-in confirmed by an emailed code (P1: no authenticator wording). */
  email_code_signin?: boolean;
  /** P5.L: the My Health Records library is served (SAAS_FLAG_RECORDS_LIBRARY); older servers send nothing. */
  records_library?: boolean;
}

/** Open pilot: the latest Cloudflare Turnstile token from the widget on screen (TurnstileBox), sent with the steps that
 * can create an account and nowhere else; empty when Turnstile is not in use.
 * P1 (2026-12-28, D2): a Cloudflare token is single use, so a step that sends it also spends it here: the token is
 * cleared at once and the widget is told to run again (TurnstileBox resets it), so a second press never sends a
 * spent token. Screens read whether a token is ready (useTurnstileToken) to make their buttons wait for it (D3). */
let turnstileToken = "";
const tokenListeners = new Set<() => void>();
const spentListeners = new Set<() => void>();
export function setTurnstileToken(t: string): void {
  if (t === turnstileToken) return;
  turnstileToken = t;
  for (const f of [...tokenListeners]) f();
}
export function turnstileTokenNow(): string {
  return turnstileToken;
}
/** Subscribe to token changes (React useSyncExternalStore). */
export function onTurnstileToken(f: () => void): () => void {
  tokenListeners.add(f);
  return () => void tokenListeners.delete(f);
}
/** Subscribe to "a step used the token" (the widget resets itself). */
export function onTurnstileSpent(f: () => void): () => void {
  spentListeners.add(f);
  return () => void spentListeners.delete(f);
}
const ts = (): { turnstile?: string } => {
  if (!turnstileToken) return {};
  const t = turnstileToken;
  setTurnstileToken("");
  for (const f of [...spentListeners]) f();
  return { turnstile: t };
};

/** M13: "Apply as a doctor / clinic" (signin.html?join=...). It only ever makes an account with no role. */
export type JoinIntent = "doctor" | "clinic";

export interface SessionTokens {
  access_token: string;
  csrf_token: string;
  aal: "aal1" | "aal2";
  mfa: "not_required" | "enrol_required" | "verify_required" | "done";
  /** Login latency (2026-12-27): GET /me's answer, sent with a finished sign-in (no separate GET /me). */
  me?: Me;
}

/** POST /auth/login/email-code: already_sent when the code sent under a minute ago is still good (no new email). */
export interface EmailCodeSent {
  ok?: boolean;
  already_sent?: boolean;
  resend_after?: number;
}

export type SecondStepMethod = "passkey" | "totp" | "email_code";

/** The sign-in passed its first step and needs a second one (risk-based for patients, always for staff). */
export interface SecondStep {
  step: "verify";
  flow_id: string;
  methods: SecondStepMethod[];
  reasons: string[];
  expires_in: number;
  /** P1 (D6): after Continue with Google, the masked address the code goes to (the Google account chosen). */
  email_hint?: string;
}

export interface LinkRequired {
  step: "link_required";
  link_ticket: string;
  message: string;
}

/** GAPS (a): `apply` is the doctor or clinic application this sign-in started from, answered back by the server after
 * Google's redirect (it kept it with the one-time state); only those two values are ever read. */
export type SignInResult = ({ kind: "session"; tokens: SessionTokens } | { kind: "second_step"; step: SecondStep } | { kind: "link_required"; link: LinkRequired }) & { apply?: JoinIntent };

export interface FlowStarted {
  flow_id: string;
  expires_in: number;
  message: string;
}

export interface RecoveryPending {
  status: "recovery_pending";
  recovery_id: string;
  not_before: string;
  message: string;
}

export interface JoinInfo {
  appointment_id: string;
  mode: string;
  provider: "native" | "google_meet" | "jitsi";
  opens_at: string;
  closes_at: string;
  can_join_now: boolean;
  join_url: string | null;
  link_status: "ready" | "pending" | "none";
}

export interface DeletionException {
  key: string;
  title: string;
  detail: string;
  applies_to: string[];
}

/** Only the fields a started flow has: nothing else from the answer is kept (a code never is). */
function flowOnly(r: FlowStarted): FlowStarted {
  return { flow_id: String(r.flow_id), expires_in: Number(r.expires_in), message: String(r.message ?? "") };
}

function asSignIn(r: Record<string, unknown>): SignInResult {
  const apply = r.apply === "doctor" || r.apply === "clinic" ? { apply: r.apply as JoinIntent } : {};
  if (r.step === "verify") return { kind: "second_step", step: r as unknown as SecondStep, ...apply };
  if (r.step === "link_required") return { kind: "link_required", link: r as unknown as LinkRequired, ...apply };
  const { access_token, csrf_token, aal, mfa, me } = r as unknown as SessionTokens;
  return { kind: "session", tokens: { access_token, csrf_token, aal, mfa, ...(me ? { me } : {}) }, ...apply };
}

// ---------------------------------------------------------------- WebAuthn JSON <-> ArrayBuffer
export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64url(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let bin = "";
  for (const x of u) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type Json = Record<string, unknown>;

/** The server's creation options (py_webauthn JSON) as navigator.credentials.create() wants them. */
export function creationOptions(o: Json): PublicKeyCredentialCreationOptions {
  const user = o.user as Json;
  return {
    ...(o as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64urlToBytes(String(o.challenge)),
    user: { ...(user as unknown as PublicKeyCredentialUserEntity), id: b64urlToBytes(String(user.id)) },
    excludeCredentials: ((o.excludeCredentials as Json[] | undefined) ?? []).map((c) => ({ ...(c as unknown as PublicKeyCredentialDescriptor), id: b64urlToBytes(String(c.id)) })),
  };
}

export function requestOptions(o: Json): PublicKeyCredentialRequestOptions {
  return {
    ...(o as unknown as PublicKeyCredentialRequestOptions),
    challenge: b64urlToBytes(String(o.challenge)),
    allowCredentials: ((o.allowCredentials as Json[] | undefined) ?? []).map((c) => ({ ...(c as unknown as PublicKeyCredentialDescriptor), id: b64urlToBytes(String(c.id)) })),
  };
}

/** A created or asserted credential as the JSON the API verifies. */
export function credentialJson(c: PublicKeyCredential): Json {
  const r = c.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse;
  const response: Json = { clientDataJSON: bytesToB64url(r.clientDataJSON) };
  if ("attestationObject" in r && r.attestationObject) {
    response.attestationObject = bytesToB64url(r.attestationObject);
    response.transports = typeof r.getTransports === "function" ? r.getTransports() : [];
  } else {
    response.authenticatorData = bytesToB64url(r.authenticatorData);
    response.signature = bytesToB64url(r.signature);
    if (r.userHandle) response.userHandle = bytesToB64url(r.userHandle);
  }
  return { id: c.id, rawId: bytesToB64url(c.rawId), type: c.type, response, clientExtensionResults: c.getClientExtensionResults?.() ?? {} };
}

// ---------------------------------------------------------------- the client
export interface AccountsApi {
  options(): Promise<SignInOptions>;
  passwordSignIn(email: string, password: string, deviceLabel?: string): Promise<SignInResult>;
  sendEmailCode(flowId: string): Promise<EmailCodeSent | void>;
  /** Login latency (2026-12-27): wake the API and its database while the person types (GET /health, no data). */
  warm?(): Promise<void>;
  verifySecondStep(flowId: string, method: "totp" | "email_code", code: string): Promise<SessionTokens>;
  /** M16 UAT-03: `intent` (signin.html?join=doctor|clinic) makes an applicant account with no role, never a patient. */
  registerStart(email: string, password: string, displayName?: string, invite?: string, acceptTerms?: boolean, intent?: JoinIntent): Promise<FlowStarted>;
  /** P1 (D1): Send a new code for the email sign-up this page started (no new Turnstile check; that step passed it). */
  registerResend(flowId: string, email: string): Promise<EmailCodeSent>;
  registerVerify(flowId: string, codeOrLink: { code?: string; link?: string }): Promise<SessionTokens>;
  /** M14: lang = the page language, so the recovery email comes in English, Telugu or Hindi */
  forgot(email: string, lang?: string): Promise<FlowStarted>;
  reset(flowId: string, codeOrLink: { code?: string; link?: string }, newPassword: string, extra?: { totp_code?: string; lost_factor?: boolean }): Promise<{ ok: true } | RecoveryPending>;
  recoveryCancel(token: string): Promise<void>;
  recoveryFinishStart(recoveryId: string): Promise<void>;
  recoveryFinishVerify(recoveryId: string, code: string): Promise<void>;
  googleNonce(): Promise<{ nonce: string; client_id: string }>;
  googleSignIn(credential: string, invite?: string, acceptTerms?: boolean, intent?: JoinIntent): Promise<SignInResult>;
  /** Redirect flow: the address of Google's own sign-in page for this attempt (state, nonce and PKCE are kept on the server). */
  googleStart(acceptTerms: boolean, invite?: string, intent?: JoinIntent): Promise<{ auth_url: string }>;
  /** Redirect flow: the one-time code and state Google sent back to this page. */
  googleCallback(code: string, state: string): Promise<SignInResult>;
  googleLink(linkTicket: string): Promise<void>;
  passkeySignIn(get: (o: PublicKeyCredentialRequestOptions) => Promise<PublicKeyCredential>, flowId?: string): Promise<SessionTokens>;
  passkeyAdd(create: (o: PublicKeyCredentialCreationOptions) => Promise<PublicKeyCredential>, label: string): Promise<SessionTokens>;
  passkeyConfirm(get: (o: PublicKeyCredentialRequestOptions) => Promise<PublicKeyCredential>): Promise<void>;
  passkeys(): Promise<{ id: string; label: string; created_at: string; last_used_at: string | null }[]>;
  passkeyRemove(id: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  emailChangeStart(newEmail: string): Promise<FlowStarted>;
  emailChangeVerify(flowId: string, code: string): Promise<void>;
  join(appointmentId: string, tenantId?: string): Promise<JoinInfo>;
  deletionExceptions(): Promise<{ immediate: boolean; exceptions: DeletionException[]; note: string }>;
}

export function httpAccounts(h: Requester): AccountsApi {
  const post = <T>(path: string, body?: unknown) => h.request<T>("POST", path, body);
  return {
    options: () => h.request<SignInOptions>("GET", "/auth/options"),
    async passwordSignIn(email, password, deviceLabel = "Browser") {
      return asSignIn(await post<Json>("/auth/password/login", { email: email.trim(), password, device_label: deviceLabel }));
    },
    async sendEmailCode(flowId) {
      const r = await post<EmailCodeSent>("/auth/login/email-code", { flow_id: flowId });
      return { already_sent: r?.already_sent === true, resend_after: Number(r?.resend_after ?? 0) || undefined };
    },
    async warm() {
      try {
        await h.request("GET", "/health");
      } catch {
        /* a warm-up only: nothing is shown and nothing waits on it */
      }
    },
    verifySecondStep: (flowId, method, code) => post<SessionTokens>("/auth/login/verify", { flow_id: flowId, method, code: code.trim() }),
    registerStart: async (email, password, displayName = "", invite = "", acceptTerms = false, intent?: JoinIntent) =>
      flowOnly(await post<FlowStarted>("/auth/register/start", { email: email.trim(), password, display_name: displayName, invite, accept_terms: acceptTerms, ...(intent ? { intent } : {}), ...(acceptTerms ? ts() : {}) })),
    async registerResend(flowId, email) {
      const r = await post<EmailCodeSent>("/auth/register/resend", { flow_id: flowId, email: email.trim() });
      return { already_sent: r?.already_sent === true, resend_after: Number(r?.resend_after ?? 0) || undefined };
    },
    registerVerify: (flowId, c) => post<SessionTokens>("/auth/register/verify", { flow_id: flowId, code: c.code?.trim() ?? "", link: c.link ?? "" }),
    forgot: async (email, lang) => flowOnly(await post<FlowStarted>("/auth/password/forgot", { email: email.trim(), ...(lang === "te" || lang === "hi" ? { lang } : {}) })),
    reset: (flowId, c, newPassword, extra = {}) =>
      post("/auth/password/reset", { flow_id: flowId, code: c.code?.trim() ?? "", link: c.link ?? "", new_password: newPassword, totp_code: extra.totp_code ?? "", lost_factor: !!extra.lost_factor }),
    async recoveryCancel(token) {
      await post("/auth/recovery/cancel", { token });
    },
    async recoveryFinishStart(recoveryId) {
      await post("/auth/recovery/finish/start", { recovery_id: recoveryId });
    },
    async recoveryFinishVerify(recoveryId, code) {
      await post("/auth/recovery/finish/verify", { recovery_id: recoveryId, code: code.trim() });
    },
    googleNonce: () => post("/auth/google/nonce"),
    async googleSignIn(credential, invite = "", acceptTerms = false, intent) {
      return asSignIn(await post<Json>("/auth/google/signin", { credential, invite, accept_terms: acceptTerms, ...(intent ? { intent } : {}), ...(acceptTerms ? ts() : {}) }));
    },
    async googleStart(acceptTerms, invite = "", intent) {
      const r = await post<{ auth_url: string }>("/auth/google/start", { accept_terms: acceptTerms, invite, ...(intent ? { intent } : {}), ...(acceptTerms ? ts() : {}) });
      return { auth_url: String(r.auth_url) };
    },
    async googleCallback(code, state) {
      return asSignIn(await post<Json>("/auth/google/callback", { code, state }));
    },
    async googleLink(linkTicket) {
      await post("/auth/google/link", { link_ticket: linkTicket });
    },
    async passkeySignIn(get, flowId = "") {
      const o = await post<{ challenge_id: string; publicKey: Json }>("/auth/passkeys/login/options", { flow_id: flowId });
      const cred = await get(requestOptions(o.publicKey));
      return post<SessionTokens>("/auth/passkeys/login/verify", { challenge_id: o.challenge_id, credential: credentialJson(cred) });
    },
    async passkeyAdd(create, label) {
      const o = await post<{ challenge_id: string; publicKey: Json }>("/auth/passkeys/register/options");
      const cred = await create(creationOptions(o.publicKey));
      return post<SessionTokens>("/auth/passkeys/register/verify", { challenge_id: o.challenge_id, credential: credentialJson(cred), label: label.slice(0, 60) });
    },
    async passkeyConfirm(get) {
      const o = await post<{ challenge_id: string; publicKey: Json }>("/auth/passkeys/reauth/options");
      const cred = await get(requestOptions(o.publicKey));
      await post("/auth/passkeys/reauth/verify", { challenge_id: o.challenge_id, credential: credentialJson(cred) });
    },
    async passkeys() {
      return (await h.request<{ items: { id: string; label: string; created_at: string; last_used_at: string | null }[] }>("GET", "/auth/passkeys")).items;
    },
    async passkeyRemove(id) {
      await post(`/auth/passkeys/${encodeURIComponent(id)}/remove`);
    },
    async changePassword(current, next) {
      await post("/auth/password/change", { current_password: current, new_password: next });
    },
    emailChangeStart: async (newEmail) => flowOnly(await post<FlowStarted>("/auth/email/change/start", { new_email: newEmail.trim() })),
    async emailChangeVerify(flowId, code) {
      await post("/auth/email/change/verify", { flow_id: flowId, code: code.trim() });
    },
    join: (appointmentId, tenantId) => h.request<JoinInfo>("GET", `/appointments/${encodeURIComponent(appointmentId)}/join`, undefined, tenantId),
    deletionExceptions: () => h.request("GET", "/patient/data-rights/exceptions"),
  };
}
