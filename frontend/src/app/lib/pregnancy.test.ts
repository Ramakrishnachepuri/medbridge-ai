// v1.1.1: pregnancy questions answered on the device (server asleep, 429, offline, or no server) get
// the same fixed NHS-based guidance as the server (backend/medbridge/hosted/pregnancy.py), never
// "not in the saved pages", with the emergency line for the confirmed country only.
import { describe, expect, it } from "vitest";
import type { Lang } from "../../lib/types";
import { t as baseT } from "../../demo/i18n";
import { localAnswer } from "./answer";
import { localizeEmergency } from "./emergency";
import type { Country } from "./country";
import { FEVER_URL, PREGNANCY_NOTE, SOURCE_URL, feverText, generalText, isPregnancyFever, mentionsPregnancy, pregnancyEmergencyLine } from "./pregnancy";

const FEVER: [Lang, string][] = [
  ["en", "I am pregnant and have a fever, what should I do?"],
  ["en", "Is fever in pregnancy dangerous?"],
  ["en", "I'm 20 weeks pregnant with a high temperature"],
  ["te", "నేను గర్భవతిని, జ్వరం వచ్చింది. ఏమి చేయాలి?"],
  ["te", "గర్భిణీకి జ్వరం వస్తే ప్రమాదమా?"],
  ["hi", "मैं गर्भवती हूँ और मुझे बुखार है"],
  ["hi", "गर्भावस्था में बुखार खतरनाक है?"],
  ["hi", "pregnant hoon aur bukhar hai, kya karu?"],
  ["te", "nenu pregnant, jwaram undi"],
  ["en", "garbhavati ko bukhar ho to kya kare?"],
];
const GENERAL: [Lang, string][] = [
  ["en", "Can pregnant women do yoga?"],
  ["en", "I am pregnant, can I do yoga?"],
  ["te", "గర్భధారణలో యోగా చేయవచ్చా?"],
  ["te", "nenu pregnant, yoga cheyyocha?"],
  ["hi", "गर्भावस्था में योग कर सकते हैं?"],
  ["hi", "main pregnant hoon, yoga kar sakti hoon?"],
];
const MIDWIFE: Record<Lang, string> = { en: "doctor or midwife", te: "మిడ్‌వైఫ్", hi: "मिडवाइफ़" };
const NOT_FOUND = (lang: Lang) => [baseT("outside_demo", lang, { topics: "" }).slice(0, 25), "not in my sources", "saved pages", "could not answer"];
const COUNTRIES: [Country | null, string[]][] = [["IN", ["112", "108"]], ["US", ["911"]], ["GB", ["999"]], ["AU", ["000"]], [null, []]];
const DIGITS = /[0-9०-९౦-౯]/;

describe("pregnancy detection (same patterns as the server)", () => {
  it("finds fever in pregnancy in EN/TE/HI/Hinglish/Tenglish", () => {
    for (const [, q] of FEVER) expect(isPregnancyFever(q), q).toBe(true);
    for (const s of ["pregnant with fever", "fever during pregnancy", "गर्भवती बुखार", "గర్భిణీ జ్వరం", "garbhvati bukhar", "pregnant jwaram"]) expect(isPregnancyFever(s), s).toBe(true);
  });
  it("does not fire without both, or for contraception", () => {
    for (const s of ["I have a fever", "What is pregnancy?", "गर्भनिरोधक गोली और बुखार", "What is HbA1c?", ""]) expect(isPregnancyFever(s), s).toBe(false);
    expect(mentionsPregnancy("Can pregnant women take paracetamol?")).toBe(true);
    expect(mentionsPregnancy("contraceptive pills")).toBe(false);
    expect(mentionsPregnancy(null)).toBe(false);
  });
});

describe("fixed texts", () => {
  it.each(["en", "te", "hi"] as Lang[])("no numbers, no em/en dashes, no compliance claims (%s)", (lang) => {
    for (const text of [feverText(null, lang), generalText(null, lang), PREGNANCY_NOTE[lang]]) {
      expect(text).not.toMatch(DIGITS);
      expect(text).not.toMatch(/[\u2014\u2013]/);
      for (const w of ["compliant", "HIPAA", "certified", "guarantee"]) expect(text).not.toContain(w);
    }
    expect(feverText("IN", lang)).toContain(MIDWIFE[lang]);
    expect(generalText("IN", lang)).toContain(MIDWIFE[lang]);
  });
  it("emergency line uses the confirmed country's numbers; unknown or bad code: none", () => {
    expect(pregnancyEmergencyLine("IN", "en")).toMatch(/112/);
    expect(pregnancyEmergencyLine("US", "en")).toContain("911");
    expect(pregnancyEmergencyLine("US", "en")).not.toContain("112");
    expect(pregnancyEmergencyLine(null, "en")).toBe("If you think it is a life-threatening emergency, contact your local emergency services now.");
    expect(pregnancyEmergencyLine("XX" as Country, "hi")).not.toMatch(DIGITS);
  });
  it("NHS sources", () => {
    expect(SOURCE_URL.startsWith("https://www.nhs.uk/pregnancy/")).toBe(true);
    expect(FEVER_URL.startsWith("https://www.nhs.uk/")).toBe(true);
  });
});

describe("on-device answer", () => {
  for (const [lang, q] of FEVER)
    for (const [country, nums] of COUNTRIES)
      it(`fever in pregnancy: ${lang} ${country ?? "unknown"} ${q}`, async () => {
        const r = localizeEmergency(await localAnswer(q, lang, null, country), lang, country);
        expect(r.mode).toBe("fallback");
        expect(r.provider).toBe("fixed-guidance");
        expect(r.emergency).toBe(false);
        expect(r.answer).toContain(MIDWIFE[lang]);
        for (const x of NOT_FOUND(lang)) expect(r.answer).not.toContain(x);
        expect(r.citations.map((c) => c.url)).toEqual([SOURCE_URL, FEVER_URL]);
        expect(r.notice).toBe(PREGNANCY_NOTE[lang]);
        if (nums.length) for (const n of nums) expect(r.answer).toContain(n);
        else expect(r.answer).not.toMatch(DIGITS);
        expect(r.answer).not.toMatch(/[\u2014\u2013]/);
      });
  for (const [lang, q] of GENERAL)
    for (const country of ["IN", null] as (Country | null)[])
      it(`other pregnancy question not in the saved pages: ${lang} ${country ?? "unknown"} ${q}`, async () => {
        const r = localizeEmergency(await localAnswer(q, lang, null, country), lang, country);
        expect(r.mode).toBe("fallback");
        expect(r.provider).toBe("fixed-guidance");
        expect(r.notice).toBe(PREGNANCY_NOTE[lang]);
        expect(r.answer).toContain(MIDWIFE[lang]);
        for (const x of NOT_FOUND(lang)) expect(r.answer).not.toContain(x);
        expect(r.citations).toEqual([{ title: "Pregnancy symptoms you need to get help for (NHS)", url: SOURCE_URL }]);
        if (country === "IN") expect(r.answer).toContain("112");
        else expect(r.answer).not.toMatch(DIGITS);
      });
  it("emergencies still come first", async () => {
    const r = await localAnswer("I am pregnant and having chest pain right now", "en", null, "IN");
    expect(r.mode).toBe("emergency");
  });
  it("questions without pregnancy are unchanged", async () => {
    const r = await localAnswer("What is a zebra pancreas?", "en", null, "IN");
    expect(r.provider).toBe("browser");
    expect(r.notice).toBe("not_found");
  });
});
