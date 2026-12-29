// @vitest-environment jsdom
// Login latency (owner, 2026-12-27): progress words ("Verifying...", "Sending code..."), "Still working" after 5 s,
// the 75 s limit with a clear message and Try again, buttons that stay disabled until the next page opens (a second
// press never sends the used flow again), the warm-up call (once per page open, then every 4 minutes only while the
// code screen is on view), a failed or repeated code email, and the HttpClient's one-call resume with GET /me's
// answer reused. EN, TE and HI words for everything new, and no em or en dashes.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpClient, SIGNIN_TIMEOUT_MS } from "../http";
import { ApiError, type Me } from "../types";
import type { AccountsApi, SecondStep, SessionTokens, SignInOptions } from "./accountsApi";
import { httpAccounts } from "./accountsApi";
import { authErrorText, retryable } from "./authErrors";
import { AuthFlow, type AuthSession } from "./AuthScreens";
import { STILL_WORKING_MS, WARM_EVERY_MS } from "./latency";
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
  vi.useRealTimers();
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
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const T = (k: keyof typeof AUTH_TEXT, i = 0) => AUTH_TEXT[k][i];
const ON: SignInOptions = { google: { enabled: false, client_id: null }, registration: "invite", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
const tokens = (mfa: SessionTokens["mfa"] = "done"): SessionTokens => ({ access_token: "a", csrf_token: "c", aal: "aal2", mfa });
const step = (methods: SecondStep["methods"]): SecondStep => ({ step: "verify", flow_id: "f1", methods, reasons: ["email_code_signin"], expires_in: 600 });
const no = async () => Promise.reject(new Error("not expected"));

function api(over: Partial<AccountsApi> = {}): AccountsApi {
  return {
    options: async () => ON,
    passwordSignIn: vi.fn(async () => ({ kind: "second_step" as const, step: step(["email_code"]) })),
    sendEmailCode: vi.fn(async () => ({ already_sent: false })),
    verifySecondStep: vi.fn(async () => tokens()),
    warm: vi.fn(async () => {}),
    registerStart: no, registerVerify: no, forgot: no, reset: no, recoveryCancel: no, recoveryFinishStart: no, recoveryFinishVerify: no,
    googleNonce: no, googleSignIn: no, googleLink: no, passkeySignIn: no, passkeyAdd: no, passkeyConfirm: no, passkeys: async () => [], passkeyRemove: no,
    changePassword: no, emailChangeStart: no, emailChangeVerify: no, join: no, deletionExceptions: no,
    ...over,
  } as AccountsApi;
}
function session(): AuthSession {
  return { adopt: vi.fn(), mfaEnrol: vi.fn(async () => ({ secret: "JBSWY3DPEHPK3PXP" })), mfaVerify: vi.fn(async () => {}) };
}
async function flow(a: AccountsApi, onSignedIn: () => Promise<void> | void = vi.fn(), lang: "en" | "te" | "hi" = "en") {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(AuthFlow, { api: a, session: session(), options: ON, lang, onLang: () => {}, onSignedIn })));
}
async function toCodeScreen() {
  await type("auth-email", "pat@example.test");
  await type("auth-password", "synthetic-pass-123");
  await click("auth-submit");
  expect(q("auth-code-screen")).not.toBeNull();
}
async function enterCode() {
  await type("auth-code", "123456");
}

describe("warm-up call", () => {
  it("once when the sign-in opens, then every 4 minutes only while the code screen is on view", async () => {
    vi.useFakeTimers();
    const a = api();
    await flow(a);
    expect(a.warm).toHaveBeenCalledTimes(1);
    await act(async () => void vi.advanceTimersByTime(WARM_EVERY_MS * 2));
    expect(a.warm).toHaveBeenCalledTimes(1); // the sign-in screen: no repeats
    await toCodeScreen();
    await act(async () => void vi.advanceTimersByTime(WARM_EVERY_MS));
    expect(a.warm).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => void vi.advanceTimersByTime(WARM_EVERY_MS));
    expect(a.warm).toHaveBeenCalledTimes(2); // a hidden tab never pings
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => void vi.advanceTimersByTime(WARM_EVERY_MS));
    expect(a.warm).toHaveBeenCalledTimes(3);
    expect(WARM_EVERY_MS).toBe(240_000);
  });
  it("httpAccounts.warm is GET /health and never throws", async () => {
    const calls: string[] = [];
    const a = httpAccounts({ request: async (m: string, p: string) => (calls.push(`${m} ${p}`), Promise.reject(new ApiError(503, "x", ""))) } as never);
    await expect(a.warm!()).resolves.toBeUndefined();
    expect(calls).toEqual(["GET /health"]);
  });
});

