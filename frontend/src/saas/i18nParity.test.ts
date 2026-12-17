// M10 Phase 4 (O10): every SaaS text table has English, Telugu and Hindi filled in, with the same {placeholders}
// in all three, and no em or en dash. Walks every exported text table of the SaaS screens (T3 tuples
// [en, te, hi], { en, te, hi } records, and the English-keyed [te, hi] tables of the admin and doctor screens).
// Entries that are English-only by design (the retired AI-written notes, whose English is empty) are listed.
import { describe, expect, it } from "vitest";
import { EDUCATIONAL, emergencyEdu, emergencyText } from "./patient/emergency";

const MODULES = import.meta.glob(["./**/*Text.ts", "./**/i18n.ts", "./**/text.ts", "./**/*text.ts", "./patient/emergency.ts", "!./**/*.test.ts"], { eager: true }) as Record<string, Record<string, unknown>>;

// English is empty on purpose: a Telugu or Hindi-only note (no longer drawn in navigation, O10).
const EN_EMPTY_BY_DESIGN = /(^|\.)aiNote(\.|$)/;

type Entry = { where: string; en: string; te: string; hi: string };
const isStr = (v: unknown): v is string => typeof v === "string";

function walk(v: unknown, where: string, out: Entry[], keyIsEnglish = false, seen = new Set<unknown>()): void {
  if (v === null || typeof v !== "object" || seen.has(v)) return;
  seen.add(v);
  if (Array.isArray(v)) {
    if (v.length === 3 && v.every(isStr) && !v.every((s) => /^[a-z]{2}$/.test(s))) out.push({ where, en: v[0], te: v[1], hi: v[2] });
    else if (keyIsEnglish && v.length === 2 && v.every(isStr)) out.push({ where, en: where.split(".").slice(2).join("."), te: v[0], hi: v[1] });
    else v.forEach((x, i) => walk(x, `${where}[${i}]`, out, false, seen));
    return;
  }
  const o = v as Record<string, unknown>;
  if (isStr(o.en) && isStr(o.te) && isStr(o.hi)) {
    out.push({ where, en: o.en, te: o.te, hi: o.hi });
    return;
  }
  const vals = Object.values(o);
  const english = vals.length > 0 && vals.every((x) => Array.isArray(x) && x.length === 2 && x.every(isStr));
  for (const [k, x] of Object.entries(o)) walk(x, `${where}.${k}`, out, english, seen);
}

const ENTRIES: Entry[] = (() => {
  const out: Entry[] = [];
  for (const [file, mod] of Object.entries(MODULES)) for (const [name, v] of Object.entries(mod)) walk(v, `${file}.${name}`, out);
  return out;
})();

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("EN / TE / HI key parity across the SaaS text tables (M10 Phase 4, O10)", () => {
  it("finds the text tables of every workspace, sign-in and landing", () => {
    const files = Object.keys(MODULES);
    for (const f of ["./patient/ptText.ts", "./family/famText.ts", "./clinical/drText.ts", "./admin/adText.ts", "./auth/authText.ts", "./landing/landingText.ts", "./signinText.ts", "./shell/i18n.ts", "./patient/v2/text.ts"]) expect(files, f).toContain(f);
    expect(ENTRIES.length).toBeGreaterThan(1500);
  });

  it("every entry has Telugu and Hindi filled in", () => {
    const bad = ENTRIES.filter((e) => !EN_EMPTY_BY_DESIGN.test(e.where) && e.en.trim() !== "" && (e.te.trim() === "" || e.hi.trim() === "")).map((e) => e.where);
    expect(bad).toEqual([]);
  });

  it("every entry uses the same {placeholders} in English, Telugu and Hindi", () => {
    const bad = ENTRIES.filter((e) => !EN_EMPTY_BY_DESIGN.test(e.where) && (holes(e.te) !== holes(e.en) || holes(e.hi) !== holes(e.en))).map((e) => `${e.where}: ${holes(e.en)} | ${holes(e.te)} | ${holes(e.hi)}`);
    expect(bad).toEqual([]);
  });

  it("no em or en dash in any language", () => {
    const bad = ENTRIES.filter((e) => /[\u2013\u2014]/.test(e.en + e.te + e.hi)).map((e) => e.where);
    expect(bad).toEqual([]);
  });

  it("the medical safety disclosures (educational only, emergency line) are present in English, Telugu and Hindi", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      expect(EDUCATIONAL[lang].trim().length, lang).toBeGreaterThan(10);
      for (const c of ["IN", null]) {
        expect(emergencyEdu(c, lang).trim().length, `${lang} ${c}`).toBeGreaterThan(10);
        expect(emergencyText(c, lang).trim().length, `${lang} ${c}`).toBeGreaterThan(10);
      }
      expect(emergencyEdu("IN", lang)).toContain("112");
    }
    expect(EDUCATIONAL.te).not.toBe(EDUCATIONAL.en);
    expect(EDUCATIONAL.hi).not.toBe(EDUCATIONAL.en);
    expect(emergencyEdu("IN", "te")).not.toBe(emergencyEdu("IN", "en"));
    expect(emergencyEdu("IN", "hi")).not.toBe(emergencyEdu("IN", "en"));
  });
});
