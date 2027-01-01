// WS3 (N5.1, N5.2; owner decision D7): the text size scale reaches every fixed pixel size of the screens, Small never
// goes below the 14 px floor or shrinks the touch targets, and the control's words exist in English, Telugu and Hindi.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEXT_SIZE, TEXT_SIZE_MARK } from "./textSize";

const SRC = join(__dirname, "..", "..");
const CSS = readFileSync(join(SRC, "index.css"), "utf8");
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(tsx|ts)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}
const esc = (c: string) => "." + c.replace(/:/g, "\\:").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/\./g, "\\.");

describe("text size scale (index.css)", () => {
  it("every text-[Npx] class used in src (with its sm, md, xl variant) has its scaled rule", () => {
    const used = new Set<string>();
    for (const f of files(SRC)) for (const m of readFileSync(f, "utf8").matchAll(/(?:(?:sm|md|lg|xl|2xl):)?text-\[[0-9.]+px\]/g)) used.add(m[0]);
    expect(used.size).toBeGreaterThan(20);
    const missing = [...used].filter((c) => !CSS.includes(`html[data-text-size] ${esc(c)} {`));
    expect(missing).toEqual([]);
  }, 30_000); // walks every file under src; a cold shared disk can take longer than the 5 s default
  it("one scale: Small 0.9 with the 14 px floor and no smaller spacing; Large 1.2 with the rem spacing raised", () => {
    expect(CSS).toMatch(/html\[data-text-size="small"\] \{\s*--mb-ts: 0\.9;\s*\}/);
    expect(CSS).toMatch(/html\[data-text-size="large"\] \{\s*--mb-ts: 1\.2;\s*font-size: 112\.5%;\s*\}/);
    expect(CSS).toContain("html[data-text-size] .text-\\[15px\\] {\n  font-size: max(min(15px, 14px), calc(15px * var(--mb-ts)));");
    expect(CSS).not.toMatch(/data-text-size="small"\][^{]*\{[^}]*font-size: (?!max)/);
    expect(CSS).not.toContain('data-text-size="large"] body {\n  font-size: 20px');
  });
});

describe("text size words", () => {
  it("English, Telugu and Hindi for every string, no em or en dash, three fixed marks", () => {
    for (const [k, v] of Object.entries(TEXT_SIZE)) {
      expect(v, k).toHaveLength(3);
      for (const s of v) {
        expect(s.trim().length, k).toBeGreaterThan(0);
        expect(s, k).not.toMatch(/[\u2013\u2014]/);
      }
      expect(new Set(v).size, k).toBe(3);
    }
    expect(Object.values(TEXT_SIZE_MARK)).toEqual(["A-", "A", "A+"]);
  });
});
