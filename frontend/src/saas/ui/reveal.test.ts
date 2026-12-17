// M10 Phase 2a (CI #178, iPhone 13): revealStart brings the start of a part that just opened above the phone
// bottom bar, and leaves the page alone when that start is already readable. Node test: a stand-in element
// and window (synthetic sizes only).
import { afterEach, describe, expect, it, vi } from "vitest";
import { revealStart } from "./reveal";

type Call = { block?: ScrollLogicalPosition };

function fakeEl(top: number) {
  const calls: Call[] = [];
  const attrs: Record<string, string> = {};
  const el = {
    getBoundingClientRect: () => ({ top, bottom: top + 400, height: 400 }),
    scrollIntoView: (o: Call) => calls.push(o),
    hasAttribute: (k: string) => k in attrs,
    setAttribute: (k: string, v: string) => (attrs[k] = v),
    focus: vi.fn(),
  };
  return { el: el as unknown as HTMLElement, calls, focus: el.focus };
}

describe("revealStart", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("scrolls a part that starts under the phone bottom bar to its start, focus left on the tab", () => {
    vi.stubGlobal("window", { innerHeight: 664 });
    const { el, calls, focus } = fakeEl(600);
    revealStart(el);
    expect(calls).toEqual([{ block: "start", inline: "nearest" }]);
    expect(focus).not.toHaveBeenCalled();
  });

  it("scrolls a part that starts above the top edge", () => {
    vi.stubGlobal("window", { innerHeight: 900 });
    const { el, calls } = fakeEl(-120);
    revealStart(el);
    expect(calls).toHaveLength(1);
  });

  it("does not move the page when the start is already readable above the bar", () => {
    vi.stubGlobal("window", { innerHeight: 664 });
    const { el, calls } = fakeEl(300);
    revealStart(el);
    expect(calls).toHaveLength(0);
  });

  it("moves focus only when asked", () => {
    vi.stubGlobal("window", { innerHeight: 664 });
    const { el, focus } = fakeEl(700);
    revealStart(el, { focus: true });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("does nothing without an element", () => {
    expect(() => revealStart(null)).not.toThrow();
  });
});
