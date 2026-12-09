import { describe, expect, it } from "vitest";
import { historyFromTurns } from "./history";

describe("history never carries the user's own values back (fix-latency-style)", () => {
  it("sends only the general part of an answer that had a From your report part", () => {
    const withData = { q: "Is my LDL high?", reply: { answer: "LDL is a type of cholesterol. [1]\n\nYour report shows LDL 162 mg/dL.", sections: { general: "LDL is a type of cholesterol. [1]", from_your_data: "Your report shows LDL 162 mg/dL." } }, notice: null, at: "x" };
    const plain = { q: "What is HbA1c?", reply: { answer: "HbA1c is a blood test. [1]", sections: { general: "HbA1c is a blood test. [1]", from_your_data: null } }, notice: null, at: "y" };
    const h = historyFromTurns([withData, plain]);
    expect(h.map((m) => m.content)).toEqual(["Is my LDL high?", "LDL is a type of cholesterol. [1]", "What is HbA1c?", "HbA1c is a blood test. [1]"]);
    expect(JSON.stringify(h)).not.toContain("162");
  });
});
