// @vitest-environment jsdom
// UAT 2026-12-19 (owner items 2, 6): the shared pending and no-double-submit helper.
import { describe, expect, it } from "vitest";
import { guarded, holdPressed, PENDING_TEXT, pendingText, submitGuard, WAIT_T3, waitText } from "./pendingSubmit";

const later = <T>(v: T, ms = 20) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("pendingSubmit", () => {
  it("runs one action per key at a time; a second press while the first runs is ignored", async () => {
    const g = submitGuard();
    let n = 0;
    const f = () => later(++n);
    const [a, b] = await Promise.all([guarded(g, "form", f), guarded(g, "form", f)]);
    expect(a).toEqual({ ran: true, value: 1 });
    expect(b).toEqual({ ran: false });
    expect(n).toBe(1);
    expect(g.busy()).toBe(false);
    // another key still runs at the same time, and the key is free again afterwards
    const [c, d] = await Promise.all([guarded(g, "form", f), guarded(g, "row:1", f)]);
    expect(c.ran && d.ran).toBe(true);
  });

  it("frees the key when the action fails, so the person can try again", async () => {
    const g = submitGuard();
    await expect(guarded(g, "k", () => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(g.busy("k")).toBe(false);
    expect((await guarded(g, "k", () => Promise.resolve(2))).ran).toBe(true);
  });

  it("holds the pressed button busy and disabled until the answer, then puts it back", async () => {
    const b = document.createElement("button");
    b.textContent = "Save";
    document.body.appendChild(b);
    b.addEventListener("click", () => undefined);
    b.click(); // remembered by the capture listener
    const g = submitGuard();
    let during: [string | null, boolean] = [null, false];
    await guarded(g, "x", async () => {
      during = [b.getAttribute("aria-busy"), b.disabled];
      return later(1);
    });
    expect(during).toEqual(["true", true]);
    expect(b.getAttribute("aria-busy")).toBeNull();
    expect(b.disabled).toBe(false);
    // a button that was disabled already stays disabled
    b.disabled = true;
    b.focus();
    const release = holdPressed();
    release();
    expect(b.disabled).toBe(true);
    b.remove();
  });

  it("says it is working in English, Telugu and Hindi, with no dashes", () => {
    for (const l of ["en", "te", "hi"] as const) {
      expect(pendingText(l)).toBe(PENDING_TEXT[l]);
      expect(PENDING_TEXT[l]).not.toMatch(/[\u2013\u2014]/);
    }
    expect(pendingText("fr")).toBe(PENDING_TEXT.en);
  });
});

describe("one helper for the doctor visit (integration 2026-12-20)", () => {
  it("an exclusive guard refuses any second action while one runs, then frees it", () => {
    const g = submitGuard({ exclusive: true });
    expect(g.start("save")).toBe(true);
    expect(g.start("save")).toBe(false);
    expect(g.start("sign")).toBe(false);
    g.end("save");
    expect(g.start("sign")).toBe(true);
  });
  it("the per-key guard of the other workspaces still lets a different action run", () => {
    const g = submitGuard();
    expect(g.start("a")).toBe(true);
    expect(g.start("b")).toBe(true);
    expect(g.start("a")).toBe(false);
  });
  it("Please wait is in English, Telugu and Hindi with no dashes", () => {
    expect([waitText("en"), waitText("te"), waitText("hi")]).toEqual([...WAIT_T3]);
    for (const s of WAIT_T3) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
});
