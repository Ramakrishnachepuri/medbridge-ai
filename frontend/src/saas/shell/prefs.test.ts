// @vitest-environment jsdom
// M9 parity #3 and #26: the two choices this device remembers. The language key holds only en, te or hi
// (anything else, such as a token someone put there, is ignored and removed); the country key holds only a
// code of data/emergency.json or "other". The country rules follow v1.1.1: a choice wins, "other" means no
// number, no choice keeps the profile rule; the time zone only suggests.
import { beforeEach, describe, expect, it } from "vitest";
import table from "../../../../data/emergency.json";
import { COUNTRIES, confirmedCountry, COUNTRY_KEY, LANG_KEY, rememberCountry, rememberLang, storedCountry, storedLang, suggestCountry } from "./prefs";

beforeEach(() => localStorage.clear());

describe("remembered language (#3)", () => {
  it("keeps en, te or hi across a reload of the page and nothing else", () => {
    expect(storedLang()).toBeNull();
    for (const l of ["te", "hi", "en"] as const) {
      rememberLang(l);
      expect(localStorage.getItem(LANG_KEY)).toBe(l);
      expect(storedLang()).toBe(l);
    }
    rememberLang("fr" as never);
    expect(localStorage.getItem(LANG_KEY)).toBe("en");
  });

  it("ignores and removes anything that is not a language code (never a token or a name)", () => {
    for (const bad of ["eyJhbGciOi.token", "Asha (synthetic)", "TE", " te", "{}"]) {
      localStorage.setItem(LANG_KEY, bad);
      expect(storedLang()).toBeNull();
      expect(localStorage.getItem(LANG_KEY)).toBeNull();
    }
  });

  it("writes only the one key", () => {
    rememberLang("hi");
    expect(Object.keys(localStorage)).toEqual([LANG_KEY]);
  });
});

describe("confirmed country (#26)", () => {
  it("offers every country of the v1.1.1 table, India, the United States and the United Kingdom included", () => {
    expect(COUNTRIES).toEqual(Object.keys(table.countries));
    for (const c of ["IN", "US", "GB"]) expect(COUNTRIES).toContain(c);
  });

  it("a confirmed choice wins, other means no number, no choice keeps the profile rule", () => {
    expect(confirmedCountry("GB", "IN")).toBe("GB");
    expect(confirmedCountry("US", null)).toBe("US");
    expect(confirmedCountry("other", "IN")).toBeNull();
    expect(confirmedCountry(null, "IN")).toBe("IN");
    expect(confirmedCountry(null, null)).toBeNull();
    expect(confirmedCountry("XX", null)).toBeNull();
  });

  it("stores only a table code or other", () => {
    rememberCountry("GB");
    expect(storedCountry()).toBe("GB");
    rememberCountry("other");
    expect(storedCountry()).toBe("other");
    rememberCountry(null);
    expect(localStorage.getItem(COUNTRY_KEY)).toBeNull();
    localStorage.setItem(COUNTRY_KEY, "Bearer abc");
    expect(storedCountry()).toBeNull();
    expect(localStorage.getItem(COUNTRY_KEY)).toBeNull();
  });

  it("the time zone only suggests", () => {
    expect(suggestCountry("Asia/Kolkata")).toBe("IN");
    expect(suggestCountry("America/Chicago")).toBe("US");
    expect(suggestCountry("Europe/London")).toBe("GB");
    expect(suggestCountry("Europe/Paris")).toBeNull();
    expect(storedCountry()).toBeNull(); // nothing is stored by a suggestion
  });
});
