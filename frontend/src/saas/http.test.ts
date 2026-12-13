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
