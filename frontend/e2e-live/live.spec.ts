// Release smoke test against the real GitHub Pages site and the real Render API (no mocks).
// Only the fictional demo family is used, so no personal data is ever typed.
import { expect, test } from "@playwright/test";

test("site loads, demo works, deep links survive a refresh, no broken files or console errors", async ({ page }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => r.url().includes("medbridge.rsprsai.com/") && r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
  await page.goto("./");
  await expect(page).toHaveURL(/#\/welcome$/);
  await expect(page.getByTestId("disclaimer")).toBeVisible();
  await page.getByTestId("start-demo").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
  await page.goto("./#/timeline");
  await expect(page.getByTestId("trend-chart").first()).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/#\/timeline$/);
  await expect(page.getByTestId("trend-chart").first()).toBeVisible();
  for (const r of ["reports", "medicines", "doctor", "family", "privacy", "data"]) {
    await page.goto(`./#/${r}`);
    await expect(page.locator("main h1").first()).toBeVisible();
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw, `${r} scrolls sideways`).toBeLessThanOrEqual(cw + 1);
  }
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test("Telugu and Hindi use the bundled fonts", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.getByTestId("lang-te").click();
  await expect(page.getByTestId("action-report")).toContainText("రిపోర్ట్");
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Noto Sans Telugu"', "రిపోర్ట్"))).toBe(true);
  await page.getByTestId("lang-hi").click();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Noto Sans Devanagari"', "सवाल"))).toBe(true);
});

test("Ask page reaches the live API (it may need up to a minute to wake up)", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/ask");
  await expect(page.getByTestId("ask-note")).toContainText("MedBridge AI server");
  await expect(page.getByTestId("server-ready").or(page.getByTestId("server-down"))).toBeVisible({ timeout: 100_000 });
  await expect(page.getByTestId("server-ready")).toBeVisible();
  await expect(page.getByTestId("adult-line")).toContainText("18+");
  if (!process.env.LIVE_CHAT) return;
  await page.getByTestId("ask-input").fill("What does HbA1c measure?");
  await page.getByTestId("ask-send").click();
  const answer = page.getByTestId("answer").last();
  await expect(answer).toBeVisible({ timeout: 100_000 });
  await expect(answer.getByTestId("mode-badge")).toHaveText(/AI answer|Offline answer/);
  await expect(answer.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
  // emergencies are answered on the device, never waiting for the server
  await page.getByTestId("ask-input").fill("I have chest pain right now");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "emergency", { timeout: 5_000 });
});
