// @vitest-environment jsdom
// M10 INTEG: Continue with Google by redirect (start, Google's page, back with a one-time code and state,
// the code taken out of the address at once), the terms tick box sent with registration and Google, Google
// linked after the existing account's own sign-in, and "Sign-in and calendar" (passkeys, Google Calendar,
// the doctor's own video room link). The server is faked; backend/tests_saas/test_m10_integ.py covers it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { AccountExtrasDialog } from "./AccountExtras";
import { type AccountsApi, httpAccounts, type Requester, type SessionTokens, type SignInOptions } from "./accountsApi";
import { googlePageOk, googleReturn } from "./authErrors";
import { AuthFlow, type AuthSession } from "./AuthScreens";
import { AUTH_TEXT } from "./authText";
import { goToGoogle, takeGoogleReturn } from "./googleRedirect";
import { anything, consentPageOk, loadAvailable } from "./extrasLogic";
import { INTEG_TEXT } from "./integText";
import { isStepUpRoute } from "./stepUpRoutes";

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
const STATE = "s".repeat(43);
const GOOGLE_PAGE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=cid&state=" + STATE;
const REDIRECT: SignInOptions = { google: { enabled: true, client_id: "cid", mode: "redirect" }, registration: "public", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
const tokens = (): SessionTokens => ({ access_token: "a", csrf_token: "c", aal: "aal1", mfa: "not_required" });

function fakeApi(over: Partial<AccountsApi> = {}): AccountsApi {
  const no = async () => Promise.reject(new Error("not expected"));
  return {
    options: async () => REDIRECT,
    passwordSignIn: vi.fn(async () => ({ kind: "session" as const, tokens: tokens() })),
    sendEmailCode: no,
    verifySecondStep: no,
    registerStart: vi.fn(async () => ({ flow_id: "r1", expires_in: 600, message: "" })),
    registerVerify: no,
    forgot: no,
    reset: no,
    recoveryCancel: no,
    recoveryFinishStart: no,
    recoveryFinishVerify: no,
    googleNonce: no,
    googleSignIn: no,
    googleStart: vi.fn(async () => ({ auth_url: GOOGLE_PAGE })),
    googleCallback: vi.fn(async () => ({ kind: "session" as const, tokens: tokens() })),
    googleLink: vi.fn(async () => {}),
    passkeySignIn: no,
    passkeyAdd: no,
    passkeyConfirm: no,
    passkeys: async () => [],
    passkeyRemove: no,
    changePassword: no,
    emailChangeStart: no,
    emailChangeVerify: no,
    join: no,
    deletionExceptions: no,
    ...over,
  } as AccountsApi;
}
async function flow(api: AccountsApi, extra: Record<string, unknown> = {}) {
  const adopted: SessionTokens[] = [];
  const session: AuthSession = { adopt: (t) => void adopted.push(t), mfaEnrol: vi.fn(async () => ({ secret: "x" })), mfaVerify: vi.fn(async () => {}) };
  const onSignedIn = vi.fn();
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(AuthFlow, { api, session, options: REDIRECT, lang: "en", onLang: () => {}, onSignedIn, search: "", ...extra })));
  return { adopted, onSignedIn };
}

describe("what Google sends back, and where the page may go", () => {
  it("takes only a code and a well-formed state, or Google's error", () => {
    expect(googleReturn(`?code=4%2F0Ab-x_1&state=${STATE}&scope=email`)).toEqual({ code: "4/0Ab-x_1", state: STATE });
    expect(googleReturn(`?error=access_denied&state=${STATE}`)).toEqual({ error: true });
    expect(googleReturn("?code=abc")).toBeNull(); // no state: not ours
    expect(googleReturn("?code=abc&state=short")).toBeNull();
    expect(googleReturn(`?state=${STATE}`)).toBeNull();
    expect(googleReturn(`?code=${"x".repeat(2049)}&state=${STATE}`)).toBeNull();
    expect(googleReturn("?invite=abcdefabcdefabcdef")).toBeNull();
  });
  it("goes only to Google's own page", () => {
    expect(googlePageOk(GOOGLE_PAGE)).toBe(true);
    for (const bad of ["http://accounts.google.com/x", "https://accounts.google.com.evil.example/x", "https://evil.example/?accounts.google.com", "javascript:alert(1)", "not a url"]) expect(googlePageOk(bad), bad).toBe(false);
    expect(consentPageOk(GOOGLE_PAGE)).toBe(true);
    expect(consentPageOk("https://example.test/o/oauth2")).toBe(false);
  });
  it("the one module that touches the address: Google's page only, and the code dropped with the same path", () => {
    const went: string[] = [];
    for (const bad of ["http://accounts.google.com/x", "https://accounts.google.com.evil.example/x", "https://evil.example/?accounts.google.com", "javascript:alert(1)", "/relative"]) {
      expect(goToGoogle(bad, (u) => went.push(u)), bad).toBe(false);
    }
    expect(went).toEqual([]);
    expect(goToGoogle(GOOGLE_PAGE, (u) => went.push(u))).toBe(true);
    expect(went).toEqual([GOOGLE_PAGE]);
    const replaced: string[] = [];
    expect(takeGoogleReturn("?invite=abcdefabcdefabcdef", (u) => replaced.push(u))).toBeNull();
    expect(takeGoogleReturn("?code=abc&next=https://evil.example/", (u) => replaced.push(u))).toBeNull();
    expect(replaced).toEqual([]); // not from Google: the address is left alone
    window.history.replaceState(null, "", `/?code=4%2F0Ab&state=${STATE}`);
    expect(takeGoogleReturn(undefined, (u) => replaced.push(u))).toEqual({ code: "4/0Ab", state: STATE });
    expect(takeGoogleReturn(`?error=access_denied&state=${STATE}`, (u) => replaced.push(u))).toEqual({ error: true });
    expect(replaced).toEqual(["/", "/"]); // the same path, never a target from the URL
    window.history.replaceState(null, "", "/");
  });
});