describe("Verify: progress, still working, no second press", () => {
  it("Verifying... while it runs, Still working after 5 seconds, announced politely", async () => {
    vi.useFakeTimers();
    let done!: (t: SessionTokens) => void;
    const a = api({ verifySecondStep: vi.fn(() => new Promise<SessionTokens>((r) => (done = r))) });
    await flow(a);
    await toCodeScreen();
    await enterCode();
    await click("auth-verify");
    const btn = q("auth-verify") as HTMLButtonElement;
    expect(btn.textContent).toBe(T("verifying"));
    expect(btn.disabled).toBe(true);
    const live = q("auth-still-working")!;
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toBe("");
    await act(async () => void vi.advanceTimersByTime(STILL_WORKING_MS - 1));
    expect(live.textContent).toBe("");
    await act(async () => void vi.advanceTimersByTime(1));
    expect(q("auth-still-working")!.textContent).toBe(T("stillWorking"));
    await act(async () => done(tokens()));
  });
  it("after a successful Verify the button stays disabled until the page changes, and a second press sends nothing", async () => {
    const a = api();
    const onSignedIn = vi.fn(() => {}); // the page is navigating away (location.assign returns at once)
    await flow(a, onSignedIn);
    await toCodeScreen();
    await enterCode();
    await click("auth-verify");
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect((q("auth-verify") as HTMLButtonElement).disabled).toBe(true);
    await click("auth-verify");
    await act(async () => (q("auth-code")!.closest("form") as HTMLFormElement).requestSubmit?.());
    expect(a.verifySecondStep).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain(T("flowOld"));
  });
  it("a double press while the first Verify is in flight sends one request", async () => {
    let done!: (t: SessionTokens) => void;
    const a = api({ verifySecondStep: vi.fn(() => new Promise<SessionTokens>((r) => (done = r))) });
    await flow(a);
    await toCodeScreen();
    await enterCode();
    const form = q("auth-code")!.closest("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(a.verifySecondStep).toHaveBeenCalledTimes(1);
    await act(async () => done(tokens()));
  });
  it("no answer in 75 seconds: a clear message and Try again, which runs the same step once more", async () => {
    let n = 0;
    const a = api({ verifySecondStep: vi.fn(async () => (++n === 1 ? Promise.reject(new ApiError(0, "timeout", "slow")) : tokens())) });
    const onSignedIn = vi.fn();
    await flow(a, onSignedIn);
    await toCodeScreen();
    await enterCode();
    await click("auth-verify");
    expect(text()).toContain(T("tooSlow"));
    expect((q("auth-verify") as HTMLButtonElement).disabled).toBe(false);
    expect(q("auth-try-again")!.textContent).toBe(T("tryAgain"));
    await click("auth-try-again");
    expect(a.verifySecondStep).toHaveBeenCalledTimes(2);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(q("auth-try-again")).toBeNull();
  });
  it("a wrong code offers no Try again (it is not a time-out)", async () => {
    const a = api({ verifySecondStep: vi.fn(async () => Promise.reject(new ApiError(400, "code_invalid", ""))) });
    await flow(a);
    await toCodeScreen();
    await enterCode();
    await click("auth-verify");
    expect(text()).toContain(T("codeBad"));
    expect(q("auth-try-again")).toBeNull();
  });
});

describe("the code email", () => {
  // P2 (2026-12-28): Send a new code first waits out a 60 s countdown after a code went out (the server's resend_after
  // when it sends one). These tests check the countdown words and the disabled link, move a fake clock (Date and
  // setInterval only) past it, then press as before; at least as strict as the P1 versions.
  const passMinute = async () => {
    const link = q("auth-code-resend") as HTMLButtonElement;
    expect(link.disabled).toBe(true);
    expect(link.textContent).toMatch(/^Send a new code in (1:00|0:5\d)$/);
    await act(async () => void vi.advanceTimersByTime(61_000));
    expect((q("auth-code-resend") as HTMLButtonElement).disabled).toBe(false);
    expect(q("auth-code-resend")!.textContent).toBe(T("resend"));
  };
  it("Sending code... on Send a new code, and the link is disabled while it runs", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    let sent!: () => void;
    const a = api();
    await flow(a);
    await toCodeScreen();
    await passMinute();
    (a.sendEmailCode as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise<void>((r) => (sent = r)));
    await click("auth-code-resend");
    const link = q("auth-code-resend") as HTMLButtonElement;
    expect(link.textContent).toBe(T("sendingCode"));
    expect(link.disabled).toBe(true);
    expect((q("auth-verify") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => sent());
    expect(q("auth-code-resent")!.textContent).toBe(T("codeResent"));
  });
  it("already sent under a minute ago: no new email, and the person is told so", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const a = api();
    await flow(a);
    await toCodeScreen();
    await passMinute();
    (a.sendEmailCode as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ already_sent: true, resend_after: 42 });
    await click("auth-code-resend");
    expect(q("auth-code-resent")!.textContent).toBe(T("codeAlreadySent"));
    expect(q("auth-code-resend")!.textContent).toBe("Send a new code in 0:42"); // the server's own wait
  });
  it("the first code email failed: the code screen opens with the reason, and Send a new code works at once", async () => {
    const a = api({ sendEmailCode: vi.fn().mockRejectedValueOnce(new ApiError(503, "code_send_failed", "x")).mockResolvedValue({ already_sent: false }) });
    await flow(a);
    await toCodeScreen();
    expect(text()).toContain(T("codeSendFailed"));
    await click("auth-code-resend");
    expect(a.sendEmailCode).toHaveBeenCalledTimes(2);
    expect(q("auth-code-resent")!.textContent).toBe(T("codeResent"));
  });
  it("a spent email budget still stays on the sign-in screen (unchanged)", async () => {
    const a = api({ sendEmailCode: vi.fn(async () => Promise.reject(new ApiError(503, "codes_used_up", "x"))) });
    await flow(a);
    await type("auth-email", "pat@example.test");
    await type("auth-password", "synthetic-pass-123");
    await click("auth-submit");
    expect(q("auth-code-screen")).toBeNull();
    expect(text()).toContain(T("codesUsedUp"));
  });
  it("Telugu and Hindi words on the code screen", async () => {
    for (const [lang, i] of [["te", 1], ["hi", 2]] as const) {
      const a = api({ sendEmailCode: vi.fn().mockRejectedValueOnce(new ApiError(503, "code_send_failed", "x")) });
      await flow(a, vi.fn(), lang);
      await toCodeScreen();
      expect(text()).toContain(AUTH_TEXT.codeSendFailed[i]);
      act(() => root?.unmount());
      el?.remove();
    }
  });
});

