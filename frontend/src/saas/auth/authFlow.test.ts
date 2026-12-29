// @vitest-environment jsdom
// M10 Phase 2a: the sign-in and account screens (mockups a-*), wired to accountsApi.ts, and the flags-off
// rule: with every flag off (GET /auth/options says so, or the route is not there) the review sign-in is
// drawn exactly as before (email, password and authenticator code in one step, /auth/review/login).
// Also: neutral refusals, staff never offered an email code, "Create an account" only for public
// registration or an invitation link, the 15-minute reset link, staff reset through an admin.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommonSignIn from "../CommonSignIn";
import { ReviewSignIn } from "../ReviewSignIn";
import { st } from "../signinText";
import { SaasStringsProvider } from "../strings";
import type { HttpClient } from "../http";
import { NETWORK_MESSAGES } from "../networkError";
import { copyProblems } from "../shell/copy";
import { ApiError } from "../types";
import type { AccountsApi, SecondStep, SessionTokens, SignInOptions } from "./accountsApi";
import { inviteFrom, inviteFromHash, maskEmail } from "./authErrors";
import { AuthFlow, type AuthSession } from "./AuthScreens";
import { AUTH_TEXT } from "./authText";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.useRealTimers(); // P2: the create test moves a fake clock past the resend countdown
  vi.unstubAllGlobals();
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = () => el!.textContent ?? "";
async function click(id: string) {
  const b = q(id);
  if (!b) throw new Error(`no ${id}`);
  await act(async () => b.click());
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function tick(id: string) {
  await act(async () => (q(id) as HTMLInputElement).click());
}
async function submit(id: string) {
  await act(async () => (q(id) as HTMLButtonElement).click());
}

const OFF: SignInOptions = { google: { enabled: false, client_id: null }, registration: "off", password_sign_in: false, password_reset: false, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
const ON: SignInOptions = { ...OFF, registration: "invite", password_sign_in: true, password_reset: true };
const tokens = (mfa: SessionTokens["mfa"] = "not_required"): SessionTokens => ({ access_token: "a", csrf_token: "c", aal: mfa === "done" ? "aal2" : "aal1", mfa });
const step = (methods: SecondStep["methods"], reasons: string[]): SecondStep => ({ step: "verify", flow_id: "f1", methods, reasons, expires_in: 600 });

function fakeApi(over: Partial<AccountsApi> = {}): AccountsApi & { log: string[] } {
  const log: string[] = [];
  const no = async () => Promise.reject(new Error("not expected"));
  return {
    log,
    options: async () => ON,
    passwordSignIn: vi.fn(async (e: string) => (log.push(`login:${e}`), { kind: "session" as const, tokens: tokens() })),
    sendEmailCode: vi.fn(async (f: string) => void log.push(`email-code:${f}`)),
    verifySecondStep: vi.fn(async (f: string, m: string, c: string) => (log.push(`verify:${f}:${m}:${c}`), tokens("done"))),
    registerStart: vi.fn(async (e: string, _p: string, n?: string, i?: string) => (log.push(`register:${e}:${n}:${i}`), { flow_id: "r1", expires_in: 600, message: "" })),
    registerResend: vi.fn(async (f: string, e: string) => (log.push(`register-resend:${f}:${e}`), { already_sent: false, resend_after: 60 })),
    registerVerify: vi.fn(async (f: string, c: { code?: string }) => (log.push(`register-verify:${f}:${c.code}`), tokens())),
    forgot: vi.fn(async (e: string) => (log.push(`forgot:${e}`), { flow_id: "p1", expires_in: 900, message: "" })),
    reset: vi.fn(async () => ({ ok: true as const })),
    recoveryCancel: no,
    recoveryFinishStart: no,
    recoveryFinishVerify: no,
    googleNonce: vi.fn(async () => ({ nonce: "n1", client_id: "cid" })),
    googleSignIn: vi.fn(async (cred: string) => (log.push(`google:${cred}`), { kind: "session" as const, tokens: tokens() })),
    googleLink: no,
    passkeySignIn: vi.fn(async (get, flow?: string) => (await get({ challenge: new Uint8Array(1) } as PublicKeyCredentialRequestOptions), log.push(`passkey:${flow ?? ""}`), tokens("done"))),
    passkeyAdd: vi.fn(async () => tokens("done")),
    passkeyConfirm: no,
    passkeys: async () => [],
    passkeyRemove: no,
    changePassword: no,
    emailChangeStart: no,
    emailChangeVerify: no,
    join: no,
    deletionExceptions: no,
    ...over,
  } as AccountsApi & { log: string[] };
}
function fakeSession(): AuthSession & { adopted: SessionTokens[] } {
  const adopted: SessionTokens[] = [];
  return { adopted, adopt: (t) => void adopted.push(t), mfaEnrol: vi.fn(async () => ({ secret: "JBSWY3DPEHPK3PXP" })), mfaVerify: vi.fn(async () => {}) };
}
async function flow(api: AccountsApi, options: SignInOptions = ON, extra: Record<string, unknown> = {}) {
  const session = fakeSession();
  const onSignedIn = vi.fn();
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(AuthFlow, { api, session, options, lang: "en", onLang: () => {}, onSignedIn, ...extra })));
  return { session, onSignedIn };
}
const T = (k: keyof typeof AUTH_TEXT, i = 0) => AUTH_TEXT[k][i];

