import { expect, test } from "@playwright/test";

// Manual check against the published portfolio page, with the real medicine APIs.
// Run: LIVE_URL=https://ramakrishnachepuri.github.io/work/medbridge-ai/ npx playwright test -c playwright.demo.config.ts live.spec.ts --project=desktop
const LIVE_URL = process.env.LIVE_URL;
test.skip(!LIVE_URL, "set LIVE_URL to run against the published page");

test("live page: Telugu chips, Telugu answer, and a real metformin lookup", async ({ page }) => {
  await page.goto(LIVE_URL!);
  const tab = page.getByTestId("tab-medicines");
  for (let i = 0; i < 20 && !(await tab.count()); i++) await page.mouse.wheel(0, 900);
  await page.getByTestId("lang-te").click();
  const chips = page.getByTestId("suggestion");
  await expect(chips.first()).toContainText(/[\u0c00-\u0c7f]/);
  await chips.first().click();
  const a = page.getByTestId("turn").first().getByTestId("answer-text");
  await expect(a).toContainText(/[\u0c00-\u0c7f]/, { timeout: 20_000 });
  await page.getByTestId("lang-en").click();
  await tab.click();
  await page.getByRole("button", { name: "Remove levothyroxine" }).click();
  await page.getByTestId("lookup").click();
  const card = page.getByTestId("medicine-card");
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card).toHaveAttribute("data-origin", "live");
});
