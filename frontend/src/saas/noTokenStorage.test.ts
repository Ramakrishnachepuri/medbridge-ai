// M9 DEC-7 static check: the SaaS web client keeps auth tokens in memory only. No file under src/saas
// (the SaaS workspaces, the review sign-in and the HTTP client) may touch localStorage, sessionStorage,
// IndexedDB or document.cookie, and HttpClient keeps its tokens in a private field. The built bundles
// get the same rule from scripts/check-bundle.mjs (token names next to a storage API), and the review
// e2e (e2e-review/session.spec.ts) scans the real storage after sign-in and after a reload.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname);
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) files.push(p);
  }
};
walk(ROOT);
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("no auth token in browser storage (DEC-7)", () => {
  it("finds the SaaS sources", () => {
    expect(files.some((f) => f.endsWith("http.ts"))).toBe(true);
    expect(files.length).toBeGreaterThan(20);
  });

  it("no SaaS source uses localStorage, sessionStorage, IndexedDB or document.cookie", () => {
    const bad = files.filter((f) => /\b(localStorage|sessionStorage|indexedDB|IDBFactory|document\.cookie)\b/.test(code(readFileSync(f, "utf8"))));
    expect(bad).toEqual([]);
  });

  it("HttpClient keeps tokens in a private in-memory field only", () => {
    const src = code(readFileSync(join(ROOT, "http.ts"), "utf8"));
    expect(src).toMatch(/private tokens: Tokens \| null = null;/);
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|caches\.open|document\.cookie)\b/);
    expect(src).not.toMatch(/refresh_token/);
  });
});
