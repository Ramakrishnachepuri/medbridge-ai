// M10 final (UI track, D-L5): the activity log reads in Telugu and Hindi: every action phrase and filter kind has
// both, in their own script, copy rules clean; English stays word for word as before.
import { describe, expect, it } from "vitest";
import { copyProblems } from "../shell/copy";
import { ACTION_PHRASES, ACTION_WORDS, actionWords, auditKindWords } from "./actionWords";
import { actionText, AUDIT_KINDS } from "./i18n";

describe("activity log words in Telugu and Hindi (D-L5)", () => {
  it("every English phrase and filter kind has a Telugu and a Hindi", () => {
    expect(ACTION_PHRASES.length).toBeGreaterThan(60);
    for (const en of ACTION_PHRASES) {
      const w = ACTION_WORDS[en];
      expect(w, en).toBeTruthy();
      expect(w[0], en).toMatch(/[\u0C00-\u0C7F]/);
      expect(w[1], en).toMatch(/[\u0900-\u097F]/);
      for (const s of w) expect(copyProblems(s), `${en}: ${s}`).toEqual([]);
    }
    expect(Object.keys(ACTION_WORDS).filter((k) => !ACTION_PHRASES.includes(k))).toEqual([]); // nothing unused
  });
  it("English is unchanged; Telugu and Hindi follow the longest prefix too", () => {
    for (const code of ["audit.read", "member.invite_accept", "member.invite", "doctor.anything", "break_glass.read", "auth.login", "workspace.admin.open"]) expect(actionWords("en", code)).toBe(actionText(code));
    expect(actionWords("te", "audit.read")).toBe("కార్యకలాపాల లాగ్ తెరిచారు");
    expect(actionWords("hi", "member.invite_accept")).toBe("निमंत्रण स्वीकार किया");
    expect(actionWords("hi", "member.invite")).toBe("निमंत्रण भेजा");
    expect(actionWords("te", "zzz.new_thing")).toBe('"zzz new thing" చేశారు');
    expect(actionWords("hi", "")).toBe("कुछ किया");
  });
  it("the filter kinds", () => {
    for (const [, en] of AUDIT_KINDS) {
      expect(auditKindWords("en", en)).toBe(en);
      expect(auditKindWords("te", en)).not.toBe(en);
      expect(auditKindWords("hi", en)).not.toBe(en);
    }
  });
});
