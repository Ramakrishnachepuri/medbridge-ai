// WS4 prodcfg, run with production switches plus only the credits switch (PRODCFG_SET=credits) (all prices 0; PLAN.md WS4 batch B).
// 7.7 promo codes (admin adds, person redeems), 7.11 family plan and member limits, 7.12/7.13 admin plans and credit
// changes, 7.15/7.17 and the credits polish (what is left, use, prices indicative, purchases not yet available,
// refunds, never-needs-credits). Real local API, no mocks.
import { expect, test } from "../../e2e-review/fixtures";
import { openTab } from "../../e2e-saas/nav";
import { ct } from "../../src/saas/credits/text";
import type { Lang } from "../../src/saas/shell/i18n";
import { ADMIN, ASHA, axeClean, pageErrors, shot, signIn, withStepUp } from "./support";

const LANGS: Lang[] = ["en", "te", "hi"];

const openCredits = async (page: import("@playwright/test").Page) => {
  await signIn(page, ASHA, "/patient.html", "pa-home");
  await page.getByTestId("pa-tile-credits").click();
  await expect(page.getByTestId("cr-balance-value")).toBeVisible({ timeout: 30_000 });
};
const openAdminCredits = async (page: import("@playwright/test").Page) => {
  await signIn(page, ADMIN, "/admin.html", "ws-header");
  await openTab(page, "flags");
  await expect(page.getByTestId("pln-admin")).toBeVisible({ timeout: 30_000 });
};

test("credits polish, 7.15, 7.17: what is left, this month, never needs credits, indicative prices at 0, purchases not yet available, refunds", async ({ page }, info) => {
  const errors = pageErrors(page);
  await openCredits(page);
  const n = Number(await page.getByTestId("cr-balance-value").getAttribute("data-n"));
  expect(n).toBeGreaterThan(0); // welcome credits from the live price list
  await expect(page.getByTestId("cr-left")).toHaveText(`Enough for about ${Math.floor(n / 2)} report explanations`);
  await expect(page.getByTestId("cr-month-added")).toHaveAttribute("data-n", String(n));
  await expect(page.getByTestId("cr-never-item")).toHaveText(["Emergency guidance", "Safety information", "Opening your health records", "Booking a visit"]);
  await expect(page.getByTestId("cr-buy")).toBeDisabled();
  await expect(page.getByTestId("cr-not-yet")).toHaveText("Not yet available");
  await expect(page.getByTestId("cr-pricing-indicative")).toContainText("not final");
  await expect(page.getByTestId("cr-pricing-plan")).toHaveText(["Family plan (free): ₹0 a month", "Free plan: ₹0 a month"]);
  await expect(page.getByTestId("cr-pricing-pack")).toHaveText("50 more credits: not yet available");
  await expect(page.getByTestId("cr-referral-off")).toBeVisible();
  await expect(page.getByTestId("cr-refund")).toContainText("given back to you automatically");
  await expect(page.getByTestId("cr-usage-none")).toBeVisible();
  await expect(page.getByTestId("cr-move").first()).toBeVisible();
  await axeClean(page);
  await shot(page, info, "credits-polish", "my-credits");
  // the person's own records still open with credits on (never gated by credits)
  await page.getByTestId("pa-back").click();
  await page.getByTestId("pa-tile-records").click();
  await expect(page.locator('[data-open-tab="records"]').first()).toBeVisible({ timeout: 30_000 });
  await shot(page, info, "7.15", "records-open-with-credits-on");
  expect(errors).toEqual([]);
});

test("7.7: a Platform Admin adds a promo code; the person redeems it once; a second try is refused", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await openAdminCredits(page);
  await expect(page.getByTestId("prm-none")).toBeVisible();
  await page.getByTestId("prm-new").click();
  await page.getByTestId("prm-code").fill("pilot-ws4");
  await page.getByTestId("prm-credits").fill("15");
  await withStepUp(page, ADMIN, () => page.getByTestId("prm-save").click(), page.getByTestId("prm-msg"));
  await expect(page.getByTestId("prm-msg")).toHaveText("Code PILOT-WS4 saved.");
  await expect(page.getByTestId("prm-row")).toHaveAttribute("data-code", "PILOT-WS4");
  await axeClean(page);
  await page.getByTestId("prm-admin").scrollIntoViewIfNeeded();
  await shot(page, info, "7.7", "admin-promo-codes");

  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  const p2 = await ctx.newPage();
  const e2 = pageErrors(p2);
  await openCredits(p2);
  const before = Number(await p2.getByTestId("cr-balance-value").getAttribute("data-n"));
  await p2.getByTestId("cr-promo-input").fill("pilot-ws4");
  await p2.getByTestId("cr-promo-apply").click();
  await expect(p2.getByTestId("cr-promo-done")).toContainText("15 credits added. They end on ");
  await expect(p2.getByTestId("cr-balance-value")).toHaveAttribute("data-n", String(before + 15));
  await expect(p2.getByTestId("cr-move").first()).toContainText("Promo code");
  await p2.getByTestId("cr-promo-input").fill("PILOT-WS4");
  await p2.getByTestId("cr-promo-apply").click();
  await expect(p2.getByTestId("cr-promo")).toContainText("You have already used this code, or it has been used up.");
  await p2.getByTestId("cr-promo-input").fill("NOPE-0000");
  await p2.getByTestId("cr-promo-apply").click();
  await expect(p2.getByTestId("cr-promo")).toContainText("This code is not valid.");
  await axeClean(p2);
  await p2.getByTestId("cr-promo").scrollIntoViewIfNeeded();
  await shot(p2, info, "7.7", "person-redeem");
  // the admin list counts the redemption
  await page.reload();
  await openTab(page, "flags");
  await expect(page.getByTestId("prm-row")).toContainText("used 1 of 100");
  await ctx.close();
  expect([...errors, ...e2]).toEqual([]);
});

