// @vitest-environment jsdom
// M10 final, access track: "Set your password" from the one-time setup link (first platform admin, staff
// reset), the platform admin's account invitations (staff only while patient onboarding is off), and the
// doctor's "Reconnect Google Calendar" prompt. The server is faked; backend/tests_saas/test_m10_access.py
// covers the API.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { authErrorText } from "./authErrors";
import { AUTH_TEXT } from "./authText";
import { SETUP_TEXT, SetupAccount, setupProblem, setupTokenFrom, sx } from "./SetupAccount";
import { AccountInvites, INVITE_TEXT, inviteError, ix, validInviteEmail } from "../admin/AccountInvites";
import { CalendarReconnectNotice, AccountExtrasDialog } from "./AccountExtras";
import { IntegrationsCtx, type IntegrationsClient } from "./extrasLogic";
import { INTEG_TEXT } from "./integText";
import { WorkspaceSignIn } from "../WorkspaceApp";
import { SaasStringsProvider } from "../strings";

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
  vi.unstubAllGlobals();
});
const render = async (node: React.ReactElement) => {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  return el;
};
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const type = async (id: string, v: string) => {
  const i = q(id) as HTMLInputElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(i, v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = async (id: string) => act(async () => q(id)!.click());
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("words in English, Telugu and Hindi", () => {
  for (const [name, table] of Object.entries({ SETUP_TEXT, INVITE_TEXT })) {
    it(`${name}: every key has three filled, different-script versions, no dashes`, () => {
      for (const [k, row] of Object.entries(table)) {
        expect(row.length, k).toBe(3);
        for (const s of row) expect(s.trim().length, k).toBeGreaterThan(0);
        expect(/[\u0C00-\u0C7F]/.test(row[1]), `${k} te`).toBe(true);
        expect(/[\u0900-\u097F]/.test(row[2]), `${k} hi`).toBe(true);
        for (const s of row) expect(/[\u2013\u2014]/.test(s), k).toBe(false);
        expect(/RSPRS|Powered by|HIPAA|DPDP|ABDM/.test(row.join(" ")), k).toBe(false);
      }
    });
  }
  it("the calendar reconnect words are in all three languages", () => {
    for (const k of ["calReconnectNeeded", "calReconnect"] as const) {
      expect(INTEG_TEXT[k].every((s) => s.length > 0)).toBe(true);
      expect(/[\u2013\u2014]/.test(INTEG_TEXT[k].join(" "))).toBe(false);
    }
    expect(INTEG_TEXT.calReconnect[0]).toBe("Reconnect Google Calendar");
  });
  it("placeholders are filled", () => {
    expect(ix("en", "sent", { email: "a@b.in", days: 7 })).toBe("Invitation sent to a@b.in. The link works for 7 days.");
    expect(ix("hi", "sent", { email: "a@b.in", days: 7 })).toContain("a@b.in");
    expect(sx("te", "title")).toBe(SETUP_TEXT.title[1]);
  });
});

describe("one-time setup link", () => {
  it("reads only #/setup?t= and #/staff/reset?t= with a plausible token", () => {
    const t = "A".repeat(43);
    expect(setupTokenFrom(`#/setup?t=${t}`)).toBe(t);
    expect(setupTokenFrom(`#/staff/reset?t=${t}`)).toBe(t);
    for (const h of ["", "#platform", `#/setup?t=short`, `#/setup?t=${t}&x=1`, `#/other?t=${t}`, `#/setup?t=${t}<script>`]) expect(setupTokenFrom(h), h).toBeNull();
  });
  it("checks length and the second copy before calling the server", () => {
    expect(setupProblem("short", "short")).toBe("short");
    expect(setupProblem("Tamarind river 2027 lamp", "Tamarind river 2027 lam")).toBe("mismatch");
    expect(setupProblem("Tamarind river 2027 lamp", "Tamarind river 2027 lamp")).toBeNull();
  });
  it("sets the password once and then sends the person to sign in", async () => {
    const calls: [string, string, unknown][] = [];
    const api = { request: async <T,>(m: string, p: string, b?: unknown) => (calls.push([m, p, b]), { ok: true } as T) };
    const done = vi.fn();
    await render(createElement(SetupAccount, { api, token: "tok-" + "x".repeat(30), lang: "en", onDone: done }));
    await type("setup-password", "Tamarind river 2027 lamp");
    await type("setup-password2", "Tamarind river 2027");
    await press("setup-save");
    expect(q("setup-error")!.textContent).toBe(SETUP_TEXT.mismatch[0]);
    expect(calls).toEqual([]);
    await type("setup-password2", "Tamarind river 2027 lamp");
    await press("setup-save");
    await flush();
    expect(calls).toEqual([["POST", "/auth/staff-reset/complete", { token: "tok-" + "x".repeat(30), new_password: "Tamarind river 2027 lamp" }]]);
    expect(q("setup-done")).not.toBeNull();
    await press("setup-to-signin");
    expect(done).toHaveBeenCalledOnce();
  });
  it("a used link says so in the person's language", async () => {
    const api = { request: async () => Promise.reject(new ApiError(400, "link_invalid", "This link was already used or has expired.")) };
    await render(createElement(SetupAccount, { api, token: "tok-" + "y".repeat(30), lang: "hi", onDone: () => {} }));
    await type("setup-password", "Tamarind river 2027 lamp");
    await type("setup-password2", "Tamarind river 2027 lamp");
    await press("setup-save");
    await flush();
    expect(q("setup-error")!.textContent).toBe(SETUP_TEXT.used[2]);
  });
});

describe("M14 Apply with Google refusal", () => {
  it("an applicant refused by the server gets applicant words, not the invitation line, in every language", () => {
    const e = new ApiError(403, "applications_closed", "Online applications are not open for this account right now.");
    expect(authErrorText("en", e)).toBe("Online applications are not open for this account right now.");
    expect(authErrorText("te", e)).toBe(AUTH_TEXT.applicationsClosed[1]);
    expect(authErrorText("hi", e)).toBe(AUTH_TEXT.applicationsClosed[2]);
    for (const w of AUTH_TEXT.applicationsClosed) expect(/invit|list|allow/i.test(w) || /[\u2013\u2014]/.test(w)).toBe(false);
    expect(authErrorText("en", new ApiError(403, "registration_closed", "x"))).toBe(AUTH_TEXT.inviteOnly[0]);
  });
});

describe("account invitations (platform admin)", () => {
  it("validates the address and maps refusals", () => {
    expect(validInviteEmail("doctor@clinic.in")).toBe(true);
    expect(validInviteEmail("doctor@clinic")).toBe(false);
    expect(inviteError("en", new ApiError(403, "patient_onboarding_closed", "x"))).toBe(INVITE_TEXT.closed[0]);
    expect(inviteError("te", new ApiError(503, "email_busy", "x"))).toBe(INVITE_TEXT.busy[1]);
    expect(inviteError("en", new Error("boom"))).toBe(INVITE_TEXT.failed[0]);
  });
  it("while patient onboarding is off only staff can be invited, and the kind sent is staff", async () => {
    const sent: unknown[] = [];
    const api = { available: async () => ({ invites: true, patients: false }), send: async (t: string, e: string, k: string) => (sent.push([t, e, k]), { expires_in_days: 7 }) };
    await render(createElement(AccountInvites, { api, t: "plat", lang: "en", patients: false }));
    expect(q("account-invite-kind-patient")).toBeNull();
    expect(q("account-invite-staff-only")!.textContent).toBe(INVITE_TEXT.patientClosed[0]);
    await type("account-invite-email", "not-an-email");
    await press("account-invite-send");
    expect(q("account-invite-error")!.textContent).toBe(INVITE_TEXT.badEmail[0]);
    await type("account-invite-email", "doctor.one@clinic.in");
    await press("account-invite-send");
    await flush();
    expect(sent).toEqual([["plat", "doctor.one@clinic.in", "staff"]]);
    expect(q("account-invite-sent")!.textContent).toBe("Invitation sent to doctor.one@clinic.in. The link works for 7 days.");
  });
  it("with patient onboarding on the person picks the kind", async () => {
    const sent: unknown[] = [];
    const api = { available: async () => ({ invites: true, patients: true }), send: async (_t: string, _e: string, k: string) => (sent.push(k), { expires_in_days: 7 }) };
    await render(createElement(AccountInvites, { api, t: "plat", lang: "te", patients: true }));
    await press("account-invite-kind-patient");
    await type("account-invite-email", "patient.one@example.in");
    await press("account-invite-send");
    await flush();
    expect(sent).toEqual(["patient"]);
  });
  it("buttons and fields keep 44 px tap targets", async () => {
    const api = { available: async () => ({ invites: true, patients: true }), send: async () => ({ expires_in_days: 7 }) };
    await render(createElement(AccountInvites, { api, t: "plat", lang: "en", patients: true }));
    for (const id of ["account-invite-email", "account-invite-send"]) expect(q(id)!.className).toContain("min-h-11");
  });
});

describe("Reconnect Google Calendar", () => {
  const client = (cal: Record<string, unknown> | null, posts: string[] = []): IntegrationsClient =>
    ({
      request: async <T,>(m: string, p: string) => {
        if (p === "/auth/options") return { google_calendar: true, passkeys: { enabled: false }, video_fallback: "none" } as T;
        if (p === "/integrations/google-calendar" && m === "GET") return cal as T;
        posts.push(p);
        return { auth_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" } as T;
      },
    }) as unknown as IntegrationsClient;
  it("the Today screen shows the prompt only when the server says needs_reconnect", async () => {
    await render(createElement(IntegrationsCtx.Provider, { value: client({ connected: true, scopes: [], calendar_ready: true, needs_reconnect: false }) }, createElement(CalendarReconnectNotice, { lang: "en" })));
    await flush();
    expect(q("dr-cal-reconnect")).toBeNull();
    act(() => root?.unmount());
    el?.remove();
    const posts: string[] = [];
    const go = vi.fn();
    await render(createElement(IntegrationsCtx.Provider, { value: client({ connected: true, scopes: [], calendar_ready: false, needs_reconnect: true }, posts) }, createElement(CalendarReconnectNotice, { lang: "en", navigate: go })));
    await flush();
    expect(q("dr-cal-reconnect")!.textContent).toContain(INTEG_TEXT.calReconnectNeeded[0]);
    expect(q("dr-cal-reconnect-go")!.textContent).toBe("Reconnect Google Calendar");
    await press("dr-cal-reconnect-go");
    await flush();
    expect(posts).toEqual(["/integrations/google-calendar/connect"]);
    expect(go).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1");
  });
  it("the settings dialog shows the reconnect button too", async () => {
    const c = client(null);
    await render(createElement(AccountExtrasDialog, { client: c, lang: "te", start: { passkeys: false, meet: false, room: null, calendar: { connected: true, scopes: [], calendar_ready: false, needs_reconnect: true } }, onClose: () => {} }));
    expect(q("ws-cal-reconnect-needed")!.textContent).toBe(INTEG_TEXT.calReconnectNeeded[1]);
    expect(q("ws-cal-reconnect")!.textContent).toBe(INTEG_TEXT.calReconnect[1]);
  });
});

describe("workspace page sign-in (production: password sign-in for existing accounts)", () => {
  const opts = { google: { enabled: false, client_id: null, mode: null }, registration: "off", password_sign_in: true, password_reset: false, patient_onboarding: false, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
  const fakeClient = (answer: () => Promise<unknown>) => ({ request: answer, adopt: () => {}, mfaEnrol: async () => ({ secret: "S" }), mfaVerify: async () => ({}), me: async () => ({}) });
  it("shows the password sign-in where the server offers it, the dev email code sign-in where not", async () => {
    await render(createElement(WorkspaceSignIn, { client: fakeClient(async () => opts) as never, ws: "admin", onDone: () => {} }));
    await flush();
    expect(q("auth-signin")).not.toBeNull();
    expect(q("signin")).toBeNull();
    act(() => root?.unmount());
    el?.remove();
    await render(createElement(SaasStringsProvider, null, createElement(WorkspaceSignIn, { client: fakeClient(async () => Promise.reject(new ApiError(401, "unauthenticated", "x"))) as never, ws: "admin", onDone: () => {} })));
    await flush();
    expect(q("signin")).not.toBeNull();
    expect(q("auth-signin")).toBeNull();
  });
  it("a setup link opens Set your password and leaves the address bar at once", async () => {
    window.history.replaceState(null, "", `/admin.html#/setup?t=${"Z".repeat(43)}`);
    await render(createElement(WorkspaceSignIn, { client: fakeClient(async () => opts) as never, ws: "admin", onDone: () => {} }));
    await flush();
    expect(window.location.hash).toBe("");
    expect(q("setup-account")).not.toBeNull();
  });
  it("an invitation link (admin.html#/create?t=) opens Create your account with its token and leaves the address bar at once (CI #212)", async () => {
    const token = "Inv1te_" + "Q".repeat(25);
    const sent: unknown[] = [];
    const answer = async (_method: string, path: string, body?: unknown) => {
      if (path.includes("/auth/options")) return { ...opts, registration: "invite" };
      if (path.includes("/auth/register/start")) return (sent.push(body), { flow_id: "f1", methods: ["email_code"] });
      return {};
    };
    window.history.replaceState(null, "", `/admin.html#/create?t=${token}`);
    await render(createElement(WorkspaceSignIn, { client: fakeClient(answer as never) as never, ws: "admin", onDone: () => {} }));
    await flush();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/admin.html");
    expect(q("auth-create-screen")).not.toBeNull();
    expect(q("auth-invite-only")).toBeNull();
    // the token from the link goes with the registration, and only there
    await type("auth-name", "Dr New (synthetic)");
    await type("auth-create-email", "dr.new@example.test");
    await type("auth-create-password", "long-password-1");
    await press("auth-terms");
    await press("auth-create-submit");
    await flush();
    expect(sent).toEqual([expect.objectContaining({ email: "dr.new@example.test", invite: token, accept_terms: true })]);
  });
});
