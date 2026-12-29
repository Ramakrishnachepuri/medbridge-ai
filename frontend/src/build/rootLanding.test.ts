// Owner decision D1, replaced 2026-12-20: the production root is the MedBridge landing page and the v1.1.1 app is
// at the unlisted page /records/ on the same origin. The build wiring, checked without a build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { landingLinks, LANDING_TEXT } from "../saas/landing/landingText";
import { LANDING_ENTRY, LEGACY_HTML, LEGACY_PATH, rootLandingIndexHtml } from "./rootLanding";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe("production root = landing page, v1.1.1 at /records/", () => {
  it("the root index.html becomes the landing entry with noindex, and never keeps the v1.1.1 entry", () => {
    const out = rootLandingIndexHtml(read("index.html"));
    expect(out).toContain(`src="${LANDING_ENTRY}"`);
    expect(out).not.toContain("/src/main.tsx");
    expect(out).toContain('<meta name="robots" content="noindex" />');
    expect(out).toContain("<title>MedBridge: Your health, connected for life</title>");
    expect(out).not.toMatch(/records|MedBridge AI/);
    expect(() => rootLandingIndexHtml("<html></html>")).toThrow(/landing entry or noindex/);
  });
  it("records/index.html is the v1.1.1 app (src/main.tsx), noindex, title MedBridge, same favicon and charset line as the root", () => {
    const html = read(LEGACY_HTML);
    expect(LEGACY_PATH).toBe("/records/");
    expect(html).toContain('<script type="module" src="/src/main.tsx"></script>');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow, noarchive" />');
    expect(html).toContain("<title>MedBridge</title>");
    expect(html).toContain('<meta charset="UTF-8" />'); // where the CSP meta tag is put by vite.config.ts
    expect(html).not.toContain('name="description"');
  });
  it("vite builds records/index.html in every multi-page build and the landing root only with VITE_ROOT_LANDING=1", () => {
    const v = read("vite.config.ts");
    expect(v).toContain('records: "records/index.html"');
    expect(v).toContain('process.env.VITE_ROOT_LANDING === "1" && !review && !single && process.env.VITE_DEMO_ENV !== "1"');
    expect(v).toContain("__ROOT_LANDING__: JSON.stringify(rootLanding)");
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["build:demo"]).toContain("VITE_DEMO=1 VITE_ROOT_LANDING=1 vite build --outDir dist-demo");
    expect(scripts["build:demo"]).toContain("check-bundle.mjs dist-demo production root-landing");
    for (const k of ["build:review", "build:demo-env", "build:preview", "build:remote-test", "build"]) expect(scripts[k], k).not.toContain("VITE_ROOT_LANDING");
  });
  it("the production landing has one Sign in, to the common sign-in page (M12), and no link to /records/", () => {
    // P2: plus the fixed Get started and journey addresses on the same sign-in page (never from the URL)
    expect(landingLinks(false, true)).toEqual({ signIn: "/signin.html", start: "/signin.html?start", patient: "/signin.html?start=patient", doctor: "/signin.html?join=doctor", clinic: "/signin.html?join=clinic" });
    expect(landingLinks(true, true).signIn).toBe("/");
    expect(read("vite.config.ts")).toContain('signin: "signin.html"');
    expect(read("signin.html")).toContain('src="/src/saas/signin-entry.tsx"');
    for (const k of ["workWithUs", "partnerWithUs", "patientsCta"] as const) expect(LANDING_TEXT[k].every((x) => x.trim().length > 0), k).toBe(true);
    const src = read("src/saas/landing/Landing.tsx") + read("src/saas/landing/landingText.ts");
    expect(src).not.toMatch(/records\//);
  });
  it("the landing entry opens the public prescription check for #v=<code> at the production root only", () => {
    const e = read("src/saas/landing/landing-entry.tsx");
    expect(e).toContain("const rxCode = __ROOT_LANDING__ ? verifyCodeOfPage() : null;");
    expect(e).toContain('import("../clinical/verifyEntry")');
  });
  it("the patient workspace's device screen links to /records/ (the only way in from the SaaS)", () => {
    const d = read("src/saas/legacy/DeviceRecords.tsx");
    expect(d).toContain("href={`${import.meta.env.BASE_URL}records/`}");
    expect(d).toContain('data-testid="lg-open-v1"');
  });
});