describe("sign-in screen (a-signin)", () => {
  it("draws only what the flags offer: no Google, no passkey, no Create an account in invite mode", async () => {
    await flow(fakeApi());
    // P2 (mockup 03): the unified sign-in screen's heading is "Sign in" (was "Welcome to MedBridge"), the h1 itself
    expect(el!.querySelector("h1")!.textContent).toBe(T("signInTitle"));
    expect(q("auth-google")).toBeNull();
    expect(q("auth-passkey")).toBeNull();
    expect(q("auth-create")).toBeNull(); // public registration never visible unless the flag is public
    expect(q("auth-forgot")).not.toBeNull();
    expect(text()).not.toMatch(/Powered by|RSPRS/);
  });
  it("with public registration, Google and passkeys on, everything in the mockup is there", async () => {
    await flow(fakeApi(), { ...ON, registration: "public", google: { enabled: true, client_id: "cid" }, passkeys: { enabled: true, rp_id: "x" } }, { credentials: { get: vi.fn(), create: vi.fn() } });
    for (const id of ["auth-google", "auth-passkey", "auth-create", "auth-forgot", "auth-submit"]) expect(q(id), id).not.toBeNull();
  });
  it("M14: registration off but the patient sign-up test window open: Create an account is offered", async () => {
    await flow(fakeApi(), { ...OFF, password_sign_in: true, patient_signup_window: true });
    expect(q("auth-create")).not.toBeNull();
  });
  it("M14: registration off and no window: no Create an account", async () => {
    await flow(fakeApi(), { ...OFF, password_sign_in: true, patient_signup_window: false });
    expect(q("auth-create")).toBeNull();
  });
  it("a signed-in patient with no second step: the session is taken in memory and the page opens", async () => {
    const api = fakeApi();
    const { session, onSignedIn } = await flow(api);
    await type("auth-email", " asha@example.test ");
    await type("auth-password", "correct horse battery");
    await submit("auth-submit");
    expect(api.log).toEqual(["login:asha@example.test"]);
    expect(session.adopted).toHaveLength(1);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect((q("auth-password") as HTMLInputElement | null)?.value ?? "").toBe("");
  });
  it("a refused first step is neutral (never says whether the email exists); no answer says could not reach", async () => {
    await flow(fakeApi({ passwordSignIn: vi.fn(async () => Promise.reject(new ApiError(400, "login_invalid", "x"))) }));
    await type("auth-email", "nobody@example.test");
    await type("auth-password", "whatever123");
    await submit("auth-submit");
    expect(q("auth-signin-error")!.textContent).toBe(T("badLogin"));
    act(() => root!.unmount());
    await flow(fakeApi({ passwordSignIn: vi.fn(async () => Promise.reject(new ApiError(0, "network", "x"))) }));
    await type("auth-email", "a@example.test");
    await type("auth-password", "whatever123");
    await submit("auth-submit");
    expect(q("auth-signin-error")!.textContent).toBe(NETWORK_MESSAGES.en);
  });
});

