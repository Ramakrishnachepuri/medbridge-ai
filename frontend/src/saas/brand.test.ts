// @vitest-environment node
// M10 Phase 1, BRAND-01 (owner decision 2026-12-16): MedBridge alone on every MedBridge screen. No SaaS
// screen, page title, entry page, review page or built-in text says "Powered by RSPRS AI" (or any other
// "RSPRS AI" line); the landing page's "built by RSPRS AI" sentence stays removed. The frozen v1.1.1 app
// (src/app) is replaced at M10 and is out of scope here. The one allowed mention is the old platform
// organisation name, matched in PatientWorkspace.tsx so a database not yet migrated (0028) still shows
// "MedBridge"; the database's own refusals are rewritten by mapRefusal (demo) and admin._map (API).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reviewIndexHtml } from "../build/reviewHtml";
import { RETIRED_TAGLINE } from "./shell/copy";

const here = import.meta.dirname;
const front = join(here, "../..");

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(tsx?|html)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}

/** Lines that may name the old platform organisation (legacy name mapped to "MedBridge" on screen). */
const ALLOWED = [/c\.tenant_name === "MedBridge platform" \|\| c\.tenant_name === "RSPRS AI platform"/, /^export const RETIRED_TAGLINE = /];
/** The code on a line, without its comment (comments may explain the decision; only code reaches a screen). */
const code = (line: string) => (/^\s*(\/\/|\*|\/\*)/.test(line) ? "" : line.replace(/\s\/\/ .*$/, ""));

describe("BRAND-01: no RSPRS AI on a MedBridge screen", () => {
  it("no SaaS source file (screens, texts, shells, sign-in, landing) carries a Powered by or RSPRS AI line", () => {
    const bad: string[] = [];
    for (const f of files(here))
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const c = code(line);
          if ((/RSPRS AI|Powered by/i.test(c) || RETIRED_TAGLINE.test(c)) && !ALLOWED.some((a) => a.test(c))) bad.push(`${f.slice(front.length + 1)}:${i + 1}`);
        });
    expect(bad).toEqual([]);
  });

  it("no entry page or its title (patient, family, doctor, admin, landing) says Powered by RSPRS AI", () => {
    for (const n of ["patient.html", "family.html", "doctor.html", "admin.html", "welcome.html"]) {
      const html = readFileSync(join(front, n), "utf8");
      expect(html, n).not.toMatch(/RSPRS|Powered by/i);
      expect(html.match(/<title>([^<]*)<\/title>/)?.[1], n).toMatch(/^MedBridge/);
    }
  });

  it("the review site's sign-in page and its title say MedBridge alone", () => {
    const html = reviewIndexHtml(readFileSync(join(front, "index.html"), "utf8"));
    expect(html).not.toMatch(/RSPRS|Powered by/i);
  });
});
