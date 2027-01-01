// @vitest-environment jsdom
// P2 (owner-approved assessment 2026-12-28, sections 2, 4, 5, 9, 12; decisions 4, 6, 7): the home page (one Sign in
// in the header, one Get started, three journeys, the status line read from the server), the unified sign-in (Get
// started opens the role chooser; no application box on the sign-in screen), the dedicated doctor and clinic first
// step (Google or email side by side, nothing else), the patient sign-up step bar, the countdown on Send a new code,
// the pilot words in the applicant workspace (a code from your email, no authenticator app) and the waking line on the
// workspace pages. EN, TE and HI. Synthetic @example.test data only; nothing reaches a real service.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "./landing/Landing";
import { LANDING_TEXT } from "./landing/landingText";
import { readOptions, statusOf } from "./landing/status";
import { AuthFlow } from "./auth/AuthScreens";
import { mmss } from "./auth/countdown";
import { AUTH_TEXT } from "./auth/authText";
import { httpAccounts, setTurnstileToken, type SignInOptions } from "./auth/accountsApi";
import { startFrom } from "./auth/join";
import { Onboarding } from "./onboarding/Onboarding";
import { ONB_TEXT } from "./onboarding/onbText";
import type { Mine } from "./onboarding/api";
import { stepsFor } from "./onboarding/steps";
import { APPLY_TEXT } from "./landing/applyText";
import { ApiError } from "./types";
import WorkspaceApp from "./WorkspaceApp";
import { SaasStringsProvider } from "./strings";
import { withWake } from "./wake";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "1x00000000000000000000AA");
  let n = 0;
  (window as { turnstile?: unknown }).turnstile = { render: (_e: HTMLElement, o: { callback(t: string): void }) => (o.callback(`fresh-${++n}`), `w${n}`), reset: () => {}, remove: () => {} };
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
  for (let i = 0; i < 10; i++) await act(async () => await Promise.resolve());
};
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = () => el!.textContent ?? "";
const h1 = () => el!.querySelector("h1")!.textContent;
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
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const html502 = () => new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
const A = (k: keyof typeof AUTH_TEXT, i = 0) => AUTH_TEXT[k][i];
const L = (k: keyof typeof LANDING_TEXT, i = 0) => LANDING_TEXT[k][i];
const DASH = /[\u2013\u2014]/;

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
};

