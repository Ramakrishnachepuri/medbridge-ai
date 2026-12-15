import { describe, expect, it } from "vitest";
import { STRINGS } from "./strings";

describe("strings", () => {
  it("every key has English, Telugu and Hindi with the same placeholders", () => {
    const missing: string[] = [];
    for (const [k, e] of Object.entries(STRINGS)) {
      const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
      if (k === "ai_translation_note") continue;
      if (!e.en || !e.te || !e.hi) missing.push(`${k}: missing`);
      else if (ph(e.en) !== ph(e.te) || ph(e.en) !== ph(e.hi)) missing.push(`${k}: placeholders`);
    }
    expect(missing).toEqual([]);
  });
  it("v1.1.1: no hard-coded emergency numbers in UI strings (they come from data/emergency.json) and personal questions are never said to go to Groq", () => {
    expect(STRINGS.emergency_line).toBeUndefined();
    for (const [k, e] of Object.entries(STRINGS)) for (const s of Object.values(e)) expect(/(?<!\d)(911|112|108|999)(?!\d)/.test(s), k).toBe(false);
    for (const lang of ["en", "te", "hi"] as const) {
      expect(STRINGS.privacy_ai_private[lang]).not.toContain("Groq");
      expect(STRINGS.ask_remote_note[lang]).toContain("MedlinePlus");
    }
    expect(STRINGS.privacy_ai_private.en).toContain("no AI model is used");
    expect(STRINGS.ask_remote_note.en).toContain("Questions about your own health");
  });
  it("no em dashes and no 'improved' wording", () => {
    for (const [k, e] of Object.entries(STRINGS)) for (const s of Object.values(e)) {
      expect(s.includes("\u2014"), k).toBe(false);
      if (/^(tl_|prev_|ex_|q_)/.test(k)) expect(/improv|better|worse/i.test(s), k).toBe(false);
    }
  });
});
