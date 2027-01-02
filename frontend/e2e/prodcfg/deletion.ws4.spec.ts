// WS4 prodcfg, production switches plus only Delete test data and the retention sweep (PRODCFG_SET=deletion).
// 10.16: the server offers Delete test data and the retention sweep only with the admin deletion switch on AND outside
// the review mode (platform_admin.deletion_on). This harness must run in review mode (production refuses synthetic
// accounts), so the run proves the guard: with the switch on, the review-mode server still draws no retention card and
// no retention or deletion route is asked. The card's monthly-sweep note itself is covered by the unit tests
// (p43TestData.test.ts) and the e2e-saas P4.3 suite; on production it shows once the owner turns the switch on.
import { expect, test } from "../../e2e-review/fixtures";
import { openTab } from "../../e2e-saas/nav";
import { ADMIN, axeClean, pageErrors, shot, signIn } from "./support";

test("10.16: with the deletion switch on, the review-mode server still offers no retention sweep or test-data deletion (the guard holds)", async ({ page }, info) => {
  const errors = pageErrors(page);
  const calls: string[] = [];
  page.on("request", (r) => /\/api\/v2\/admin\/platform\/(retention|test-data)/.test(r.url()) && calls.push(r.url()));
  await signIn(page, ADMIN, "/admin.html", "ws-header");
  await openTab(page, "accounts");
  await expect(page.getByTestId("p41-accounts").getByTestId("p41-accounts-row").first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("p41-accounts-rows")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("p43-retention")).toHaveCount(0);
  await expect(page.getByTestId("p43-act-delete")).toHaveCount(0);
  await axeClean(page);
  await shot(page, info, "10.16", "review-guard-no-sweep");
  expect(calls).toEqual([]);
  expect(errors).toEqual([]);
});
