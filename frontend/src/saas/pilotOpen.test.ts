// @vitest-environment jsdom
// Open pilot (2026-12-27): the sign-in words for its refusals (EN/TE/HI, no dashes, no compliance claims), the end date
// as an absolute ISO date in India time, the platform admin's Pilot accounts list (how each account joined, its
// dates, status and notice, and the open sign-up limits), the optional Turnstile box and the build CSP switch.
// Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCsp, TURNSTILE_ORIGIN } from "../build/csp";
import { type ApplicationsApi, istStamp, PilotAccounts, type PilotRow } from "./admin/Applications";
import { httpAccounts, setTurnstileToken } from "./auth/accountsApi";
import { pilotEndDate } from "./auth/AuthScreens";
import { authErrorText } from "./auth/authErrors";
import { AUTH_TEXT } from "./auth/authText";
import { TurnstileBox } from "./auth/Turnstile";
import { StepUpDialog } from "./clinical/DoctorClinical";
import { ApiError } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  delete (window as { turnstile?: unknown }).turnstile;
  setTurnstileToken("");
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("open pilot sign-in words", () => {
  it("each refusal has its own words in the three languages; a full pilot is not 'too many tries'", () => {
    const codes = { open_pilot_full: "openPilotFull", open_pilot_today_full: "openPilotToday", open_pilot_closed: "openPilotClosed", turnstile_failed: "turnstileFailed" } as const;
    for (const [code, key] of Object.entries(codes)) {
      for (const [i, lang] of (["en", "te", "hi"] as const).entries()) {
        expect(authErrorText(lang, new ApiError(code.endsWith("full") ? 429 : 403, code, "x"))).toBe(AUTH_TEXT[key][i]);
      }
    }
    expect(authErrorText("en", new ApiError(429, "rate_limited", "x"))).toBe(AUTH_TEXT.tooMany[0]);
    expect(authErrorText("en", new ApiError(429, "something_else", "x"))).toBe(AUTH_TEXT.tooMany[0]);
    const all = JSON.stringify([AUTH_TEXT.openPilotFull, AUTH_TEXT.openPilotToday, AUTH_TEXT.openPilotClosed, AUTH_TEXT.turnstileFailed, AUTH_TEXT.openPilotNote, AUTH_TEXT.turnstileLabel]);
    expect(all).not.toMatch(/[\u2013\u2014]/);
    expect(all).not.toMatch(/HIPAA|DPDP|ABDM|complian/i);
    expect(AUTH_TEXT.openPilotNote[0]).toContain("made-up information only");
    for (const s of AUTH_TEXT.openPilotNote) expect(s).toContain("{date}");
  });

  it("the end date is an absolute ISO date in India time", () => {
    expect(pilotEndDate("2027-01-26T18:29:59+00:00")).toBe("2027-01-26 (IST)");
    expect(pilotEndDate("2027-01-26T18:30:00+00:00")).toBe("2027-01-27 (IST)");
    expect(pilotEndDate(null)).toBe("");
    expect(pilotEndDate("not a date")).toBe("");
    expect(istStamp("2026-12-27T14:10:00Z")).toBe("2026-12-27 19:40 IST");
  });

  it("the Turnstile token goes only with the steps that can create an account", async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    const api = httpAccounts({ request: async (_m: string, path: string, body?: unknown) => (sent.push({ path, body: body as Record<string, unknown> }), { flow_id: "f", expires_in: 600, auth_url: "https://accounts.google.com/x" }) } as never);
    await api.googleStart(true, "");
    setTurnstileToken("tok-1");
    await api.googleStart(true, "");
    await api.googleStart(false, "");
    await api.registerStart("a@example.test", "pw-0123456789", "A", "", true);
    // P1 (D2, 2026-12-28): a Cloudflare token is single use, so the step that sends it spends it; the register step
    // after it carries no token until the widget gives a new one (4a35085 sent the spent "tok-1" again here)
    expect(sent.map((s) => s.body.turnstile ?? null)).toEqual([null, "tok-1", null, null]);
    setTurnstileToken("tok-2");
    await api.registerStart("a@example.test", "pw-0123456789", "A", "", true);
    expect(sent.at(-1)!.body.turnstile).toBe("tok-2");
  });
});

