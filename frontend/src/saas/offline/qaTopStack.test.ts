// @vitest-environment jsdom
// UAT QA D3 regression: the review and offline banners stick together as one stack that publishes its height as
// --mb-top, and the sticky desktop menu starts below that height, so the offline banner never covers the menu.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { TopStack } from "./TopStack";
import { publishTop, TOP_VAR } from "./topVar";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const src = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("one sticky stack for the review and offline banners", () => {
  it("renders one sticky container and publishes its height", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(TopStack, null, createElement("p", null, "banner"))));
    const stack = host.querySelector('[data-testid="top-stack"]') as HTMLElement;
    expect(stack.className).toContain("sticky top-0");
    expect(document.documentElement.style.getPropertyValue(TOP_VAR)).toBe("0px"); // jsdom has no layout
    publishTop(87.4);
    expect(document.documentElement.style.getPropertyValue(TOP_VAR)).toBe("87px");
    await act(async () => root.unmount());
    host.remove();
  });
  it("both entries put the two banners inside the stack, and the desktop menu sticks below it", () => {
    for (const f of ["entry.tsx", "signin-entry.tsx"]) {
      const s = src(f);
      const open = s.indexOf("<TopStack>");
      const close = s.indexOf("</TopStack>");
      expect(open, f).toBeGreaterThan(0);
      expect(s.indexOf("<OfflineBanner />"), f).toBeGreaterThan(open);
      expect(s.indexOf("<OfflineBanner />"), f).toBeLessThan(close);
      expect(s.indexOf("<ReviewBanner />"), f).toBeGreaterThan(open);
      expect(s.indexOf("<ReviewBanner />"), f).toBeLessThan(close);
    }
    const shell = src("shell/WorkspaceShell.tsx");
    expect(shell).toContain("sticky top-[var(--mb-top,0px)]");
    expect(shell).toContain("max-h-[calc(100vh-var(--mb-top,0px))]");
    expect(shell).not.toContain("sticky top-0 flex max-h-screen");
  });
});
