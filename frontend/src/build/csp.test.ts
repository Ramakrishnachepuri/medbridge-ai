import { describe, expect, it } from "vitest";
import { apiOrigin, buildCsp, cspMetaTag, MEDICINE_HOSTS } from "./csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `))?.split(" ").slice(1) ?? [];

describe("content security policy", () => {
  it("allows the API chosen at build time and the medicine services, nothing else for connections", () => {
    const csp = buildCsp("https://medbridge-api-f8n7.onrender.com/");
    expect(directive(csp, "connect-src")).toEqual(["'self'", "https://medbridge-api-f8n7.onrender.com", ...MEDICINE_HOSTS]);
    expect(MEDICINE_HOSTS).toEqual(["https://rxnav.nlm.nih.gov", "https://api.fda.gov", "https://connect.medlineplus.gov"]);
  });

  it("without a server, connections go only to the site and the medicine services", () => {
    expect(directive(buildCsp(""), "connect-src")).toEqual(["'self'", ...MEDICINE_HOSTS]);
    expect(directive(buildCsp(undefined), "connect-src")).toEqual(["'self'", ...MEDICINE_HOSTS]);
  });

  it("same origin (VITE_API_BASE=/, the review site's /api rewrite, M9 S15): connections only to the site itself and the medicine services", () => {
    expect(apiOrigin("/")).toBeNull();
    expect(directive(buildCsp("/"), "connect-src")).toEqual(["'self'", ...MEDICINE_HOSTS]);
  });

  it("never allows inline scripts, eval or plugins", () => {
    const csp = buildCsp("https://api.example.org");
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
    expect(directive(csp, "script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "style-src")).toEqual(["'self'"]);
    expect(directive(csp, "font-src")).toEqual(["'self'"]);
    expect(directive(csp, "worker-src")).toEqual(["'self'", "blob:"]);
    expect(directive(csp, "img-src")).toEqual(["'self'", "data:", "blob:"]);
    // ignored (with a console warning) when delivered in a <meta> tag
    for (const d of ["frame-ancestors", "report-uri", "sandbox"]) expect(csp).not.toContain(d);
  });

  it("rejects a plain-http API outside local development", () => {
    expect(() => apiOrigin("http://api.example.org")).toThrow(/https/);
    expect(apiOrigin("http://127.0.0.1:8000")).toBe("http://127.0.0.1:8000");
  });

  it("renders a meta tag", () => {
    expect(cspMetaTag("https://api.medbridge.test")).toMatch(/^<meta http-equiv="Content-Security-Policy" content="default-src 'self'; .*https:\/\/api\.medbridge\.test.*" \/>$/);
  });
});
