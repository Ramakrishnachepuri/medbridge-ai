// @vitest-environment jsdom
// UAT fix 2026-12-19 (owner items 1, 2, 6): a visit button shows at once that it is working and a second press
// while it works sends nothing (nine identical follow-ups came from repeated presses). Words in EN, TE, HI.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { PEND_TEXT, PendButton, pt, usePending } from "./pending";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});

describe("visit pending words", () => {
  it("every key has English, Telugu and Hindi, the same placeholders and no dashes", () => {
    for (const [k, t] of Object.entries(PEND_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const x of t) {
        expect(x.trim(), k).not.toBe("");
        expect(x, k).not.toMatch(/[\u2013\u2014]/);
      }
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(t[1]), k).toBe(ph(t[0]));
      expect(ph(t[2]), k).toBe(ph(t[0]));
    }
    expect(pt("en", "saved", { time: "10:05" })).toBe("Draft saved at 10:05.");
    expect(pt("hi", "removed")).toBe("केयर प्लान से हटाया गया।");
  });
});

describe("PendButton with usePending", () => {
  it("a double click sends one action, shows Please wait with aria-busy, and frees the button after", async () => {
    const calls: number[] = [];
    let finish: () => void = () => undefined;
    function Screen() {
      const { pending, start, end } = usePending();
      const [n, setN] = useState(0);
      const press = () => {
        if (!start("add")) return;
        calls.push(1);
        void new Promise<void>((r) => (finish = r)).then(() => (setN((x) => x + 1), end()));
      };
      return createElement("div", null, createElement(PendButton, { k: "add", pending, lang: "en", className: "b", testId: "add", onClick: press, children: "Add to care plan" }), createElement("span", { "data-testid": "n" }, String(n)));
    }
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
    act(() => root!.render(createElement(Screen)));
    const btn = el.querySelector<HTMLButtonElement>("[data-testid=add]")!;
    act(() => {
      btn.click();
      btn.click(); // lands before React re-renders: the ref guard refuses it
    });
    act(() => btn.click()); // after the re-render the button is disabled
    expect(calls).toHaveLength(1);
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.textContent).toBe("Please wait");
    await act(async () => finish());
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe("Add to care plan");
    expect(el.querySelector("[data-testid=n]")!.textContent).toBe("1");
  });
});