describe("Turnstile box (optional)", () => {
  it("shows nothing without a site key or when the server does not ask", async () => {
    await mount(createElement(TurnstileBox, { needed: true, lang: "en", words: { label: "Check", checking: "Checking", failed: "Failed", tryAgain: "Try again" }, siteKey: "" }));
    expect(q("auth-turnstile")).toBeNull();
    act(() => root?.unmount());
    await mount(createElement(TurnstileBox, { needed: false, lang: "en", words: { label: "Check", checking: "Checking", failed: "Failed", tryAgain: "Try again" }, siteKey: "1x00000000000000000000AA" }));
    expect(q("auth-turnstile")).toBeNull();
    expect(document.querySelector("script[src*='challenges.cloudflare.com']")).toBeNull();
  });

  it("renders Cloudflare's widget and keeps its token for the next sign-up step", async () => {
    const render = vi.fn((_el: HTMLElement, o: { callback(t: string): void }) => (o.callback("tok-ok"), "w1"));
    (window as { turnstile?: unknown }).turnstile = { render, remove: vi.fn() };
    const sent: Record<string, unknown>[] = [];
    const api = httpAccounts({ request: async (_m: string, _p: string, body?: unknown) => (sent.push(body as Record<string, unknown>), { auth_url: "https://accounts.google.com/x" }) } as never);
    await mount(createElement(TurnstileBox, { needed: true, lang: "te", words: { label: "Check", checking: "Checking", failed: "Failed", tryAgain: "Try again" }, siteKey: "1x00000000000000000000AA" }));
    expect(q("auth-turnstile")).not.toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
    expect((render.mock.calls[0][1] as unknown as { sitekey: string; language: string }).sitekey).toBe("1x00000000000000000000AA");
    await api.googleStart(true, "");
    expect(sent[0].turnstile).toBe("tok-ok");
  });

  it("the CSP adds Cloudflare only when the build has a site key", () => {
    const off = buildCsp("/");
    expect(off).not.toContain(TURNSTILE_ORIGIN);
    expect(off).not.toContain("frame-src");
    const on = buildCsp("/", true);
    expect(on).toContain(`script-src 'self' 'wasm-unsafe-eval' ${TURNSTILE_ORIGIN}`);
    expect(on).toContain(`frame-src 'self' ${TURNSTILE_ORIGIN}`);
    expect(on).not.toContain("'unsafe-inline'");
  });
});

describe("Pilot accounts (platform admin)", () => {
  const rows: PilotRow[] = [
    { id: "a", email: "open.google@example.test", display_name: "Open Google", status: "active", kind: "patient", notice_current: true, revoked_at: null, joined: "open_google", created_at: "2026-12-27T08:00:00Z", last_sign_in: "2026-12-27T09:15:00Z" },
    { id: "b", email: "open.doc@example.test", display_name: "Dr Open", status: "active", kind: "applicant", notice_current: false, revoked_at: null, joined: "open_email", created_at: "2026-12-27T08:30:00Z", last_sign_in: null },
    { id: "c", email: "listed@example.test", display_name: "Listed", status: "suspended", kind: "patient", notice_current: true, revoked_at: "2026-12-27T10:00:00Z", joined: "allowlist_google", created_at: "2026-12-24T08:00:00Z", last_sign_in: "2026-12-25T08:00:00Z" },
  ];
  const summary = { on: true, flag: true, total: 2, max: 100, today: 2, daily_max: 20, ends_at: "2027-01-26T18:29:00Z", day_zone: "Asia/Kolkata" };

  it("shows how each account joined, its dates, status and notice, and the limits", async () => {
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => ({ items: rows, open_pilot: summary }) } as unknown as ApplicationsApi, t: "t", lang: "en" }));
    expect(q("pilot-open-summary")!.textContent).toBe("Open sign-ups: 2 of 100 in total, 2 of 20 today (India day). Open sign-up ends 2027-01-26 23:59 IST.");
    expect(q("pilot-joined-a")!.textContent).toBe("Open sign-up with Google · Patient");
    expect(q("pilot-joined-b")!.textContent).toBe("Open sign-up with email · Doctor or clinic applicant (no role yet)");
    expect(q("pilot-joined-c")!.textContent).toBe("Pilot list, with Google · Patient");
    expect(q("pilot-dates-a")!.textContent).toBe("Registered 2026-12-27 13:30 IST · Last sign-in 2026-12-27 14:45 IST");
    expect(q("pilot-dates-b")!.textContent).toContain("No sign-in yet");
    expect(q("pilot-state-b")!.textContent).toBe("Notice not accepted yet · Active");
    expect(q("pilot-state-c")!.textContent).toBe("Notice accepted · Suspended");
    expect(q("pilot-revoke-a")).not.toBeNull();
    expect(q("pilot-revoke-c")).toBeNull();
    expect(document.body.textContent).not.toMatch(/[\u2013\u2014]/);
  });

  it("speaks Telugu and Hindi, and shows the limits with no accounts yet", async () => {
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => ({ items: [], open_pilot: { ...summary, total: 0, today: 0 } }) } as unknown as ApplicationsApi, t: "t", lang: "te" }));
    expect(q("pilot-open-summary")!.textContent).toContain("ఓపెన్ సైన్ అప్‌లు");
    act(() => root?.unmount());
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => ({ items: rows.slice(0, 1), open_pilot: summary }) } as unknown as ApplicationsApi, t: "t", lang: "hi" }));
    expect(q("pilot-joined-a")!.textContent).toBe("Google से ओपन साइन अप · मरीज़");
  });

  it("with the open pilot off and no accounts, nothing shows (as before)", async () => {
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => ({ items: [], open_pilot: { ...summary, on: false, flag: false, total: 0, today: 0 } }) } as unknown as ApplicationsApi, t: "t", lang: "en" }));
    expect(q("pilot-accounts")).toBeNull();
  });
});

