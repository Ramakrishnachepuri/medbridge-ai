// M9 S15 (Safari session persistence): the review site can call the API on its own origin (the Render
// static-site rewrite of /api/* to the API, render.review.yaml), built with VITE_API_BASE=/ . Then every
// call, the auth ones included, goes to /api/v2/... on the page's origin, never to a host named "api".
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiBaseUrl, HttpClient } from "./http";

afterEach(() => vi.unstubAllGlobals());

describe("API base (same origin or absolute)", () => {
  it("'/' and '' mean the page's own origin; absolute URLs lose trailing slashes only", () => {
    expect(apiBaseUrl("/")).toBe("");
    expect(apiBaseUrl("")).toBe("");
    expect(apiBaseUrl(" / ")).toBe("");
    expect(apiBaseUrl("https://medbridge-review-api.onrender.com/")).toBe("https://medbridge-review-api.onrender.com");
    expect(apiBaseUrl("https://medbridge-review-api.onrender.com")).toBe("https://medbridge-review-api.onrender.com");
  });

  it("with VITE_API_BASE=/ the sign-in, the reload bootstrap and the refresh are same-origin paths (never //api)", async () => {
    const urls: string[] = [];
    const creds: (RequestCredentials | undefined)[] = [];
    const bodies = [
      { status: 200, body: { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" } },
      // login latency (2026-12-27): the reload resumes in one call (/auth/resume = bootstrap + refresh)
      { status: 200, body: { access_token: "a2", csrf_token: "c2", aal: "aal1", mfa: "not_required" } },
    ];
    vi.stubGlobal("navigator", { userAgent: "vitest" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        urls.push(url);
        creds.push(init.credentials);
        const r = bodies.shift() ?? { status: 500, body: {} };
        return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
      }),
    );
    const c = new HttpClient("/");
    await c.verifyOtp("ch", "123456");
    const fresh = new HttpClient("/"); // after a reload: memory is empty
    expect(await fresh.resume()).toBe(true);
    expect(urls).toEqual(["/api/v2/auth/otp/verify", "/api/v2/auth/resume"]);
    for (const u of urls) expect(u.startsWith("//")).toBe(false);
    expect(creds).toEqual(["include", "include"]);
  });
});
