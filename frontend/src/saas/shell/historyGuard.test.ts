// @vitest-environment jsdom
// M17 UAT-07: Back or Forward from a workspace to a public page signs out (once, before the page draws); a page
// restored from the back/forward cache never shows its earlier state; plain visits and reloads do not sign out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardPublicPage, guardWorkspacePage, markWorkspaceVisit, navigationType } from "./historyGuard";

const nav = (type: string) => vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type } as unknown as PerformanceEntry]);
const pageshow = (persisted: boolean) => {
  const e = new Event("pageshow") as PageTransitionEvent;
  Object.defineProperty(e, "persisted", { value: persisted });
  window.dispatchEvent(e);
};
beforeEach(() => {
  sessionStorage.clear();
  document.documentElement.style.visibility = "";
});
afterEach(() => vi.restoreAllMocks());

describe("UAT-07 history guard", () => {
  // the first test adds the first pageshow listener of this file (each page has exactly one; tests share a window)
  it("a public page restored from the back/forward cache after a workspace signs out, hides and loads again", async () => {
    nav("navigate");
    const signOut = vi.fn(async () => undefined);
    const reload = vi.fn();
    await guardPublicPage(signOut, reload);
    markWorkspaceVisit();
    pageshow(true);
    expect(document.documentElement.style.visibility).toBe("hidden");
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(signOut).toHaveBeenCalledTimes(1);
    pageshow(false);
    expect(signOut).toHaveBeenCalledTimes(1);
  });
  it("Back from a workspace to a public page signs out before it draws, once", async () => {
    nav("back_forward");
    markWorkspaceVisit();
    const signOut = vi.fn(async () => undefined);
    expect(await guardPublicPage(signOut, vi.fn())).toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await guardPublicPage(signOut, vi.fn())).toBe(false); // the mark is used once
    expect(signOut).toHaveBeenCalledTimes(1);
  });
  it("a public page opened normally, reloaded, or reached by Back without a workspace in this tab does not sign out", async () => {
    const signOut = vi.fn(async () => undefined);
    for (const t of ["navigate", "reload"]) {
      nav(t);
      markWorkspaceVisit();
      expect(await guardPublicPage(signOut, vi.fn())).toBe(false);
    }
    sessionStorage.clear();
    nav("back_forward");
    expect(await guardPublicPage(signOut, vi.fn())).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
  });
  it("a workspace page marks the tab, and a back/forward cache restore hides it and loads it again", () => {
    const reload = vi.fn();
    guardWorkspacePage(reload);
    expect(sessionStorage.getItem("mb.ws.visited")).toBe("1");
    pageshow(false);
    expect(reload).not.toHaveBeenCalled();
    pageshow(true);
    expect(document.documentElement.style.visibility).toBe("hidden");
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("the review sign-in document showing a workspace (address moved to /patient.html) never signs out on Back or Forward", async () => {
    window.history.replaceState(null, "", "/patient.html");
    try {
      nav("back_forward");
      markWorkspaceVisit();
      const signOut = vi.fn(async () => undefined);
      expect(await guardPublicPage(signOut, vi.fn())).toBe(false);
      expect(signOut).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
  it("navigationType falls back to navigate", () => {
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([]);
    expect(navigationType()).toBe("navigate");
  });
});