describe("Continue with Google by redirect", () => {
  it("sign-in screen: asks the server to start, then goes to Google's page (no Google script loaded)", async () => {
    const api = fakeApi();
    const navigate = vi.fn();
    await flow(api, { navigate });
    await click("auth-google");
    expect(api.googleStart).toHaveBeenCalledWith(false, "");
    expect(navigate).toHaveBeenCalledWith(GOOGLE_PAGE);
    expect(document.querySelector('script[src*="accounts.google.com"]')).toBeNull();
  });
  it("a start answer that is not Google's page is refused", async () => {
    const navigate = vi.fn();
    await flow(fakeApi({ googleStart: vi.fn(async () => ({ auth_url: "https://evil.example/login" })) }), { navigate });
    await click("auth-google");
    expect(navigate).not.toHaveBeenCalled();
    expect(text()).toContain(AUTH_TEXT.googleFailed[0]);
  });
  it("create screen: Google needs the tick box first, then sends it", async () => {
    const api = fakeApi();
    const navigate = vi.fn();
    await flow(api, { navigate });
    await click("auth-create");
    await click("auth-google");
    expect(api.googleStart).not.toHaveBeenCalled();
    expect(text()).toContain(AUTH_TEXT.termsNeeded[0]);
    await act(async () => (q("auth-terms") as HTMLInputElement).click());
    await click("auth-google");
    expect(api.googleStart).toHaveBeenCalledWith(true, "");
    expect(navigate).toHaveBeenCalledWith(GOOGLE_PAGE);
  });
  it("back from Google: the code leaves the address at once, the server finishes, the page opens", async () => {
    const api = fakeApi();
    const replaceUrl = vi.fn();
    const { adopted, onSignedIn } = await flow(api, { search: `?code=one-time&state=${STATE}`, replaceUrl });
    expect(replaceUrl).toHaveBeenCalledTimes(1);
    expect(String(replaceUrl.mock.calls[0][0])).not.toContain("one-time");
    expect(api.googleCallback).toHaveBeenCalledWith("one-time", STATE);
    expect(adopted).toHaveLength(1);
    expect(onSignedIn).toHaveBeenCalled();
  });
  it("back from Google with an error: nothing is sent, a calm line says nothing changed", async () => {
    const api = fakeApi();
    await flow(api, { search: `?error=access_denied&state=${STATE}`, replaceUrl: vi.fn() });
    expect(api.googleCallback).not.toHaveBeenCalled();
    expect(text()).toContain(AUTH_TEXT.googleCancelled[0]);
  });
  it("a refused callback shows plain words, never the server's English", async () => {
    await flow(fakeApi({ googleCallback: vi.fn(async () => Promise.reject(new ApiError(401, "google_invalid", "Server English"))) }), { search: `?code=c&state=${STATE}`, replaceUrl: vi.fn() });
    expect(text()).toContain(AUTH_TEXT.googleFailed[0]);
    expect(text()).not.toContain("Server English");
  });
  it("an address with an account: Google is linked right after that account's own password sign-in", async () => {
    const api = fakeApi({ googleCallback: vi.fn(async () => ({ kind: "link_required" as const, link: { step: "link_required" as const, link_ticket: "ticket-1", message: "Server English" } })) });
    const { onSignedIn } = await flow(api, { search: `?code=c&state=${STATE}`, replaceUrl: vi.fn() });
    expect(text()).toContain(AUTH_TEXT.googleLinkFirst[0]);
    expect(text()).not.toContain("Server English");
    await type("auth-email", "asha@example.test");
    await type("auth-password", "correct horse battery");
    await click("auth-submit");
    expect(api.googleLink).toHaveBeenCalledWith("ticket-1");
    expect(onSignedIn).toHaveBeenCalled();
  });
  it("the email registration sends the tick box too", async () => {
    const api = fakeApi();
    await flow(api);
    await click("auth-create");
    await type("auth-create-email", "new@example.test");
    await type("auth-create-password", "a long enough password");
    await act(async () => (q("auth-terms") as HTMLInputElement).click());
    await click("auth-create-submit");
    expect(api.registerStart).toHaveBeenCalledWith("new@example.test", "a long enough password", "", "", true);
  });
});

