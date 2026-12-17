// M10 Phase 2b: the doctor screens' words (O10) and the one-line visit facts on Today and Schedule.
import { describe, expect, it } from "vitest";
import { dv, DV_TEXT, modeWord, sharedLine } from "./visitText";
import { tr } from "./i18n";

describe("doctor screen words", () => {
  it("every key has English, Telugu and Hindi with the same placeholders, no dashes", () => {
    for (const [k, t] of Object.entries(DV_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const x of t) {
        expect(x.trim(), k).not.toBe("");
        expect(x, k).not.toMatch(/[\u2013\u2014]/);
      }
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(t[1]), k).toBe(ph(t[0]));
      expect(ph(t[2]), k).toBe(ph(t[0]));
    }
  });
  it("the five visit steps carry the mockup names (d-visit-1 to 5)", () => {
    expect(["stepPatient", "stepListen", "stepReview", "stepRx", "stepFinish"].map((k) => tr("en", k as Parameters<typeof tr>[1]))).toEqual(["Permission", "Listen", "Note", "Prescribe", "Follow-up"]);
  });
  it("human review of AI drafts stays: the note step says so in every language", () => {
    expect(dv("en", "aiDraftCheck")).toBe("AI draft. Check every line before signing.");
    expect(dv("te", "aiDraftCheck")).toMatch(/AI/);
    expect(dv("hi", "aiDraftCheck")).toMatch(/AI/);
  });
  it("online or in clinic, and what the patient shared", () => {
    expect(modeWord("en", "video")).toBe("Online");
    expect(modeWord("en", "audio")).toBe("Online");
    expect(modeWord("en", "in_person")).toBe("In clinic");
    expect(sharedLine("en", ["reports", "medicines"])).toBe("Reports and medicines shared");
    expect(sharedLine("en", ["view_reports"])).toBe("Reports shared");
    expect(sharedLine("en", [])).toBe("Nothing shared yet");
  });
});
