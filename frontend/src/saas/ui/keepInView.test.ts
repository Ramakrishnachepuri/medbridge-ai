// @vitest-environment jsdom
// M10 Phase 2b (CI #180, Pixel 7, M7 D7 "Session added"): a result line stays on screen while the page
// settles. The list above it reloads after the line was revealed and pushes it under the phone bottom bar;
// on the next change of the page's height the line is brought back (no focus move), and only while it is
// off screen. jsdom has no layout, so the sizes and the ResizeObserver are stand-ins (synthetic only).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResultLine, reveal } from "./reveal";

let root: Root | null = null;
let el: HTMLDivElement | null = null;
const observers: { cb: () => void; on: boolean }[] = [];

class FakeRO {
  o: { cb: () => void; on: boolean };
  constructor(cb: () => void) {
    this.o = { cb, on: false };
    observers.push(this.o);
  }
  observe() {
    this.o.on = true;
  }
  disconnect() {
    this.o.on = false;
  }
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  observers.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function draw(seq: number) {
  await act(async () => root!.render(createElement(ResultLine, { ok: "Session added.", seq, okId: "ok", errId: "err" })));
  return el!.querySelector<HTMLElement>('[data-testid="ok"]')!;
}

describe("ResultLine keeps its result on screen while the page settles", () => {
  it("brought back once a reload pushed it under the bar, left alone while in view, and only for a short while", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("ResizeObserver", FakeRO);
    vi.stubGlobal("innerHeight", 664);
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    const scrolls: unknown[] = [];
    let top = 300;
    const proto = HTMLElement.prototype as unknown as { scrollIntoView: (o: unknown) => void; getBoundingClientRect: () => DOMRect };
    proto.scrollIntoView = (o: unknown) => void scrolls.push(o);
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ top, bottom: top + 40, height: 40 }) as DOMRect);
    await draw(1);
    expect(scrolls).toHaveLength(1); // revealed when it appeared
    const ro = observers[observers.length - 1];
    expect(ro.on).toBe(true);
    ro.cb(); // the page changed height, the line is still in view
    expect(scrolls).toHaveLength(1);
    top = 700; // the reloaded list pushed it below the window
    ro.cb();
    expect(scrolls).toHaveLength(2);
    vi.advanceTimersByTime(2500);
    expect(ro.on).toBe(false); // settled: the page is the person's again
    rect.mockRestore();
  });

  // CI #181 (iPhone 13, 390x664): "Report saved" then Explain, "suspended" then Withdraw: the newer part
  // opened in view and the line pulled the page back to itself, so the part was off screen.
  it("stops once the person moves on: a newer reveal, or a press, a key or a scroll of their own", async () => {
    for (const moveOn of ["reveal", "pointerdown", "keydown", "wheel"] as const) {
      vi.stubGlobal("ResizeObserver", FakeRO);
      vi.stubGlobal("innerHeight", 664);
      el = document.createElement("div");
      document.body.appendChild(el);
      root = createRoot(el);
      const scrolls: unknown[] = [];
      let top = 300;
      const proto = HTMLElement.prototype as unknown as { scrollIntoView: (o: unknown) => void };
      proto.scrollIntoView = (o: unknown) => void scrolls.push(o);
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ top, bottom: top + 40, height: 40 }) as DOMRect);
      await draw(1);
      expect(scrolls).toHaveLength(1);
      const ro = observers[observers.length - 1];
      if (moveOn === "reveal") {
        const panel = document.createElement("div");
        document.body.appendChild(panel);
        reveal(panel, { focus: false }); // an explanation or a question opened, in view
        panel.remove();
      } else window.dispatchEvent(new Event(moveOn));
      expect(scrolls).toHaveLength(moveOn === "reveal" ? 2 : 1);
      const n = scrolls.length;
      top = 700; // the line is now off screen because the page moved to the newer part
      ro.cb();
      expect(scrolls).toHaveLength(n); // left where the person is
      expect(ro.on).toBe(false);
      rect.mockRestore();
      act(() => root!.unmount());
      el.remove();
      root = null;
      el = null;
      observers.length = 0;
      vi.unstubAllGlobals();
    }
  });
});