describe("code step (a-code)", () => {
  it("doctors and admins: authenticator or passkey only, never an email code; lost authenticator goes to the clinic admin", async () => {
    const api = fakeApi({ passwordSignIn: vi.fn(async () => ({ kind: "second_step" as const, step: step(["totp", "passkey"], ["staff_mfa"]) })) });
    const { onSignedIn } = await flow(api, { ...ON, passkeys: { enabled: true, rp_id: "x" } }, { credentials: { get: vi.fn(async () => ({}) as PublicKeyCredential), create: vi.fn() } });
    await type("auth-email", "kiran.doctor@example.test");
    await type("auth-password", "pw-1234567890");
    await submit("auth-submit");
    expect(text()).toContain(T("codeTitle"));
    expect(text()).toContain(T("codeTotp"));
    expect(q("auth-code-why")!.textContent).toBe(T("codeStaff"));
    expect(q("auth-email-code")).toBeNull();
    expect(q("auth-code-passkey")).not.toBeNull();
    expect(q("auth-lost-text")!.textContent).toBe(T("lostStaff"));
    // M10 Phase 2b: the button stays filled and pressable; pressing it early says what is missing under the code
    expect((q("auth-verify") as HTMLButtonElement).disabled).toBe(false);
    await submit("auth-verify");
    expect(text()).toContain(T("needCode"));
    expect(api.log.some((l) => l.startsWith("verify:"))).toBe(false);
    await type("auth-code", "12 34 56");
    expect(text()).not.toContain(T("needCode"));
    await submit("auth-verify");
    expect(api.log).toContain("verify:f1:totp:123456");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });
  it("M10 Phase 2b: Sign in is filled and pressable; pressed empty it says what is missing under each field and sends nothing", async () => {
    const api = fakeApi();
    await flow(api);
    expect((q("auth-submit") as HTMLButtonElement).disabled).toBe(false);
    await submit("auth-submit");
    expect(text()).toContain(T("needEmail"));
    expect(text()).toContain(T("needPassword"));
    expect(api.log).toEqual([]);
    await type("auth-email", "asha@example.test");
    expect(text()).not.toContain(T("needEmail"));
    expect(text()).toContain(T("needPassword"));
  });
  it("a patient on a new device with only an email code: the code is sent and asked for", async () => {
    const api = fakeApi({ passwordSignIn: vi.fn(async () => ({ kind: "second_step" as const, step: step(["email_code"], ["new_device"]) })) });
    await flow(api);
    await type("auth-email", "asha@example.test");
    await type("auth-password", "pw-1234567890");
    await submit("auth-submit");
    expect(api.log).toContain("email-code:f1");
    expect(text()).toContain(T("codeEmail"));
    expect(q("auth-code-why")!.textContent).toBe(T("codeWhy"));
    await type("auth-code", "654321");
    await submit("auth-verify");
    expect(api.log).toContain("verify:f1:email_code:654321");
  });
  it("a wrong code says so and empties the boxes", async () => {
    const api = fakeApi({ passwordSignIn: vi.fn(async () => ({ kind: "second_step" as const, step: step(["totp"], ["staff_mfa"]) })), verifySecondStep: vi.fn(async () => Promise.reject(new ApiError(400, "code_invalid", "x"))) });
    await flow(api);
    await type("auth-email", "a@example.test");
    await type("auth-password", "pw-1234567890");
    await submit("auth-submit");
    await type("auth-code", "000000");
    await submit("auth-verify");
    expect(q("auth-error")!.textContent).toBe(T("codeBad"));
    expect((q("auth-code") as HTMLInputElement).value).toBe("");
  });
  it("a staff account with no authenticator yet sets one up before the workspace opens", async () => {
    const api = fakeApi({ passwordSignIn: vi.fn(async () => ({ kind: "session" as const, tokens: tokens("enrol_required") })) });
    const { session, onSignedIn } = await flow(api);
    await type("auth-email", "new.doctor@example.test");
    await type("auth-password", "pw-1234567890");
    await submit("auth-submit");
    expect(q("auth-enrol-secret")!.textContent).toBe("JBSWY3DPEHPK3PXP");
    expect(onSignedIn).not.toHaveBeenCalled();
    await type("auth-enrol-code", "111222");
    await submit("auth-enrol-verify");
    expect(session.mfaVerify).toHaveBeenCalledWith("111222");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });
});

