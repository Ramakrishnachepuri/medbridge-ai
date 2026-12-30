// Browser report reader: ranges printed per sex (port of backend round 6, saas-acc-r6 24f4e67; cases mirror
// backend/tests/test_acc_r6.py). Synthetic text only. Invariant: a value is never shown with a status taken from the
// other sex's range, and a status that depends on an unknown sex is never shown as normal.
import { describe, expect, it } from "vitest";
import { pageSex, parseLine, parseRange, parseText } from "./parse";

const HEAD = {
  en_f: "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A1   Age/Sex : 44 Y / Female\n",
  en_m: "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A2   Age/Sex : 44 Y / Male\n",
  en_x: "NovaPath Diagnostics (synthetic)\nPatient Name : SYNTHETIC PATIENT A3   Age : 44 Y\n",
  te_f: "ఆరోగ్య ల్యాబ్ (సింథటిక్)\nరోగి: సింథటిక్ రోగి B1   వయస్సు/లింగం: 39 / స్త్రీ\n",
  hi_m: "जीवन लैब (कृत्रिम)\nमरीज़: कृत्रिम मरीज़ C1   आयु/लिंग: 51 / पुरुष\n",
};
type Head = keyof typeof HEAD;

function one(text: string) {
  const { values } = parseText(text);
  expect(values, text).toHaveLength(1);
  return values[0];
}

