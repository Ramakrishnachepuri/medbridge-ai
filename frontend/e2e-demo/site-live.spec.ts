import { expect, test, type Page } from "@playwright/test";

// Manual check of the published standalone demo, with the real medicine APIs and no mocks.
// Run: LIVE_URL=https://ramakrishnachepuri.github.io/medbridge-ai/ npx playwright test -c playwright.demo.config.ts site-live.spec.ts
const LIVE_URL = process.env.LIVE_URL;
test.skip(!LIVE_URL || !LIVE_URL.endsWith("/medbridge-ai/"), "set LIVE_URL to the published /medbridge-ai/ site");

const TELUGU = /[\u0c00-\u0c7f]/;
const DEVANAGARI = /[\u0900-\u097f]/;

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

async function ask(page: Page, q: string) {
  await page.getByTestId("question-input").fill(q);
  await page.getByTestId("question-input").press("Enter");
  const a = page.getByTestId("turn").first().getByTestId("answer");
  await expect(a).toBeVisible({ timeout: 20_000 });
  return a;
}

test("loads with no console errors and every tab renders", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(LIVE_URL!);
  await expect(page.getByTestId("provider")).toBeVisible();
  await expect(page.getByTestId("suggestion").first()).toBeVisible();
  await page.getByTestId("tab-report").click();
  await expect(page.getByTestId("sample-sita-2026-11-22.pdf")).toBeVisible();
  await page.getByTestId("tab-medicines").click();
  await expect(page.getByTestId("lookup")).toBeVisible();
  await page.getByTestId("tab-timeline").click();
  await expect(page.getByTestId("trend-chart")).toBeVisible();
  await page.getByTestId("tab-family").click();
  await expect(page.getByTestId("member-card").first()).toBeVisible();
  await page.getByTestId("tab-doctor").click();
  const who = page.getByTestId("doctor-who");
  await expect(who).toBeVisible();
  const value = await who.locator("option").nth(1).getAttribute("value");
  await who.selectOption(value!);
  await expect(page.getByTestId("doctor-questions")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("tab-assistant").click();
  expect(errors).toEqual([]);
});

test("Telugu and Hindi toggles change chips and answers; free Telugu question is cited", async ({ page }) => {
  await page.goto(LIVE_URL!);
  await page.getByTestId("lang-te").click();
  for (const t of await page.getByTestId("suggestion").allInnerTexts()) expect(t).toMatch(TELUGU);
  const a = await ask(page, "థైరాయిడ్ అంటే ఏమిటి");
  await expect(a).toHaveAttribute("data-kind", "answer");
  await expect(a.getByTestId("answer-text")).toContainText(TELUGU);
  await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
  await page.getByTestId("lang-hi").click();
  for (const t of await page.getByTestId("suggestion").allInnerTexts()) expect(t).toMatch(DEVANAGARI);
  await page.getByTestId("suggestion").first().click();
  await expect(page.getByTestId("turn").first().getByTestId("answer-text")).toContainText(DEVANAGARI, { timeout: 20_000 });
});

test("emergency message escalates first", async ({ page }) => {
  await page.goto(LIVE_URL!);
  await ask(page, "I have crushing chest pain and my left arm is numb");
  const e = page.getByTestId("emergency");
  await expect(e).toBeVisible();
  await expect(e).toContainText("911");
  await expect(page.getByTestId("call-911")).toHaveAttribute("href", "tel:911");
});

test("sample report PDF loads (pdf worker served) and values are flagged", async ({ page }) => {
  const statuses: string[] = [];
  page.on("response", (r) => {
    const u = r.url();
    if (/pdf\.worker|demo-data\/reports/.test(u)) statuses.push(`${r.status()} ${new URL(u).pathname}`);
  });
  await page.goto(LIVE_URL!);
  await page.getByTestId("tab-report").click();
  await page.getByTestId("sample-sita-2026-11-22.pdf").click();
  const res = page.getByTestId("report-result");
  await expect(res).toBeVisible({ timeout: 30_000 });
  expect(await page.getByTestId("value-row").count()).toBeGreaterThan(3);
  await expect(res).toContainText(/Above range|Below range/);
  expect(statuses.some((s) => /^200 .*pdf\.worker/.test(s))).toBe(true);
  expect(statuses).toContain("200 /medbridge-ai/demo-data/reports/sita-2026-11-22.pdf");
});

test("live metformin lookup returns real results", async ({ page }) => {
  await page.goto(LIVE_URL!);
  await page.getByTestId("tab-medicines").click();
  await expect(page.getByTestId("med-placeholder")).toBeVisible();
  await page.getByRole("button", { name: "Remove levothyroxine" }).click();
  await expect(page.getByTestId("lookup")).toHaveText("Look up 1 medicine");
  await page.getByTestId("lookup").click();
  const card = page.getByTestId("medicine-card");
  await expect(card).toHaveCount(1, { timeout: 30_000 });
  await expect(card).toHaveAttribute("data-origin", "live");
  await expect(card).toContainText("RxNorm 6809");
});

test("deep link and refresh under /medbridge-ai/ open the app via 404.html", async ({ page }) => {
  await page.goto(`${LIVE_URL}some/deep/link`);
  await expect(page.getByTestId("provider")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("provider")).toBeVisible();
});
