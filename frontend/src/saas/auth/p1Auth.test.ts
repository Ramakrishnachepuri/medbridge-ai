// @vitest-environment jsdom
// P1 auth defects (owner-approved assessment 2026-12-28), regression tests built on the assessment's reproduction
// tests: the real AuthFlow, CommonSignIn and ApplyForm with the real httpAccounts request bodies, a fake Cloudflare
// widget (one new token per render or reset, with expiry and error controls) and a fake server holding the
// production Turnstile rule (a step that can create an account needs a token never seen before).
// Expected words are written out in English on purpose, so the same file runs unchanged on 4a35085 (before logs).
// P2 (2026-12-28) updates, each at least as strict: with doctor and clinic onboarding on, "New to MedBridge? Get started"
// opens the role chooser first (openPatientSignUp checks it and picks the patient journey); Send a new code now waits
// out its 60 s countdown (passMinute checks the countdown words and the disabled link before the clock moves on, with
// a fake clock for Date and setInterval only); Work with Us has one "Start your doctor application" link
// (apply-start-link) to the dedicated screen instead of the two Apply with Google / Apply with email links.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommonSignIn from "../CommonSignIn";
import { ApplyForm } from "../landing/ApplyForm";
import { ApiError } from "../types";
import { httpAccounts, setTurnstileToken, type SignInOptions } from "./accountsApi";
import { AuthFlow } from "./AuthScreens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;

/** The fake widget: render gives a token at once (or later, with defer), reset gives a new one. */
type Cb = { callback(t: string): void; "expired-callback"(): void; "error-callback"(): void };
const W = { n: 0, defer: false, renders: 0, resets: 0, removes: 0, cbs: new Map<string, Cb>() };
function fakeWidget() {
  (window as { turnstile?: unknown }).turnstile = {
    render: (_e: HTMLElement, o: Cb) => {
      const id = `w${++W.renders}`;
      W.cbs.set(id, o);
      if (!W.defer) o.callback(`fresh-${++W.n}`);
      return id;
    },
    reset: (id: string) => {
      W.resets += 1;
      if (!W.defer) W.cbs.get(id)?.callback(`fresh-${++W.n}`);
    },
    remove: () => void (W.removes += 1),
  };
}
const lastCb = () => [...W.cbs.values()].at(-1)!;

beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
  Object.assign(W, { n: 0, defer: false, renders: 0, resets: 0, removes: 0, cbs: new Map() });
  fakeWidget();
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete (window as { turnstile?: unknown }).turnstile;
  setTurnstileToken("");
});
const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => await Promise.resolve());
};
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = () => el!.textContent ?? "";
async function click(id: string) {
  const b = q(id);
  if (!b) throw new Error(`no ${id}`);
  await act(async () => b.click());
  await flush();
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const disabled = (id: string) => (q(id) as HTMLButtonElement).disabled;

const OPEN: SignInOptions = {
  google: { enabled: true, client_id: "cid", mode: "redirect" },
  registration: "off",
  password_sign_in: true,
  password_reset: true,
  passkeys: { enabled: false, rp_id: null },
  google_calendar: false,
  invite_pilot: true,
  open_pilot: true,
  open_pilot_until: new Date(Date.UTC(2027, 0, 26, 18, 0)).toISOString(),
  turnstile: true,
  email_code_signin: true,
  professional_onboarding: true,
  applications: { doctor: false, clinic: false },
} as SignInOptions;

/** A fake server with the production Turnstile rule: a create step needs a token never seen before. */
function server(opt: { sendFails?: boolean; refuseNext?: number; secondStep?: Record<string, unknown> } = {}) {
  const seen = new Set<string>();
  const calls: { path: string; turnstile: string | null; body: Record<string, unknown> }[] = [];
  let refuse = opt.refuseNext ?? 0;
  const request = async (_m: string, path: string, body?: unknown) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const tok = typeof b.turnstile === "string" ? b.turnstile : null;
    if (path.startsWith("/auth/")) calls.push({ path, turnstile: tok, body: b });
    const creates = (path === "/auth/register/start" || path === "/auth/google/start") && b.accept_terms === true;
    if (creates) {
      if (!tok || seen.has(tok)) throw new ApiError(403, "turnstile_failed", "x");
      seen.add(tok);
      if (refuse > 0) {
        refuse -= 1;
        throw new ApiError(403, "turnstile_failed", "x"); // Cloudflare said no for this token (a managed challenge)
      }
    }
    if (path === "/auth/register/start") {
      if (opt.sendFails) throw new ApiError(503, "code_send_failed", "x");
      return { flow_id: "r1", expires_in: 600, message: "" };
    }
    if (path === "/auth/register/resend") return { ok: true, expires_in: 600, resend_after: 60 };
    if (path === "/auth/google/start") return { auth_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" };
    if (path === "/auth/google/callback") return opt.secondStep ?? {};
    if (path === "/auth/login/email-code") return { ok: true, expires_in: 600, resend_after: 60 };
    return {};
  };
  return { calls, api: httpAccounts({ request } as never) };
}

async function mountFlow(search: string, opt: Parameters<typeof server>[0] = {}, options: SignInOptions = OPEN) {
  const s = server(opt);
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  const navigate = vi.fn();
  await act(async () =>
    root!.render(createElement(AuthFlow, { api: s.api, session: { adopt: () => {}, mfaEnrol: async () => ({ secret: "" }), mfaVerify: async () => {} }, options, lang: "en", onLang: () => {}, onSignedIn: () => {}, search, navigate, replaceUrl: () => {} })),
  );
  await flush();
  return { ...s, navigate };
}
/** P2: Get started opens the role chooser (onboarding on); the patient journey is picked first and Continue opens the sign-up. */
async function openPatientSignUp() {
  await click("auth-create");
  expect(q("auth-start-screen")).not.toBeNull();
  expect(q("auth-start-patient")!.getAttribute("aria-checked")).toBe("true");
  await click("auth-start-continue");
  expect(q("auth-create-screen")).not.toBeNull();
}
/** P2: Send a new code waits 60 s after a code went out (countdown words, disabled), then works. */
async function passMinute(id = "auth-resend") {
  expect(disabled(id)).toBe(true);
  expect(q(id)!.textContent).toMatch(/^Send a new code in (1:00|0:5\d)$/);
  await act(async () => void vi.advanceTimersByTime(61_000));
  await flush();
  expect(disabled(id)).toBe(false);
  expect(q(id)!.textContent).toBe("Send a new code");
}
const fakeClock = () => vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
async function fillCreate(email = "asha.typo@example.test") {
  await type("auth-name", "Asha Person");
  await type("auth-create-email", email);
  await type("auth-create-password", "pw-0123456789x");
  await click("auth-terms");
}

describe("P1 D1, D5: patient email sign-up, Send a new code and Change address", () => {
  it("Send a new code re-sends for this sign-up with no new check; the full typed address shows; nothing says the check failed", async () => {
    fakeClock();
    const s = await mountFlow("");
    await openPatientSignUp();
    await fillCreate();
    await click("auth-create-submit");
    expect(q("auth-sent-to")!.textContent).toContain("asha.typo@example.test"); // D5: a typo is visible
    await passMinute();
    await click("auth-resend");
    expect(s.calls.map((c) => [c.path, c.turnstile])).toEqual([
      ["/auth/register/start", "fresh-1"],
      ["/auth/register/resend", null],
    ]);
    expect(s.calls[1].body).toEqual({ flow_id: "r1", email: "asha.typo@example.test" });
    expect(q("auth-error")).toBeNull();
    expect(q("auth-resent")!.textContent).toBe("If this address can be used, a new code is on its way. It works for 10 minutes.");
    expect(text()).toContain("Only the newest code works.");
    expect(text()).toContain("Not there? Check Spam and Promotions.");
  });

  it("Wrong address? Change it goes back with the fields kept; the check runs again and the new start is accepted", async () => {
    const s = await mountFlow("");
    await openPatientSignUp();
    await fillCreate("asha.tpyo@example.test");
    await click("auth-create-submit");
    await click("auth-change-address");
    expect((q("auth-create-email") as HTMLInputElement).value).toBe("asha.tpyo@example.test");
    expect((q("auth-name") as HTMLInputElement).value).toBe("Asha Person");
    await type("auth-create-email", "asha.typo@example.test");
    await click("auth-create-submit");
    expect(s.calls.map((c) => c.path)).toEqual(["/auth/register/start", "/auth/register/start"]);
    const [a, b] = s.calls.map((c) => c.turnstile);
    expect(a).toMatch(/^fresh-/);
    expect(b).toMatch(/^fresh-/);
    expect(b).not.toBe(a); // the second start carries a new token (the server accepted it)
    expect(q("auth-sent-to")!.textContent).toContain("asha.typo@example.test");
  });

  it("D4: a code email that did not go out keeps the person on the form with honest words, never the code screen", async () => {
    await mountFlow("", { sendFails: true });
    await openPatientSignUp();
    await fillCreate();
    await click("auth-create-submit");
    expect(q("auth-verify-screen")).toBeNull();
    expect(q("auth-error")!.textContent).toBe("We could not send the code to this address. Please check the address, then press Create account again.");
  });
});

describe("P1 D2, D3: the check is reset after each use and buttons wait for it", () => {
  it("a Google press (cancelled at Google) then Create account: each press carries its own fresh token", async () => {
    const s = await mountFlow("");
    await openPatientSignUp();
    await click("auth-terms");
    await click("auth-google");
    await type("auth-create-email", "repro2@example.test");
    await type("auth-create-password", "pw-0123456789x");
    await click("auth-create-submit");
    expect(s.calls.map((c) => c.turnstile)).toEqual(["fresh-1", "fresh-2"]);
    expect(q("auth-error")).toBeNull();
    expect(W.resets).toBeGreaterThanOrEqual(1);
  });

  it("before the check finishes, Google and Create account wait with a visible line; then they work", async () => {
    W.defer = true;
    const s = await mountFlow("");
    await openPatientSignUp();
    await fillCreate();
    expect(disabled("auth-google")).toBe(true);
    expect(disabled("auth-create-submit")).toBe(true);
    expect(q("auth-turnstile-checking")!.textContent).toBe("Checking you are a person...");
    await act(async () => lastCb().callback("fresh-late"));
    await flush();
    expect(disabled("auth-create-submit")).toBe(false);
    expect(q("auth-turnstile-checking")).toBeNull();
    await click("auth-create-submit");
    expect(s.calls.map((c) => c.turnstile)).toEqual(["fresh-late"]);
  });

  it("an expired token refreshes by itself; a widget error resets once by itself, then says so with Try again", async () => {
    await mountFlow("");
    await openPatientSignUp();
    const before = W.resets;
    await act(async () => lastCb()["expired-callback"]());
    await flush();
    expect(W.resets).toBe(before + 1);
    expect(disabled("auth-google")).toBe(false); // a new token came without any press
    W.defer = true;
    await act(async () => lastCb()["error-callback"]());
    await flush();
    expect(W.resets).toBe(before + 2);
    expect(q("auth-turnstile-failed")).toBeNull();
    await act(async () => lastCb()["error-callback"]());
    await flush();
    expect(q("auth-turnstile-failed")!.textContent).toContain("The check did not load. Please press Try again.");
    W.defer = false;
    const renders = W.renders;
    await click("auth-turnstile-reload");
    expect(W.renders).toBe(renders + 1);
    expect(q("auth-turnstile-failed")).toBeNull();
    expect(disabled("auth-google")).toBe(false);
  });

  it("a refused check says to press Try again; Try again repeats the step with the new token", async () => {
    const s = await mountFlow("", { refuseNext: 1 });
    await openPatientSignUp();
    await fillCreate();
    await click("auth-create-submit");
    expect(q("auth-error")!.textContent).toBe("The automatic check did not work. Please press Try again.");
    await click("auth-turnstile-retry");
    expect(s.calls.map((c) => c.turnstile)).toEqual(["fresh-1", "fresh-2"]);
    expect(q("auth-verify-screen")).not.toBeNull();
  });
});

describe("P1 D7, D8: Work with Us and Partner with Us carry the check", () => {
  for (const join of ["doctor", "clinic"] as const) {
    it(`join=${join}: terms + Continue with Google sends a fresh token and goes to Google`, async () => {
      const s = await mountFlow(`?join=${join}`);
      expect(q("auth-join")).not.toBeNull();
      expect(q("auth-turnstile")).not.toBeNull();
      await click("auth-join-terms");
      await click("auth-google");
      expect(s.calls).toEqual([{ path: "/auth/google/start", turnstile: "fresh-1", body: expect.objectContaining({ accept_terms: true, intent: join }) }]);
      expect(s.navigate).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1");
      expect(q("auth-signin-error")).toBeNull();
      expect(q("auth-join-lead")!.textContent).toContain("a code from your email"); // pilot: no authenticator app to set up
      expect(text()).not.toContain("authenticator app");
    });
  }

  it("Apply with email (join=doctor&with=email): Send a new code re-sends with no check, and the screen has no staff invitation line", async () => {
    fakeClock();
    const s = await mountFlow("?join=doctor&with=email");
    expect(q("auth-turnstile")).not.toBeNull();
    expect(text()).not.toContain("Doctors and clinic staff join by invitation");
    await type("auth-create-email", "dr.p1@example.test");
    await type("auth-create-password", "pw-0123456789x");
    await click("auth-terms");
    await click("auth-create-submit");
    await passMinute();
    await click("auth-resend");
    expect(s.calls.map((c) => [c.path, c.turnstile])).toEqual([
      ["/auth/register/start", "fresh-1"],
      ["/auth/register/resend", null],
    ]);
    expect(q("auth-error")).toBeNull();
  });

  it("plain sign-in with Google (no join, no terms) never waits for or sends a check", async () => {
    W.defer = true;
    const s = await mountFlow("");
    expect(q("auth-turnstile")).toBeNull();
    expect(disabled("auth-google")).toBe(false);
    await click("auth-google");
    expect(s.calls).toEqual([{ path: "/auth/google/start", turnstile: null, body: expect.objectContaining({ accept_terms: false }) }]);
  });
});

describe("P1 D6: the Google code screen names the inbox", () => {
  it("back from Google with the code step: the masked Google address is shown", async () => {
    const step = { step: "verify", flow_id: "f1", methods: ["email_code"], reasons: ["email_code_signin"], expires_in: 600, email_hint: "r\u2022\u2022\u2022@gmail.com" };
    await mountFlow("?code=abc&state=0123456789abcdef0123", { secondStep: step });
    expect(q("auth-code-screen")).not.toBeNull();
    expect(text()).toContain("We sent a 6-digit code to the email of the Google account you chose (r\u2022\u2022\u2022@gmail.com).");
  });
});

describe("P1 D9, D10: cold start", () => {
  const html502 = () => new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  async function mountSignIn(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal("fetch", fetchMock);
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(CommonSignIn)));
    await flush();
  }
  const optionsCalls = (m: ReturnType<typeof vi.fn>) => m.mock.calls.filter((c) => String(c[0]).endsWith("/auth/options")).length;

  it("sign-in page: a 502 page while the API wakes says it is waking, tries again, then shows the sign-in", async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith("/auth/options")) return ++n <= 2 ? html502() : json(200, OPEN);
      return json(401, { error: "no_session" });
    });
    await mountSignIn(fetchMock);
    expect(q("signin-waking")!.textContent).toBe("MedBridge is waking up. This can take up to a minute.");
    expect(q("signin-unavailable")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await act(async () => void (await vi.advanceTimersByTimeAsync(4_000)));
    await flush();
    expect(optionsCalls(fetchMock)).toBe(3);
    expect(q("auth-signin")).not.toBeNull();
    expect(q("signin-unavailable")).toBeNull();
  });

  it("sign-in page: still no answer after about a minute gives Try again (never 'not available'), which works", async () => {
    vi.useFakeTimers();
    let up = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith("/auth/options")) return up ? json(200, OPEN) : html502();
      return json(401, { error: "no_session" });
    });
    await mountSignIn(fetchMock);
    for (const ms of [2_000, 4_000, 8_000, 16_000, 30_000]) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await flush();
    expect(optionsCalls(fetchMock)).toBe(6);
    expect(q("signin-unavailable")).toBeNull();
    expect(q("signin-wake-failed")!.textContent).toContain("MedBridge did not answer yet. Please press Try again.");
    up = true;
    await click("signin-wake-retry");
    expect(q("auth-signin")).not.toBeNull();
  });

  it("Work with Us: a 502 page while the API wakes no longer says applications are closed; the start button comes", async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetcher = vi.fn(async () => (++n <= 1 ? html502() : json(200, { ...OPEN, applications: { doctor: false, clinic: false } })));
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(ApplyForm, { kind: "doctor", lang: "en", fetcher: fetcher as unknown as typeof fetch })));
    await flush();
    expect(q("apply-closed")).toBeNull();
    expect(q("apply-waking")!.textContent).toBe("MedBridge is waking up. This can take up to a minute.");
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await flush();
    expect(q("apply-google")).not.toBeNull();
    expect(q("apply-start-link")!.getAttribute("href")).toBe("/signin.html?join=doctor");
    expect(q("apply-closed")).toBeNull();
  });

  it("Partner with Us: no answer at all gives Try again instead of 'closed'", async () => {
    vi.useFakeTimers();
    let up = false;
    const fetcher = vi.fn(async () => {
      if (!up) throw new TypeError("Failed to fetch");
      return json(200, { ...OPEN, applications: { doctor: false, clinic: false } });
    });
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(ApplyForm, { kind: "clinic", lang: "en", fetcher: fetcher as unknown as typeof fetch })));
    for (const ms of [2_000, 4_000, 8_000, 16_000, 30_000]) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await flush();
    expect(q("apply-closed")).toBeNull();
    expect(q("apply-wake-failed")).not.toBeNull();
    up = true;
    await click("apply-wake-retry");
    expect(q("apply-start-link")!.getAttribute("href")).toBe("/signin.html?join=clinic");
  });
});
