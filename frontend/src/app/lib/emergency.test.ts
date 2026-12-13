import { describe, expect, it } from "vitest";
import { COUNTRIES } from "./country";
import { emergencyEdu, emergencyMessage, emergencyNumbers, localizeEmergency, topicNote } from "./emergency";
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
