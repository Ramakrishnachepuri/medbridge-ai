// P4.3 Platform Admin controlled test-data deletion (owner-approved consolidated assessment 2026-12-28, Platform
// Admin Phase 3, recommended options; admin-lifecycle PLAN.md sections 5, 7 and 9) end to end on the demo
// environment build (PGlite with the real migrations, 0059 included, and the synthetic seed): the Test tag from the
// verified rule at 14 px; Delete test data waits for Suspend (one-line reason); after Suspend the dialog shows the
// preview (every check passed, the counts), asks for the words the database gives and a reason, then the
// authenticator code; the account leaves the list and the result line is on screen. The retention card runs the
// sweep with a reason. Telugu and Hindi words on the dialog. Every target measured at 44 px; no sideways scroll.
// Synthetic people only.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectInView, pageOverflow } from "./inView";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
const REASON = "synthetic test data cleanup";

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
/** Type a search and wait for its answer (the list asks 300 ms after typing stops): every row matches it. With
 * `none`, the caller expects no row to match and asserts that itself (the assertion waits for the answer). */
async function search(acc: Locator, text: string, none = false) {
  await acc.getByTestId("p41-accounts-search").fill(text);
  if (none) {
    await expect(acc.getByTestId("p41-accounts-row").filter({ hasText: new RegExp(text, "i") })).toHaveCount(0);
    await expect(acc.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
    return;
  }
  const rows = acc.getByTestId("p41-accounts-row");
  const want = text.toLowerCase();
  await expect
    .poll(async () => {
      const all = (await rows.allTextContents()).map((t) => t.toLowerCase());
      return all.length > 0 && all.every((t) => t.includes(want));
    })
    .toBe(true);
  await expect(acc.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
}
async function chip(acc: Locator, id: string) {
  await acc.getByTestId(`p41-accounts-chip-${id}`).click();
  await expect(acc.getByTestId(`p41-accounts-chip-${id}`)).toHaveAttribute("aria-pressed", "true");
  await expect(acc.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
}
const row = (acc: Locator, name: RegExp) => acc.getByTestId("p41-accounts-row").filter({ hasText: name });
async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}

test.describe("P4.3 Delete test data on the demo environment (adm_test_delete in PGlite)", () => {
  test("a verified test account: Test tag, Suspend first, preview, typed words, code, gone from the list", async ({ page }) => {
    await startAsPlatformAdmin(page);
    const acc = page.getByTestId("p41-accounts");
    await search(acc, "Ravi");
    const ravi = row(acc, /Ravi/);
    await expect(ravi).toHaveCount(1);
    // the Test tag from the verified rule, 14 px
    const tag = ravi.getByTestId("p43-test-tag");
    await expect(tag).toHaveText("Test");
    expect(await tag.evaluate((n) => getComputedStyle(n).fontSize)).toBe("14px");
    // active: Delete test data is shown disabled with its reason
    await ravi.getByTestId("p42-accounts-menu").click();
    await expect(ravi.getByTestId("p42-accounts-menu")).toHaveAttribute("aria-expanded", "true");
    await expect(ravi.getByTestId("p43-act-delete")).toBeDisabled();
    await expect(ravi.getByTestId("p43-delete-blocked")).toBeVisible();
    // Suspend (P4.2) with a reason and the authenticator code
    await ravi.getByTestId("p42-accounts-act-suspend").click();
    await page.getByTestId("p42-accounts-dialog-reason").fill(REASON);
    await page.getByTestId("p42-accounts-dialog-yes").click();
    await stepUp(page);
    await expectInView(acc.getByTestId("p42-accounts-done"));
    await chip(acc, "suspended");
    await search(acc, "Ravi");
    await expect(row(acc, /Ravi/)).toHaveCount(1);
    await row(acc, /Ravi/).getByTestId("p42-accounts-menu").click();
    await expect(row(acc, /Ravi/).getByTestId("p42-accounts-menu")).toHaveAttribute("aria-expanded", "true");
    const del = row(acc, /Ravi/).getByTestId("p43-act-delete");
    await expect(del).toBeEnabled();
    await tall(del, "Delete test data");
    await del.click();
    // the dialog: preview passed, counts, the words to type
    const dlg = page.getByTestId("p43-delete-dialog");
    await expect(dlg).toBeVisible();
    await expect(page.getByTestId("p43-preview-verdict")).toHaveText("Every account passed every check.");
    await expect(page.getByTestId("p43-preview-counts")).toContainText("Profiles");
    await expect(dlg).toContainText("DELETE 1 TEST ACCOUNT");
    for (const id of ["p43-delete-phrase", "p43-delete-reason", "p43-delete-yes", "p43-delete-no"]) await tall(page.getByTestId(id), id);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    // wrong words: refused on the screen, nothing sent
    await page.getByTestId("p43-delete-phrase").fill("DELETE");
    await page.getByTestId("p43-delete-reason").fill(REASON);
    await page.getByTestId("p43-delete-yes").click();
    await expect(page.getByTestId("p43-delete-phrase-wrong")).toBeVisible();
    await page.getByTestId("p43-delete-phrase").fill("DELETE 1 TEST ACCOUNT");
    await page.getByTestId("p43-delete-yes").click();
    // the authenticator code entered for Suspend a moment ago is still fresh (5 minutes): no second code
    await expect(dlg).toHaveCount(0);
    await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
    await expectInView(acc.getByTestId("p42-accounts-done"));
    await expect(acc.getByTestId("p42-accounts-done")).toHaveText("Deleted the test data of 1 account. The activity log keeps a record.");
    await chip(acc, "all");
    await search(acc, "Ravi", true);
    await expect(row(acc, /Ravi/)).toHaveCount(0);
  });

  test("Telugu and Hindi words on the dialog; the retention card runs the sweep", async ({ page }) => {
    await startAsPlatformAdmin(page);
    const acc = page.getByTestId("p41-accounts");
    // suspend Asha first (English), then open the dialog in Hindi and in Telugu and cancel
    await search(acc, "Asha");
    await row(acc, /Asha/).getByTestId("p42-accounts-menu").click();
    await expect(row(acc, /Asha/).getByTestId("p42-accounts-menu")).toHaveAttribute("aria-expanded", "true");
    await row(acc, /Asha/).getByTestId("p42-accounts-act-suspend").click();
    await page.getByTestId("p42-accounts-dialog-reason").fill(REASON);
    await page.getByTestId("p42-accounts-dialog-yes").click();
    await stepUp(page);
    await expectInView(acc.getByTestId("p42-accounts-done"));
    for (const [lang, words] of [
      ["hi", "1 परीक्षण खाता हटाएं"],
      ["te", "1 పరీక్ష ఖాతాలు తొలగించు"],
    ] as const) {
      await page.getByTestId("adm-lang").selectOption(lang);
      await chip(acc, "suspended");
      await search(acc, "Asha");
      const menu = row(acc, /Asha/).getByTestId("p42-accounts-menu");
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
      await row(acc, /Asha/).getByTestId("p43-act-delete").click();
      await expect(page.getByTestId("p43-delete-dialog")).toContainText(words);
      await expect(page.getByTestId("p43-preview-verdict")).not.toBeEmpty();
      await page.getByTestId("p43-delete-no").click();
      await expect(page.getByTestId("p43-delete-dialog")).toHaveCount(0);
      // the row panel stays open after Cancel (and across a list reload since P4.2); close it before the next language
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "false");
    }
    await page.getByTestId("adm-lang").selectOption("en");
    // the retention card on the Accounts page
    const card = page.getByTestId("p43-retention");
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByTestId("p43-retention-due")).toHaveText(/^\d+$/);
    await tall(card.getByTestId("p43-retention-run"), "Run retention sweep");
    await card.getByTestId("p43-retention-run").click();
    await page.getByTestId("p43-retention-dialog-reason").fill(REASON);
    await page.getByTestId("p43-retention-dialog-yes").click();
    // either the code is still fresh (the result shows) or the authenticator dialog asks for it first
    await expect(page.getByTestId("stepup-dialog").or(card.getByTestId("p43-retention-done"))).toBeVisible();
    if (await page.getByTestId("stepup-dialog").isVisible()) await stepUp(page);
    await expect(card.getByTestId("p43-retention-done")).toHaveText(/^Retention sweep done: \d+ records erased\.$/);
    await expect(card.getByTestId("p43-retention-last")).not.toHaveText("Not run yet");
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});