describe("Google and passkeys", () => {
  it("Continue with Google: a nonce from the server, Google's own chooser, the token checked by the server", async () => {
    const api = fakeApi();
    const google = vi.fn(async (cid: string, nonce: string) => `id-token-for-${cid}-${nonce}`);
    const { onSignedIn } = await flow(api, { ...ON, google: { enabled: true, client_id: "cid" } }, { google });
    await click("auth-google");
    expect(google).toHaveBeenCalledWith("cid", "n1");
    expect(api.log).toContain("google:id-token-for-cid-n1");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });
  it("Sign in with a passkey (a-passkey) and back to email and password", async () => {
    const api = fakeApi();
    const get = vi.fn(async () => ({}) as PublicKeyCredential);
    const { onSignedIn } = await flow(api, { ...ON, passkeys: { enabled: true, rp_id: "x" } }, { credentials: { get, create: vi.fn() } });
    await click("auth-passkey");
    expect(text()).toContain(T("passkeyBody"));
    await click("auth-use-email");
    expect(q("auth-submit")).not.toBeNull();
    await click("auth-passkey");
    await click("auth-passkey-go");
    expect(get).toHaveBeenCalledTimes(1);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });
  it("a passkey the person cancels says it did not work", async () => {
    await flow(fakeApi({ passkeySignIn: vi.fn(async () => Promise.reject(new DOMException("x", "NotAllowedError"))) }), { ...ON, passkeys: { enabled: true, rp_id: "x" } }, { credentials: { get: vi.fn(), create: vi.fn() } });
    await click("auth-passkey");
    await click("auth-passkey-go");
    expect(q("auth-error")!.textContent).toBe(T("passkeyFailed"));
  });
});

describe("create an account (a-create, a-create-verify, a-create-passkey)", () => {
  it("only with an invitation link in invite mode; terms must be ticked; the code confirms; a passkey is optional", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const api = fakeApi();
    const create = vi.fn(async () => ({}) as PublicKeyCredential);
    const { onSignedIn } = await flow(api, { ...ON, passkeys: { enabled: true, rp_id: "x" } }, { invite: "inv_0123456789abcdef", credentials: { get: vi.fn(), create } });
    expect(text()).toContain(T("createTitle")); // the invitation link opens Create an account
    expect(text()).toContain(T("staffInvite"));
    await type("auth-name", "Asha");
    await type("auth-create-email", "asha.new@example.test");
    await type("auth-create-password", "long-password-1");
    await submit("auth-create-submit");
    expect(q("auth-error")!.textContent).toBe(T("termsNeeded"));
    await tick("auth-terms");
    await submit("auth-create-submit");
    expect(api.log).toContain("register:asha.new@example.test:Asha:inv_0123456789abcdef");
    // P1 (D4, D5, 2026-12-28): the full address just typed (4a35085 showed "a\u2022\u2022\u2022@example.test"), neutral words
    expect(q("auth-sent-to")!.textContent).toBe("If asha.new@example.test can be used for a new MedBridge account, a 6-digit code is on its way to it.");
    // P2: Send a new code waits out its 60 s countdown first (words and disabled link checked, then the clock moves on)
    expect((q("auth-resend") as HTMLButtonElement).disabled).toBe(true);
    expect(q("auth-resend")!.textContent).toMatch(/^Send a new code in (1:00|0:5\d)$/);
    await act(async () => void vi.advanceTimersByTime(61_000));
    expect((q("auth-resend") as HTMLButtonElement).disabled).toBe(false);
    await click("auth-resend");
    expect(q("auth-resent")!.textContent).toBe(T("regResent"));
    // P1 (D1): Send a new code re-sends for THIS sign-up (register/resend); it no longer starts the sign-up again
    // (4a35085 called registerStart a second time, which asks Turnstile again and was always refused in the pilot)
    expect(api.log).toContain("register-resend:r1:asha.new@example.test");
    expect(api.registerStart).toHaveBeenCalledTimes(1);
    await type("auth-verify-code", "246810");
    await submit("auth-verify-submit");
    expect(api.log).toContain("register-verify:r1:246810");
    expect(text()).toContain(T("easierTitle"));
    expect(text()).toContain(T("passkeyShared"));
    await click("auth-not-now");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });
  it("invite mode without an invitation: no way to the create screen", async () => {
    await flow(fakeApi(), { ...ON, registration: "invite" });
    expect(q("auth-create")).toBeNull();
  });
  it("the invitation token is taken only in its expected shape", () => {
    expect(inviteFrom("?invite=abcdefABCDEF0123_-xy")).toBe("abcdefABCDEF0123_-xy");
    for (const s of ["", "?invite=short", "?invite=https://evil.example/x", "?next=/x", "?invite=%3Cscript%3E0123456789abcdef"]) expect(inviteFrom(s)).toBeUndefined();
    expect(maskEmail("asha@example.test")).toBe("a\u2022\u2022\u2022@example.test");
  });
  it("the invitation email's fragment (#/create?t=) gives the token in the same shape, nothing else (CI #212)", () => {
    expect(inviteFromHash("#/create?t=abcdefABCDEF0123_-xy")).toBe("abcdefABCDEF0123_-xy");
    for (const h of ["", "#/create?t=short", "#/create?t=abcdefABCDEF0123_-xy&next=/x", "#/setup?t=abcdefABCDEF0123_-xy", "#/staff/reset?t=abcdefABCDEF0123_-xy", "#clinic", "#/create?t=https://evil.example/abcdef"])
      expect(inviteFromHash(h), h).toBeUndefined();
  });
});

