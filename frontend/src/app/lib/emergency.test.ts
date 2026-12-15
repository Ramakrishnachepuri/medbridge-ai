import { describe, expect, it } from "vitest";
import { COUNTRIES } from "./country";
import { emergencyEdu, emergencyMessage, emergencyNumbers, localizeEmergency, topicNote, usSourceNote } from "./emergency";
import { t } from "../../demo/i18n";

const DIGITS = /[0-9\u0966-\u096F\u0C66-\u0C6F]/;
const LANGS = ["en", "te", "hi"] as const;
const SCRIPT = { te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/ } as const;

describe("emergency text per country", () => {
  const expectNums: Record<string, string[]> = { IN: ["112", "108", "14416"], US: ["911", "988"], CA: ["911", "988"], GB: ["999", "112"], AU: ["000"], AE: ["998", "999"], SG: ["995"] };
  for (const c of COUNTRIES)
    for (const lang of LANGS)
      it(`${c} ${lang}`, () => {
        const m = emergencyMessage(c, lang);
        for (const n of expectNums[c]) expect(m).toContain(n);
        expect(m.startsWith(t("emergency_title", lang))).toBe(true);
        expect(m).not.toContain("—");
        if (lang !== "en") expect(m).toMatch(SCRIPT[lang]);
        expect(emergencyNumbers(c).length).toBeGreaterThan(0);
        expect(topicNote(c, lang)).toContain(expectNums[c][0]);
      });
  it("India never shows 911, the US never shows 108", () => {
    expect(emergencyMessage("IN", "en")).not.toContain("911");
    expect(emergencyMessage("US", "en")).not.toContain("108");
  });
});

describe("no confirmed country: never any number, never omitted", () => {
  for (const lang of LANGS)
    it(lang, () => {
      for (const s of [emergencyMessage(null, lang), topicNote(null, lang), emergencyEdu(null, lang)]) {
        expect(s.trim().length).toBeGreaterThan(10);
        expect(s).not.toMatch(DIGITS);
        expect(s).not.toContain("—");
      }
      expect(emergencyNumbers(null)).toEqual([]);
    });
});

describe("replies made on the device", () => {
  const base = { sections: { general: "", from_your_data: null }, citations: [], language: "en" as const, mode: "emergency" as const };
  it("emergency reply text follows the country", () => {
    const r = localizeEmergency({ ...base, answer: "x 108 911", emergency: true, emergency_message: "x" }, "en", null);
    expect(r.answer).not.toMatch(DIGITS);
    expect(r.emergency_message).toBe(r.answer);
    expect(localizeEmergency({ ...base, answer: "x", emergency: true }, "hi", "IN").answer).toContain("108");
  });
  it("urgent-topic note is replaced", () => {
    const old = t("emergency_topic_note", "en");
    const r = localizeEmergency({ ...base, mode: "fallback" as never, answer: `${old}\n\nHeart attack ...`, emergency: false, sections: { general: `${old}\n\nHeart attack ...`, from_your_data: null } }, "en", null);
    expect(r.answer.startsWith(topicNote(null, "en"))).toBe(true);
    expect(r.answer.split("\n\n")[0]).not.toMatch(DIGITS);
  });
});

describe("US source note under quoted text that says 911 (v1.1.1)", () => {
  const src = "If you think that you or someone else is having a stroke, call 911 right away. [1]";
  const base = { mode: "fallback" as never, citations: [], emergency: false, language: "en" as never };
  for (const lang of LANGS) {
    it(`unknown country: note without any number (${lang})`, () => {
      const n = usSourceNote(src, null, lang)!;
      expect(n.length).toBeGreaterThan(10);
      expect(n).not.toMatch(DIGITS);
      expect(n).not.toContain("—");
      if (lang !== "en") expect(n).toMatch(SCRIPT[lang]);
    });
    it(`India: note names 112 or 108 (${lang})`, () => {
      const n = usSourceNote(src, "IN", lang)!;
      expect(n).toContain("112");
      expect(n).toContain("108");
      expect(n).not.toContain("911");
    });
    it(`US or no 911: no note (${lang})`, () => {
      expect(usSourceNote(src, "US", lang)).toBeNull();
      expect(usSourceNote("Call your doctor. Code 9110.", "IN", lang)).toBeNull();
      expect(usSourceNote("Call your doctor.", null, lang)).toBeNull();
    });
  }
  it("the quoted text is kept and the note goes under it, once", () => {
    const r = localizeEmergency({ ...base, answer: src, sections: { general: src, from_your_data: null } }, "en", "GB");
    expect(r.sections.general.startsWith(src)).toBe(true);
    expect(r.sections.general.endsWith(usSourceNote(src, "GB", "en")!)).toBe(true);
    expect(r.answer).toBe(r.sections.general);
    const again = localizeEmergency(r, "en", "GB");
    expect(again.sections.general).toBe(r.sections.general);
  });
  it("our own topic note's 911 (Canada) does not count as source text", () => {
    const old = t("emergency_topic_note", "en");
    const r = localizeEmergency({ ...base, answer: `${old} Heart attack basics. [1]`, sections: { general: `${old} Heart attack basics. [1]`, from_your_data: null } }, "en", "CA");
    expect(r.sections.general).not.toContain("This source is from the US");
  });
  it("from_your_data stays after the general part", () => {
    const r = localizeEmergency({ ...base, answer: `${src}\n\nYour HbA1c 6.4`, sections: { general: src, from_your_data: "Your HbA1c 6.4" } }, "hi", null);
    expect(r.answer.endsWith("Your HbA1c 6.4")).toBe(true);
    expect(r.answer).toContain(usSourceNote(src, null, "hi")!);
  });
});
