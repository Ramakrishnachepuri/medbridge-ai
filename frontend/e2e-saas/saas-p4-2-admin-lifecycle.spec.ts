// P4.2 Platform Admin record lifecycle (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 2;
// admin-lifecycle PLAN.md sections 5 and 10) end to end on the demo environment build (PGlite with the real
// migrations, 0058 included, and the synthetic seed): the kebab opens the row action panel right under its row,
// Suspend asks for a reason and the authenticator code, Archive only after Suspend, the Archived chip, View details
// and View activity, Unarchive and Reactivate; the bulk archive bar; the admin's own row has no action and no
// checkbox. Every target measured at 44 px; no sideways scroll. Synthetic people only.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectInView, pageOverflow } from "./inView";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
const REASON = "synthetic lifecycle check";

async function startAsPlatformAdmin(page: Page) {
  await page.goto(DEMO);
  await page.getByTestId("start-demo").click();
  await page.goto(`${DEMO}#/w/admin`);
  await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("demo-persona").selectOption("padmin1");
  await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
  await openTab(page, "accounts");
  await expect(page.getByTestId("p41-accounts").getByTestId("p41-accounts-row").first()).toBeVisible({ timeout: 45_000 });
}
const tall = async (l: Locator, what: string) => {
  const b = (await l.boundingBox())!;
  expect(b.height, `${what} height`).toBeGreaterThanOrEqual(44);
  expect(b.width, `${what} width`).toBeGreaterThanOrEqual(44);
};
async function chip(acc: Locator, id: string) {
  await acc.getByTestId(`p41-accounts-chip-${id}`).click();
  await expect(acc.getByTestId(`p41-accounts-chip-${id}`)).toHaveAttribute("aria-pressed", "true");
  await expect(acc.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
}
/** Type a search and wait for its answer (the list asks 300 ms after typing stops): every row matches it, or,
 * when the box is cleared, a row that did not match the last search is back. */
async function search(acc: Locator, text: string, previous = "") {
  await acc.getByTestId("p41-accounts-search").fill(text);
  const rows = acc.getByTestId("p41-accounts-row");
  const want = text.toLowerCase();
  await expect
    .poll(async () => {
      const all = (await rows.allTextContents()).map((t) => t.toLowerCase());
      if (!all.length) return false;
      return want ? all.every((t) => t.includes(want)) : all.some((t) => !t.includes(previous.toLowerCase()));
    })
    .toBe(true);
  await expect(acc.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
}
const row = (acc: Locator, name: RegExp) => acc.getByTestId("p41-accounts-row").filter({ hasText: name });
/** Confirm the reason dialog; the first change of the session also asks for the authenticator code. */
async function confirm(page: Page, acc: Locator, stepUp: boolean) {
  const dlg = page.getByTestId("p42-accounts-dialog");
  await expect(dlg).toBeVisible();
  await expect(page.getByTestId("p42-accounts-dialog-reason")).toBeFocused();
  await page.getByTestId("p42-accounts-dialog-reason").fill(REASON);
  await tall(page.getByTestId("p42-accounts-dialog-yes"), "dialog confirm");
  await page.getByTestId("p42-accounts-dialog-yes").click();
  if (stepUp) {
    await expect(page.getByTestId("stepup-dialog")).toBeVisible();
    await page.getByTestId("stepup-code").fill("246810");
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
  }
  await expect(dlg).toHaveCount(0);
  await expectInView(acc.getByTestId("p42-accounts-done"));
}

test.describe("P4.2 record lifecycle on the demo environment (adm_lifecycle in PGlite)", () => {
  test("own row has no action and no checkbox; the kebab panel opens under its row and Esc closes it", async ({ page }) => {
    await startAsPlatformAdmin(page);
    const acc = page.getByTestId("p41-accounts");
    for (const id of ["active", "suspended", "archived", "all"]) await tall(acc.getByTestId(`p41-accounts-chip-${id}`), `chip ${id}`);
    await expect(acc.getByTestId("p41-accounts-chip-archived")).toHaveText(/^Archived \d+$/);

    // the admin's own row: no checkbox, and its panel says why there is no action
    await search(acc, "platform admin 1");
    const me = row(acc, /Platform admin 1/i).first();
    await expect(me.getByTestId("p42-accounts-pick")).toHaveCount(0);
    await me.getByTestId("p42-accounts-menu").click();
    await expect(me.getByTestId("p42-accounts-locked")).toHaveText("This is your own account. The other platform admin can change it.");
    await expect(me.locator('[data-testid^="p42-accounts-act-"]')).toHaveCount(0);
    await me.getByTestId("p42-accounts-panel-close").click();
    await expect(me.getByTestId("p42-accounts-panel")).toHaveCount(0);

    // Ravi: the kebab (44 x 44) opens the panel under the row, on screen, focus inside
    await search(acc, "ravi");
    const ravi = row(acc, /Ravi/).first();
    await expect(ravi.getByTestId("p41-accounts-status")).toHaveText("Active");
    const menu = ravi.getByTestId("p42-accounts-menu");
    await tall(menu, "kebab");
    await tall(ravi.getByTestId("p42-accounts-pick"), "checkbox");
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    const panel = ravi.getByTestId("p42-accounts-panel");
    await expectInView(panel);
    await expect(ravi.getByTestId("p42-accounts-act-archive")).toBeDisabled();
    await expect(ravi.getByTestId("p42-accounts-blocked")).toHaveText("Suspend first, then archive.");
    for (const id of ["details", "activity", "act-suspend", "panel-close"]) await tall(ravi.getByTestId(`p42-accounts-${id}`), id);
    // Esc closes it and gives focus back to the kebab
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(menu).toBeFocused();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test("one account: Suspend, Archive, details and activity, Unarchive, Reactivate", async ({ page }) => {
    await startAsPlatformAdmin(page);
    const acc = page.getByTestId("p41-accounts");
    // Suspend: reason, then the authenticator code; Ravi leaves the Active list
    await search(acc, "ravi");
    const ravi = row(acc, /Ravi/).first();
    const menu = ravi.getByTestId("p42-accounts-menu");
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await ravi.getByTestId("p42-accounts-act-suspend").click();
    await expect(page.getByTestId("p42-accounts-dialog-title")).toHaveText("Suspend Ravi (synthetic patient)?");
    await page.getByTestId("p42-accounts-dialog-reason").fill("abc");
    await page.getByTestId("p42-accounts-dialog-yes").click();
    await expect(page.getByTestId("p42-accounts-dialog-short")).toBeVisible();
    await confirm(page, acc, true);
    await expect(acc.getByTestId("p42-accounts-done")).toHaveText("Ravi (synthetic patient) is suspended.");
    await expect(row(acc, /Ravi/)).toHaveCount(0);

    // Suspended: Reactivate or Archive; Archive moves it to the Archived chip
    await chip(acc, "suspended");
    await expect(row(acc, /Ravi/).first().getByTestId("p41-accounts-status")).toHaveText("Suspended");
    await row(acc, /Ravi/).first().getByTestId("p42-accounts-menu").click();
    await expect(row(acc, /Ravi/).first().getByTestId("p42-accounts-act-reactivate")).toBeVisible();
    await row(acc, /Ravi/).first().getByTestId("p42-accounts-act-archive").click();
    await confirm(page, acc, false);
    await expect(acc.getByTestId("p42-accounts-done")).toHaveText("Ravi (synthetic patient) is archived.");
    await expect(row(acc, /Ravi/)).toHaveCount(0);
    await chip(acc, "archived");
    const arch = row(acc, /Ravi/).first();
    await expect(arch.getByTestId("p41-accounts-status")).toHaveText("Archived");
    await expect(arch.getByTestId("p42-accounts-pick")).toHaveCount(0);

    // View details (dates in plain words with IST, no ISO) and View activity (the suspend and archive rows)
    await arch.getByTestId("p42-accounts-menu").click();
    await arch.getByTestId("p42-accounts-details").click();
    const det = arch.getByTestId("p42-details");
    await expect(det).toContainText("ravi.patient@example.test");
    await expect(det.getByTestId("p42-details-status")).toHaveText("Suspended");
    await expect(det.getByTestId("p42-details-archived")).toHaveText(/IST$/);
    expect(await det.textContent()).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    await arch.getByTestId("p42-accounts-activity").click();
    await expect(arch.getByTestId("p42-activity-row").first()).toBeVisible();
    const acts = (await arch.getByTestId("p42-activity-row").allTextContents()).join(" | ");
    expect(acts).toContain("account.archive");
    expect(acts).toContain("account.suspend");
    expect(acts).toContain("by Platform admin 1");

    // Unarchive, then Reactivate: back on the Active list
    await arch.getByTestId("p42-accounts-act-unarchive").click();
    await confirm(page, acc, false);
    await chip(acc, "suspended");
    await row(acc, /Ravi/).first().getByTestId("p42-accounts-menu").click();
    await row(acc, /Ravi/).first().getByTestId("p42-accounts-act-reactivate").click();
    await confirm(page, acc, false);
    await expect(acc.getByTestId("p42-accounts-done")).toHaveText("Ravi (synthetic patient) is active again.");
    await chip(acc, "active");
    await expect(row(acc, /Ravi/).first().getByTestId("p41-accounts-status")).toHaveText("Active");
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test("bulk archive bar: ticked rows, Archive selected only when all are suspended, all archived in one go", async ({ page }) => {
    await startAsPlatformAdmin(page);
    const acc = page.getByTestId("p41-accounts");
    // suspend two synthetic accounts first (the first change asks for the authenticator code)
    let first = true;
    for (const [q, name] of [["ravi", /Ravi/], ["meena", /Meena/]] as const) {
      await search(acc, q);
      await row(acc, name).first().getByTestId("p42-accounts-menu").click();
      await row(acc, name).first().getByTestId("p42-accounts-act-suspend").click();
      await confirm(page, acc, first);
      first = false;
    }
    await search(acc, "", "meena");
    // an active row ticked: Archive selected stays off with the reason
    const active = acc.getByTestId("p41-accounts-row").filter({ has: page.getByTestId("p42-accounts-pick") }).first();
    await active.getByTestId("p42-accounts-pick").click();
    const bar = acc.getByTestId("p42-accounts-bulk");
    await expectInView(bar);
    await expect(acc.getByTestId("p42-accounts-bulk-archive")).toBeDisabled();
    await expect(bar).toContainText("Every selected row must be ready to archive.");
    await tall(acc.getByTestId("p42-accounts-bulk-clear"), "bulk clear");
    await acc.getByTestId("p42-accounts-bulk-clear").click();
    await expect(bar).toHaveCount(0);

    await chip(acc, "suspended");
    for (const name of [/Ravi/, /Meena/]) await row(acc, name).first().getByTestId("p42-accounts-pick").click();
    await expect(acc.getByTestId("p42-accounts-bulk-count")).toHaveText("2 selected");
    await tall(acc.getByTestId("p42-accounts-bulk-archive"), "bulk archive");
    await expect(acc.getByTestId("p42-accounts-bulk-archive")).toBeEnabled();
    await acc.getByTestId("p42-accounts-bulk-archive").click();
    await expect(page.getByTestId("p42-accounts-dialog-title")).toHaveText("Archive 2 records?");
    await confirm(page, acc, false);
    await expect(acc.getByTestId("p42-accounts-done")).toHaveText("2 archived.");
    await expect(bar).toHaveCount(0);
    await chip(acc, "archived");
    for (const name of [/Ravi/, /Meena/]) await expect(row(acc, name).first().getByTestId("p41-accounts-status")).toHaveText("Archived");
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});
