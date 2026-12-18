import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ALIASES, adminAliasHtml, reviewIndexHtml } from "../build/reviewHtml";
import { NETWORK_MESSAGES, networkError } from "./networkError";
import { REVIEW_LOGIN_INVALID, REVIEW_TOO_MANY, REVIEW_UNREACHABLE, reviewErrorText } from "./reviewText";
import { ALLOWED_PATHS, adminSectionFrom, DESTINATIONS, destinationsFor, hrefFor, ROLE_DEST, tenantForSection } from "./signinRoutes";
import { SIGNIN_KEYS, SIGNIN_LANGS, SIGNIN_RAW, signInErrorText, st } from "./signinText";
import { ApiError, type Membership, type Ws } from "./types";

const m = (role: string, tenant = "t1"): Membership => ({ tenant_id: tenant, tenant_name: tenant, tenant_kind: "clinic", role, scope: "tenant" });
const me = (roles: string[], workspaces: Ws[]) => ({ memberships: roles.map((r) => m(r)), workspaces });
const ids = (x: ReturnType<typeof destinationsFor>) => x.map((d) => d.id);

describe("common sign-in: role to page mapping", () => {
  it("sends each of the five review roles to its own workspace page", () => {
    expect(destinationsFor(me(["patient"], ["patient"])).map(hrefFor)).toEqual(["/patient.html"]);
    expect(destinationsFor(me(["family_member"], ["family"])).map(hrefFor)).toEqual(["/family.html"]);
    expect(destinationsFor(me(["doctor"], ["doctor"])).map(hrefFor)).toEqual(["/doctor.html"]);
    expect(destinationsFor(me(["tenant_admin"], ["admin"])).map(hrefFor)).toEqual(["/admin.html#clinic"]);
    expect(destinationsFor(me(["platform_admin"], ["admin"])).map(hrefFor)).toEqual(["/admin.html#platform"]);
  });
  it("lists only the user's own roles, once each, in a fixed order (role chooser)", () => {
    // the seeded review accounts: Meena is family member + patient, Dr Kiran is doctor + clinic admin
    expect(ids(destinationsFor(me(["patient", "family_member"], ["family", "patient"])))).toEqual(["patient", "family"]);
    expect(ids(destinationsFor(me(["tenant_admin", "doctor"], ["admin", "doctor"])))).toEqual(["doctor", "clinic_admin"]);
    expect(ids(destinationsFor({ memberships: [m("doctor", "a"), m("doctor", "b")], workspaces: ["doctor"] }))).toEqual(["doctor"]);
  });
  it("needs the server to list the workspace too; unknown or empty roles open nothing", () => {
    expect(destinationsFor(me(["doctor"], []))).toEqual([]);
    expect(destinationsFor(me(["auditor", "front_desk", "stranger"], ["admin"]))).toEqual([]);
    expect(destinationsFor(me([], []))).toEqual([]);
    expect(destinationsFor({ memberships: [m("__proto__"), m("constructor"), m("toString")], workspaces: ["admin", "doctor", "patient", "family"] })).toEqual([]);
  });
  it("every role and destination maps into the fixed same-origin allowlist", () => {
    for (const d of DESTINATIONS) {
      expect(ALLOWED_PATHS).toContain(d.path);
      expect(hrefFor(d)).toMatch(/^\/(patient|family|doctor|admin)\.html(#clinic|#platform)?$/);
    }
    for (const id of Object.values(ROLE_DEST)) expect(DESTINATIONS.map((d) => d.id)).toContain(id);
  });
});

describe("common sign-in: no open redirect", () => {
  const hostile = ["https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "/admin.html@evil.example", "data:text/html,x"];
  it("a role code or a forged destination can never produce an outside URL", () => {
    for (const h of hostile) {
      expect(destinationsFor({ memberships: [m(h)], workspaces: ["patient", "family", "doctor", "admin"] })).toEqual([]);
      expect(() => hrefFor({ id: h as never, ws: "patient", path: h as never })).toThrow();
    }
    // a destination object with a known id but a forged path still resolves to the allowlisted path
    expect(hrefFor({ id: "doctor", ws: "doctor", path: "https://evil.example/" as never })).toBe("/doctor.html");
    expect(hrefFor({ id: "clinic_admin", ws: "admin", path: "/admin.html", section: "x#//evil" as never })).toBe("/admin.html#clinic");
  });
  it("the admin section comes only from two fixed hash values", () => {
    expect(adminSectionFrom("#clinic")).toBe("clinic");
    expect(adminSectionFrom("#platform")).toBe("platform");
    for (const h of ["", "#", "#Clinic", "#clinic/../x", "#https://evil.example", "?section=platform"]) expect(adminSectionFrom(h)).toBeUndefined();
  });
  it("the sign-in code never reads the URL query, hash or referrer to pick a destination", () => {
    for (const f of ["CommonSignIn.tsx", "signinRoutes.ts", "signin-entry.tsx"]) {
      const src = readFileSync(join(import.meta.dirname, f), "utf8");
      for (const banned of ["location.search", "location.hash", "URLSearchParams", "document.referrer", "location.href =", "searchParams"]) expect(src, `${f} uses ${banned}`).not.toContain(banned);
    }
  });
  it("M10: the new sign-in screens never navigate from the URL; the invitation token only goes into the registration body", () => {
    for (const f of ["auth/AuthScreens.tsx", "auth/authErrors.ts", "auth/StepUp.tsx"]) {
      const src = readFileSync(join(import.meta.dirname, f), "utf8");
      for (const banned of ["location.href =", "location.assign", "location.replace", "replaceState", "pushState", "document.referrer", "location.hash"]) expect(src, `${f} uses ${banned}`).not.toContain(banned);
    }
  });
  it("the section picks the organisation where the user holds that admin role", () => {
    const tenants = [
      { id: "platform", roles: ["platform_admin"] },
      { id: "clinic", roles: ["tenant_admin"] },
    ];
    expect(tenantForSection(tenants, "clinic")).toBe("clinic");
    expect(tenantForSection(tenants, "platform")).toBe("platform");
    expect(tenantForSection(tenants, undefined)).toBe("platform");
    expect(tenantForSection([{ id: "only", roles: ["front_desk"] }], "platform")).toBe("only");
    expect(tenantForSection([], "clinic")).toBe("");
  });
});

describe("common sign-in: wording", () => {
  it("the English refusal messages are exactly the per-page review messages (same generic error)", () => {
    for (const [status, code] of [
      [400, "login_invalid"],
      [422, "validation"],
      [401, "unauthorized"],
      [403, "origin_not_allowed"],
    ] as const)
      expect(signInErrorText("en", new ApiError(status, code, `server says ${code}`))).toBe(REVIEW_LOGIN_INVALID);
    expect(signInErrorText("en", new ApiError(429, "rate_limited", "x"))).toBe(REVIEW_TOO_MANY);
    expect(signInErrorText("en", new ApiError(503, "degraded", "x"))).toBe(REVIEW_UNREACHABLE);
    expect(signInErrorText("en", new TypeError("Failed to fetch"))).toBe(REVIEW_UNREACHABLE);
  });
  // M10 Phase 1, FUNC-07 (High): a sign-in that got no answer (offline, DNS, TLS, CORS: ApiError(0, "network")
  // from safeFetch) says MedBridge could not be reached, in the language chosen, never "wrong password"
  it.each(["en", "te", "hi"] as const)("no answer from the server reads as could not reach MedBridge in %s, never the wrong-password text", (lang) => {
    for (const e of [networkError(new TypeError("Failed to fetch")), new ApiError(0, "network", "x"), new ApiError(0, "other", "x")]) {
      const text = signInErrorText(lang, e);
      expect(text).toBe(NETWORK_MESSAGES[lang]);
      expect(text).not.toBe(st(lang, "invalid"));
    }
    expect(signInErrorText(lang, new ApiError(401, "login_invalid", "x"))).toBe(st(lang, "invalid"));
  });
  it("the per-page review sign-in says the same for no answer, and keeps wrong password for a refusal", () => {
    expect(reviewErrorText(networkError(new TypeError("Load failed")))).toBe(NETWORK_MESSAGES.en);
    expect(reviewErrorText(new ApiError(401, "login_invalid", "x"))).toBe(REVIEW_LOGIN_INVALID);
  });
  it("has English, Telugu and Hindi for every string, no em dashes, and marks TE/HI as AI-written", () => {
    expect(SIGNIN_LANGS.map((l) => l.id)).toEqual(["en", "te", "hi"]);
    for (const k of SIGNIN_KEYS) {
      const [en, te, hi] = SIGNIN_RAW[k];
      for (const s of [en, te, hi]) expect(s).not.toContain("\u2014");
      if (k === "aiNote") continue;
      expect(en.length).toBeGreaterThan(0);
      expect(te).toMatch(/[\u0C00-\u0C7F]|MedBridge/);
      expect(hi).toMatch(/[\u0900-\u097F]|MedBridge/);
    }
    expect(st("te", "aiNote")).toContain("AI-written, not yet reviewed");
    expect(st("hi", "aiNote")).toContain("AI-written, not yet reviewed");
    expect(st("en", "aiNote")).toBe("");
  });
});

describe("review build html", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "index.html"), "utf8");
  it("turns the site root into the noindex common sign-in page", () => {
    const out = reviewIndexHtml(src);
    expect(out).toContain('src="/src/saas/signin-entry.tsx"');
    expect(out).not.toContain("/src/main.tsx");
    expect(out).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(out).toContain("<title>MedBridge review: Sign in</title>");
    expect(out).not.toContain("MedBridge AI");
    expect(src).toContain("<title>MedBridge</title>"); // M10 UAT 2026-12-17 (E5): the production root title too
    expect(src).not.toContain("MedBridge AI");
  });
  it("refuses to build when the root page no longer matches", () => {
    expect(() => reviewIndexHtml("<html><title>x</title></html>")).toThrow();
  });
  it("admin alias pages forward only to fixed admin.html sections, with noindex and no script", () => {
    expect(ADMIN_ALIASES.map((a) => [a.file, a.target])).toEqual([
      ["clinic-admin.html", "/admin.html#clinic"],
      ["platform-admin.html", "/admin.html#platform"],
    ]);
    for (const a of ADMIN_ALIASES) {
      const h = adminAliasHtml(a.target, a.title);
      expect(h).toContain(`<meta http-equiv="refresh" content="0; url=${a.target}" />`);
      expect(h).toContain("noindex");
      expect(h).not.toContain("<script");
      expect(h).not.toContain("\u2014");
    }
  });
});
