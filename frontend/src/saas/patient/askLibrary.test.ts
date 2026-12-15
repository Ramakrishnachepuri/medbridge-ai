// @vitest-environment node
// M9 UAT-02: the demo environment's Ask MedBridge gives the same patient answers as the API's keyword
// path (backend/medbridge/saas/ask_library.py), every eval question finds its topic, and no answer
// repeats a sentence or a source.
import { describe, expect, it } from "vitest";
import parity from "../../../../data/synthetic/patient-ask-parity.json";
import evalSet from "../../../../data/synthetic/ask-relevance-eval.json";
import { askPatient, cleanLines, nearDuplicate, sentences } from "./askLibrary";

type Case = { lang: string; country: string | null; question: string; expected: { covered: boolean; route: string; urls: string[]; answer: string } };

describe("patient Ask MedBridge (browser port)", () => {
  it.each((parity as { cases: Case[] }).cases.map((c) => [c.lang, c.country ?? "unknown", c.question, c] as const))("parity [%s, %s] %s", (_l, _c, _q, c) => {
    const r = askPatient(c.question, c.lang, c.country);
    expect({ covered: r.covered, route: r.route, urls: r.citations.map((x) => x.url), answer: r.answer }).toEqual(c.expected);
  });

  it("relevance eval: the first source is the expected topic (or the library says it does not cover it)", () => {
    const { cases, thresholds } = evalSet as { cases: { lang: string; q: string; expect: string }[]; thresholds: { first_source: Record<string, number>; answer_in_chosen_script: number } };
    expect(cases.length).toBeGreaterThanOrEqual(30);
    const wrong = cases.filter((c) => {
      const r = askPatient(c.q, c.lang, "IN");
      return (r.covered ? r.citations[0].url : "not_covered") !== c.expect;
    });
    for (const [lang, need] of Object.entries(thresholds.first_source)) {
      const n = cases.filter((c) => c.lang === lang).length;
      expect((n - wrong.filter((c) => c.lang === lang).length) / n, lang).toBeGreaterThanOrEqual(need);
    }
    const indic = cases.filter((c) => c.lang !== "en" && c.expect !== "not_covered");
    const inScript = indic.filter((c) => (c.lang === "te" ? /[\u0c00-\u0c7f]/ : /[\u0900-\u097f]/).test(askPatient(c.q, c.lang, "IN").answer));
    expect(inScript.length / indic.length).toBeGreaterThanOrEqual(thresholds.answer_in_chosen_script);
    expect(wrong).toEqual([]);
  });

  it("no answer repeats a sentence or cites the same section twice", () => {
    for (const c of (parity as { cases: Case[] }).cases) {
      const r = askPatient(c.question, c.lang, c.country);
      const sents = r.answer.split(/\s*\[\d+\]\s*|(?<=[.!?।])\s+|\n/).map((s) => s.trim()).filter((s) => s.length > 15);
      for (let i = 0; i < sents.length; i++) for (let j = i + 1; j < sents.length; j++) expect(nearDuplicate(sents[i], sents[j]), `${c.question}: ${sents[i]}`).toBe(false);
      const keys = r.citations.map((x) => `${x.url} ${x.section}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("cleaning: list items stored twice by the page parser appear once; a list is joined to its intro", () => {
    expect(cleanLines("Intro:\n A item\nA item\nB item")).toEqual(["Intro:", "A item", "B item"]);
    expect(sentences("Causes include:\nAsthma\nAllergies\nSmoking")).toEqual(["Causes include: asthma, allergies, smoking."]);
    expect(sentences("This sentence has no list after it:")).toEqual([]);
  });
});
