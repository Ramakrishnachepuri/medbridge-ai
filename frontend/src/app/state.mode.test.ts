// @vitest-environment jsdom
// Switching mode (personal -> demo, "Try the demo") must not report the new mode as ready with the
// old mode's people. Before the fix `ready` stayed true from the personal load for the first render
// in demo mode, so App drew Home (no person selected), then a spinner once the reload began, then
// Home again for the demo person: the page was swapped out under anything already reading it
// (CI 49189258201 attempt 2, Firefox: services-grid boundingBox() returned null mid-test).
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const pending = new Map<string, (v: { id: string; name: string }[]) => void>();
vi.mock("./data/db", () => ({
  store: (ns: string) => ({ listProfiles: () => new Promise((res) => pending.set(ns, res)) }),
}));
vi.mock("./data/demo", () => ({ ensureDemo: async () => undefined }));

import { AppProvider, useApp } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("mode switch and ready", () => {
  it("is not ready in the new mode until that mode's people have loaded", async () => {
    localStorage.clear();
    const seen: { mode: string | null; ready: boolean; people: string }[] = [];
    let setMode: ((m: "personal" | "demo" | null) => Promise<void>) | null = null;
    function Probe() {
      const app = useApp();
      setMode = app.setMode;
      seen.push({ mode: app.mode, ready: app.ready, people: app.profiles.map((p) => p.id).join(",") });
      return null;
    }
    const el = document.createElement("div");
    const root = createRoot(el);
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe))));
    await act(async () => pending.get("personal")!([{ id: "me", name: "Me" }]));
    expect(seen.at(-1)).toMatchObject({ ready: true, people: "me" });
    seen.length = 0;
    await act(async () => setMode!("demo"));
    // every demo-mode render before the demo people arrive: not ready
    expect(seen.filter((s) => s.mode === "demo").every((s) => !s.ready)).toBe(true);
    await act(async () => pending.get("demo")!([{ id: "d1", name: "Demo" }]));
    expect(seen.at(-1)).toMatchObject({ mode: "demo", ready: true, people: "d1" });
    expect(seen.some((s) => s.mode === "demo" && s.ready && s.people !== "d1")).toBe(false);
    await act(async () => root.unmount());
  });

  it("drops a load for a mode the person has already left", async () => {
    localStorage.clear();
    pending.clear();
    let app: ReturnType<typeof useApp> | null = null;
    function Probe() {
      app = useApp();
      return null;
    }
    const el = document.createElement("div");
    const root = createRoot(el);
    await act(async () => root.render(createElement(AppProvider, null, createElement(Probe))));
    const personal = pending.get("personal")!; // personal load still running
    await act(async () => app!.setMode("demo"));
    await act(async () => pending.get("demo")!([{ id: "d1", name: "Demo" }]));
    await act(async () => personal([{ id: "me", name: "Me" }])); // finishes late
    expect(app!).toMatchObject({ mode: "demo", ready: true });
    expect(app!.profiles.map((p) => p.id)).toEqual(["d1"]);
    expect(app!.active?.id).toBe("d1");
    await act(async () => root.unmount());
  });
});
