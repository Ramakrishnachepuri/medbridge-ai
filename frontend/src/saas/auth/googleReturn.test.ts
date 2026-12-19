// @vitest-environment jsdom
// M10 final, Google return: Continue with Google (redirect flow) comes back to ONE fixed SaaS workspace page,
// /patient.html (SAAS_GOOGLE_SIGNIN_REDIRECT_URI), never the site root (the frozen v1.1.1 app on production).
// The workspace page's sign-in (WorkspaceSignIn) takes ?code&state out of the address at once, the server finishes
// (state, nonce and PKCE are checked there), and a person whose roles do not include that page opens their own
// page (pageAfterGoogle: allowlisted, nothing from the URL).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WorkspaceSignIn } from "../WorkspaceApp";
import { pageAfterGoogle } from "../signinRoutes";
import type { Me } from "../types";
import type { SignInOptions } from "./accountsApi";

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
  window.history.replaceState(null, "", "/");
});
const flush = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));

const STATE = "gRet_" + "s".repeat(38);
const OPTS: SignInOptions = { google: { enabled: true, client_id: "cid", mode: "redirect" }, registration: "off", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
const TOKENS = { access_token: "at", csrf_token: "cs", aal: "aal1", mfa: "not_required" };
const member = (role: string) => ({ tenant_id: "t1", tenant_name: "Synthetic Clinic", tenant_kind: "clinic", role, scope: "tenant" });
const ME = {
  patient: { user_id: "u1", memberships: [member("patient")], workspaces: ["patient"] },
  doctor: { user_id: "u2", memberships: [member("doctor")], workspaces: ["doctor"] },
  both: { user_id: "u3", memberships: [member("doctor"), member("patient")], workspaces: ["doctor", "patient"] },
  platform: { user_id: "u4", memberships: [member("platform_admin")], workspaces: ["admin"] },
  none: { user_id: "u5", memberships: [], workspaces: [] },
} as unknown as Record<string, Me>;
type Call = [string, string, unknown];
const fakeClient = (calls: Call[], me: Me) => ({
  request: async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    if (path.includes("/auth/options")) return OPTS;
    if (path.includes("/auth/google/callback")) return TOKENS;
    return {};
  },
  adopt: vi.fn(),
  mfaEnrol: async () => ({ secret: "S" }),
  mfaVerify: async () => ({}),
  me: vi.fn(async () => me),
});

async function open(url: string, me: Me) {
  window.history.replaceState(null, "", url);
  const calls: Call[] = [];
  const client = fakeClient(calls, me);
  const onDone = vi.fn();
  const go = vi.fn();
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(WorkspaceSignIn, { client: client as never, ws: "patient", onDone, go })));
  for (let i = 0; i < 50 && !onDone.mock.calls.length && !go.mock.calls.length; i++) await flush(10);
  return { calls, client, onDone, go };
}

describe("Google's return on the workspace page (patient.html)", () => {
  it("a patient: the code leaves the address at once, the server finishes, this page opens", async () => {
    const { calls, client, onDone, go } = await open(`/patient.html?code=one-time-code&state=${STATE}&scope=openid`, ME.patient);
    expect(window.location.pathname).toBe("/patient.html");
    expect(window.location.search).toBe("");
    expect(calls.filter(([, p]) => p.includes("/auth/google/callback"))).toEqual([["POST", "/auth/google/callback", { code: "one-time-code", state: STATE }]]);
    expect(calls.every(([, p]) => !p.includes("one-time-code"))).toBe(true); // the code only in the body
    expect(client.adopt).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(ME.patient);
    expect(go).not.toHaveBeenCalled();
  });
  it("a doctor: signed in on the return page, then their own page opens (doctor.html)", async () => {
    const { onDone, go } = await open(`/patient.html?code=one-time-code&state=${STATE}`, ME.doctor);
    expect(window.location.search).toBe("");
    expect(go).toHaveBeenCalledWith("./doctor.html");
    expect(onDone).not.toHaveBeenCalled();
  });
  it("a platform admin opens admin.html at the platform section", async () => {
    const { go } = await open(`/patient.html?code=c0de&state=${STATE}`, ME.platform);
    expect(go).toHaveBeenCalledWith("./admin.html#platform");
  });
  it("a person who is also a patient stays on patient.html", async () => {
    const { onDone, go } = await open(`/patient.html?code=c0de&state=${STATE}`, ME.both);
    expect(onDone).toHaveBeenCalledWith(ME.both);
    expect(go).not.toHaveBeenCalled();
  });
  it("stopped at Google: nothing is sent, the address is cleared, nobody is routed", async () => {
    window.history.replaceState(null, "", `/patient.html?error=access_denied&state=${STATE}`);
    const calls: Call[] = [];
    const go = vi.fn();
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(WorkspaceSignIn, { client: fakeClient(calls, ME.doctor) as never, ws: "patient", onDone: () => {}, go })));
    await flush(20);
    expect(window.location.search).toBe("");
    expect(calls.some(([, p]) => p.includes("/auth/google/callback"))).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });
  it("a query that is not Google's return (no valid state) is left alone and never sent", async () => {
    const { calls } = await open("/patient.html?code=abc&next=https://evil.example/", ME.doctor);
    await flush(20);
    expect(window.location.search).toBe("?code=abc&next=https://evil.example/");
    expect(calls.some(([, p]) => p.includes("/auth/google/callback"))).toBe(false);
  });
});

describe("pageAfterGoogle", () => {
  it("only allowlisted pages, by the server's roles; stays when this page is theirs or they have none", () => {
    expect(pageAfterGoogle(ME.patient, "patient")).toBeUndefined();
    expect(pageAfterGoogle(ME.none, "patient")).toBeUndefined();
    expect(pageAfterGoogle(ME.doctor, "patient")).toBe("/doctor.html");
    expect(pageAfterGoogle(ME.both, "patient")).toBeUndefined();
    expect(pageAfterGoogle(ME.both, "family")).toBe("/patient.html"); // the fixed DESTINATIONS order
    expect(pageAfterGoogle(ME.platform, "patient")).toBe("/admin.html#platform");
    // a role without its workspace listed by the server opens nothing
    expect(pageAfterGoogle({ memberships: [member("doctor")], workspaces: [] } as never, "patient")).toBeUndefined();
  });
});

describe("the redirect URI documented for production", () => {
  it("SAAS-ENV.md names a workspace page (patient.html), never the site root", () => {
    const doc = readFileSync(join(__dirname, "../../../../docs/handover/SAAS-ENV.md"), "utf8");
    const row = doc.split("\n").find((l) => l.startsWith("| `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`")) ?? "";
    expect(row).toContain("/patient.html");
    expect(row).not.toMatch(/the web site root with a trailing slash/);
  });
});
