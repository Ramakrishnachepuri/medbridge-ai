// @vitest-environment jsdom
// useAsync never hands one person's data to a render for another person (profile switching audit,
// 2026-12-09). Before the fix it kept the previous deps' data while the next load ran, so a page could
// show, for a moment, person A's reports or medicines under person B's name, and the Ask page could
// build B's report context from A's saved values.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { AppProvider, useAsync } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useAsync and the selected person", () => {
  it("returns nothing for new deps until their own load has finished", async () => {
    const resolvers = new Map<string, (v: string) => void>();
    const seen: [string, string | undefined][] = [];
    function Probe({ pid }: { pid: string }) {
      const d = useAsync(() => new Promise<string>((res) => resolvers.set(pid, res)), [pid]);
      seen.push([pid, d.data]);
      return createElement("span", null, d.data ?? "-");
    }
    const el = document.createElement("div");
    const root = createRoot(el);
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe, { pid: "A" }))));
    await act(async () => resolvers.get("A")!("reports of A"));
    expect(el.textContent).toBe("reports of A");
    seen.length = 0;
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe, { pid: "B" }))));
    // every render for B so far: never A's data
    expect(seen.filter(([p]) => p === "B").every(([, d]) => d === undefined)).toBe(true);
    expect(el.textContent).toBe("-");
    await act(async () => resolvers.get("B")!("reports of B"));
    expect(el.textContent).toBe("reports of B");
    expect(seen.some(([p, d]) => p === "B" && d?.includes("of A"))).toBe(false);
    // a load that finishes after the person changed is dropped
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe, { pid: "C" }))));
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe, { pid: "D" }))));
    await act(async () => resolvers.get("C")!("late reports of C"));
    expect(el.textContent).toBe("-");
    await act(async () => resolvers.get("D")!("reports of D"));
    expect(el.textContent).toBe("reports of D");
    await act(async () => root.unmount());
  });
});
