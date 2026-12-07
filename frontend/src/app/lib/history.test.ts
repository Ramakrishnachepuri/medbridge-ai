import { beforeEach, describe, expect, it } from "vitest";
import { store } from "../data/db";
import type { Profile } from "../data/model";
import { historyFromTurns } from "./history";

const P = (id: string, name: string): Profile => ({ id, name, age: 60, dob: null, relationship: "mother", language: "en", sex: null, conditions: "", notes: "", createdAt: "", updatedAt: "" });
const turn = (q: string, a: string, at = "2026-12-07T10:00:00.000Z") => ({ q, reply: { answer: a }, notice: null, at });

describe("conversation history sent to the server", () => {
  beforeEach(async () => {
    await store("personal").clearAll();
  });

  it("is built from the saved thread only, newest 6 messages, each trimmed to 1000 characters", () => {
    const turns = [turn("q1", "a1"), turn("q2", "a2"), turn("q3", "a3"), turn("q4", "x".repeat(1500))];
    const h = historyFromTurns(turns);
    expect(h.map((m) => m.content.slice(0, 2))).toEqual(["q2", "a2", "q3", "a3", "q4", "xx"]);
    expect(h[5].content.length).toBe(1000);
    expect(historyFromTurns([{ q: "pending", reply: null, notice: null, at: "" }])).toEqual([]);
  });

  it("is empty after Clear conversation, and a late reply to an earlier question is not added back", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    const askedBefore = new Date(Date.now() - 1000).toISOString();
    expect(await s.appendTurn("a", turn("first", "HbA1c answer"), askedBefore)).toBe(true);
    expect(historyFromTurns((await s.getThread("a")).turns)).toHaveLength(2);
    await s.clearThread("a");
    expect(historyFromTurns((await s.getThread("a")).turns)).toEqual([]);
    // the reply to a question asked before the clear arrives late: it must not be saved
    expect(await s.appendTurn("a", turn("in flight", "late answer"), askedBefore)).toBe(false);
    expect((await s.getThread("a")).turns).toEqual([]);
    // a new question after the clear is kept, with no old history
    const after = new Date(Date.now() + 1000).toISOString();
    expect(await s.appendTurn("a", turn("second", "answer two"), after)).toBe(true);
    expect(historyFromTurns((await s.getThread("a")).turns).map((m) => m.content)).toEqual(["second", "answer two"]);
  });

  it("never mixes people: one person's turns are not in another's history, and a deleted person's reply is dropped", async () => {
    const s = store("personal");
    await s.putProfile(P("a", "Asha"));
    await s.putProfile(P("b", "Bala"));
    const at = new Date().toISOString();
    await s.appendTurn("a", turn("asha question", "asha answer"), at);
    expect(historyFromTurns((await s.getThread("b")).turns)).toEqual([]);
    await s.deleteProfile("b");
    expect(await s.appendTurn("b", turn("bala question", "bala answer"), at)).toBe(false);
    expect((await s.getThread("b")).turns).toEqual([]);
    expect(JSON.stringify(historyFromTurns((await s.getThread("a")).turns))).not.toContain("bala");
  });
});
