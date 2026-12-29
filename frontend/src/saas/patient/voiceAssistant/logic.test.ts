// P5.V Voice Health Assistant: pure helpers.
import { describe, expect, it } from "vitest";
import { canFinish, choiceOf, cleanUtterance, EMPTY_STATE, navTarget, rateOf, toggleChoice } from "./logic";
import type { VaQuestion, VaTurn } from "./types";

const turn = (status: VaTurn["status"]): VaTurn => ({ schema: "p5v.voice_turn.v1", status, step: "x", say: "", question: null, state: EMPTY_STATE, red_flags: [], urgency_floor: null, card: null, navigate: null, emergency: null, input_notes: [], language: "en" });

describe("voice assistant logic", () => {
  it("none clears the other signs and a sign clears none", () => {
    expect(toggleChoice(["chest"], "none")).toEqual(["none"]);
    expect(toggleChoice(["none"], "chest")).toEqual(["chest"]);
    expect(toggleChoice(["chest", "stroke"], "chest")).toEqual(["stroke"]);
    expect(toggleChoice(["none"], "none")).toEqual([]);
  });

  it("a single-choice question sends one value, a multi-choice question all", () => {
    const single: VaQuestion = { id: "duration", text: "", choices: [], multi: false };
    const multi: VaQuestion = { id: "warning_signs", text: "", choices: [], multi: true };
    expect(choiceOf(single, ["today", "days_1_3"])).toEqual({ id: "duration", values: ["today"] });
    expect(choiceOf(multi, ["chest", "stroke"])).toEqual({ id: "warning_signs", values: ["chest", "stroke"] });
  });

  it("navigation answers open reports, medicines or visits", () => {
    expect(navTarget("records:reports")).toEqual({ tab: "records", sub: "reports" });
    expect(navTarget("records:medicines")).toEqual({ tab: "records", sub: "medicines" });
    expect(navTarget("bookings")).toEqual({ tab: "bookings" });
    expect(navTarget(null)).toBeNull();
  });

  it("finishing is offered only on a suggestion or an emergency", () => {
    expect(canFinish(turn("recommendation")) && canFinish(turn("emergency"))).toBe(true);
    expect(canFinish(turn("listening")) || canFinish(turn("navigate")) || canFinish(turn("awaiting_clinician_review")) || canFinish(null)).toBe(false);
  });

  it("utterances are trimmed and capped; slow speech is slower but never below half speed", () => {
    expect(cleanUtterance("  knee \n pain  ", 400)).toBe("knee pain");
    expect(cleanUtterance("x".repeat(500), 400)).toHaveLength(400);
    expect(rateOf(true, 0.75)).toBe(0.75);
    expect(rateOf(true, 0.1)).toBe(0.5);
    expect(rateOf(false, 0.75)).toBe(1);
  });
});