describe("a range printed per sex uses the sex printed on the page", () => {
  it.each<[Head, string, string, string]>([
    ["en_f", "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "high", "36.0 - 46.0"],
    ["en_m", "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "normal", "40.0 - 50.0"],
    ["en_f", "Haematocrit (PCV)   50.0   %   M: 40.0-50.0 / F: 36.0-46.0", "high", "36.0 - 46.0"],
    ["en_f", "Haematocrit (PCV)   38.4   %   M: 40.0-50.0 / F: 36.0-46.0", "normal", "36.0 - 46.0"],
    ["en_f", "Hemoglobin : 16.8 g/dL (Male: 13.0-17.0, Female: 12.0-15.0)", "high", "12.0 - 15.0"],
    ["en_f", "Hemoglobin 12.5 g/dL Male: 13.0-17.0, Female: 12.0-15.0", "normal", "12.0 - 15.0"],
    ["en_m", "Hemoglobin 12.5 g/dL Male: 13.0-17.0, Female: 12.0-15.0", "low", "13.0 - 17.0"],
    ["en_m", "Uric Acid  2.9  mg/dL  F: 2.4-5.7 / M: 3.4-7.0", "low", "3.4 - 7.0"], // female pair first
    ["en_f", "Uric Acid  2.9  mg/dL  F: 2.4-5.7 / M: 3.4-7.0", "normal", "2.4 - 5.7"],
    ["te_f", "Hemoglobin 12.5 g/dL పు: 13.0-17.0 / స్త్రీ: 12.0-15.0", "normal", "12.0 - 15.0"],
    ["te_f", "Hemoglobin 16.0 g/dL పురుషులు: 13.0-17.0 / స్త్రీలు: 12.0-15.0", "high", "12.0 - 15.0"],
    ["hi_m", "Hemoglobin 12.5 g/dL पु: 13.0-17.0 / म: 12.0-15.0", "low", "13.0 - 17.0"],
    ["hi_m", "Hemoglobin 16.0 g/dL पुरुष: 13.0-17.0 / महिला: 12.0-15.0", "normal", "13.0 - 17.0"],
  ])("%s: %s -> %s", (head, line, flag, range) => {
    const v = one(HEAD[head] + line);
    expect(v.flag).toBe(flag);
    expect(v.ref?.text).toBe(range);
  });

  it("never uses the first (male) pair for a woman: held-out 8 haematocrit 50.0 and haemoglobin 16.8", () => {
    const { values } = parseText(HEAD.en_f + "Haematocrit (PCV)   50.0   %   M: 40.0-50.0 / F: 36.0-46.0\nHemoglobin  16.8  g/dL  M: 13.0-17.0 / F: 12.0-15.0");
    expect(values.map((v) => v.flag)).toEqual(["high", "high"]);
  });
});

describe("no sex on the page: a status only when both sexes agree, never normal by guess", () => {
  it.each<[string, string, string | null]>([
    ["Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0", "unknown", null], // high for a woman, normal for a man
    ["Haematocrit (PCV)   38.4   %   M: 40.0-50.0 / F: 36.0-46.0", "unknown", null], // low for a man, normal for a woman
    ["Haematocrit (PCV)   30.2   %   M: 40.0-50.0 / F: 36.0-46.0", "low", "36.0 - 46.0"], // low for either sex
    ["Haematocrit (PCV)   52.0   %   M: 40.0-50.0 / F: 36.0-46.0", "high", "40.0 - 50.0"], // high for either sex
    ["Haematocrit (PCV)   42.0   %   M: 40.0-50.0 / F: 36.0-46.0", "normal", "40.0 - 50.0"], // normal for either sex
    ["Uric Acid  2.9  mg/dL  F: 2.4-5.7 / M: 3.4-7.0", "unknown", null],
  ])("%s -> %s", (line, flag, range) => {
    const v = one(HEAD.en_x + line);
    expect(v.flag).toBe(flag);
    expect(v.ref?.text ?? null).toBe(range);
    expect(v.value).not.toBeNull(); // the value is still shown; only the judgement is withheld
  });

  it("a page that prints both sexes counts as no sex", () => {
    expect(one("Sex : Male\nGender: Female\nHaematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0").flag).toBe("unknown");
  });

  it("a line read without its page (the patient upload reads lines one by one) is never judged on the first pair", () => {
    // app/lib/extract.ts calls parseLine(line) with no page sex: the disagreeing rows must not come back normal
    expect(parseLine("Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0")?.flag).toBe("unknown");
    expect(parseLine("Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0")?.ref).toBeNull();
    expect(parseLine("Hemoglobin 12.5 g/dL F: 12.0-15.0 / M: 13.0-17.0")?.flag).toBe("unknown");
    expect(parseLine("Hemoglobin 9.1 g/dL M: 13.0-17.0 / F: 12.0-15.0")?.flag).toBe("low");
  });

  it("the page's sex does not leak to the next page or the next call", () => {
    const line = "Haematocrit (PCV)   46.4   %   M: 40.0-50.0 / F: 36.0-46.0";
    const { values } = parseText("", [HEAD.en_f + line, HEAD.en_x + line, HEAD.en_m + line]);
    expect(values.map((v) => [v.page, v.flag])).toEqual([
      [1, "high"],
      [2, "unknown"],
      [3, "normal"],
    ]);
    expect(one(HEAD.en_x + line).flag).toBe("unknown");
  });
});

describe("parseRange and pageSex", () => {
  it("parseRange with no sex has no range for a text printed per sex, unless the value agrees for both", () => {
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0")).toBeNull();
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0", 9.1)?.text).toBe("12.0 - 15.0"); // below both lows
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0", 17.6)?.text).toBe("13.0 - 17.0"); // above both highs
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0", 12.5)).toBeNull(); // low for a man, normal for a woman
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0", 12.5, "F")?.text).toBe("12.0 - 15.0");
    expect(parseRange("M: 13.0-17.0 / F: 12.0-15.0", 12.5, "M")?.text).toBe("13.0 - 17.0");
    expect(parseRange("13.0 - 17.0")?.text).toBe("13.0 - 17.0"); // a single range is unchanged
    expect(parseRange("(13.0 - 17.0)", 12.5, "F")?.text).toBe("13.0 - 17.0");
  });
  it("pageSex reads English, Telugu and Hindi headers and refuses conflicts", () => {
    expect(pageSex(HEAD.en_f)).toBe("F");
    expect(pageSex(HEAD.en_m)).toBe("M");
    expect(pageSex(HEAD.te_f)).toBe("F");
    expect(pageSex(HEAD.hi_m)).toBe("M");
    expect(pageSex(HEAD.en_x)).toBeNull();
    expect(pageSex("Sex : Male\nGender: Female")).toBeNull();
    expect(pageSex("Patient: SYNTHETIC-1  Age/Sex: 34/M")).toBe("M");
  });
  it("a single printed range is read the same as before", () => {
    const v = one(HEAD.en_f + "Hemoglobin 12.5 g/dL 13.0 - 17.0");
    expect([v.flag, v.ref?.text]).toEqual(["low", "13.0 - 17.0"]);
  });
});
