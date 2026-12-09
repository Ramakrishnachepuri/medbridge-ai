// Key medical terms (data/medical_glossary.json, also used in the AI prompt): the app's own Telugu and
// Hindi text, the saved MedlinePlus summaries and the lab explanations must not contain a word known to
// be wrong for a term (the live Hindi LDL answer of 2026-12-09 said "वैट" for fat). The translation
// label stays on screen. Written with AI help, not reviewed by a medical translator.
import { describe, expect, it } from "vitest";
import catalog from "../../../../data/lab_catalog.json";
import i18n from "../../../../data/i18n.json";
import glossary from "../../../../data/medical_glossary.json";
import topics from "../../../../data/topics.json";
import { STRINGS } from "./strings";

type Term = { en: string; te: string; hi: string; avoid?: { te?: string[]; hi?: string[] } };
const TERMS = (glossary as { terms: Term[] }).terms;
const KEY = ["cholesterol", "LDL", "HDL", "fat", "blood sugar", "HbA1c", "haemoglobin", "thyroid", "kidney", "liver", "blood pressure", "dose", "side effect"];

function texts(lang: "te" | "hi"): [string, string][] {
  const out: [string, string][] = Object.entries(STRINGS).map(([k, e]) => [`strings.ts ${k}`, e[lang]]);
  for (const tp of (topics as { topics: { title: string; summary?: Record<string, string> }[] }).topics) if (tp.summary?.[lang]) out.push([`topics.json ${tp.title}`, tp.summary[lang]]);
  for (const [k, e] of Object.entries((i18n as { strings: Record<string, Record<string, string>> }).strings)) if (typeof e[lang] === "string") out.push([`i18n.json ${k}`, e[lang]]);
  out.push(["lab_catalog.json", JSON.stringify(catalog)]);
  return out;
}

describe("medical terms in Telugu and Hindi", () => {
  it("the glossary has every key term in English, Telugu and Hindi", () => {
    const have = new Set(TERMS.map((t) => t.en));
    expect(KEY.filter((k) => !have.has(k))).toEqual([]);
    for (const t of TERMS) expect(Boolean(t.te && t.hi), t.en).toBe(true);
    expect(TERMS.find((t) => t.en === "fat")?.avoid?.hi).toContain("वैट");
  });

  it("no UI string, saved summary or lab explanation uses a known-wrong term", () => {
    const bad: string[] = [];
    for (const lang of ["te", "hi"] as const) {
      const all = texts(lang);
      expect(all.length).toBeGreaterThan(400);
      for (const t of TERMS) for (const w of t.avoid?.[lang] ?? []) for (const [where, s] of all) if (s.includes(w)) bad.push(`${where} [${lang}]: ${w} (${t.en})`);
    }
    expect(bad).toEqual([]);
  });

  it("keeps the 'AI-written, not yet reviewed by a medical translator' label", () => {
    expect(STRINGS.ai_translation_note.te).toContain("AI");
    expect(STRINGS.ai_translation_note.hi).toContain("AI");
    expect(STRINGS.ai_translation_note.hi).toContain("अनुवादक");
  });
});
