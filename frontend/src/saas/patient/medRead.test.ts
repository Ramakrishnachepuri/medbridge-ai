// P5.4: medicine read review words (English, Telugu, Hindi; no em or en dash, no technical terms) and the
// rule that an unclear field is never filled and must be checked before a ticked medicine is added.
import { describe, expect, it } from "vitest";
import { MRT } from "./medReadText";
import { canAdd, fieldText, initialAnswer, reasonKey, refusedKey, stillToCheck, warningKeys, type ReadItem } from "./medReadLogic";

const TECH = /\b(API|RLS|JSON|SQL|database|server error|endpoint|token|null|undefined|OCR)\b/;

const item = (over: Record<string, Partial<ReadItem["fields"][string]>>): ReadItem => {
  const base = (value: unknown, status: "read" | "uncertain" | "missing" = "read") => ({ value, status, as_read: null, reason: null, origin: "printed" });
  const fields: ReadItem["fields"] = {
    name: base("Atorva-SYN"),
    strength: base({ value: 10, unit: "mg" }),
    frequency: base("0-0-1"),
    duration: base(3),
    food: base("with food"),
  };
  for (const [k, v] of Object.entries(over)) fields[k] = { ...base(null, "missing"), ...v };
  return { line_no: 1, source_line: "1) Tab. Atorva-SYN 10mg HS with food for 3 days", page: 1, fields };
};

describe("P5.4 medicine read words", () => {
  it("every key has English, Telugu and Hindi (lang_note only in TE and HI)", () => {
    for (const [k, e] of Object.entries(MRT)) {
      for (const l of ["en", "te", "hi"] as const) if (!(k === "lang_note" && l === "en")) expect(e[l].trim(), `${k}.${l}`).not.toBe("");
      if (k !== "lang_note") expect(e.te, k).not.toBe(e.en);
    }
  });
  it("no em dash, no en dash and no technical terms", () => {
    for (const [k, e] of Object.entries(MRT))
      for (const v of Object.values(e)) {
        expect(v, k).not.toMatch(/[\u2013\u2014]/);
        expect(TECH.test(v), `${k}: ${v}`).toBe(false);
      }
  });
});

describe("P5.4 medicine read review rules", () => {
  it("an unclear or missing field shows nothing, a read field shows its value", () => {
    expect(fieldText({ value: null, status: "uncertain", as_read: "~~~", reason: "could not be read", origin: null })).toBe("");
    expect(fieldText({ value: { value: 10, unit: "mg" }, status: "read", as_read: "10mg", reason: null, origin: "printed" })).toBe("10 mg");
    expect(fieldText({ value: { per_time: 1 }, status: "read", as_read: "1-0-1", reason: null, origin: "printed" })).toBe("1");
    const unclear = item({ name: { status: "uncertain", as_read: "~~~" } });
    expect(initialAnswer(unclear, 0)).toMatchObject({ ticked: false, name: "", strength: "10 mg" });
  });
  it("a ticked medicine with an unclear field cannot be added until that field is checked", () => {
    const it1 = item({ frequency: { status: "uncertain", as_read: "H" } });
    const a = { ...initialAnswer(it1, 0), ticked: true };
    expect(stillToCheck(it1, a)).toEqual(["frequency"]);
    expect(canAdd([it1], [a])).toBe(false);
    expect(canAdd([it1], [{ ...a, confirmed_fields: ["frequency"] }])).toBe(true);
    expect(canAdd([it1], [{ ...a, ticked: false }])).toBe(false);
    const renamed = { ...a, name: "Other", confirmed_fields: ["frequency"] };
    expect(stillToCheck(it1, renamed)).toEqual(["name"]);
  });
  it("server reasons, warnings and refusals map to words", () => {
    expect(reasonKey("this name is not on our list; please check it")).toBe("r_not_listed");
    expect(reasonKey("this strength is unusual for this medicine; please check the paper")).toBe("r_unusual_strength");
    expect(reasonKey("the strengths on the pack do not agree")).toBe("r_disagree");
    expect(reasonKey("could not be read")).toBe("r_unreadable");
    expect(warningKeys(["line_numbers_skip", "handwriting_check_every_line", "x"])).toEqual(["w_line_missing", "w_handwriting"]);
    expect(refusedKey("loose_tablet_not_identified")).toBe("refused_loose");
    expect(refusedKey("handwriting_needs_provider")).toBe("handwriting_off");
    expect(refusedKey(null)).toBeNull();
  });
});
