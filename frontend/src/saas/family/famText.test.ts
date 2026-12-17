// M10 Phase 2b: the family screens' words (O10: natural EN/TE/HI, nothing missing) and what a person shares.
import { describe, expect, it } from "vitest";
import { FAM_TEXT, ft, shareWords } from "./famText";

describe("family screen words", () => {
  it("every key has English, Telugu and Hindi, none empty, Telugu and Hindi not left in English", () => {
    for (const [k, t] of Object.entries(FAM_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const x of t) expect(x.trim(), k).not.toBe("");
      expect(t[1], k).not.toBe(t[0]);
      expect(t[2], k).not.toBe(t[0]);
      // placeholders survive translation
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(t[1]), k).toBe(ph(t[0]));
      expect(ph(t[2]), k).toBe(ph(t[0]));
    }
  });
  it("no AI-written notice and no em or en dash in ordinary family words (O10)", () => {
    for (const t of Object.values(FAM_TEXT)) for (const x of t) {
      expect(x).not.toMatch(/AI-written|[\u2013\u2014]/);
    }
  });
  it("fills names and counts", () => {
    expect(ft("en", "notAllowed", { who: "Asha" })).toBe("Asha has not allowed this");
    expect(ft("en", "theirReports", { who: "Asha" })).toBe("Asha's reports");
    expect(ft("hi", "nReports", { n: 3 })).toBe("3 रिपोर्ट");
  });
  it("shares in the mockup's short words, other scopes in full, unknown ones never shown raw", () => {
    expect(shareWords("en", ["view_reports", "view_medicines"])).toEqual(["Reports", "Medicines"]);
    expect(shareWords("en", ["view_appointments"])).toEqual(["Visits"]);
    const w = shareWords("en", ["book_appointments", "something_new"]);
    expect(w[0]).not.toBe("book_appointments");
    expect(w[1]).not.toBe("something_new");
  });
});