describe("P2 home page status line (decision 6)", () => {
  it("reads open, public, by invitation and closed from the server's public options", () => {
    expect(statusOf(OPEN as never)).toEqual({ state: "open", until: "2027-01-26 (IST)" });
    expect(statusOf({ registration: "public" })).toEqual({ state: "public" });
    expect(statusOf({ registration: "invite" })).toEqual({ state: "invite" });
    expect(statusOf({ registration: "off", invite_pilot: true })).toEqual({ state: "invite" });
    expect(statusOf({ registration: "off", patient_signup_window: true })).toEqual({ state: "invite" });
    expect(statusOf({ registration: "off" })).toEqual({ state: "closed" });
    expect(statusOf(null)).toEqual({ state: "closed" });
  });
  it("one read: a gateway page or a host page is 'still waking' (thrown), a 404 is a real 'no options' answer", async () => {
    await expect(readOptions(async () => html502())).rejects.toBeInstanceOf(ApiError);
    await expect(readOptions(async () => new Response("<html>host</html>", { status: 200 }))).rejects.toBeInstanceOf(ApiError);
    expect(await readOptions(async () => json(404, { error: "not_found" }))).toBeNull();
    expect(await readOptions(async () => json(200, OPEN))).toMatchObject({ open_pilot: true });
  });

  const landing = async (fetchMock: ReturnType<typeof vi.fn>, root = true) => {
    vi.stubGlobal("fetch", fetchMock);
    await mount(createElement(Landing, { root }));
  };
  it("open pilot: 'Pilot open ... until 2027-01-26 (IST).' for screen readers only (WS2), and no 'invitation' anywhere", async () => {
    await landing(vi.fn(async () => json(200, OPEN)));
    expect(q("landing-status")!.dataset.state).toBe("open");
    expect(q("landing-status")!.textContent).toBe("Pilot open: anyone can create a test account until 2027-01-26 (IST).");
    expect(q("landing-status")!.getAttribute("role")).toBe("status");
    // WS2 (owner UAT 2026-12-31, D3): no status pill or made-up-data line under Get started while accounts are open; the one
    // small pilot notice at the top of the page says it (homeOptions.ts), until 26 January 2027
    expect(q("landing-status")!.className).toContain("sr-only");
    expect(q("landing-pilot-note")).toBeNull();
    expect(q("landing-journey-doctor-cta")!.getAttribute("href")).toBe("/signin.html?join=doctor");
    expect(q("landing-journey-clinic-cta")!.getAttribute("href")).toBe("/signin.html?join=clinic");
    expect(q("landing-journey-patient-cta")!.getAttribute("href")).toBe("/signin.html?start=patient");
    expect(text()).not.toMatch(/invitation/i);
    expect(text()).not.toMatch(DASH);
  });
  it("by invitation, closed, and a server without options each say so; the buttons stay", async () => {
    for (const [o, state, words] of [[{ ...OPEN, open_pilot: false, registration: "invite" }, "invite", L("statusInvite")], [{ ...OPEN, open_pilot: false, invite_pilot: false }, "closed", L("statusClosed")]] as const) {
      await landing(vi.fn(async () => json(200, o)));
      expect(q("landing-status")!.dataset.state).toBe(state);
      expect(q("landing-status")!.textContent).toBe(words);
      expect(q("landing-pilot-note")).toBeNull();
      expect(q("landing-hero-start")).not.toBeNull();
      act(() => root?.unmount());
      el?.remove();
    }
    await landing(vi.fn(async () => json(404, { error: "not_found" })));
    expect(q("landing-status")!.dataset.state).toBe("closed");
  });
  it("while the API wakes: 'Checking...' at once, then after the wake tries 'could not check', Get started still there", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => html502());
    await landing(f);
    expect(q("landing-status")!.dataset.state).toBe("checking");
    expect(q("landing-status")!.textContent).toBe(L("statusChecking"));
    for (const ms of [2_000, 4_000, 8_000, 16_000, 30_000]) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await flush();
    expect(f).toHaveBeenCalledTimes(6);
    expect(q("landing-status")!.dataset.state).toBe("unknown");
    expect(q("landing-status")!.textContent).toBe(L("statusUnknown"));
    expect(q("landing-hero-start")!.getAttribute("href")).toBe("/signin.html?start");
  });
  it("waking then answering: the open line appears after the second try", async () => {
    vi.useFakeTimers();
    let n = 0;
    await landing(vi.fn(async () => (++n === 1 ? html502() : json(200, OPEN))));
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await flush();
    expect(q("landing-status")!.dataset.state).toBe("open");
  });
  it("Telugu and Hindi status words; one Sign in in every language", async () => {
    for (const [lang, i] of [["te", 1], ["hi", 2]] as const) {
      localStorage.setItem("mb.lang", lang);
      await landing(vi.fn(async () => json(200, OPEN)));
      // WS2 (owner 17:33 CST): the language is a listbox button now (data-value), not a <select>
      if (q("landing-lang") && q("landing-lang")!.dataset.value !== lang) {
        await act(async () => q("landing-lang")!.click());
        await act(async () => q(`landing-lang-option-${lang}`)!.click());
      }
      expect(q("landing-status")!.textContent).toBe(LANDING_TEXT.statusOpen[i].replace("{date}", "2027-01-26 (IST)"));
      expect(q("landing-hero-start")!.textContent).toBe(LANDING_TEXT.getStarted[i]);
      const signIns = [...el!.querySelectorAll("a, button")].filter((x) => x.textContent?.trim() === LANDING_TEXT.signIn[i]);
      expect(signIns.length).toBe(1);
      act(() => root?.unmount());
      el?.remove();
      localStorage.clear();
    }
  });
  it("a server without doctor and clinic onboarding: those journeys open Work with Us / Partner with Us instead", async () => {
    await landing(vi.fn(async () => json(200, { ...OPEN, professional_onboarding: false })));
    expect(q("landing-journey-doctor-cta")!.getAttribute("href")).toBe("#work-with-us");
    expect(q("landing-journey-clinic-cta")!.getAttribute("href")).toBe("#partner-with-us");
    expect(q("landing-journey-patient-cta")!.getAttribute("href")).toBe("/signin.html?start=patient");
  });
  it("the review build: no sign-up, so no Get started, no journeys and no status call; its invitation line stays", async () => {
    const f = vi.fn(async () => json(200, OPEN));
    vi.stubGlobal("fetch", f);
    await mount(createElement(Landing, { review: true }));
    expect(f).not.toHaveBeenCalled();
    expect(q("landing-hero-start")).toBeNull();
    expect(q("landing-journeys")).toBeNull();
    expect(q("landing-hero-signin")!.getAttribute("href")).toBe("/");
    expect(q("landing-invite-only")).not.toBeNull();
  });
  it("no 'set up an authenticator' or 'by invitation' claims in the home page words; no dashes in the new words", () => {
    expect(L("trustMfa")).not.toMatch(/authenticator/i);
    expect(L("heroLine")).not.toMatch(/invitation/i);
    for (const k of ["getStarted", "doctorCta", "clinicCta", "statusChecking", "statusOpen", "statusPublic", "statusInvite", "statusClosed", "statusUnknown", "pilotNotice", "patientsCta"] as const)
      for (const w of LANDING_TEXT[k]) expect(w.trim().length > 0 && !DASH.test(w), `${k}: ${w}`).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------- the sign-in page
function api() {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const request = async (_m: string, path: string, body?: unknown) => {
    const b = (body ?? {}) as Record<string, unknown>;
    calls.push({ path, body: b });
    if (path === "/auth/register/start") return { flow_id: "r1", expires_in: 600, message: "" };
    if (path === "/auth/register/resend") return { ok: true, expires_in: 600, resend_after: 37 };
    if (path === "/auth/google/start") return { auth_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" };
    if (path === "/auth/password/login") return { step: "verify", flow_id: "f1", methods: ["email_code"], reasons: ["email_code_signin"], expires_in: 600 };
    if (path === "/auth/login/email-code") return { ok: true, expires_in: 600, resend_after: 60 };
    return {};
  };
  return { calls, api: httpAccounts({ request } as never) };
}
async function flow(search: string, options: SignInOptions = OPEN, lang: "en" | "te" | "hi" = "en") {
  const s = api();
  const navigate = vi.fn();
  await mount(createElement(AuthFlow, { api: s.api, session: { adopt: () => {}, mfaEnrol: async () => ({ secret: "" }), mfaVerify: async () => {} }, options, lang, onLang: () => {}, onSignedIn: () => {}, search, navigate, replaceUrl: () => {} }));
  return { ...s, navigate };
}

describe("P2 unified sign-in and Get started (section 9, mockups 02 and 03)", () => {
  it("startFrom reads only fixed values", () => {
    expect(startFrom("")).toBeUndefined();
    expect(startFrom("?start")).toBe("chooser");
    expect(startFrom("?start=")).toBe("chooser");
    expect(startFrom("?start=patient")).toBe("patient");
    expect(startFrom("?start=doctor")).toBe("doctor");
    expect(startFrom("?start=clinic")).toBe("clinic");
    expect(startFrom("?start=platform_admin")).toBe("chooser");
  });
  it("the sign-in screen: heading 'Sign in', one primary button, no application box, the next-step line, Get started", async () => {
    await flow("");
    expect(h1()).toBe("Sign in");
    expect(q("auth-join")).toBeNull();
    expect(q("auth-turnstile")).toBeNull();
    expect(el!.querySelectorAll('button[type="submit"]').length).toBe(1);
    expect(q("auth-signin-next")!.textContent).toBe(A("signInNext"));
    expect(q("auth-create")!.textContent).toBe("Get started");
    await click("auth-create");
    expect(q("auth-start-screen")).not.toBeNull();
  });
  it("the chooser: three journeys, the patient one picked first, one Continue; Sign in and the family note", async () => {
    await flow("?start");
    expect(h1()).toBe(A("startTitle"));
    const radios = [...el!.querySelectorAll('[role="radio"]')].map((r) => [r.getAttribute("data-testid"), r.getAttribute("aria-checked")]);
    expect(radios).toEqual([["auth-start-patient", "true"], ["auth-start-doctor", "false"], ["auth-start-clinic", "false"]]);
    expect(q("auth-start-family")!.textContent).toBe(A("startFamilyNote"));
    expect(q("auth-start-signin")).not.toBeNull();
    await click("auth-start-continue");
    expect(h1()).toBe(A("patientCreateTitle"));
    expect(q("auth-create-steps")!.dataset.step).toBe("1");
    expect(q("auth-create-steps")!.dataset.of).toBe("3");
    expect(q("auth-create-steps")!.textContent).toBe(A("patientSteps3"));
    await click("auth-change-role");
    expect(q("auth-start-screen")).not.toBeNull();
  });
  for (const k of ["doctor", "clinic"] as const) {
    it(`the ${k} journey: its own first step (four steps listed, the check, Google, Apply with email instead) and nothing else`, async () => {
      const s = await flow("?start");
      await click(`auth-start-${k}`);
      expect(q(`auth-start-${k}`)!.getAttribute("aria-checked")).toBe("true");
      await click("auth-start-continue");
      expect(q("auth-apply-screen")).not.toBeNull();
      expect(q("auth-join")!.dataset.join).toBe(k);
      expect(h1()).toBe(A(k === "doctor" ? "joinDoctor" : "joinClinic"));
      expect(q("auth-apply-steps")!.querySelectorAll("li").length).toBe(4);
      expect(q("auth-turnstile")).not.toBeNull();
      expect(q("auth-join-lead")!.textContent).toBe(A("joinLeadAnyPilot"));
      expect(text()).not.toMatch(/authenticator/i);
      for (const gone of ["auth-password", "auth-email", "auth-forgot", "auth-submit", "auth-create", "auth-passkey"]) expect(q(gone), gone).toBeNull();
      const termsLabel = el!.querySelector(`label[for="${q("auth-join-terms")!.id}"]`)!.textContent;
      expect(termsLabel).toBe(A(k === "clinic" ? "joinTermsClinic" : "joinTerms"));
      // Google needs the agreement first, then goes with the intent and a fresh check
      await click("auth-google");
      expect(s.calls.filter((c) => c.path === "/auth/google/start")).toEqual([]);
      expect(text()).toContain(A("termsNeeded"));
      await click("auth-join-terms");
      await click("auth-google");
      expect(s.calls.find((c) => c.path === "/auth/google/start")!.body).toMatchObject({ accept_terms: true, intent: k, turnstile: expect.stringMatching(/^fresh-/) });
      expect(s.navigate).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    });
  }
  it("Apply with email instead: the email form keeps the intent and the agreement, has its own step bar and no second Google; Back returns", async () => {
    const s = await flow("?join=clinic");
    await click("auth-join-terms");
    await click("auth-join-email");
    expect(h1()).toBe(A("joinClinic"));
    expect(q("auth-create-steps")!.textContent).toBe(A("applyEmailSteps"));
    expect(q("auth-google")).toBeNull();
    expect((q("auth-terms") as HTMLInputElement).checked).toBe(true); // the agreement ticked on the step before
    expect(el!.querySelector(`label[for="${q("auth-terms")!.id}"]`)!.textContent).toBe(A("joinTermsClinic"));
    await type("auth-create-email", "clinic.p2@example.test");
    await type("auth-create-password", "long-password-1");
    await act(async () => void q("auth-create-submit")!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    expect(s.calls.find((c) => c.path === "/auth/register/start")!.body).toMatchObject({ email: "clinic.p2@example.test", intent: "clinic", accept_terms: true });
    await click("auth-change-address");
    await click("auth-back-apply");
    expect(q("auth-apply-screen")).not.toBeNull();
  });
  it("?start=patient opens the patient sign-up; ?start=doctor and the old ?join= links open the doctor step", async () => {
    await flow("?start=patient");
    expect(h1()).toBe(A("patientCreateTitle"));
    expect(text()).not.toContain(A("staffInvite")); // doctors and clinics apply here: no 'join by invitation' line
    act(() => root?.unmount());
    el?.remove();
    await flow("?start=doctor");
    expect(q("auth-join")!.dataset.join).toBe("doctor");
    act(() => root?.unmount());
    el?.remove();
    await flow("?join=doctor");
    expect(q("auth-join")!.dataset.join).toBe("doctor");
  });
  it("without doctor and clinic onboarding: Get started goes straight to the patient sign-up (no chooser with one choice)", async () => {
    const off = { ...OPEN, professional_onboarding: false };
    await flow("?start", off);
    expect(q("auth-start-screen")).toBeNull();
    expect(h1()).toBe(A("patientCreateTitle"));
    expect(q("auth-create-steps")!.dataset.of).toBe("3");
    expect(q("auth-change-role")).toBeNull();
    act(() => root?.unmount());
    el?.remove();
    await flow("", off);
    await click("auth-create");
    expect(q("auth-create-screen")).not.toBeNull();
    act(() => root?.unmount());
    el?.remove();
    await flow("?start=doctor", off);
    expect(q("auth-apply-screen")).toBeNull();
    expect(q("auth-signin")).not.toBeNull();
  });
  it("sign-up closed: the home page patient link (?start=patient) says invitation only and offers Sign in (no dead end), in EN, TE and HI", async () => {
    const closed: SignInOptions = { ...OPEN, open_pilot: false, invite_pilot: false, registration: "off", professional_onboarding: false };
    for (const [lang, i] of [["en", 0], ["te", 1], ["hi", 2]] as const) {
      await flow("?start=patient", closed, lang);
      expect(q("auth-create-screen")).not.toBeNull();
      expect(q("auth-invite-only")!.textContent).toBe(A("inviteOnly", i));
      expect(q("auth-create-submit")).toBeNull();
      expect(q("auth-turnstile")).toBeNull();
      expect(q("auth-to-signin")!.textContent).toBe(A("signIn", i));
      await click("auth-to-signin");
      expect(q("auth-signin")).not.toBeNull();
      expect(q("auth-create")).toBeNull(); // nothing on the sign-in screen offers a sign-up that is closed
      act(() => root?.unmount());
      el?.remove();
    }
  });
  it("Telugu and Hindi: the chooser, the doctor step and the sign-in words", async () => {
    for (const [lang, i] of [["te", 1], ["hi", 2]] as const) {
      await flow("?start", OPEN, lang);
      expect(h1()).toBe(AUTH_TEXT.startTitle[i]);
      expect(q("auth-start-doctor")!.textContent).toContain(AUTH_TEXT.startDoctor[i]);
      await click("auth-start-doctor");
      await click("auth-start-continue");
      expect(q("auth-join-email")!.textContent).toBe(AUTH_TEXT.joinEmailInstead[i]);
      expect(q("auth-join-lead")!.textContent).toBe(AUTH_TEXT.joinLeadAnyPilot[i]);
      await click("auth-apply-signin-link");
      expect(h1()).toBe(AUTH_TEXT.signInTitle[i]);
      expect(q("auth-signin-next")!.textContent).toBe(AUTH_TEXT.signInNext[i]);
      act(() => root?.unmount());
      el?.remove();
    }
  });
  it("every new sign-in word is in English, Telugu and Hindi, with no em or en dashes", () => {
    const keys = ["signInTitle", "getStarted", "signInNext", "startTitle", "startLead", "startPatient", "startPatientSub", "startDoctor", "startDoctorSub", "startClinic", "startClinicSub", "startFamilyNote", "changeRole", "back", "patientCreateTitle", "patientSteps3", "patientSteps2", "applyEmailSteps", "applyStepAccount", "applyStepConfirm", "applyStepDoctor", "applyStepClinic", "applyStepSendDoctor", "applyStepSendClinic", "joinLeadAny", "joinLeadAnyPilot", "joinTermsClinic", "joinEmailInstead", "or", "appliedAlready", "signInStatus", "resendIn", "codeLimit"] as const;
    for (const k of keys) {
      expect(AUTH_TEXT[k].length, k).toBe(3);
      for (const w of AUTH_TEXT[k]) expect(w.trim().length > 0 && !DASH.test(w), `${k}: ${w}`).toBe(true);
    }
    for (const k of ["startLead", "startDoctor", "startClinic", "appliedAlready", "signInStatus"] as const) for (const w of APPLY_TEXT[k]) expect(!DASH.test(w) && w.trim().length > 0, k).toBe(true);
    for (const k of ["noAccessYetPilot", "invitationPilot", "pvNotePilot"] as const) for (const w of ONB_TEXT[k]) expect(!DASH.test(w) && !/authenticator|ఆథెంటికేటర్|ऑथेंटिकेटर/.test(w), k).toBe(true);
  });
});

describe("P2 code screens: the countdown on Send a new code (section 9, mockup 07)", () => {
  it("mm:ss", () => {
    expect([60, 59, 42, 9, 0, -3, 61, 0.2].map(mmss)).toEqual(["1:00", "0:59", "0:42", "0:09", "0:00", "0:00", "1:01", "0:01"]);
  });
  it("sign-in code screen: 60 s after the first code, ticking each second, then Send a new code; tips under it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const s = await flow("");
    await type("auth-email", "pat.p2@example.test");
    await type("auth-password", "synthetic-pass-123");
    await click("auth-submit");
    const link = () => q("auth-code-resend") as HTMLButtonElement;
    expect(link().textContent).toBe("Send a new code in 1:00");
    expect(link().disabled).toBe(true);
    await act(async () => void vi.advanceTimersByTime(1_000));
    expect(link().textContent).toBe("Send a new code in 0:59");
    await act(async () => void vi.advanceTimersByTime(59_000));
    expect(link().textContent).toBe("Send a new code");
    expect(link().disabled).toBe(false);
    expect(q("auth-code-tips")!.textContent).toBe(`${A("codeLife")} ${A("newestOnly")} ${A("spamTip")}`);
    await click("auth-code-resend");
    expect(s.calls.filter((c) => c.path === "/auth/login/email-code").length).toBe(2);
    expect(link().textContent).toBe("Send a new code in 1:00");
  });
  it("email sign-up code screen: 60 s after Create account; after a resend the server's own wait (37 s)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const s = await flow("?start=patient");
    await click("auth-terms");
    await type("auth-create-email", "asha.p2@example.test");
    await type("auth-create-password", "long-password-1");
    await act(async () => void q("auth-create-submit")!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    const link = () => q("auth-resend") as HTMLButtonElement;
    expect(link().textContent).toBe("Send a new code in 1:00");
    expect(link().disabled).toBe(true);
    expect(q("auth-code-life")!.textContent).toBe(`${A("codeLife")} ${A("newestOnly")} ${A("codeLimit")}`);
    await act(async () => void vi.advanceTimersByTime(60_000));
    await click("auth-resend");
    expect(s.calls.filter((c) => c.path === "/auth/register/resend").length).toBe(1);
    expect(link().textContent).toBe("Send a new code in 0:37");
    // Change address leaves the countdown behind (a new start sends a new first code)
    await click("auth-change-address");
    expect(q("auth-create-screen")).not.toBeNull();
  });
  it("Telugu and Hindi countdown words", async () => {
    expect(AUTH_TEXT.resendIn[1].replace("{time}", mmss(42))).toBe("0:42లో కొత్త కోడ్ పంపండి");
    expect(AUTH_TEXT.resendIn[2].replace("{time}", mmss(42))).toBe("0:42 में नया कोड भेजें");
  });
});

// ------------------------------------------------------------------------------------- the applicant workspace
function fakeOnboarding(emailCode?: boolean, state: Partial<Mine> = {}) {
  const mine: Mine = { email: "dr.p2@example.test", mfa_enrolled: false, drafts: {}, applications: [], ...state };
  return { mine: vi.fn(async () => mine), save: vi.fn(async () => {}), submit: vi.fn(async () => {}), ...(emailCode === undefined ? {} : { emailCode: vi.fn(async () => emailCode) }) };
}

describe("P2 applicant workspace words during the pilot (decision 7)", () => {
  it("email code sign-in on: 'a code from your email', no authenticator app anywhere, no authenticator step in the timeline", async () => {
    const approved = { applications: [{ id: "a1", kind: "doctor" as const, status: "approved" as const, submitted_at: new Date(Date.UTC(2026, 11, 28, 20, 0)).toISOString(), decided_at: new Date(Date.UTC(2026, 11, 28, 21, 0)).toISOString(), role: "doctor", doctor_status: "verified", membership: false, invitation_waiting: true }] };
    await mount(createElement(Onboarding, { api: fakeOnboarding(true, approved), lang: "en" }));
    expect(text()).toContain(ONB_TEXT.noAccessYetPilot[0]);
    expect(q("onb-invitation")!.textContent).toBe(ONB_TEXT.invitationPilot[0]);
    expect(text()).not.toMatch(/authenticator/i);
    expect(q("onb-step-mfa")).toBeNull();
  });
  it("email code sign-in off (after the pilot), or a server that does not say: the authenticator words stay", async () => {
    for (const ec of [false, undefined]) {
      await mount(createElement(Onboarding, { api: fakeOnboarding(ec), lang: "en" }));
      expect(text()).toContain(ONB_TEXT.noAccessYet[0]);
      expect(q("onb-step-mfa")).not.toBeNull();
      act(() => root?.unmount());
      el?.remove();
    }
  });
  it("the timeline without the authenticator step only when asked; Telugu and Hindi pilot words", async () => {
    expect(stepsFor("doctor", undefined, false, false, "en", true).map((s) => s.id)).toEqual(["draft", "sent", "review", "checks"]);
    expect(stepsFor("clinic", undefined, false, false, "en").map((s) => s.id)).toEqual(["draft", "sent", "review", "mfa"]);
    await mount(createElement(Onboarding, { api: fakeOnboarding(true), lang: "hi" }));
    expect(text()).toContain(ONB_TEXT.noAccessYetPilot[2]);
    expect(text()).not.toContain("ऑथेंटिकेटर");
  });
});

// ---------------------------------------------------------------------------- workspace pages while the API wakes
describe("P2 workspace pages while the API wakes (section 12)", () => {
  const ws = async (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.stubGlobal("fetch", fetchMock);
    await mount(createElement(SaasStringsProvider, { children: createElement(WorkspaceApp, { ws: "patient" }) }));
  };
  const optionsCalls = (m: ReturnType<typeof vi.fn>) => m.mock.calls.filter((c) => String(c[0]).endsWith("/auth/options")).length;
  it("a 502 page: the waking line, more tries, then the sign-in (never the old dev sign-in)", async () => {
    vi.useFakeTimers();
    let n = 0;
    const f = vi.fn(async (url: string) => (String(url).endsWith("/auth/options") ? (++n <= 2 ? html502() : json(200, OPEN)) : json(401, { error: "no_session", message: "x" })));
    await ws(f);
    expect(q("ws-waking")!.textContent).toBe("MedBridge is waking up. This can take up to a minute.");
    expect(q("signin")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    await act(async () => void (await vi.advanceTimersByTimeAsync(4_000)));
    await flush();
    expect(optionsCalls(f)).toBe(3);
    expect(q("auth-signin")).not.toBeNull();
    expect(q("ws-waking")).toBeNull();
  });
  it("withWake: a waking failure on a device that says it is offline is thrown at once (no pause, no waking call)", async () => {
    const on = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const sleep = vi.fn(async () => {});
      const onWaking = vi.fn();
      let n = 0;
      await expect(withWake(async () => { n++; throw new TypeError("Failed to fetch"); }, { sleep, onWaking })).rejects.toBeInstanceOf(TypeError);
      expect([n, sleep.mock.calls.length, onWaking.mock.calls.length]).toEqual([1, 0, 0]);
    } finally {
      on.mockRestore();
    }
    let m = 0; // online: the same failure is tried again (P1 rule unchanged)
    await expect(withWake(async () => { if (++m < 3) throw new TypeError("Failed to fetch"); return "ok"; }, { sleep: async () => {} })).resolves.toBe("ok");
    expect(m).toBe(3);
  });
  it("a device that is offline: one try, no waking line and no Try again; the page's own sign-in at once (M9 WP-O, CI #308)", async () => {
    vi.useFakeTimers();
    const on = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const f = vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      });
      await ws(f);
      expect(optionsCalls(f)).toBe(1);
      expect(q("ws-waking")).toBeNull();
      expect(q("ws-wake-failed")).toBeNull();
      expect(q("session-check")).toBeNull();
      expect(q("signin")).not.toBeNull(); // the workspace page's own sign-in, which the offline gate pauses
      for (const ms of [2_000, 4_000, 8_000]) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
      expect(optionsCalls(f)).toBe(1);
    } finally {
      on.mockRestore();
    }
  });
  it("still no answer after about a minute: Try again, which works", async () => {
    vi.useFakeTimers();
    let up = false;
    const f = vi.fn(async (url: string) => (String(url).endsWith("/auth/options") ? (up ? json(200, OPEN) : html502()) : json(401, { error: "no_session", message: "x" })));
    await ws(f);
    for (const ms of [2_000, 4_000, 8_000, 16_000, 30_000]) await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await flush();
    expect(q("ws-wake-failed")!.textContent).toContain("MedBridge did not answer yet. Please press Try again.");
    expect(q("signin")).toBeNull();
    up = true;
    await click("ws-wake-retry");
    await flush();
    expect(q("auth-signin")).not.toBeNull();
  });
});
