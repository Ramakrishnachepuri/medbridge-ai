// M10 final (UI track, E3 and the data/i18n.json placeholders): frontend/src/app and data/i18n.json stay frozen
// (v1.1.1, rule: zero diff), so their two old strings are left in place and this test proves the SaaS pages never
// show them. It follows every import from the three SaaS entry points (workspace pages, review sign-in page,
// landing page) and checks what those modules can reach:
// 1. the v1.1.1 emergency placeholders (emergency_body, emergency_topic_note: "Call 911 ... 112 or 108 ...") are
//    read by no reached module, and the one reached reader of data/i18n.json takes only emergency_title;
// 2. "Powered by RSPRS AI" is in two reached frozen modules only (the unused brand_powered string and
//    applySaasBrand's title), no reached SaaS module reads brand_powered, and every entry that calls
//    applySaasBrand() sets its own page title right after it, so that title is never left on screen.
// The decision left to the owner (allow a src/app change at the cutover, or keep it frozen until v1.1.1 retires)
// is in m10/final/UI-REPORT.md.
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "..");
const ENTRIES = ["saas/entry.tsx", "saas/signin-entry.tsx", "saas/landing/landing-entry.tsx"].map((p) => resolve(SRC, p));
const SPEC = /(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null; // packages
  const base = resolve(dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (existsSync(c) && !c.endsWith("/")) {
    try {
      readFileSync(c);
      return c;
    } catch {
      /* a folder */
    }
  }
  return null;
}

function reached(): Map<string, string> {
  const seen = new Map<string, string>();
  const todo = [...ENTRIES];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    const text = readFileSync(f, "utf8");
    seen.set(f, text);
    if (!/\.(tsx?|mjs|js)$/.test(f)) continue;
    for (const m of text.matchAll(SPEC)) {
      const r = resolveSpec(f, m[1] ?? m[2] ?? m[3]);
      if (r && !/\.css$/.test(r)) todo.push(r);
    }
  }
  return seen;
}

/** The retired tagline, built from its words so this file carries no such line itself (brand.test.ts scans SaaS sources). */
const TAGLINE = new RegExp(["Powered", "by", "RSPRS"].join(" "));
const rel = (f: string) => relative(resolve(SRC, ".."), f);

describe("frozen v1.1.1 strings are never shown by a SaaS page (E3, i18n.json placeholders)", () => {
  const mods = reached();
  const code = [...mods].filter(([f]) => /\.(tsx?)$/.test(f) && !/\.test\.tsx?$/.test(f));

  it("follows the whole SaaS import graph (sanity)", () => {
    expect(code.length).toBeGreaterThan(150);
    expect(code.some(([f]) => f.endsWith("saas/patient/MedicinesSection.tsx"))).toBe(true);
    expect(code.some(([f]) => f.endsWith("saas/legal/LegalView.tsx"))).toBe(true);
  });

  it("no reached module reads the 911 / 112 / 108 placeholders; the one reader of data/i18n.json takes the title only", () => {
    const users = code.filter(([, t]) => /emergency_body|emergency_topic_note/.test(t)).map(([f]) => rel(f));
    expect(users).toEqual([]);
    for (const f of ["src/app/lib/answer.ts", "src/app/lib/emergency.ts", "src/demo/backend.ts"]) expect(code.map(([x]) => rel(x)), f).not.toContain(f);
    const readers = code.filter(([, t]) => /data\/i18n\.json/.test(t)).map(([f]) => rel(f));
    // src/demo/data.ts holds the file for src/demo/i18n.ts, a lookup by key that the reached report reader uses for
    // its own keys; the two placeholder keys are named by no reached module (checked above), so it never returns them
    expect(readers.sort()).toEqual(["src/demo/data.ts", "src/saas/patient/emergency.ts"]);
    const em = mods.get(resolve(SRC, "saas/patient/emergency.ts"))!;
    expect([...em.matchAll(/\.strings\.(\w+)/g)].map((m) => m[1])).toEqual(["emergency_title"]);
  });

  it("the retired tagline sits only in two frozen modules; no SaaS module reads brand_powered; every applySaasBrand() is followed by the page's own title", () => {
    const holders = code.filter(([, t]) => TAGLINE.test(t)).map(([f]) => rel(f)).sort();
    expect(holders).toEqual(["src/app/i18n/strings.ts", "src/app/lib/brandName.ts"]);
    expect(code.filter(([f, t]) => !f.endsWith("app/i18n/strings.ts") && /brand_powered/.test(t)).map(([f]) => rel(f))).toEqual([]);
    for (const [f, t] of code) {
      if (!/^\s*applySaasBrand\(\);/m.test(t)) continue;
      const after = t.slice(t.search(/^\s*applySaasBrand\(\);/m));
      expect(after, rel(f)).toMatch(/^\s*applySaasBrand\(\);\s*\n(?:\s*\/\/[^\n]*\n)*\s*(?:if \(SAAS_BRANDED\) )?document\.title = /);
    }
  });
});
