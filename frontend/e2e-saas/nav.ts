// M7 navigation helpers for the workspace specs. On phones the shell shows four tabs and "More"; the
// other tabs sit in the More sheet (same test ids, ws-nav-<id>). openTab opens More first when the
// tab is not on the bar. navLabels reads every level-1 item's full name (aria-label), on any screen size.
// M10 Phase 2a (O8): a tab inside a group (Profile, Team, Settings) is opened through its group first;
// the group's menu item names its tabs in data-nav-children and the tab is a button of the switch on the
// page (same test id ws-nav-<id>, aria-current="page" once open). M10 Phase 2b: the patient Profile group
// has no switch; its first page lists Family and sharing and Privacy as rows (data-nav-open=<id>), and
// the page opened is marked data-open-tab=<id>.
import { expect, type Page } from "@playwright/test";

async function press(page: Page, b: ReturnType<Page["getByTestId"]>) {
  if (!(await b.isVisible())) await page.getByTestId("ws-nav-more").click();
  await b.click();
}

export async function openTab(page: Page, id: string) {
  const b = page.getByTestId(`ws-nav-${id}`);
  const group = page.getByTestId("ws-nav").locator(`[data-nav-children~="${id}"]`);
  await expect(b.or(group).first()).toBeAttached();
  if ((await b.count()) > 0) await press(page, b); // a person presses the item, even when it is the open one
  else {
    // a tab inside a group: the group opens its first tab, then the tab is pressed if it is another one
    await press(page, group);
    const row = page.locator(`[data-nav-open="${id}"]`);
    const opened = page.locator(`[data-open-tab="${id}"]`);
    // M10 Phase 2b: a group without a switch (patient Profile) opens its other pages from rows on its first
    // page; the group's first page itself (Profile) is open once the group is pressed
    await expect(b.or(row).or(opened).first()).toBeVisible();
    if ((await b.count()) === 0 && (await opened.count()) > 0 && (await row.count()) === 0) {
      await expect(group).toHaveAttribute("aria-current", "page");
      return;
    }
    if ((await b.count()) === 0) {
      await row.locator("button").first().click();
      await expect(page.locator(`[data-open-tab="${id}"]`).first()).toBeVisible();
      await expect(group).toHaveAttribute("aria-current", "page");
      return;
    }
    if ((await b.getAttribute("aria-current")) !== "page") await b.click();
  }
  await expect(b).toHaveAttribute("aria-current", "page");
}

export function navLabels(page: Page): Promise<string[]> {
  // The phone bar's accessible name starts with the short word it shows ("Orgs, Organisations", navConfig
  // barName, CI #211); the full name is the part after "<short>, ". Desktop items carry the full name alone.
  return page
    .getByTestId("ws-nav")
    .locator("[data-nav-item]")
    .evaluateAll((els) =>
      els.map((e) => {
        const name = e.getAttribute("aria-label") ?? "";
        const short = (e.querySelector("span")?.textContent ?? "").trim();
        return short && name.startsWith(`${short}, `) ? name.slice(short.length + 2) : name;
      }),
    );
}