describe("pilot email code sign-in (web)", () => {
  it("its refusals have their own words in three languages", () => {
    for (const [code, key] of [["codes_used_up", "codesUsedUp"], ["code_wait", "codeWait"], ["platform_admin_locked", "platformAdminLocked"]] as const) {
      for (const [i, lang] of (["en", "te", "hi"] as const).entries()) expect(authErrorText(lang, new ApiError(503, code, "x"))).toBe(AUTH_TEXT[key][i]);
    }
    expect(AUTH_TEXT.codesUsedUp[0]).toBe("Sign-in codes are used up for today. Please try again tomorrow, or use your authenticator app if you have one.");
    const all = JSON.stringify([AUTH_TEXT.codesUsedUp, AUTH_TEXT.codeWait, AUTH_TEXT.codePilot, AUTH_TEXT.codeResent, AUTH_TEXT.platformAdminLocked]);
    expect(all).not.toMatch(/[\u2013\u2014]/);
  });

  it("the step-up popup offers an emailed code first while the server says so, and the authenticator stays", async () => {
    const send = vi.fn(async () => undefined);
    const verify = vi.fn(async () => undefined);
    const stepUp = vi.fn(async () => undefined);
    const onDone = vi.fn();
    const api = { stepUp, stepUpHint: () => null, stepUpEmail: { available: async () => true, send, verify } };
    await mount(createElement(StepUpDialog, { api, onDone, onCancel: () => undefined, lang: "en" }));
    expect(q("stepup-dialog")!.textContent).toContain("The code works for 10 minutes, and this check lasts 5 minutes.");
    await act(async () => q("stepup-email-send")!.click());
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(q("stepup-email-sent")!.textContent).toBe("We sent a code to your email.");
    const input = q("stepup-code") as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => (set.call(input, "123456"), input.dispatchEvent(new Event("input", { bubbles: true }))));
    await act(async () => q("stepup-submit")!.click());
    await flush();
    expect(verify).toHaveBeenCalledWith("123456");
    expect(stepUp).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a spent email budget shows the words, and switching to the authenticator works", async () => {
    const api = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null, stepUpEmail: { available: async () => true, send: async () => Promise.reject(new ApiError(503, "codes_used_up", "x")), verify: vi.fn() } };
    await mount(createElement(StepUpDialog, { api, onDone: () => undefined, onCancel: () => undefined, lang: "hi" }));
    await act(async () => q("stepup-email-send")!.click());
    await flush();
    expect(document.querySelector("[data-testid=stepup-dialog] [role=alert]")!.textContent).toBe(AUTH_TEXT.codesUsedUp[2]);
    await act(async () => q("stepup-switch")!.click());
    await flush();
    expect(q("stepup-code")).not.toBeNull();
    expect(q("stepup-submit")).not.toBeNull();
  });

  it("without the pilot mode the popup is the authenticator only, as before", async () => {
    const api = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null, stepUpEmail: { available: async () => false, send: vi.fn(), verify: vi.fn() } };
    await mount(createElement(StepUpDialog, { api, onDone: () => undefined, onCancel: () => undefined, lang: "en" }));
    expect(q("stepup-switch")).toBeNull();
    expect(q("stepup-email-send")).toBeNull();
    expect(q("stepup-dialog")!.textContent).toContain("This step needs your authenticator code again (valid for 5 minutes).");
  });

  it("the admin sees today's and this month's email use", async () => {
    const email = { budget: true, today: 40, month: 900, daily_budget: 90, shared_left: 35, reserve_left: 15, monthly_guard: 2700, monthly_cap: 3000 };
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => ({ items: [], open_pilot: { on: true, flag: true, total: 0, max: 100, today: 0, daily_max: 20, ends_at: null, day_zone: "Asia/Kolkata" }, email }) } as unknown as ApplicationsApi, t: "t", lang: "en" }));
    expect(q("pilot-email-usage")!.textContent).toBe("Emails today (UTC): 40 of 90, 35 left for everyone and 15 kept for staff sign-in codes. This month: 900 of 2700.");
  });
});
