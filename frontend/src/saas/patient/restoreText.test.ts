// M9 restore: every new string is in English, Telugu and Hindi, with no em dash and no technical terms.
// The v1.1.1 strings the restored screens reuse are checked for em dashes too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRINGS } from "../../app/i18n/strings";
import { VT } from "../voice/voiceCore";
import { RT } from "./restoreText";

const TECH = /\b(API|RLS|JSON|SQL|database|server error|endpoint|token|null|undefined|OCR)\b/;
const sources = ["MedicinesSection.tsx", "VisitPrepSection.tsx", "DataRightsSection.tsx", "PrivacyExplainer.tsx", "ProfileSection.tsx"].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8"));

describe("restored screens: words", () => {
  it("every key has English, Telugu and Hindi (lang_note is only shown in TE/HI)", () => {
    for (const [k, e] of Object.entries({ ...RT, ...VT })) {
      for (const l of ["en", "te", "hi"] as const) if (!(k === "lang_note" && l === "en")) expect(e[l].trim(), `${k}.${l}`).not.toBe("");
      expect(e.te, k).not.toBe(e.en === "" ? "x" : e.en);
    }
  });

  it("no em dash and no technical terms", () => {
    for (const [k, e] of Object.entries({ ...RT, ...VT })) {
      for (const v of Object.values(e)) {
        expect(v, k).not.toContain("\u2014");
        expect(TECH.test(v), `${k}: ${v}`).toBe(false);
      }
    }
  });

  it("the v1.1.1 keys the restored screens use exist in all three languages, without em dashes", () => {
    const used = new Set<string>();
    for (const s of sources) for (const m of s.matchAll(/v1\(lang, "([a-z0-9_]+)"/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(30);
    for (const k of used) {
      expect(STRINGS[k], k).toBeTruthy();
      for (const l of ["en", "te", "hi"] as const) {
        expect(STRINGS[k][l], `${k}.${l}`).toBeTruthy();
        expect(STRINGS[k][l], k).not.toContain("\u2014");
      }
    }
  });
});
