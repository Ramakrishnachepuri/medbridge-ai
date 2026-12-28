// S7: the web client never handles the refresh token. It sends the CSRF header on refresh, uses
// credentials only on /auth/* calls, and refreshes once on an expired access token.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpClient } from "./http";

type Call = { url: string; init: RequestInit };
function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 500, body: {} };
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  });
  vi.stubGlobal("fetch", fn);
  vi.stubGlobal("navigator", { userAgent: "vitest" });
  return calls;
}
const hdr = (c: Call) => c.init.headers as Record<string, string>;

afterEach(() => vi.unstubAllGlobals());

describe("HttpClient refresh (S7)", () => {
  it("keeps only the access and CSRF tokens, and refreshes once on 401 with the CSRF header", async () => {
    const calls = fakeFetch([
      { status: 200, body: { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" } },
      { status: 401, body: { error: "unauthenticated" } },
      { status: 200, body: { access_token: "a2", csrf_token: "c2", aal: "aal1", mfa: "not_required" } },
      { status: 200, body: { user_id: "u" } },
    ]);
    const c = new HttpClient("https://api.test");
    await c.verifyOtp("ch", "123456");
    const me = await c.me();
    expect(me).toEqual({ user_id: "u" });
    expect(calls.map((x) => x.url)).toEqual([
      "https://api.test/api/v2/auth/otp/verify",
      "https://api.test/api/v2/me",
      "https://api.test/api/v2/auth/refresh",
      "https://api.test/api/v2/me",
    ]);
    expect(calls[0].init.credentials).toBe("include");
    expect(calls[1].init.credentials).toBe("omit");
    expect(hdr(calls[2])["X-MB-CSRF"]).toBe("c1");
    expect(calls[2].init.body).toBeUndefined(); // no token in a body
    expect(calls[2].init.credentials).toBe("include");
    expect(hdr(calls[3]).Authorization).toBe("Bearer a2");
    for (const x of calls) expect(String(x.init.body ?? "")).not.toContain("refresh_token");
  });

  it("signs out when the refresh is refused and does not loop", async () => {
    const calls = fakeFetch([
      { status: 200, body: { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" } },
      { status: 401, body: { error: "unauthenticated" } },
      { status: 401, body: { error: "refresh_reused" } },
    ]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    await expect(c.me()).rejects.toMatchObject({ status: 401 });
    expect(c.signedIn).toBe(false);
    expect(calls).toHaveLength(3);
  });
});

// M9 DEC-7: stay signed in after a reload, with nothing in browser storage.
describe("HttpClient resume after a reload (DEC-7)", () => {
  const TOK = (a: string, c: string, mfa = "not_required") => ({ status: 200, body: { access_token: a, csrf_token: c, aal: "aal1", mfa } });

  it("resumes in one call: POST /auth/resume with the cookie (no body), then the access token for later calls", async () => {
    // login latency (2026-12-27): /auth/resume does the /auth/session Origin check and the /auth/refresh rotation
    const calls = fakeFetch([TOK("a1", "c1"), { status: 200, body: { user_id: "u" } }]);
    const c = new HttpClient("https://api.test");
    expect(c.signedIn).toBe(false);
    expect(await c.resume()).toBe(true);
    expect(c.signedIn).toBe(true);
    await c.me();
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual(["POST https://api.test/api/v2/auth/resume", "GET https://api.test/api/v2/me"]);
    expect(calls[0].init.credentials).toBe("include");
    expect(calls[0].init.body).toBeUndefined();
    expect(hdr(calls[1]).Authorization).toBe("Bearer a1");
    expect(calls[1].init.credentials).toBe("omit");
  });

  it("an API without /auth/resume: asks /auth/session for the CSRF value of its cookie, then refreshes with it", async () => {
    const calls = fakeFetch([{ status: 404, body: { error: "not_found" } }, { status: 200, body: { csrf_token: "boot" } }, TOK("a1", "c1"), { status: 200, body: { user_id: "u" } }]);
    const c = new HttpClient("https://api.test");
    expect(await c.resume()).toBe(true);
    await c.me();
    expect(calls.map((x) => `${x.init.method} ${x.url}`)).toEqual(["POST https://api.test/api/v2/auth/resume", "POST https://api.test/api/v2/auth/session", "POST https://api.test/api/v2/auth/refresh", "GET https://api.test/api/v2/me"]);
    expect(calls[1].init.credentials).toBe("include");
    expect(calls[1].init.body).toBeUndefined();
    expect(hdr(calls[2])["X-MB-CSRF"]).toBe("boot");
    expect(calls[2].init.credentials).toBe("include");
    expect(hdr(calls[3]).Authorization).toBe("Bearer a1");
    expect(calls[3].init.credentials).toBe("omit");
  });

  it("stays signed out when there is no session to continue, and asks only once", async () => {
    const calls = fakeFetch([{ status: 401, body: { error: "no_session" } }]);
    const c = new HttpClient("");
    expect(await c.resume()).toBe(false);
    expect(c.signedIn).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("an expired or revoked session resumes to signed out", async () => {
    const calls = fakeFetch([{ status: 401, body: { error: "session_expired" } }]);
    const c = new HttpClient("");
    expect(await c.resume()).toBe(false);
    expect(c.signedIn).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("keeps the server's MFA state: a session at its authenticator step resumes at that step", async () => {
    fakeFetch([TOK("a1", "c1", "verify_required")]);
    const c = new HttpClient("");
    expect(await c.resume()).toBe(true);
    expect(c.mfaState).toBe("verify_required");
    expect(c.takeMe()).toBeNull(); // no me before the authenticator step
  });

  it("two resumes at once (React StrictMode) make one resume call", async () => {
    const calls = fakeFetch([TOK("a1", "c1")]);
    const c = new HttpClient("");
    expect(await Promise.all([c.resume(), c.resume()])).toEqual([true, true]);
    expect(calls).toHaveLength(1);
  });

  it("parallel 401s share one rotation (a second use of a rotated token would end the session)", async () => {
    const calls = fakeFetch([
      TOK("a1", "c1"),
      { status: 401, body: { error: "unauthenticated" } },
      { status: 401, body: { error: "unauthenticated" } },
      TOK("a2", "c2"),
      { status: 200, body: { user_id: "u" } },
      { status: 200, body: { user_id: "u" } },
    ]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    await Promise.all([c.me(), c.me()]);
    expect(calls.filter((x) => x.url.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("another tab rotated the cookie: a refused CSRF value is replaced by the current one once", async () => {
    const calls = fakeFetch([
      TOK("a1", "c1"),
      { status: 401, body: { error: "unauthenticated" } },
      { status: 403, body: { error: "csrf_failed" } },
      { status: 200, body: { csrf_token: "now" } },
      TOK("a2", "c2"),
      { status: 200, body: { user_id: "u" } },
    ]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    expect(await c.me()).toEqual({ user_id: "u" });
    expect(hdr(calls[2])["X-MB-CSRF"]).toBe("c1");
    expect(calls[3].url).toBe("/api/v2/auth/session");
    expect(hdr(calls[4])["X-MB-CSRF"]).toBe("now");
  });

  it("every rotation runs under one Web Lock shared by the tabs of this browser", async () => {
    const names: string[] = [];
    fakeFetch([{ status: 200, body: { csrf_token: "boot" } }, TOK("a1", "c1")]);
    vi.stubGlobal("navigator", { userAgent: "vitest", locks: { request: (name: string, fn: () => Promise<unknown>) => (names.push(name), fn()) } });
    const c = new HttpClient("");
    expect(await c.resume()).toBe(true);
    expect(names).toEqual(["mb-auth-session"]);
  });

  it("sign out sends the access token and the CSRF header, so a reload stays signed out", async () => {
    const calls = fakeFetch([TOK("a1", "c1"), { status: 200, body: { ok: true } }]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    await c.signOut();
    expect(calls[1].url).toBe("/api/v2/auth/logout");
    expect(hdr(calls[1]).Authorization).toBe("Bearer a1");
    expect(hdr(calls[1])["X-MB-CSRF"]).toBe("c1");
    expect(calls[1].init.credentials).toBe("include");
    expect(c.signedIn).toBe(false);
  });

  it("sign out after the access token expired and another tab rotated: ends the session with the cookie's current value", async () => {
    const calls = fakeFetch([TOK("a1", "c1"), { status: 401, body: { error: "unauthenticated" } }, { status: 200, body: { csrf_token: "now" } }, { status: 200, body: { ok: true } }]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    await c.signOut();
    expect(calls.map((x) => x.url)).toEqual(["/api/v2/auth/otp/verify", "/api/v2/auth/logout", "/api/v2/auth/session", "/api/v2/auth/logout"]);
    expect(hdr(calls[3])["X-MB-CSRF"]).toBe("now");
    expect(hdr(calls[3]).Authorization).toBeUndefined();
  });

  it("sign out never throws (nothing left to end), and always forgets the tokens", async () => {
    fakeFetch([TOK("a1", "c1"), { status: 401, body: {} }, { status: 401, body: { error: "no_session" } }]);
    const c = new HttpClient("");
    await c.verifyOtp("ch", "123456");
    await expect(c.signOut()).resolves.toBeUndefined();
    expect(c.signedIn).toBe(false);
  });
});

describe("HttpClient upload (M13 supporting documents, CI #259)", () => {
  it("sends the file's own bytes (not a streamed Blob) with its type, and the same bytes again after one refresh", async () => {
    const calls = fakeFetch([
      { status: 200, body: { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" } },
      { status: 401, body: { error: "unauthenticated" } },
      { status: 200, body: { access_token: "a2", csrf_token: "c2", aal: "aal1", mfa: "not_required" } },
      { status: 201, body: { id: "d1" } },
    ]);
    const c = new HttpClient("https://api.test");
    await c.verifyOtp("ch", "123456");
    const file = new Blob(["%PDF-1.4 synthetic"], { type: "application/pdf" });
    expect(await c.upload("/onboarding/doctor/documents?label=other", file, "application/pdf")).toEqual({ id: "d1" });
    const sent = calls.filter((x) => x.url.endsWith("/onboarding/doctor/documents?label=other"));
    expect(sent).toHaveLength(2);
    for (const x of sent) {
      expect(x.init.body).toBeInstanceOf(ArrayBuffer);
      expect(new TextDecoder().decode(new Uint8Array(x.init.body as ArrayBuffer))).toBe("%PDF-1.4 synthetic");
      expect(hdr(x)["Content-Type"]).toBe("application/pdf");
    }
    expect(hdr(sent[1]).Authorization).toBe("Bearer a2");
  });
});
