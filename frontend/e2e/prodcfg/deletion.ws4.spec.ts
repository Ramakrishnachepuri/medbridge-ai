// WS4 prodcfg, production switches plus only Delete test data and the retention sweep (PRODCFG_SET=deletion).
// 10.16: no job runs the retention sweep on production, so the card says when the next monthly sweep is due and that a
// Platform Admin runs it here (recorded in the audit log). Real local API, no mocks.
import { expect, test } from "../../e2e-review/fixtures";
import { openTab } from "../../e2e-saas/nav";
import { ADMIN, axeClean, pageErrors, shot, signIn } from "./support";

test("10.16: the retention card says the sweep is run here once a month and when the next one is due", async ({ page }, info) => {
  const errors = pageErrors(page);
  await signIn(page, ADMIN, "/admin.html", "ws-header");
  await openTab(page, "accounts");
  const card = page.getByTestId("p43-retention");
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card.getByTestId("p43-retention-due")).toHaveText(/^\d+$/);
  await expect(card.getByTestId("p43-retention-manual")).toHaveText("No job runs this on its own on production. Run the sweep here once a month; it is recorded in the audit log.");
  await expect(card.getByTestId("p43-retention-every")).toHaveText("Due now"); // no sweep has run on this fresh database
  await axeClean(page);
  await card.scrollIntoViewIfNeeded();
  await shot(page, info, "10.16", "retention-monthly-note");
  expect(errors).toEqual([]);
});
