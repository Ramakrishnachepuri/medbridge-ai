// @vitest-environment node
// M9 UAT-02: emergency numbers by country, from the v1.1.1 table (data/emergency.json). The browser
// gives the same texts as backend/medbridge/saas/emergency.py (fixture written by Python), official
// numbers only, and no number at all when the country is not known.
import { describe, expect, it } from "vitest";
import fx from "../../../../data/synthetic/emergency-parity.json";
import { countryFor, EDUCATIONAL, emergencyEdu, emergencyNumbers, emergencyText, pregnancyLine, topicNote, usSourceNote } from "./emergency";

type Case = { country: string | null; lang: "en" | "te" | "hi"; numbers: string[]; emergency: string; edu: string; topic: string; us_source: string | null; pregnancy: string };
const CASES = (fx as { cases: Case[] }).cases;

describe("emergency numbers", () => {
  it.each(CASES.map((c) => [c.country ?? "unknown", c.lang, c] as const))("same texts as Python: %s %s", (_c, _l, c) => {
    expect({
      country: c.country,
      lang: c.lang,
      numbers: emergencyNumbers(c.country),
      emergency: emergencyText(c.country, c.lang),
      edu: emergencyEdu(c.country, c.lang),
      topic: topicNote(c.country, c.lang),
      us_source: usSourceNote("If you have chest pain, call 911.", c.country, c.lang),
      pregnancy: pregnancyLine(c.country, c.lang),
    }).toEqual(c);
  });
  it("the country is the patient's confirmed one only", () => {
    expect([countryFor(true), countryFor(false), countryFor(null)]).toEqual(["IN", null, null]);
  });
  it("each country names only its own numbers; unknown names none", () => {
    for (const l of ["en", "te", "hi"] as const) {
      const india = emergencyText("IN", l);
      expect([india.includes("112"), india.includes("108"), india.includes("911"), india.includes("999")]).toEqual([true, true, false, false]);
      const us = emergencyText("US", l);
      expect([us.includes("911"), us.includes("108"), us.includes("112")]).toEqual([true, false, false]);
      const gb = emergencyText("GB", l);
      expect([gb.includes("999"), gb.includes("112"), gb.includes("911"), gb.includes("108")]).toEqual([true, true, false, false]);
      for (const t of [emergencyText(null, l), emergencyEdu(null, l), topicNote(null, l), pregnancyLine(null, l), emergencyText("FR", l)]) expect(/\d/.test(t)).toBe(false);
    }
  });
  it("plain words, no em dash", () => {
    for (const c of CASES) for (const t of [c.emergency, c.edu, c.topic, c.pregnancy, c.us_source ?? ""]) expect(t).not.toMatch(/\u2014|\u2013/);
    for (const t of Object.values(EDUCATIONAL)) expect(t).not.toMatch(/\u2014/);
  });
});
