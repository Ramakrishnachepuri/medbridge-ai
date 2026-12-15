// M9 WP-O: the precache list of /sw.js comes from the bundle: SaaS pages and what they load, never
// /api/, source maps or workers; heavy on-device engines left out; one version per build.
import { describe, expect, it } from "vitest";
import { type BundleLike, manifestFromBundle } from "./swPlugin";

const html = (entry: string, css = "assets/ui-1.css") => `<!doctype html><link rel="icon" href="/favicon.svg" /><script type="module" src="/assets/${entry}"></script><link rel="modulepreload" href="/assets/ui-1.js"><link rel="stylesheet" href="/${css}"><a href="https://medlineplus.gov/">x</a>`;
const chunk = (fileName: string, imports: string[] = [], dynamicImports: string[] = [], moduleIds: string[] = ["/src/saas/x.ts"], css: string[] = []) => ({ type: "chunk" as const, fileName, imports, dynamicImports, moduleIds, viteMetadata: { importedCss: new Set(css), importedAssets: new Set<string>() } });
const asset = (fileName: string, source = "") => ({ type: "asset" as const, fileName, source });

function bundle(extra: BundleLike = {}): BundleLike {
  const b: BundleLike = {
    "patient.html": asset("patient.html", html("entry-1.js")),
    "doctor.html": asset("doctor.html", html("entry-1.js")),
    "index.html": asset("index.html", html("main-1.js")),
    "assets/entry-1.js": chunk("assets/entry-1.js", ["assets/ui-1.js"], ["assets/Ask-1.js", "assets/pdf-1.js"]),
    "assets/ui-1.js": chunk("assets/ui-1.js", [], [], ["/src/app/ui/kit.tsx"], ["assets/ui-1.css"]),
    "assets/Ask-1.js": chunk("assets/Ask-1.js"),
    "assets/pdf-1.js": chunk("assets/pdf-1.js", [], [], ["/node_modules/pdfjs-dist/build/pdf.mjs"]),
    "assets/main-1.js": chunk("assets/main-1.js", ["assets/v1-only.js"]),
    "assets/v1-only.js": chunk("assets/v1-only.js"),
    "assets/ui-1.css": asset("assets/ui-1.css", "@font-face{src:url(/assets/inter-1.woff2) format('woff2'),url(/assets/inter-1.woff) format('woff')}"),
    "assets/inter-1.woff2": asset("assets/inter-1.woff2"),
    "assets/inter-1.woff": asset("assets/inter-1.woff"),
    "assets/pdf.worker-1.mjs": asset("assets/pdf.worker-1.mjs"),
  };
  return { ...b, ...extra };
}

describe("manifestFromBundle", () => {
  it("non-review build: workspace pages and their files; the v1 root page and its files are not precached", () => {
    const m = manifestFromBundle(bundle(), "/", false);
    expect(m.files).toEqual(["/patient.html", "/doctor.html", "/assets/Ask-1.js", "/assets/entry-1.js", "/assets/inter-1.woff2", "/assets/ui-1.css", "/assets/ui-1.js", "/favicon.svg"]);
    expect(m.files).not.toContain("/index.html");
    expect(m.files.some((f) => f.includes("pdf"))).toBe(false);
    expect(m.routes).toContainEqual(["/patient/", "/patient.html"]);
    expect(m.routes.some((r) => r[0] === "/")).toBe(false);
    expect(m.version).toMatch(/^[0-9a-f]{16}$/);
  });
  it("review build: the common sign-in root is precached and answers /", () => {
    const m = manifestFromBundle(bundle(), "/", true);
    expect(m.files).toContain("/index.html");
    expect(m.files).toContain("/assets/main-1.js");
    expect(m.routes).toContainEqual(["/", "/index.html"]);
  });
  it("a sub-path base", () => {
    const m = manifestFromBundle(bundle(), "/medbridge-ai/", false);
    expect(m.files[0]).toBe("/medbridge-ai/patient.html");
    expect(m.routes).toContainEqual(["/medbridge-ai/patient/", "/medbridge-ai/patient.html"]);
  });
  it("a new build (any page or file changed) gets a new version", () => {
    const a = manifestFromBundle(bundle(), "/", false).version;
    const b = manifestFromBundle(bundle({ "patient.html": asset("patient.html", html("entry-1.js") + "<!-- v2 -->") }), "/", false).version;
    expect(a).not.toBe(b);
    expect(manifestFromBundle(bundle(), "/", false).version).toBe(a);
  });
  it("refuses to precache anything under /api/, a source map or a worker module", () => {
    expect(() => manifestFromBundle(bundle({ "assets/entry-1.js": chunk("assets/entry-1.js", ["api/v2/me"]), "api/v2/me": asset("api/v2/me") }), "/", false)).toThrow(/refusing/);
    expect(() => manifestFromBundle(bundle({ "assets/entry-1.js": chunk("assets/entry-1.js", ["assets/x.js.map"]), "assets/x.js.map": asset("assets/x.js.map") }), "/", false)).toThrow(/refusing/);
  });
  it("fails without the patient page", () => {
    const b = bundle();
    delete b["patient.html"];
    expect(() => manifestFromBundle(b, "/", false)).toThrow(/patient\.html/);
  });
});
