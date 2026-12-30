// UAT QA D8 regression: the Schedules "Length of each visit" select showed "10 minutes" ... "60 minutes" in
// English on the Telugu and Hindi screens: the option text was plain JSX. The guard also keeps every other
// <option> in the admin workspace from carrying plain English words (D7 was the same kind of slip).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ax } from "./adText";

describe("visit length choices are in the chosen language (UAT QA D8)", () => {
  it("English keeps the words; Telugu and Hindi are in their scripts with the number", () => {
    for (const n of [10, 15, 20, 30, 45, 60]) {
      expect(ax("en", "{n} minutes", { n })).toBe(`${n} minutes`);
      const te = ax("te", "{n} minutes", { n });
      const hi = ax("hi", "{n} minutes", { n });
      expect(te).toBe(`${n} నిమిషాలు`);
      expect(hi).toBe(`${n} मिनट`);
    }
  });
  it("no <option> in the admin workspace has plain English text outside ax()", () => {
    const src = readFileSync(join(__dirname, "AdminWorkspace.tsx"), "utf8");
    const plain: string[] = [];
    for (const m of src.matchAll(/<option[^>]*>([^<]*)<\/option>/g)) {
      const words = m[1].replace(/\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, "").trim();
      if (/[A-Za-z]{3,}/.test(words)) plain.push(words);
    }
    expect(plain).toEqual([]);
  });
});