describe("forgot password (a-forgot, a-forgot-sent, a-forgot-reset)", () => {
  it("a neutral sent screen that promises no code or link (M14: follow the email; staff get who can help), then the code and a new password", async () => {
    const api = fakeApi();
    await flow(api);
    await click("auth-forgot");
    await type("auth-forgot-email", "asha@example.test");
    await submit("auth-forgot-submit");
    expect(api.log).toContain("forgot:asha@example.test");
    expect(api.forgot).toHaveBeenCalledWith("asha@example.test", "en");
    expect(q("auth-sent")!.textContent).toBe(T("sentBody"));
    // M14: the same screen for every address and role, and it promises no code, link or time it may not keep
    expect(q("auth-sent")!.textContent).toBe("If an account uses this email, we sent instructions to it. Please follow the instructions in the email.");
    expect(q("auth-sent")!.textContent).not.toMatch(/link|code|minutes|clinic admin/i);
    expect(q("auth-sent-staff")!.textContent).toBe(T("sentStaff"));
    expect(q("auth-sent-staff")!.textContent).toContain("admins get no code");
    expect(q("auth-have-code")!.textContent).toBe("My email has a code");
    await click("auth-have-code");
    expect(q("auth-reset-staff")!.textContent).toBe(T("resetStaff"));
    await type("auth-reset-code", "135790");
    await type("auth-new-password", "new-password-1");
    await type("auth-new-password2", "new-password-2");
    expect(text()).toContain(T("mismatch"));
    // M10 Phase 2b: pressable; pressing with the passwords different keeps the message and sends nothing
    expect((q("auth-reset-submit") as HTMLButtonElement).disabled).toBe(false);
    await submit("auth-reset-submit");
    expect(text()).toContain(T("mismatch"));
    expect(api.reset).not.toHaveBeenCalled();
    await type("auth-new-password2", "new-password-1");
    await submit("auth-reset-submit");
    expect(api.reset).toHaveBeenCalledWith("p1", { code: "135790" }, "new-password-1", {});
    expect(q("auth-reset-done")!.textContent).toContain(T("saved"));
  });
  it("an account with an authenticator: its code too, or the 24-hour recovery", async () => {
    const reset = vi.fn().mockRejectedValueOnce(new ApiError(409, "factor_required", "x")).mockResolvedValueOnce({ status: "recovery_pending", recovery_id: "rc", not_before: "2026-12-18T15:00:00Z", message: "" });
    const api = fakeApi({ reset });
    await flow(api);
    await click("auth-forgot");
    await type("auth-forgot-email", "asha@example.test");
    await submit("auth-forgot-submit");
    await click("auth-have-code");
    await type("auth-reset-code", "135790");
    await type("auth-new-password", "new-password-1");
    await type("auth-new-password2", "new-password-1");
    await submit("auth-reset-submit");
    expect(q("auth-error")!.textContent).toBe(T("factorNeeded"));
    expect(q("auth-reset-totp")).not.toBeNull();
    await tick("auth-reset-lost");
    expect(q("auth-reset-wait")!.textContent).toBe(T("lostWait"));
    await type("auth-reset-code", "135791");
    await type("auth-new-password", "new-password-1");
    await type("auth-new-password2", "new-password-1");
    await submit("auth-reset-submit");
    expect(reset).toHaveBeenLastCalledWith("p1", { code: "135791" }, "new-password-1", { lost_factor: true });
    expect(q("auth-reset-done")!.textContent).toContain(T("pending"));
  });
});