describe("words", () => {
  it("every new key in English, Telugu and Hindi, with no em or en dash", () => {
    for (const k of ["verifying", "sendingCode", "stillWorking", "tooSlow", "tryAgain", "codeSendFailed", "codeAlreadySent"] as const) {
      const v = AUTH_TEXT[k];
      expect(v).toHaveLength(3);
      for (const s of v) {
        expect(s.trim().length).toBeGreaterThan(0);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(authErrorText("hi", new ApiError(0, "timeout", "x"))).toBe(AUTH_TEXT.tooSlow[2]);
    expect(authErrorText("te", new ApiError(503, "code_send_failed", "x"))).toBe(AUTH_TEXT.codeSendFailed[1]);
    expect(retryable(new ApiError(0, "network", ""))).toBe(true);
    expect(retryable(new ApiError(400, "code_invalid", ""))).toBe(false);
  });
});

describe("HttpClient: one-call resume and GET /me reused", () => {
  const me: Me = { user_id: "u1", display_name: "Pat", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [] } as unknown as Me;
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("resume is one POST /auth/resume; the me that came with it is used once, then GET /me as before", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => {
      calls.push(`${init.method} ${u.replace(/^.*\/api\/v2/, "")}`);
      if (u.endsWith("/auth/resume")) return ok({ access_token: "a", csrf_token: "c", aal: "aal2", mfa: "done", me });
      if (u.endsWith("/me")) return ok(me);
      return ok({}, 404);
    }));
    const c = new HttpClient("");
    expect(await c.resume()).toBe(true);
    expect(c.takeMe()).toEqual(me);
    expect(c.takeMe()).toBeNull();
    await c.me();
    expect(calls).toEqual(["POST /auth/resume", "GET /me"]);
  });
  it("an API without /auth/resume: /auth/session and /auth/refresh as before", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => {
      calls.push(`${init.method} ${u.replace(/^.*\/api\/v2/, "")} ${(init.headers as Record<string, string>)["X-MB-CSRF"] ?? ""}`.trim());
      if (u.endsWith("/auth/resume")) return ok({ error: "not_found" }, 404);
      if (u.endsWith("/auth/session")) return ok({ csrf_token: "k" });
      if (u.endsWith("/auth/refresh")) return ok({ access_token: "a", csrf_token: "c", aal: "aal2", mfa: "done" });
      return ok({}, 404);
    }));
    const c = new HttpClient("");
    expect(await c.resume()).toBe(true);
    expect(c.takeMe()).toBeNull();
    expect(calls).toEqual(["POST /auth/resume", "POST /auth/session", "POST /auth/refresh k"]);
  });
  it("a refused resume is signed out, with no second try", async () => {
    const f = vi.fn(async () => ok({ error: "refresh_reused" }, 401));
    vi.stubGlobal("fetch", f);
    const c = new HttpClient("");
    expect(await c.resume()).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.signedIn).toBe(false);
  });
  it("a sign-in POST with no answer stops after 75 seconds with the time-out error", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))))));
    const c = new HttpClient("");
    const a = httpAccounts(c);
    const p = a.verifySecondStep("f1", "totp", "123456").catch((e) => e);
    await vi.advanceTimersByTimeAsync(SIGNIN_TIMEOUT_MS - 1);
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const e = await p;
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe("timeout");
    expect(SIGNIN_TIMEOUT_MS).toBe(75_000);
  });
  it("adopt keeps the sign-in's me for one use; sign out forgets it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ ok: true })));
    const c = new HttpClient("");
    c.adopt({ access_token: "a", csrf_token: "c", aal: "aal2", mfa: "done", me });
    await c.signOut();
    expect(c.takeMe()).toBeNull();
    c.adopt({ access_token: "a", csrf_token: "c", aal: "aal2", mfa: "done", me });
    expect(c.takeMe()).toEqual(me);
  });
});
