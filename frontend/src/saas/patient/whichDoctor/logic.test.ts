// P5.2 Which Doctor: the screen's pure rules. The checklist must be answered; a ticked warning sign is always enough
// to send (an emergency is never held back); the emergency guidance is drawn first; the booking hand-off carries
// the specialty's directory names, the result id and the picked doctor, and Visits starts on the matching chip.
import { describe, expect, it } from "vitest";
import { blocker, bookSub, EMPTY_FORM, numbersOf, parseBookSub, sections, startChip, toggleNone, toggleTick, toRequest } from "./logic";
import { WD } from "./text";
import type { WdCard } from "./types";

const card = (over: Partial<WdCard> = {}): WdCard => ({
  status: "recommendation",
  emergency: null,
  emergency_guidance: null,
  specialty: { code: "dermatology", label: "Dermatology" },
  alternative: { code: "general_physician", label: "General Physician" },
  gp_first: false,
  urgency: { tier: "routine", text: "A routine visit is fine." },
  why: ["a"],
  next_steps: ["b"],
  questions: ["c"],
  documents: ["d"],
  follow_up: [],
  directory_specialties: ["Dermatology", "Skin"],
  book_specialty: "dermatology",
  red_flags: [],
  review_status: "awaiting clinician review",
  translation_note: null,
  foot_line: "x",
  review_note: "y",
  input_notes: [],
  session_id: "11111111-2222-3333-4444-555555555555",
  doctors: [],
  doctors_fallback: false,
  synthetic_only: true,
  ...over,
});

describe("Which Doctor form rules", () => {
  it("needs the checklist answered before anything is sent", () => {
    expect(blocker({ ...EMPTY_FORM, text: "itchy rash" }, 1000)).toBe("checklist");
    expect(blocker({ ...EMPTY_FORM, text: "itchy rash", none: true }, 1000)).toBeNull();
  });
  it("a ticked warning sign is always enough, even with no words", () => {
    expect(blocker({ ...EMPTY_FORM, ticks: ["chest"] }, 1000)).toBeNull();
    expect(blocker({ ...EMPTY_FORM, ticks: ["chest"], text: "x".repeat(5000) }, 1000)).toBeNull();
  });
  it("with None of these, words are needed and must fit", () => {
    expect(blocker({ ...EMPTY_FORM, none: true, text: " a " }, 1000)).toBe("text");
    expect(blocker({ ...EMPTY_FORM, none: true, text: "x".repeat(1001) }, 1000)).toBe("too_long");
  });
  it("a sign and None of these exclude each other", () => {
    const a = toggleNone(toggleTick(EMPTY_FORM, "chest"));
    expect(a.ticks).toEqual([]);
    expect(a.none).toBe(true);
    const b = toggleTick(a, "stroke");
    expect(b.none).toBe(false);
    expect(b.ticks).toEqual(["stroke"]);
    expect(toggleTick(b, "stroke").ticks).toEqual([]);
  });
  it("builds the request with codes for the choices and the source", () => {
    const r = toRequest({ ...EMPTY_FORM, text: "  rash ", none: true, duration: "weeks_1_2", severity: "mild", history: ["diabetes"], voice: true }, "te");
    expect(r).toEqual({ text: "rash", language: "te", warning_signs: [], no_warning_signs: true, duration: "weeks_1_2", severity: "mild", history: ["diabetes"], source: "voice" });
    const t = toRequest({ ...EMPTY_FORM, ticks: ["bleeding"], none: false, pregnant: true }, "en");
    expect(t.no_warning_signs).toBe(false);
    expect(t.pregnant).toBe(true);
    expect("duration" in t).toBe(false);
  });
});

describe("Which Doctor answer", () => {
  it("draws the emergency guidance first", () => {
    const em = card({ status: "emergency", emergency: { show_first: true, warning_signs: ["Chest pain"] }, emergency_guidance: { text: "Call", numbers: ["112", "108"], country: "IN" } });
    expect(sections(em)[0]).toBe("emergency");
    expect(sections(card())).not.toContain("emergency");
    expect(sections(card()).slice(0, 4)).toEqual(["doctor", "why", "urgency", "next"]);
    expect(numbersOf(em.emergency_guidance)).toEqual(["112", "108"]);
    expect(numbersOf(null)).toEqual([]);
  });
  it("leaves out empty documents and questions, and keeps doctors for a recommendation", () => {
    const s = sections(card({ documents: [], questions: [] }));
    expect(s).not.toContain("documents");
    expect(s).not.toContain("questions");
    expect(s).toContain("doctors");
  });
  it("hands off to Visits with the specialty names, the result id and the doctor", () => {
    const sub = bookSub(card(), "doc-7");
    const back = parseBookSub(sub)!;
    expect(back).toEqual({ spec: ["Dermatology", "Skin"], wd: "11111111-2222-3333-4444-555555555555", doc: "doc-7" });
    expect(parseBookSub("book")).toBeNull();
    expect(parseBookSub(undefined)).toBeNull();
    expect(parseBookSub("visit:abc")).toBeNull();
    expect(parseBookSub(bookSub(card()))!.doc).toBeUndefined();
  });
  it("starts on the first listed specialty that matches, ignoring case, else all doctors", () => {
    expect(startChip(["Cardiology", "skin"], ["Dermatology", "Skin"])).toBe("skin");
    expect(startChip(["Cardiology"], ["Dermatology"])).toBe("");
  });
});

describe("Which Doctor text", () => {
  it("has English, Telugu and Hindi for every key, with the same placeholders and no dashes", () => {
    const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const [k, [en, te, hi]] of Object.entries(WD)) {
      expect(te.trim() && hi.trim() && en.trim(), k).toBeTruthy();
      expect(te, k).not.toBe(en);
      expect(hi, k).not.toBe(en);
      expect(holes(te), k).toBe(holes(en));
      expect(holes(hi), k).toBe(holes(en));
      expect(/[\u2013\u2014]/.test(en + te + hi), k).toBe(false);
    }
  });
});
