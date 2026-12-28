// M10 Phase 2a: plain words for every refusal the sign-in and account calls can answer (accounts.py codes),
// in the screen's language. The server's own English is never shown; unknown codes get the general line.
// Sign-in refusals stay neutral: the screen never says whether an email has an account.
import { NETWORK_MESSAGES } from "../networkError";
import type { Lang } from "../shell/i18n";
import { ApiError } from "../types";
import { at, type AuthKey } from "./authText";

const BY_CODE: Readonly<Record<string, AuthKey>> = Object.freeze({
  invalid_login: "badLogin",
  login_invalid: "badLogin",
  password_invalid: "badLogin",
  account_inactive: "badLogin",
  code_invalid: "codeBad",
  mfa_invalid: "codeBad",
  code_expired: "codeOld",
  code_locked: "codeOld",
  flow_invalid: "flowOld",
  link_invalid: "codeOld",
  rate_limited: "tooMany",
  email_busy: "emailBusy",
  weak_password: "weakPassword",
  terms_required: "termsNeeded",
  invite_required: "inviteOnly",
  registration_closed: "inviteOnly",
  applications_closed: "applicationsClosed",
  open_pilot_full: "openPilotFull",
  open_pilot_today_full: "openPilotToday",
  open_pilot_closed: "openPilotClosed",
  turnstile_failed: "turnstileFailed",
  codes_used_up: "codesUsedUp",
  code_wait: "codeWait",
  code_send_failed: "codeSendFailed",
  reg_send_failed: "regSendFailed", // P1: the create screen's own words (AuthScreens maps code_send_failed there)
  reg_flow_old: "regFlowOld", // P1: Send a new code for an email sign-up older than 15 minutes
  platform_admin_locked: "platformAdminLocked",
  passkey_invalid: "passkeyFailed",
  factor_required: "factorNeeded",
  mismatch: "mismatch",
  google_invalid: "googleFailed",
});

/** The words for an error of a sign-in or account call; `fallback` is used for a refused first step. */
export function authErrorText(lang: Lang, e: unknown, fallback: AuthKey = "failed"): string {
  if (e instanceof ApiError) {
    if (e.code === "timeout") return at(lang, "tooSlow"); // login latency: no answer within the 75-second limit
    if (e.status === 0 || e.code === "network") return NETWORK_MESSAGES[lang];
    const k = BY_CODE[e.code];
    if (k) return at(lang, k); // open pilot: a full pilot answers 429 with its own words
    if (e.status === 429) return at(lang, "tooMany");
    if (e.status === 400 || e.status === 401) return at(lang, fallback);
    return at(lang, "failed");
  }
  if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError")) return at(lang, "passkeyFailed");
  return at(lang, "failed");
}

/** Mask an email for "We sent a code to a...@example.test" (first letter and the domain only). */
export function maskEmail(email: string): string {
  const [user, domain] = email.trim().split("@");
  if (!user || !domain) return email.trim();
  return `${user[0]}\u2022\u2022\u2022@${domain}`;
}

/** WebAuthn is there to use (passkeys): the browser API exists and the page is a secure context. */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && !!navigator.credentials && window.isSecureContext !== false;
}

/** The invitation token of this page (?invite=), for creating an account only: it is sent in the
 * registration request body and never used to choose a page (no navigation reads it). */
export function pageInvite(): string | undefined {
  return typeof window === "undefined" ? undefined : inviteFrom(window.location.search);
}

/** What Google sent back to this page in the redirect flow: a one-time code and our state, or an error
 * (the person closed or refused Google's page). Anything else in the address is ignored. */
export function googleReturn(search: string): { code: string; state: string } | { error: true } | null {
  const q = new URLSearchParams(search);
  const state = q.get("state") ?? "";
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(state)) return null;
  if (q.get("error")) return { error: true };
  const code = q.get("code") ?? "";
  if (!code || code.length > 2048 || !/^[\x21-\x7e]+$/.test(code)) return null;
  return { code, state };
}

/** Google's own sign-in page, or (dev and test builds) a local stand-in on this computer. */
export function googlePageOk(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === "https:" && u.hostname === "accounts.google.com") || (import.meta.env.DEV ? /^https?:$/.test(u.protocol) && /^(127\.0\.0\.1|localhost)$/.test(u.hostname) : false);
  } catch {
    return false;
  }
}

/** The invitation token in ?invite= (letters, digits, - and _ only; anything else is ignored). */
export function inviteFrom(search: string): string | undefined {
  const v = new URLSearchParams(search).get("invite") ?? "";
  return /^[A-Za-z0-9_-]{16,200}$/.test(v) ? v : undefined;
}

/** The invitation token in an invitation email's fragment, #/create?t=<token> (same shape rule; nothing else is
 * read). CI #212: the email links to a workspace page (admin.html, patient.html) with the token in the fragment,
 * never sent to a server and never in a Referer header; WorkspaceSignIn takes it, as it takes #/setup?t=. */
export function inviteFromHash(hash: string): string | undefined {
  const m = /^#\/create\?t=([A-Za-z0-9_-]{16,200})$/.exec(hash);
  return m ? m[1] : undefined;
}

/** Login latency (2026-12-27): an error that a plain Try again can fix (no answer in time, or no connection). */
export function retryable(e: unknown): boolean {
  return e instanceof ApiError && (e.code === "timeout" || e.code === "network" || e.status === 0);
}
