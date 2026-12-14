// M7 navigation helpers for the workspace specs. On phones the shell shows four tabs and "More"; the
// other tabs sit in the More sheet (same test ids, ws-nav-<id>). openTab opens More first when the
// tab is not on the bar. navLabels reads every tab's full name (aria-label), on any screen size.
import { expect, type Page } from "@playwright/test";

export async function openTab(page: Page, id: string) {
  const b = page.getByTestId(`ws-nav-${id}`);
  await expect(b).toHaveCount(1);
  if (!(await b.isVisible())) await page.getByTestId("ws-nav-more").click();
  await b.click();
  await expect(b).toHaveAttribute("aria-current", "page");
}

export function navLabels(page: Page): Promise<string[]> {
  return page.getByTestId("ws-nav").locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
}
