// @vitest-environment jsdom
// M10 Phase 2a: /gcal/callback/ (AUTH-REPORT section 9 item 1). The code and state leave the address bar at
// once, only their expected shapes are taken, the call runs with the doctor's own session in the doctor's
// organisation, and the page says connected, not connected or sign in first. Also the Google ID token
// helper: Google's own chooser through Google Identity Services, loaded only on a press.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "../types";
import { AUTH_TEXT } from "./authText";
import { GcalCallback } from "./GcalCallback";
import { callbackParams, doctorTenant } from "./gcalParams";
import { googleCredential } from "./google";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.unstubAllGlobals();
});
const STATE = "s".repeat(43);
const me = { memberships: [{ tenant_id: "fam", role: "family_member" }, { tenant_id: "solo", role: "doctor" }] } as unknown as Me;

describe("callback address", () => {
  it("takes the code and a well-formed state only; Google's error means not connected", () => {
    expect(callbackParams(`?code=4%2F0Ab&state=${STATE}&scope=x`)).toEqual({ code: "4/0Ab", state: STATE });
    expect(callbackParams("?error=access_denied")).toEqual({ error: "denied" });
    for (const s of ["", "?code=x", `?state=${STATE}`, "?code=x&state=bad state", `?code=${"x".repeat(3000)}&state=${STATE}`]) expect(callbackParams(s)).toBeNull();
  });
  it("runs in the organisation where the person is a doctor", () => {
    expect(doctorTenant(me)).toBe("solo");
    expect(doctorTenant({ memberships: [] } as unknown as Me)).toBeUndefined();
  });
});

async function open(client: Record<string, unknown>, search: string) {
  window.history.replaceState(null, "", `/gcal/callback/${search}`);
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(GcalCallback, { client: client as never, search })));
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return el.querySelector("[data-testid=gcal-callback]")!.textContent ?? "";
}

describe("the page", () => {
  it("connected: the code goes to the server once, with the doctor's organisation, and leaves the address", async () => {
    const request = vi.fn(async () => ({ ok: true }));
    const t = await open({ resume: async () => true, mfaState: "done", me: async () => me, request }, `?code=abc&state=${STATE}`);
    expect(window.location.search).toBe("");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("POST", "/integrations/google-calendar/callback", { code: "abc", state: STATE }, "solo");
    expect(t).toContain(AUTH_TEXT.gcalOk[0]);
  });
  it("not signed in as the doctor (or no authenticator in this session): sign in first, nothing sent", async () => {
    const request = vi.fn();
    expect(await open({ resume: async () => false, mfaState: null, me: async () => me, request }, `?code=abc&state=${STATE}`)).toContain(AUTH_TEXT.gcalSignIn[0]);
    act(() => root!.unmount());
    el!.remove();
    expect(await open({ resume: async () => true, mfaState: "not_required", me: async () => me, request }, `?code=abc&state=${STATE}`)).toContain(AUTH_TEXT.gcalSignIn[0]);
    expect(request).not.toHaveBeenCalled();
  });
  it("refused or cancelled at Google: says so plainly", async () => {
    const request = vi.fn(async () => Promise.reject(new ApiError(400, "state_invalid", "x")));
    expect(await open({ resume: async () => true, mfaState: "done", me: async () => me, request }, `?code=abc&state=${STATE}`)).toContain(AUTH_TEXT.gcalFailed[0]);
    act(() => root!.unmount());
    el!.remove();
    expect(await open({ resume: async () => true, mfaState: "done", me: async () => me, request }, "?error=access_denied")).toContain(AUTH_TEXT.gcalDenied[0]);
  });
});

describe("Google ID token", () => {
  it("uses Google's own chooser with the server's nonce and returns its credential", async () => {
    const id = { initialize: vi.fn(), prompt: vi.fn() };
    vi.stubGlobal("google", { accounts: { id } });
    id.initialize.mockImplementation((o: { callback: (r: { credential?: string }) => void }) => setTimeout(() => o.callback({ credential: "jwt" }), 0));
    await expect(googleCredential("cid", "n1")).resolves.toBe("jwt");
    expect(id.initialize.mock.calls[0][0]).toMatchObject({ client_id: "cid", nonce: "n1" });
  });
  it("closed without choosing: rejected, nothing signed in", async () => {
    vi.stubGlobal("google", { accounts: { id: { initialize: vi.fn(), prompt: (l: (n: { isNotDisplayed: () => boolean }) => void) => l({ isNotDisplayed: () => true }) } } });
    await expect(googleCredential("cid", "n1")).rejects.toThrow("google_cancelled");
  });
});
