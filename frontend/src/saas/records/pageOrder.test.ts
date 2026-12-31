// wire-ux (baseline row 1.5): the order of photographed pages (records/pageOrder.ts) and its words in English, Telugu
// and Hindi (records/text.ts). The screen itself is covered by e2e-saas/saas-p5l-records-http.spec.ts (keyboard, focus,
// live status, dragging with a mouse, and the PDF in the new order).
import { describe, expect, it } from "vitest";
import { canDrag, movePage } from "./pageOrder";
import { REC, rt } from "./text";

describe("movePage", () => {
  const l = ["a", "b", "c", "d"];
  it("moves one place up or down, and to any place", () => {
    expect(movePage(l, 2, 1)).toEqual(["a", "c", "b", "d"]);
    expect(movePage(l, 0, 1)).toEqual(["b", "a", "c", "d"]);
    expect(movePage(l, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(movePage(l, 0, 3)).toEqual(["b", "c", "d", "a"]);
  });
  it("never changes the list it is given, and keeps the order for a move outside the list", () => {
    const before = [...l];
    movePage(l, 1, 2);
    expect(l).toEqual(before);
    expect(movePage(l, 0, -1)).toEqual(l);
    expect(movePage(l, 3, 9)).toEqual(l);
    expect(movePage(l, 7, 0)).toEqual(l);
    expect(movePage(l, -1, 0)).toEqual(l);
    expect(movePage(l, 1.5, 0)).toEqual(l);
    expect(movePage([], 0, 0)).toEqual([]);
    expect(movePage(l, 1, 1)).not.toBe(l);
  });
});

describe("canDrag", () => {
  it("only with a fine pointer", () => {
    expect(canDrag({ matchMedia: (q: string) => ({ matches: q === "(pointer: fine)" }) as MediaQueryList })).toBe(true);
    expect(canDrag({ matchMedia: () => ({ matches: false }) as unknown as MediaQueryList })).toBe(false);
    expect(canDrag({ matchMedia: () => { throw new Error("no"); } } as unknown as Window)).toBe(false);
    expect(canDrag(undefined)).toBe(false);
  });
});

describe("reorder words", () => {
  it("exist in English, Telugu and Hindi, carry their numbers, and have no em or en dashes", () => {
    for (const k of ["movePageUp", "movePageDown", "pageMoved", "reorderHint"] as const) {
      const t = REC[k];
      expect(t).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length).toBeGreaterThan(5);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
      expect(t[1]).not.toEqual(t[0]);
      expect(t[2]).not.toEqual(t[0]);
    }
    expect(rt("en", "movePageUp", { n: 3 })).toBe("Move page 3 up");
    expect(rt("te", "pageMoved", { n: 2, total: 3 })).toContain("2");
    expect(rt("hi", "pageMoved", { n: 2, total: 3 })).toMatch(/3.*2/);
  });
});