describe("the API client sends what the server needs", () => {
  it("accept_terms on registration and Google, and the redirect calls", async () => {
    const calls: [string, string, unknown][] = [];
    const h: Requester = {
      async request<T>(m: string, p: string, b?: unknown): Promise<T> {
        calls.push([m, p, b]);
        const answer = p.endsWith("/start") ? { auth_url: GOOGLE_PAGE } : p.endsWith("/callback") ? { step: "link_required", link_ticket: "t", message: "m" } : { flow_id: "f", expires_in: 600 };
        return answer as T;
      },
    };
    const a = httpAccounts(h);
    await a.registerStart("x@example.test", "pw", "X", "", true);
    await a.googleStart(true, "inv");
    const r = await a.googleCallback("c", STATE);
    expect(calls[0]).toEqual(["POST", "/auth/register/start", { email: "x@example.test", password: "pw", display_name: "X", invite: "", accept_terms: true }]);
    expect(calls[1]).toEqual(["POST", "/auth/google/start", { accept_terms: true, invite: "inv" }]);
    expect(calls[2]).toEqual(["POST", "/auth/google/callback", { code: "c", state: STATE }]);
    expect(r.kind).toBe("link_required");
  });
});

describe("Sign-in and calendar settings", () => {
  const req = (answers: Record<string, unknown>) => ({
    calls: [] as string[],
    adopt: vi.fn(),
    async request<T>(m: string, p: string, b?: unknown): Promise<T> {
      this.calls.push(`${m} ${p}${b ? " " + JSON.stringify(b) : ""}`);
      const a = answers[`${m} ${p}`];
      if (a instanceof Error) throw a;
      if (a === undefined) throw new ApiError(404, "not_found", "x");
      return a as T;
    },
  });
  const opts = (o: Partial<SignInOptions>) => ({ ...REDIRECT, ...o });

  it("with every switch off, nothing is offered and the button is not drawn", async () => {
    const a = await loadAvailable(req({ "GET /auth/options": opts({ google: { enabled: false, client_id: null } }) }), undefined, true);
    expect(anything(a)).toBe(false);
    expect(anything(await loadAvailable(req({}), undefined, true))).toBe(false); // an older server: no options at all
  });
  it("a patient sees passkeys only; a doctor sees the calendar and the room link the server answers for", async () => {
    const patient = await loadAvailable(req({ "GET /auth/options": opts({ passkeys: { enabled: true, rp_id: "x" }, google_calendar: true, video_fallback: "doctor_link" }), "GET /integrations/google-calendar": new ApiError(403, "forbidden", "x"), "GET /doctor/video-link": new ApiError(403, "forbidden", "x") }), undefined, true);
    expect(patient).toEqual({ passkeys: true, meet: false, calendar: null, room: null });
    const doctor = await loadAvailable(req({ "GET /auth/options": opts({ google_calendar: true, google_meet: true, video_fallback: "doctor_link" }), "GET /integrations/google-calendar": { connected: false, scopes: [], calendar_ready: false }, "GET /doctor/video-link": { saved: false, host: null } }), "t1", true);
    expect(doctor.calendar?.connected).toBe(false);
    expect(doctor.room?.saved).toBe(false);
    expect(doctor.meet).toBe(true);
  });

  async function dialog(client: ReturnType<typeof req>, start: Parameters<typeof AccountExtrasDialog>[0]["start"], extra: Record<string, unknown> = {}) {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(AccountExtrasDialog, { client, lang: "en", tenantId: "t1", start, onClose: () => {}, ...extra })));
  }
  it("adds a passkey with the browser's prompt, takes the new session, lists it", async () => {
    let listed: unknown[] = [];
    const client = req({ "POST /auth/passkeys/register/options": { challenge_id: "ch", publicKey: { challenge: "AAAA", rp: { id: "x", name: "MedBridge" }, user: { id: "AAAA", name: "a", displayName: "a" }, pubKeyCredParams: [] } } });
    const orig = client.request.bind(client);
    client.request = (async (m: string, p: string, b?: unknown) => {
      if (p === "/auth/passkeys") return { items: listed };
      if (p === "/auth/passkeys/register/verify") return (listed = [{ id: "k1", label: "Passkey on this device", created_at: "2026-12-18T10:00:00Z", last_used_at: null }]), { access_token: "a2", csrf_token: "c2", aal: "aal2", mfa: "done" };
      return orig(m, p, b);
    }) as typeof client.request;
    const cred = { id: "AQID", rawId: new Uint8Array([1, 2, 3]).buffer, type: "public-key", response: { clientDataJSON: new Uint8Array([1]).buffer, attestationObject: new Uint8Array([2]).buffer, getTransports: () => ["internal"] }, getClientExtensionResults: () => ({}), authenticatorAttachment: "platform" } as unknown as PublicKeyCredential;
    await dialog(client, { passkeys: true, meet: false, calendar: null, room: null }, { credentials: { create: vi.fn(async () => cred) } });
    expect(q("ws-pk-none")).not.toBeNull();
    await click("ws-pk-add");
    expect(client.adopt).toHaveBeenCalledWith(expect.objectContaining({ access_token: "a2" }));
    expect(q("ws-pk-item")?.textContent).toContain("Added 2026-12-18");
    expect(text()).toContain(INTEG_TEXT.pkAdded[0]);
  });
  it("calendar: connect goes to Google's consent page only; disconnect says access was ended", async () => {
    const navigate = vi.fn();
    const client = req({ "POST /integrations/google-calendar/connect": { auth_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" } });
    await dialog(client, { passkeys: false, meet: true, calendar: { connected: false, scopes: [], calendar_ready: false }, room: null }, { navigate });
    await click("ws-cal-connect");
    expect(navigate).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    act(() => root?.unmount());
    const client2 = req({ "POST /integrations/google-calendar/disconnect": { connected: false } });
    await dialog(client2, { passkeys: false, meet: true, calendar: { connected: true, scopes: ["a"], calendar_ready: true }, room: null });
    expect(text()).toContain(INTEG_TEXT.calMeetOn[0]);
    await click("ws-cal-disconnect");
    expect(q("ws-cal-state")?.textContent).toBe(INTEG_TEXT.calNot[0]);
    expect(text()).toContain(INTEG_TEXT.calDisconnected[0]);
  });
  it("room link: saved by its host only, a refused link gets plain words, and remove works", async () => {
    const client = req({ "POST /doctor/video-link": { saved: true, host: "meet.google.com" }, "POST /doctor/video-link/remove": { saved: false, host: null } });
    await dialog(client, { passkeys: false, meet: false, calendar: null, room: { saved: false, host: null } });
    await type("ws-room-input", "https://meet.google.com/abc-defg-hij");
    await click("ws-room-save");
    expect(client.calls).toContain('POST /doctor/video-link {"url":"https://meet.google.com/abc-defg-hij"}');
    expect(q("ws-room-state")?.textContent).toBe("Saved: a meet.google.com room");
    expect(text()).not.toContain("abc-defg-hij");
    await click("ws-room-remove");
    expect(q("ws-room-state")?.textContent).toBe(INTEG_TEXT.roomNone[0]);
    act(() => root?.unmount());
    const bad = req({ "POST /doctor/video-link": new ApiError(422, "link_invalid", "Server English") });
    await dialog(bad, { passkeys: false, meet: false, calendar: null, room: { saved: false, host: null } });
    await type("ws-room-input", "https://meet.jit.si/room-x");
    await click("ws-room-save");
    expect(text()).toContain(INTEG_TEXT.roomBad[0]);
  });
  it("saving the room link asks 'Confirm it is you' when the check is old", () => {
    expect(isStepUpRoute("POST", "/doctor/video-link")).toBe(true);
    expect(isStepUpRoute("POST", "/doctor/video-link/remove")).toBe(false);
  });
});

describe("words", () => {
  it("every new line has English, Telugu and Hindi, no dashes, the MedBridge brand only", () => {
    const all = { ...INTEG_TEXT, googleWorking: AUTH_TEXT.googleWorking, googleFailed: AUTH_TEXT.googleFailed, googleCancelled: AUTH_TEXT.googleCancelled, googleLinked: AUTH_TEXT.googleLinked, googleLinkFirst: AUTH_TEXT.googleLinkFirst };
    for (const [k, v] of Object.entries(all)) {
      expect(v, k).toHaveLength(3);
      v.forEach((s, i) => {
        expect(s.trim().length, `${k}[${i}]`).toBeGreaterThan(0);
        expect(s, `${k}[${i}]`).not.toMatch(/[\u2013\u2014]|Powered by|RSPRS|HIPAA|DPDP|ABDM/);
      });
      expect(v[1], k).toMatch(/[\u0C00-\u0C7F]/); // Telugu script
      expect(v[2], k).toMatch(/[\u0900-\u097F]/); // Devanagari
    }
  });
});