describe("words", () => {
  it("every string in English, Telugu and Hindi, Telugu and Hindi not left in English, copy rules, no dashes", () => {
    for (const [k, t] of Object.entries(AUTH_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length, k).toBeGreaterThan(0);
        expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        expect(s, k).not.toMatch(/[\u2013\u2014]|AI-written|Powered by|RSPRS/);
      }
      expect(t[1], k).not.toBe(t[0]);
      expect(t[2], k).not.toBe(t[0]);
    }
    // M14: no promise of a link, a code or a time on the sent screen in any language; no clinic wording for
    // every staff role (a platform admin is not clinic staff)
    expect(AUTH_TEXT.sentBody.every((s) => !/15|link|లింక్|लिंक/.test(s))).toBe(true);
    expect(AUTH_TEXT.resetBody.every((s) => !/link|లింక్|लिंक/.test(s))).toBe(true);
    expect(AUTH_TEXT.resetStaff[0]).not.toMatch(/clinic admin resets/);
    expect(AUTH_TEXT.lostStaff[0]).toContain("platform admin");
  });
  it("the sign-in screen in Telugu", async () => {
    const session = fakeSession();
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(AuthFlow, { api: fakeApi(), session, options: ON, lang: "te", onLang: () => {}, onSignedIn: () => {} })));
    expect(el!.querySelector("h1")!.textContent).toBe(T("signInTitle", 1)); // P2: the heading is "Sign in" (was the welcome line)
    expect(text()).toContain(T("forgot", 1));
  });
});

// ------------------------------------------------------------------ the page: flags off = today's sign-in
type Route = (url: string, init: RequestInit) => { status: number; body: unknown } | undefined;
function api(route: Route) {
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace(/^.*\/api\/v2/, "");
      seen.push(`${init.method ?? "GET"} ${path}`);
      const r = route(path, init) ?? { status: 401, body: { error: "unauthorized" } };
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
    }),
  );
  return seen;
}
// CommonSignIn reads __REVIEW_ENV__ when it runs (vitest defines it on globalThis, "false"). These tests are about
// the review site's root page (build:review), so they run with it true; since M12 every other build has the
// page at /signin.html, which never carries the review form (checked by the last test here and by check-bundle).
async function page(review = true) {
  vi.stubGlobal("__REVIEW_ENV__", review);
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(CommonSignIn)));
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

