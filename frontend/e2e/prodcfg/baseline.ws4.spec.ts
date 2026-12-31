// WS4 prodcfg, production exactly as render.production.yaml pins it (no activation): the credits screens, the promo
// field and the admin plans, promo and credit change cards are not drawn and nothing is asked of the credits routes.
import { expect, test } from "../../e2e-review/fixtures";
import { openTab } from "../../e2e-saas/nav";
import { ADMIN, ASHA, shot, signIn } from "./support";

test("production as pinned: no credits tile, no admin plans, promo codes or credit changes, no credits call", async ({ page }, info) => {
  const calls: string[] = [];
  page.on("request", (r) => /\/api\/v2\/(credits|promo|subscriptions|admin\/(plans|promos|credits))/.test(r.url()) && calls.push(r.url()));
  await signIn(page, ASHA, "/patient.html", "pa-home");
  await expect(page.getByTestId("pa-tiles")).toBeVisible();
  await expect(page.getByTestId("pa-tile-credits")).toHaveCount(0);
  await shot(page, info, "baseline", "patient-home-credits-off");
  await page.context().clearCookies();
  await signIn(page, ADMIN, "/admin.html", "ws-header");
  await openTab(page, "flags");
  await expect(page.getByTestId("ws-header")).toBeVisible();
  await expect(page.getByTestId("pln-admin")).toHaveCount(0);
  await expect(page.getByTestId("prm-admin")).toHaveCount(0);
  await expect(page.getByTestId("adj-admin")).toHaveCount(0);
  expect(calls).toEqual([]);
});
