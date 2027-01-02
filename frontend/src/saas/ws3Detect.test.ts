// WS3 (N3.1, PLAN D5, $0): the country suggestion is read from the API host directly when the build names it
// (VITE_DETECT_ORIGIN), because through the web site's /api rewrite the API refuses the edge country header. A plain
// GET with no cookie and no custom header; any failure falls back to the same-origin call; the CSP adds only that
// origin. The person still confirms or changes the country (unchanged), and the choice is remembered (prefs.ts).
import { describe, expect, it, vi } from "vitest";
import { buildCsp, detectCspOrigin } from "../build/csp";
import { detectDirect, detectOrigin, HttpClient } from "./http";

const ok = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("detectOrigin", () => {
  it("only an https origin (or localhost), never the page's own origin; junk is ignored", () => {
    expect(detectOrigin("https://medbridge-saas-api.onrender.com/", "https://medbridge.rsprsai.com")).toBe("https://medbridge-saas-api.onrender.com");
    expect(detectOrigin("https://medbridge.rsprsai.com", "https://medbridge.rsprsai.com")).toBeNull();
    expect(detectOrigin("http://api.example.org", "https://medbridge.rsprsai.com")).toBeNull();
    expect(detectOrigin("http://127.0.0.1:8000", "https://x")).toBe("http://127.0.0.1:8000");
    expect(detectOrigin("not a url", "https://x")).toBeNull();
    expect(detectOrigin(undefined, "https://x")).toBeNull();
    expect(detectOrigin("  ", "https://x")).toBeNull();
  });
});

describe("detectDirect", () => {
  it("a plain GET of /api/v2/emergency/detect on the API host: no cookie, no custom header, no cache", async () => {
    const f = ok({ country: "IN", source: "edge" });
    expect(await detectDirect("https://api.example.org", f as unknown as typeof fetch)).toBe("IN");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.org/api/v2/emergency/detect");
    expect(init.credentials).toBe("omit");
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toBeUndefined(); // a simple request: no CORS preflight
  });
  it("null when the API has no country; undefined (fall back) on a refusal, a bad answer, a network error or no origin", async () => {
    expect(await detectDirect("https://a.example", ok({ country: null }) as unknown as typeof fetch)).toBeNull();
    expect(await detectDirect("https://a.example", ok({ error: "x" }, 503) as unknown as typeof fetch)).toBeUndefined();
    expect(await detectDirect("https://a.example", ok({ country: "india" }) as unknown as typeof fetch)).toBeUndefined();
    expect(await detectDirect("https://a.example", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch)).toBeUndefined();
    const never = vi.fn();
    expect(await detectDirect(null, never as unknown as typeof fetch)).toBeUndefined();
    expect(never).not.toHaveBeenCalled();
  });
});

describe("HttpClient.detectCountry", () => {
  it("without VITE_DETECT_ORIGIN (this test build): the same-origin call as before", async () => {
    const f = ok({ country: null, source: null });
    vi.stubGlobal("fetch", f);
    try {
      const c = new HttpClient("/");
      expect(await c.detectCountry()).toBeNull();
      expect(String((f.mock.calls[0] as unknown[])[0])).toMatch(/\/api\/v2\/emergency\/detect$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("CSP connect-src", () => {
  it("adds only the detect origin, only when set and https", () => {
    const plain = buildCsp("/");
    const withDetect = buildCsp("/", false, "https://medbridge-saas-api.onrender.com");
    expect(plain).not.toContain("onrender.com");
    expect(withDetect).toMatch(/connect-src 'self' https:\/\/medbridge-saas-api\.onrender\.com https:\/\/rxnav/);
    expect(withDetect.replace(" https://medbridge-saas-api.onrender.com", "")).toBe(plain);
    expect(buildCsp("https://api.example.org", false, "https://api.example.org").match(/api\.example\.org/g)).toHaveLength(1);
    expect(() => detectCspOrigin("http://api.example.org")).toThrow(/https/);
    expect(detectCspOrigin(undefined)).toBeNull();
  });
});
