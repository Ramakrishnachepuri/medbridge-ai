// @vitest-environment jsdom
// P5.3 (8.5, 8.6): result screens read aloud on the device and end with plain next steps. The words are said in
// screen order with the next steps after them; the Which Doctor answer says the emergency guidance first and the
// foot line last; the read-aloud button never uses a voice that is not on the device; every text is in English,
// Telugu and Hindi with no em or en dashes and no English left in Telugu or Hindi.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerSpeech } from "../whichDoctor/speech";
import type { WdCard } from "../whichDoctor/types";
import { NextSteps, ReadResult } from "./results";
import { BOOKED_NEXT, REPORT_NEXT, RESULT_TEXT, resultSpeech, rst } from "./resultsText";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type W = Record<string, unknown>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete (window as unknown as W).speechSynthesis;
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const render = (el: ReturnType<typeof createElement>) => act(async () => root.render(el));

const card = (over: Partial<WdCard> = {}): WdCard =>
  ({
    status: "recommendation",
    emergency: null,
    emergency_guidance: null,
    specialty: { code: "dermatology", label: "Dermatologist" },
    alternative: null,
    gp_first: false,
    urgency: { tier: "within_1_2_weeks", text: "See a doctor within a week." },
    why: ["A rash on the skin"],
    next_steps: ["Keep the area clean.", "Book a visit."],
    questions: [],
    documents: [],
    follow_up: [],
    directory_specialties: [],
    book_specialty: "dermatology",
    red_flags: [],
    review_status: "",
    translation_note: null,
    foot_line: "Information, not a diagnosis.",
    review_note: "",
    input_notes: [],
    session_id: "s",
    doctors: [],
    doctors_fallback: false,
    synthetic_only: true,
    ...over,
  }) as WdCard;

describe("P5.3 result texts", () => {
  it("every text in English, Telugu and Hindi; Telugu and Hindi carry no English words; no em or en dashes", () => {
    for (const [k, t] of Object.entries(RESULT_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) expect(s, k).not.toMatch(/[\u2013\u2014]/);
      expect(t[1], k).toMatch(/[\u0c00-\u0c7f]/);
      expect(t[2], k).toMatch(/[\u0900-\u097f]/);
      expect(t[1], k).not.toMatch(/[A-Za-z]{2,}/);
      expect(t[2], k).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it("booking and report next steps are three plain lines each", () => {
    expect(BOOKED_NEXT.map((k) => rst("en", k))).toEqual([RESULT_TEXT.bookedCal[0], RESULT_TEXT.bookedBring[0], RESULT_TEXT.bookedChange[0]]);
    expect(REPORT_NEXT.map((k) => rst("hi", k))).toEqual([RESULT_TEXT.reportShow[2], RESULT_TEXT.reportAsk[2], RESULT_TEXT.reportBook[2]]);
  });

  it("speech is the lines in screen order, then the next steps under their heading", () => {
    expect(resultSpeech("en", ["Booked with Dr Kiran", " ", "City Clinic"], ["Bring reports."])).toBe("Booked with Dr Kiran. City Clinic. Next steps: Bring reports.");
    expect(resultSpeech("te", ["x"], [])).toBe("x");
    expect(resultSpeech("te", [], ["a"])).toBe(`${RESULT_TEXT.next[1]}: a`);
  });

  it("the Which Doctor answer says the emergency guidance first and the foot line last", () => {
    const calm = answerSpeech(card(), "en");
    expect(calm.indexOf("Dermatologist")).toBeLessThan(calm.indexOf("within a week"));
    expect(calm.indexOf("within a week")).toBeLessThan(calm.indexOf("Next steps"));
    expect(calm.endsWith("Information, not a diagnosis.")).toBe(true);
    const em = answerSpeech(card({ status: "emergency", emergency: { show_first: true, warning_signs: ["chest pain"] }, emergency_guidance: { text: "Call 112 now.", numbers: ["112"], country: "IN" } }), "en");
    expect(em.indexOf("Call 112 now.")).toBeLessThan(em.indexOf("Dermatologist"));
    expect(em.indexOf("Call 112 now.")).toBeGreaterThanOrEqual(0);
    expect(em.endsWith("Information, not a diagnosis.")).toBe(true);
  });
});

describe("P5.3 result components", () => {
  it("Next steps: a heading and one item per line; nothing when there are none", async () => {
    await render(createElement(NextSteps, { lang: "te", items: ["a", "b"], testId: "nx" }));
    expect(q("nx")!.querySelector("h2")!.textContent).toBe(RESULT_TEXT.next[1]);
    expect(q("nx")!.querySelectorAll("li")).toHaveLength(2);
    await render(createElement(NextSteps, { lang: "te", items: [], testId: "nx" }));
    expect(q("nx")).toBeNull();
  });

  it("read aloud uses the device voice only, in the screen language", async () => {
    const speak = vi.fn();
    (window as unknown as W).speechSynthesis = { speak, cancel: vi.fn(), getVoices: () => [{ lang: "hi-IN", localService: false }, { lang: "hi-IN", localService: true }] };
    (globalThis as unknown as W).SpeechSynthesisUtterance = class {
      lang = "";
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    };
    await render(createElement(ReadResult, { lang: "hi", text: "रिपोर्ट", testId: "rd" }));
    await act(async () => q("rd")!.click());
    const u = speak.mock.calls[0][0] as { text: string; lang: string; voice: { localService: boolean } };
    expect([u.text, u.lang, u.voice.localService]).toEqual(["रिपोर्ट", "hi-IN", true]);
  });

  it("read aloud says there is no voice rather than use a network voice", async () => {
    const speak = vi.fn();
    (window as unknown as W).speechSynthesis = { speak, cancel: vi.fn(), getVoices: () => [{ lang: "te-IN", localService: false }] };
    await render(createElement(ReadResult, { lang: "te", text: "x", testId: "rd" }));
    await act(async () => q("rd")!.click());
    expect(speak).not.toHaveBeenCalled();
    expect(q("rd-msg")).not.toBeNull();
  });
});
