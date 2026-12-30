// wire-ux 8.6: one next-step line for every tab of the five workspaces, in English, Telugu and Hindi, and the
// GET /auth/options switch (one request per client, off for the demo and on any error).
import { describe, expect, it, vi } from "vitest";
import { NAV_DEFS } from "./navConfig";
import { NEXT_LABEL, NEXT_STEPS, nextStepOf, nextStepsOn } from "./nextSteps";
import { SHELL_WORKSPACES } from "./workspaces";

describe("next-step lines", () => {
  it("cover every tab of every workspace and nothing else", () => {
    for (const ws of SHELL_WORKSPACES) {
      expect(Object.keys(NEXT_STEPS[ws]).sort()).toEqual(NAV_DEFS[ws].map((d) => d.id).sort());
    }
  });
  it("have English, Telugu and Hindi, distinct per language, with no em or en dashes", () => {
    for (const t of [NEXT_LABEL, ...SHELL_WORKSPACES.flatMap((ws) => Object.values(NEXT_STEPS[ws]))]) {
      expect(t).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length).toBeGreaterThan(2);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
      expect(new Set(t).size).toBe(3);
      expect(t[1]).toMatch(/[\u0C00-\u0C7F]/); // Telugu script
      expect(t[2]).toMatch(/[\u0900-\u097F]/); // Devanagari
    }
  });
  it("picks the line by workspace, tab and language", () => {
    expect(nextStepOf("doctor", "documents", "en")).toBe("Open the files patients shared with you before the visit.");
    expect(nextStepOf("patient", "home", "te")).toContain("రిపోర్టును");
    expect(nextStepOf("platform_admin", "flags", "hi")).toContain("मंज़ूरी");
    expect(nextStepOf("family", "no-such-tab", "en")).toBeNull();
  });
});

describe("nextStepsOn", () => {
  it("is off without an HTTP client (the in-browser demo)", async () => {
    expect(await nextStepsOn(null)).toBe(false);
    expect(await nextStepsOn({ kind: "pglite" })).toBe(false);
  });
  it("follows GET /auth/options, asks once per client, and is off on an error", async () => {
    const on = { request: vi.fn().mockResolvedValue({ next_steps: true }) };
    expect(await nextStepsOn(on)).toBe(true);
    expect(await nextStepsOn(on)).toBe(true);
    expect(on.request).toHaveBeenCalledTimes(1);
    expect(on.request).toHaveBeenCalledWith("GET", "/auth/options");
    expect(await nextStepsOn({ request: vi.fn().mockResolvedValue({}) })).toBe(false);
    expect(await nextStepsOn({ request: vi.fn().mockRejectedValue(new Error("down")) })).toBe(false);
  });
});
