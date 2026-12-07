import { expect, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/samples/reports");

export function watchConsole(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource.*(rxnav|fda|medlineplus)/i.test(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** Medicine APIs are mocked so tests never depend on the network. */
export async function mockMedicineApis(page: Page) {
  await page.route(/rxnav\.nlm\.nih\.gov|api\.fda\.gov|connect\.medlineplus\.gov/, (r) => r.abort());
}

export async function startPersonal(page: Page, name = "Lakshmi Devi", age = "62", rel = "mother") {
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await expect(page.getByTestId("profile-form")).toBeVisible();
  await page.getByTestId("f-name").fill(name);
  await page.getByTestId("f-age").fill(age);
  await page.getByTestId("f-relationship").selectOption(rel);
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
}

export async function addPerson(page: Page, name: string, age: string, rel = "father") {
  await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill(name);
  await page.getByTestId("f-age").fill(age);
  await page.getByTestId("f-relationship").selectOption(rel);
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("profile-list")).toBeVisible();
}

export async function selectPerson(page: Page, name: string) {
  await page.goto("./#/family");
  const card = page.getByTestId("profile-card").filter({ hasText: name });
  if (await card.getByTestId("select-profile").count()) await card.getByTestId("select-profile").click();
  await expect(page.getByTestId("active-person")).toContainText(name);
}

export type Row = { name: string; value: string; unit: string; low?: string; high?: string };
export async function manualReport(page: Page, date: string, rows: Row[], opts: { expectDuplicate?: boolean } = {}) {
  await page.goto("./#/reports/new?method=manual");
  await expect(page.getByTestId("review")).toBeVisible();
  await page.getByTestId("r-date").fill(date);
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await page.getByTestId("add-row").click();
    const row = page.getByTestId("review-row").nth(i);
    await row.getByTestId("row-name").fill(rows[i].name);
    await row.getByTestId("row-value").fill(rows[i].value);
    await row.getByTestId("row-unit").fill(rows[i].unit);
    if (rows[i].low !== undefined) await row.getByTestId("row-low").fill(rows[i].low!);
    if (rows[i].high !== undefined) await row.getByTestId("row-high").fill(rows[i].high!);
  }
  await page.getByTestId("save-report").click();
  if (opts.expectDuplicate) return;
  await expect(page.getByTestId("report-detail")).toBeVisible();
}

export async function noHorizontalScroll(page: Page) {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw, "page should not scroll sideways").toBeLessThanOrEqual(cw + 1);
}
