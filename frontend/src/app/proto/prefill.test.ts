import { describe, expect, it } from "vitest";
import { clearAskPrefill, peekAskPrefill, setAskPrefill } from "./prefill";

describe("Ask prefill hand-over", () => {
  it("reading is repeatable until the Ask page consumes it", () => {
    setAskPrefill("heart doctor");
    // a discarded render followed by a retried one both see the words
    expect(peekAskPrefill()).toBe("heart doctor");
    expect(peekAskPrefill()).toBe("heart doctor");
    clearAskPrefill();
    expect(peekAskPrefill()).toBe("");
    clearAskPrefill(); // a second clear (StrictMode effect replay) is harmless
    expect(peekAskPrefill()).toBe("");
  });
});
