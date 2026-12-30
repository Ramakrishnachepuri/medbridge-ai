// UAT QA D7 regression: the Reports period select (clinic admin and platform admin Home) showed
// "Last 30 days" in English on the Telugu and Hindi screens: the option text was plain JSX.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ax } from "./adText";

describe("Reports period choices are in the chosen language (UAT QA D7)", () => {
  it("English keeps the words; Telugu and Hindi are in their scripts with the number", () => {
    for (const d of [7, 30, 90, 365]) {
      expect(ax("en", "Last {d} days", { d })).toBe(`Last ${d} days`);
      const te = ax("te", "Last {d} days", { d });
      const hi = ax("hi", "Last {d} days", { d });
      expect(te).toContain(String(d));
      expect(hi).toContain(String(d));
      expect(te).toMatch(/[\u0C00-\u0C7F]/);
      expect(hi).toMatch(/[\u0900-\u097F]/);
      for (const s of [te, hi]) expect(s).not.toMatch(/Last|days|\{d\}/);
    }
  });
  it("the period select takes its option text from ax, not plain English", () => {
    const src = readFileSync(join(__dirname, "AdminWorkspace.tsx"), "utf8");
    const sel = src.slice(src.indexOf('data-testid="analytics-days"'), src.indexOf("</select>", src.indexOf('data-testid="analytics-days"')));
    expect(sel).toContain('ax(lang, "Last {d} days", { d })');
    expect(sel).not.toMatch(/>\s*Last \{d\} days\s*</);
  });
});
