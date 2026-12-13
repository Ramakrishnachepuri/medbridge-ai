import { beforeEach, describe, expect, it } from "vitest";
// node test environment: a small in-memory localStorage
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
};
import { confirmedCountry, countryFromLanguage, countryFromTimeZone, detectCountry, getCountryChoice, savedCountryChoice, setCountryChoice } from "./country";

describe("country suggestion from the browser (time zone first, then language region)", () => {
  it.each([
    ["Asia/Kolkata", "IN"], ["Asia/Calcutta", "IN"], ["America/New_York", "US"], ["America/Los_Angeles", "US"], ["Pacific/Honolulu", "US"],
    ["America/Indiana/Indianapolis", "US"], ["America/Toronto", "CA"], ["America/Vancouver", "CA"], ["Europe/London", "GB"],
    ["Australia/Sydney", "AU"], ["Australia/Perth", "AU"], ["Asia/Dubai", "AE"], ["Asia/Singapore", "SG"],
  ])("%s -> %s", (tz, c) => expect(countryFromTimeZone(tz)).toBe(c));

  it.each(["UTC", "Etc/UTC", "America/Sao_Paulo", "America/Mexico_City", "Europe/Paris", "Asia/Tokyo", "", null, undefined, "Not/AZone"])("%s -> none", (tz) => expect(countryFromTimeZone(tz)).toBeNull());

  it.each([["en-IN", "IN"], ["hi-IN", "IN"], ["te-IN", "IN"], ["en-GB", "GB"], ["en-US", "US"], ["en-AU", "AU"], ["ar-AE", "AE"], ["zh-Hans-SG", "SG"], ["fr-CA", "CA"]])("language %s -> %s", (l, c) => expect(countryFromLanguage(l)).toBe(c));
  it.each(["en", "te", "fr-FR", "de-DE", "x", "", null, "en-XX", "<script>"])("language %s -> none", (l) => expect(countryFromLanguage(l)).toBeNull());

  it("time zone wins over language; language is the second signal", () => {
    expect(detectCountry({ timeZone: "Asia/Kolkata", languages: ["en-US"] })).toEqual({ country: "IN", source: "timezone" });
    expect(detectCountry({ timeZone: "UTC", languages: ["fr-FR", "en-GB"] })).toEqual({ country: "GB", source: "language" });
    expect(detectCountry({ timeZone: "UTC", languages: ["en"] })).toEqual({ country: null, source: "none" });
    expect(detectCountry({ timeZone: null, languages: [] })).toEqual({ country: null, source: "none" });
  });
});

describe("the person's choice", () => {
  beforeEach(() => {
    localStorage.clear();
    setCountryChoice(null);
  });
  it("nothing is used until chosen or confirmed", () => {
    expect(getCountryChoice()).toBeNull();
    expect(confirmedCountry(getCountryChoice())).toBeNull();
  });
  it("a choice is stored on this device and wins", () => {
    setCountryChoice("SG");
    expect(localStorage.getItem("mb.country")).toBe("SG");
    expect(savedCountryChoice()).toBe("SG");
    expect(confirmedCountry(getCountryChoice())).toBe("SG");
  });
  it("other means no country (no numbers)", () => {
    setCountryChoice("other");
    expect(confirmedCountry(getCountryChoice())).toBeNull();
  });
  it("a tampered stored value is ignored", () => {
    localStorage.setItem("mb.country", "XX");
    expect(savedCountryChoice()).toBeNull();
    localStorage.setItem("mb.country", "in");
    expect(savedCountryChoice()).toBeNull();
  });
});
