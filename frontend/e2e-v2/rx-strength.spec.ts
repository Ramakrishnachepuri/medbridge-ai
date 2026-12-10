import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mockMedicineApis, startPersonal, watchConsole } from "./helpers";

// D1 (OCR matrix, 2026-12-10): a prescription line whose strength could not be read stays marked
// and unticked, keeps its mark after the listed name is used, and is not added without a strength
// unless the person types one or says to add it without. fixtures/rx/nostrength.png is synthetic
// (no real patient): "2. Tab. Atorvastatn OD at night" has a misspelt name and no strength.

const RX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/rx");
const OCR_WAIT = 120_000;

async function readNoStrength(page: Page) {
  await mockMedicineApis(page);
  await startPersonal(page, "Test Patient", "58", "mother");
  await page.goto("./#/medicines");
  await expect(page.getByTestId("medicines-page")).toBeVisible();
  const status = page.getByTestId("rx-status");
  const run = Number(await status.getAttribute("data-run"));
  await page.getByTestId("rx-file").setInputFiles(path.join(RX, "nostrength.png"));
  await expect(status).toHaveAttribute("data-run", String(run + 1));
  await expect(status).toHaveAttribute("data-state", "done", { timeout: OCR_WAIT });
  await expect(page.getByTestId("rx-review")).toBeVisible();
  const rows = page.getByTestId("rx-candidate");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByTestId("rx-name")).toHaveValue("Metformin");
  await expect(rows.nth(0).getByTestId("rx-strength")).toHaveValue("500 mg");
  await expect(rows.nth(0)).toHaveAttribute("data-uncertain", "false");
  await expect(rows.nth(0).getByTestId("rx-on")).toBeChecked();
  const row = rows.nth(1);
  await expect(row.getByTestId("rx-name")).toHaveValue("Atorvastatn");
  await expect(row.getByTestId("rx-strength")).toHaveValue("");
  await expect(row).toHaveAttribute("data-flags", /\bstrength_unreadable\b/);
  await expect(row).toHaveAttribute("data-flags", /\bsimilar\b/);
  await expect(row.getByTestId("rx-on")).not.toBeChecked();
  await expect(row).toContainText("The strength could not be read");
  // using the listed name removes only the name mark: the strength mark stays and nothing is ticked
  await row.getByTestId("rx-suggest").click();
  await expect(row.getByTestId("rx-name")).toHaveValue("Atorvastatin");
  await expect(row).toHaveAttribute("data-flags", "strength_unreadable");
  await expect(row).toHaveAttribute("data-uncertain", "true");
  await expect(row.getByTestId("rx-on")).not.toBeChecked();
  await row.getByTestId("rx-on").check();
  return row;
}

test.describe("prescription line without a readable strength (D1)", () => {
  test.describe.configure({ timeout: 180_000 });

  test("is not added without a strength until one is typed", async ({ page }) => {
    const errors = watchConsole(page);
    const row = await readNoStrength(page);
    await page.getByTestId("rx-add").click();
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Atorvastatin");
    await expect(row.getByTestId("rx-row-strength")).toBeVisible();
    await page.getByTestId("confirm-cancel").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("med-none")).toBeVisible(); // nothing was saved
    await row.getByTestId("rx-strength").fill("10 mg");
    await expect(row.getByTestId("rx-row-strength")).toHaveCount(0);
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("med-card")).toHaveCount(2);
    await expect(page.getByTestId("med-card").filter({ hasText: "Atorvastatin" })).toContainText("10 mg");
    await expect(page.getByTestId("med-card").filter({ hasText: "Metformin" })).toContainText("500 mg");
    expect(errors).toEqual([]);
  });

  test("is added without a strength only after the person confirms", async ({ page }) => {
    const errors = watchConsole(page);
    await readNoStrength(page);
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("confirm-dialog")).toContainText("Atorvastatin");
    await expect(page.getByTestId("med-none")).toBeVisible();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("med-card")).toHaveCount(2);
    const card = page.getByTestId("med-card").filter({ hasText: "Atorvastatin" });
    await expect(card).toHaveCount(1);
    await expect(card).not.toContainText("mg");
    expect(errors).toEqual([]);
  });
});
