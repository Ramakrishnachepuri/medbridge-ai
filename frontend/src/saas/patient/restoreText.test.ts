// M9 restore: every new string is in English, Telugu and Hindi, with no em dash and no technical terms.
// The v1.1.1 strings the restored screens reuse are checked for em dashes too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRINGS } from "../../app/i18n/strings";
import { VT } from "../voice/voiceCore";
import { RT, rt } from "./restoreText";
import { deleteText } from "./deleteText";
import { DELETE_WORDS } from "./restoreTypes";

const TECH = /\b(API|RLS|JSON|SQL|database|server error|endpoint|token|null|undefined|OCR)\b/;
const sources = ["MedicinesSection.tsx", "VisitPrepSection.tsx", "DataRightsSection.tsx", "PrivacyExplainer.tsx", "ProfileSection.tsx", "DeleteFlow.tsx", "deleteText.ts"].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8"));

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
  it("delete confirm: says what is deleted, what is kept and why, in plain words, with no legal claim", () => {
    const LEGAL = /\b(required by law|the law requires|legally required|compliant|compliance|GDPR|DPDP|HIPAA)\b|क़ानून के तहत ज़रूरी|చట్టం ప్రకారం తప్పనిసరి/i;
    for (const k of Object.keys(RT)) for (const v of Object.values(RT[k as keyof typeof RT])) expect(LEGAL.test(v), `${k}: ${v}`).toBe(false);
    for (const lang of ["en", "te", "hi"] as const) {
      const none = { kept_records: 0, keep_days: null };
      const items = deleteText(lang, { kind: "items", kinds: ["reports", "chats"] }, "Nani", none);
      expect(items.deleted).toEqual([rt(lang, "dr_kind_reports"), rt(lang, "dr_kind_chats")]);
      expect(items.kept).toContain(rt(lang, "dr_c_kept_items"));
      const person = deleteText(lang, { kind: "person" }, "Nani", none);
      expect(person.deleted[0]).toContain("Nani");
      expect(person.kept).toContain(rt(lang, "dr_c_kept_no_clinic"));
      expect(person.kept).toContain(rt(lang, "dr_c_kept_signin"));
      const marked = deleteText(lang, { kind: "all" }, "Nani", { kept_records: 2, keep_days: 30 });
      expect(marked.kept[0]).toBe(rt(lang, "dr_c_kept_clinic", { n: 2, days: 30 }));
      expect(marked.kept[0]).toContain("30");
      const close = deleteText(lang, { kind: "close" }, "Nani", none);
      expect(close.deleted).toContain(rt(lang, "dr_c_del_close"));
      expect(close.kept).not.toContain(rt(lang, "dr_c_kept_signin"));  // the sign-in goes too
      for (const t of [items, person, marked, close]) for (const v of [...t.deleted, ...t.kept]) expect(v, v).not.toContain("\u2014");
      expect(rt(lang, "dr_c_type", { word: DELETE_WORDS[lang] })).toContain(DELETE_WORDS[lang]);
    }
  });
});
