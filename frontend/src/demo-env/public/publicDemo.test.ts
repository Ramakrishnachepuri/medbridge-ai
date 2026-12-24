// M14 public demo (owner 2026-12-23): the build wiring, the words and the helpers, checked without a build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_DEMO_ENTRY, publicDemoCsp, publicDemoIndexHtml } from "../../build/publicDemo";
import { copyProblems } from "../../saas/shell/copy";
import { LANDING_TEXT, publicDemoUrl } from "../../saas/landing/landingText";
import { PERSONAS } from "../pglite";
import { CHOICES, parsePublicDemoHash, PUBLIC_DEMO_TEXT } from "./publicDemoText";
import { demoTitle } from "./reset";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe("public demo page", () => {
  it("index.html becomes the public demo entry: MedBridge Demo title, noindex, connect-src 'self' only", () => {
    const out = publicDemoIndexHtml(read("index.html"));
    expect(out).toContain(`src="${PUBLIC_DEMO_ENTRY}"`);
    expect(out).not.toContain("/src/main.tsx");
    expect(out).toContain("<title>MedBridge Demo</title>");
    expect(out).toContain('<meta name="robots" content="noindex, nofollow, noarchive" />');
    expect(out).toContain(publicDemoCsp());
    expect(() => publicDemoIndexHtml("<html></html>")).toThrow(/entry, title or noindex/);
  });
  it("the page policy connects to its own origin only and allows the WebAssembly database and its blob: worker", () => {
    const d = Object.fromEntries(publicDemoCsp().split("; ").map((x) => [x.split(" ")[0], x.split(" ").slice(1)]));
    expect(d["connect-src"]).toEqual(["'self'"]);
    expect(d["worker-src"]).toEqual(["'self'", "blob:"]);
    expect(d["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(publicDemoCsp()).not.toMatch(/https?:|unsafe-inline|'unsafe-eval'/);
  });
  it("build:public-demo builds with a relative base and runs both bundle guards", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["build:public-demo"]).toContain("VITE_PUBLIC_DEMO=1");
    expect(pkg.scripts["build:public-demo"]).toContain("check-bundle.mjs dist-public-demo demo && node scripts/check-public-demo.mjs dist-public-demo");
    expect(pkg.scripts["build:demo"]).toContain("check-bundle.mjs dist-demo production root-landing");
    const v = read("vite.config.ts");
    expect(v).toContain('base: single || publicDemo ? "./" : base');
    expect(v).toContain("__PUBLIC_DEMO__: JSON.stringify(publicDemo)");
  });
});

describe("public demo words and chooser", () => {
  it("three languages, none empty, translated, copy rules clean, no em or en dashes", () => {
    for (const [k, t] of Object.entries(PUBLIC_DEMO_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length, k).toBeGreaterThan(0);
        expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        expect(s, k).not.toMatch(/[\u2013\u2014]/);
      }
      if (k !== "brand") {
        expect(t[1], `${k} te`).not.toBe(t[0]);
        expect(t[2], `${k} hi`).not.toBe(t[0]);
      }
    }
    expect(PUBLIC_DEMO_TEXT.banner[0]).toBe("Demo with made-up sample data. Not a healthcare service. Please do not enter real health or personal details.");
  });
  it("five workspaces, each opening a seeded demo persona of its page", () => {
    expect(CHOICES.map((c) => c.id)).toEqual(["patient", "family", "doctor", "clinic-admin", "platform-admin"]);
    for (const c of CHOICES) expect(PERSONAS[c.ws].map((p) => p.id), c.id).toContain(c.persona);
  });
  it("reads the demo address: chooser, workspace with persona, anything else not found", () => {
    expect(parsePublicDemoHash("")).toEqual({ page: "chooser" });
    expect(parsePublicDemoHash("#/")).toEqual({ page: "chooser" });
    expect(parsePublicDemoHash("#/w/admin?as=padmin1")).toEqual({ page: "ws", ws: "admin", persona: "padmin1" });
    expect(parsePublicDemoHash("#/w/doctor")).toEqual({ page: "ws", ws: "doctor", persona: undefined });
    expect(parsePublicDemoHash("#/w/doctor?as=<x>")).toEqual({ page: "ws", ws: "doctor", persona: undefined });
    expect(parsePublicDemoHash("#/records")).toEqual({ page: "not-found" });
  });
  it("every page title says MedBridge Demo", () => {
    expect(demoTitle("MedBridge: Doctor workspace")).toBe("MedBridge Demo: Doctor workspace");
    expect(demoTitle("MedBridge")).toBe("MedBridge Demo");
    expect(demoTitle("MedBridge Demo")).toBe("MedBridge Demo");
    expect(demoTitle("Reports")).toBe("MedBridge Demo: Reports");
  });
});

describe("landing page Try the demo", () => {
  it("uses only an https address (or a local test address) and none when unset", () => {
    expect(publicDemoUrl(undefined)).toBeNull();
    expect(publicDemoUrl("")).toBeNull();
    expect(publicDemoUrl("  ")).toBeNull();
    expect(publicDemoUrl("https://medbridge-demo.onrender.com")).toBe("https://medbridge-demo.onrender.com/");
    expect(publicDemoUrl("http://127.0.0.1:4191/")).toBe("http://127.0.0.1:4191/");
    expect(publicDemoUrl("http://demo.example.com/")).toBeNull();
    expect(publicDemoUrl("javascript:alert(1)")).toBeNull();
    expect(publicDemoUrl("https://user:pw@demo.example.com/")).toBeNull();
    expect(publicDemoUrl("not a url")).toBeNull();
  });
  it("the hero, the header and the phone menu draw the button only when the address is set, and say it is a demo", () => {
    const src = read("src/saas/landing/Landing.tsx");
    expect(src).toContain("const DEMO_URL = publicDemoUrl(import.meta.env.VITE_PUBLIC_DEMO_URL as string | undefined);");
    for (const id of ["landing-demo-cta", "landing-demo-nav", "landing-menu-demo"]) {
      const at = src.indexOf(`data-testid="${id}"`);
      expect(at, id).toBeGreaterThan(0);
      expect(src.lastIndexOf("{DEMO_URL ? (", at), id).toBeGreaterThan(src.lastIndexOf(") : null}", at));
    }
    expect(LANDING_TEXT.tryDemo).toEqual(["Try the demo", "డెమో ప్రయత్నించండి", "डेमो आज़माएँ"]);
    expect(LANDING_TEXT.tryDemoNote[0]).toMatch(/demo with made-up sample data/i);
  });
});