describe("the common sign-in page", () => {
  it("every flag off: the review sign-in as today (email, password and code in one step), no new screens", async () => {
    const seen = api((p) => (p === "/auth/options" ? { status: 200, body: OFF } : undefined));
    await page();
    for (const id of ["review-common-signin", "review-email", "review-password", "review-code", "review-submit"]) expect(q(id), id).not.toBeNull();
    expect(q("auth-signin")).toBeNull();
    expect(q("auth-google")).toBeNull();
    expect(q("auth-create")).toBeNull();
    expect(q("signin-ai-note")).toBeNull();
    expect(seen).toContain("GET /auth/options");
    await type("review-email", "asha.patient@example.test");
    await type("review-password", "pw");
    await type("review-code", "123456");
    await submit("review-submit");
    expect(seen).toContain("POST /auth/review/login");
    expect(seen.some((s) => s.includes("/auth/password/login"))).toBe(false);
  });
  it("M10 Phase 2b: Sign in is filled and pressable; pressed empty it says what is missing under each field (EN, TE, HI) and sends nothing", async () => {
    const seen = api((p) => (p === "/auth/options" ? { status: 200, body: OFF } : undefined));
    await page();
    expect((q("review-submit") as HTMLButtonElement).disabled).toBe(false);
    await submit("review-submit");
    for (const k of ["needEmail", "needPassword", "needCode"] as const) expect(text()).toContain(st("en", k));
    for (const id of ["review-email", "review-password", "review-code"]) expect(q(id)!.getAttribute("aria-invalid"), id).toBe("true");
    expect(seen).not.toContain("POST /auth/review/login");
    await type("review-email", "asha.patient@example.test");
    expect(text()).not.toContain(st("en", "needEmail"));
    expect(text()).toContain(st("en", "needPassword"));
    await click("signin-lang-te");
    expect(text()).toContain(st("te", "needPassword"));
    await click("signin-lang-hi");
    expect(text()).toContain(st("hi", "needCode"));
    await type("review-password", "pw");
    await type("review-code", "12345");
    await submit("review-submit");
    expect(text()).toContain(st("hi", "needCode"));
    expect(text()).not.toContain(st("hi", "needPassword"));
    expect(seen).not.toContain("POST /auth/review/login");
    await type("review-code", "123 456");
    await submit("review-submit");
    expect(seen).toContain("POST /auth/review/login");
  });
  it("M10 Phase 2b: the per-page review sign-in is pressable too; pressed empty it says what is missing at each field and sends nothing", async () => {
    const reviewLogin = vi.fn(async () => undefined);
    const client = { reviewLogin, me: vi.fn(async () => ({})) } as unknown as HttpClient;
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(SaasStringsProvider, { lang: "en", children: createElement(ReviewSignIn, { client, ws: "patient", onDone: () => undefined }) })));
    expect((q("review-submit") as HTMLButtonElement).disabled).toBe(false);
    await submit("review-submit");
    for (const k of ["needEmail", "needPassword", "needCode"] as const) expect(text()).toContain(st("en", k));
    expect(reviewLogin).not.toHaveBeenCalled();
    await type("review-email", "asha.patient@example.test");
    await type("review-password", "pw");
    await type("review-code", "123456");
    expect(text()).not.toContain(st("en", "needCode"));
    await submit("review-submit");
    expect(reviewLogin).toHaveBeenCalledWith("asha.patient@example.test", "pw", "123456");
  });
  it("no options route (an API without it, 404) or no answer: still the review sign-in", async () => {
    api((p) => (p === "/auth/options" ? { status: 404, body: { error: "not_found" } } : undefined));
    await page();
    expect(q("review-email")).not.toBeNull();
    act(() => root!.unmount());
    el!.remove();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await page();
    expect(q("review-email")).not.toBeNull();
  });
  it("M12 /signin.html (not the review build): no options answer gives the unavailable note, never the review form", async () => {
    api((p) => (p === "/auth/options" ? { status: 404, body: { error: "not_found" } } : undefined));
    await page(false);
    expect(q("signin-unavailable")).not.toBeNull();
    expect(q("review-email")).toBeNull();
    expect(q("review-common-signin")).toBeNull();
    expect(q("common-signin")).not.toBeNull();
  });
  it("with the accounts flag on: the new sign-in (a-signin) instead", async () => {
    api((p) => (p === "/auth/options" ? { status: 200, body: ON } : undefined));
    await page();
    expect(q("auth-signin")).not.toBeNull();
    expect(q("review-code")).toBeNull();
    expect(q("auth-create")).toBeNull();
  });
});

describe("screen change focus (CI #254 iPhone: the reset form went off with an empty email)", () => {
  it("the heading has the focus as soon as the new screen is drawn, and a field focused next keeps it and its text", async () => {
    // animation frames are held back (a slow phone frame); nothing may move the focus after the person is in the field
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => (frames.push(f), frames.length));
    const api = fakeApi();
    await flow(api);
    await click("auth-forgot");
    expect(document.activeElement?.id).toBe("auth-title");
    const input = q("auth-forgot-email") as HTMLInputElement;
    input.focus();
    await type("auth-forgot-email", "asha@example.test");
    await act(async () => frames.splice(0).forEach((f) => f()));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("asha@example.test");
    await submit("auth-forgot-submit");
    expect(api.log).toContain("forgot:asha@example.test");
  });
  it("focusTitleUnlessTyping never takes the focus out of a field", async () => {
    const { focusTitleUnlessTyping } = await import("./AuthScreens");
    el = document.createElement("div");
    el.innerHTML = '<h1 id="auth-title" tabindex="-1">T</h1><input id="f"><textarea id="t"></textarea><button id="b">B</button>';
    document.body.appendChild(el);
    for (const id of ["f", "t"]) {
      (document.getElementById(id) as HTMLElement).focus();
      focusTitleUnlessTyping();
      expect(document.activeElement?.id).toBe(id);
    }
    (document.getElementById("b") as HTMLElement).focus();
    focusTitleUnlessTyping();
    expect(document.activeElement?.id).toBe("auth-title");
  });
});