test("7.11: the person chooses the free family plan and sets a monthly limit for a linked family member", async ({ page }, info) => {
  const errors = pageErrors(page);
  await openCredits(page);
  await expect(page.getByTestId("cr-family-individual")).toBeVisible();
  await expect(page.getByTestId("cr-plan-option")).toHaveCount(2);
  await page.getByTestId("cr-choose-b2c_family_free").click();
  await expect(page.getByTestId("cr-plan-done")).toHaveText("You are now on the Family plan (free).");
  await expect(page.locator('[data-testid="cr-plan-option"][data-plan="b2c_family_free"]')).toHaveAttribute("data-current", "true");
  const member = page.getByTestId("cr-family-member");
  await expect(member).toHaveCount(1);
  await expect(member).toContainText("Daughter, used 0 credits this month");
  await page.getByTestId("cr-family-limit").fill("12x");
  await page.getByTestId("cr-family-save").click();
  await expect(page.getByTestId("cr-family")).toContainText("Use a whole number from 0 to 100000, or leave it empty.");
  await page.getByTestId("cr-family-limit").fill("20");
  await page.getByTestId("cr-family-save").click();
  await expect(page.getByTestId("cr-family-done")).toHaveText("Limits saved.");
  await page.reload();
  await page.getByTestId("pa-tile-credits").click();
  await expect(page.getByTestId("cr-family-limit")).toHaveValue("20");
  await expect(page.getByTestId("cr-plan-row")).toContainText("Family plan (free)");
  await axeClean(page);
  await page.getByTestId("cr-plans").scrollIntoViewIfNeeded();
  await shot(page, info, "7.11", "family-plan-limits");
  expect(errors).toEqual([]);
});

test("7.12, 7.13: a Platform Admin sees plans and what they include, changes one, and adds credits for one person", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await openAdminCredits(page);
  await expect(page.locator('[data-testid="pln-row"][data-plan="b2c_family_free"] [data-feature="family_pool"]')).toHaveText("Family sharing (people): on, up to 6");
  await expect(page.locator('[data-testid="pln-row"][data-plan="b2c_free"]')).toContainText("Shown to people");
  await page.getByTestId("pln-edit-b2c_family_free").click();
  await page.getByTestId("pln-limit-family_pool").fill("5");
  await withStepUp(page, ADMIN, () => page.getByTestId("pln-save").click(), page.getByTestId("pln-msg"));
  await expect(page.getByTestId("pln-msg")).toHaveText("Plan b2c_family_free saved.");
  await expect(page.locator('[data-testid="pln-row"][data-plan="b2c_family_free"] [data-feature="family_pool"]')).toHaveText("Family sharing (people): on, up to 5");
  await axeClean(page);
  await page.getByTestId("pln-admin").scrollIntoViewIfNeeded();
  await shot(page, info, "7.12", "admin-plans");

  await page.getByTestId("adj-q").fill("asha.patient");
  await page.getByTestId("adj-search").click();
  await page.locator('[data-testid="adj-pick"][data-email="asha.patient@example.test"]').click();
  await page.getByTestId("adj-amount").fill("7");
  await page.getByTestId("adj-reason").selectOption("goodwill");
  await withStepUp(page, ADMIN, () => page.getByTestId("adj-save").click(), page.getByTestId("adj-msg"));
  await expect(page.getByTestId("adj-msg")).toContainText("Done. The balance is now ");
  await axeClean(page);
  await page.getByTestId("adj-admin").scrollIntoViewIfNeeded();
  await shot(page, info, "7.13", "admin-credit-change");

  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  const p2 = await ctx.newPage();
  await openCredits(p2);
  // Asha's welcome credits are granted on her first visit, after the change, so the change is not the newest line
  const change = p2.getByTestId("cr-move").filter({ hasText: "Changed by MedBridge support" });
  await expect(change).toHaveCount(1);
  await expect(change.getByTestId("cr-move-amount")).toHaveText("+7");
  await ctx.close();
  expect(errors).toEqual([]);
});

test("EN/TE/HI: My credits and the Platform Admin plans, promo codes and credit changes in English, Telugu and Hindi", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await openCredits(page);
  for (const l of LANGS) {
    await page.getByTestId("pa-lang").selectOption(l);
    await expect(page.getByTestId("cr-screen")).toContainText(ct(l, "title"));
    await expect(page.getByTestId("cr-not-yet")).toHaveText(ct(l, "notYet"));
    await expect(page.getByTestId("cr-left")).toHaveText(ct(l, "enoughFor", { n: Number(await page.getByTestId("cr-left").getAttribute("data-n")) }));
    await axeClean(page);
    await shot(page, info, "lang", `my-credits-${l}`);
  }
  const ctx = await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL });
  const p2 = await ctx.newPage();
  const e2 = pageErrors(p2);
  await openAdminCredits(p2);
  for (const l of LANGS) {
    await p2.getByTestId("adm-lang").selectOption(l);
    await expect(p2.getByTestId("pln-admin")).toContainText(ct(l, "plnTitle"));
    await expect(p2.getByTestId("prm-admin")).toContainText(ct(l, "prmTitle"));
    await expect(p2.getByTestId("adj-admin")).toContainText(ct(l, "adjTitle"));
    await axeClean(p2);
    await p2.getByTestId("pln-admin").scrollIntoViewIfNeeded();
    await shot(p2, info, "lang", `admin-credits-${l}`);
  }
  await ctx.close();
  expect([...errors, ...e2]).toEqual([]);
});
