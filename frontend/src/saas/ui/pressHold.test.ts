// @vitest-environment jsdom
// M10 Phase 4 (CI #186, Firefox, booking.spec.ts:305): the Visits list loaded in between pointerdown and
// pointerup on "See all doctors"; the new row pushed the button down, the pointer came up on the row and
// the press was lost. Reproduced here with useLoad (patient/hooks.tsx): data that arrives during a press
// is drawn only after the click, and at once when no press is in progress. jsdom has no layout, so the
// check is the order of events (synthetic data only).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLoad } from "../patient/hooks";
import { installPressHold, pressing, resetPressHoldForTests, whenNotPressing } from "./pressHold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const fire = (t: EventTarget, type: string) => t.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));

beforeEach(() => {
  resetPressHoldForTests();
  installPressHold(window);
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  resetPressHoldForTests();
});

describe("pressHold", () => {
  it("runs at once when no pointer is down, and after the press ends when one is", async () => {
    const seen: string[] = [];
    whenNotPressing(() => seen.push("now"));
    expect(seen).toEqual(["now"]);
    fire(window, "pointerdown");
    expect(pressing()).toBe(true);
    whenNotPressing(() => seen.push("held"));
    expect(seen).toEqual(["now"]);
    fire(window, "pointerup");
    fire(window, "click"); // same task as pointerup: still before the held data
    seen.push("click");
    await tick();
    expect(seen).toEqual(["now", "click", "held"]);
    expect(pressing()).toBe(false);
  });

  it("focus moving to the pressed button (a blur of the element that had focus) does not end the press", async () => {
    const seen: string[] = [];
    const title = document.createElement("h1");
    title.tabIndex = -1;
    document.body.appendChild(title);
    title.focus();
    fire(window, "pointerdown");
    whenNotPressing(() => seen.push("held"));
    title.blur(); // what a press does to the page title that had focus (local repro of the first version)
    await tick();
    expect(seen).toEqual([]);
    expect(pressing()).toBe(true);
    fire(window, "pointerup");
    fire(window, "click");
    await tick();
    expect(seen).toEqual(["held"]);
    title.remove();
  });

  it("a press that gives no click (the pointer came up on no button) lets the data through a moment later", async () => {
    // P2 (2026-12-28): the page clock is a fake one, so the check is exact (held until 400 ms after the pointer came
    // up, drawn right after) and does not depend on how busy the machine is. Before, a real 450 ms wait raced the real
    // 400 ms + 0 ms timers and failed once when the event loop was held up for about 50 ms (local full vitest, P2).
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      fire(window, "mousedown");
      whenNotPressing(() => seen.push("held"));
      fire(window, "mouseup");
      vi.advanceTimersByTime(399);
      expect(seen).toEqual([]);
      expect(pressing()).toBe(true);
      vi.advanceTimersByTime(1); // the click wait ends: the press is over
      expect(pressing()).toBe(false);
      expect(seen).toEqual([]); // drawn on the next turn, after a click that would run in this same task
      vi.advanceTimersByTime(1); // the next turn (a 0 ms timer runs 1 ms later, as in browsers and Node)
      expect(seen).toEqual(["held"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a cancelled press (scroll on a phone) or a lost window also lets the data through", async () => {
    const seen: string[] = [];
    for (const end of ["pointercancel", "blur"]) {
      fire(window, "pointerdown");
      whenNotPressing(() => seen.push(end));
      fire(window, end);
      await tick();
    }
    expect(seen).toEqual(["pointercancel", "blur"]);
  });

  it("useLoad: the list that answers during a press does not change the page until the click has run", async () => {
    let answer: (v: string[]) => void = () => {};
    const load = () => new Promise<string[]>((r) => (answer = r));
    let clicks = 0;
    let rowsAtClick = -1;
    function Visits() {
      const [rows] = useLoad<string[]>(load, []);
      return createElement(
        "div",
        null,
        rows ? createElement("ul", null, ...rows.map((r) => createElement("li", { key: r, "data-row": r }, r))) : createElement("p", { "data-loading": "1" }, "Loading"),
        createElement("button", { "data-see-all": "1", onClick: () => ((clicks += 1), (rowsAtClick = el!.querySelectorAll("[data-row]").length)) }, "See all doctors"),
      );
    }
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(Visits)));
    const btn = el.querySelector("[data-see-all]")!;
    // the person presses See all doctors while the list still loads
    fire(btn, "pointerdown");
    await act(async () => {
      answer(["Dr Farah (synthetic)"]);
      await tick();
    });
    expect(el.querySelector("[data-loading]")).not.toBeNull(); // nothing moved under the pointer
    expect(el.querySelectorAll("[data-row]").length).toBe(0);
    await act(async () => {
      fire(btn, "pointerup");
      (btn as HTMLButtonElement).click();
      await tick();
    });
    expect(clicks).toBe(1);
    expect(rowsAtClick).toBe(0); // the click ran on the page the pointer went down on
    expect(el.querySelectorAll("[data-row]").length).toBe(1); // then the list is drawn
  });

  it("useLoad: with no press in progress the list is drawn as soon as it answers", async () => {
    let answer: (v: string[]) => void = () => {};
    const load = () => new Promise<string[]>((r) => (answer = r));
    function L() {
      const [rows] = useLoad<string[]>(load, []);
      return createElement("p", { "data-n": rows ? rows.length : -1 });
    }
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root!.render(createElement(L)));
    await act(async () => {
      answer(["a", "b"]);
      await Promise.resolve();
    });
    expect(el.querySelector("p")!.getAttribute("data-n")).toBe("2");
  });
});
