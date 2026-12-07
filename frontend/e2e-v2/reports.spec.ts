import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { addPerson, manualReport, SAMPLES, selectPerson, startPersonal, watchConsole } from "./helpers";

async function uploadPdf(page: import("@playwright/test").Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await page.goto("./#/reports/new?method=pdf");
  await page.getByTestId("file-input").setInputFiles(file);
}

test.describe("report intake", () => {
  test("PDF upload: extract, review, save, explain", async ({ page }) => {
    const errors = watchConsole(page);
    await startPersonal(page, "Sita Rao", "60", "mother");
    await uploadPdf(page, path.join(SAMPLES, "sita-2026-06-18.pdf"));
    await expect(page.getByTestId("review")).toBeVisible();
    await expect(page.getByTestId("r-date")).toHaveValue("2026-06-18");
    await expect(page.getByTestId("r-patient")).toHaveValue("Sita Rao");
    const rows = page.getByTestId("review-row");
    await expect(rows).toHaveCount(7);
    const hb = rows.filter({ has: page.locator('[data-testid=row-name][value="Hemoglobin"]') });
    await expect(hb.getByTestId("row-value")).toHaveValue("11.1");
    // correct a value in review: the status updates live
    await hb.getByTestId("row-value").fill("12.5");
    await expect(hb.locator("[data-flag]")).toHaveAttribute("data-flag", "normal");
    await hb.getByTestId("row-value").fill("11.1");
    await expect(hb.locator("[data-flag]")).toHaveAttribute("data-flag", "low");
    await page.getByTestId("save-report").click();
    await expect(page.getByTestId("saved-notice")).toBeVisible();
    const card = page.getByTestId("result-card").filter({ hasText: "Hemoglobin" }).first();
    await card.locator("summary").click();
    await expect(card.getByTestId("meaning")).toContainText("below the range printed on your report");
    await expect(card.getByTestId("previous")).toContainText("first saved result");
    await expect(card).toContainText("oxygen");
    expect(errors).toEqual([]);
  });

  test("comparison with the previous report and duplicate detection", async ({ page }) => {
    await startPersonal(page, "Sita Rao", "60", "mother");
    for (const f of ["sita-2025-12-12.pdf", "sita-2026-06-18.pdf"]) {
      await uploadPdf(page, path.join(SAMPLES, f));
      await expect(page.getByTestId("review")).toBeVisible();
      await page.getByTestId("save-report").click();
      await expect(page.getByTestId("report-detail")).toBeVisible();
    }
    const card = page.getByTestId("result-card").filter({ hasText: "HbA1c" });
    await card.locator("summary").click();
    await expect(card.getByTestId("previous")).toContainText("increased from 6.1 % on 2025-12-12");
    await expect(page.getByTestId("report-detail")).not.toContainText(/improv/i);
    // same file again: duplicate prompt
    await uploadPdf(page, path.join(SAMPLES, "sita-2026-06-18.pdf"));
    await page.getByTestId("save-report").click();
    await expect(page.getByTestId("confirm-dialog")).toContainText("looks the same as one already saved");
    await page.getByTestId("confirm-cancel").click();
    await page.goto("./#/reports");
    await expect(page.getByTestId("report-item")).toHaveCount(2);
  });

  test("quality sample: missing range, implausible value, unknown test, censored value", async ({ page }) => {
    await startPersonal(page, "Test Patient", "45", "self");
    await uploadPdf(page, path.join(SAMPLES, "quality-issues-sample.pdf"));
    await expect(page.getByTestId("review")).toBeVisible();
    const tsh = page.getByTestId("review-row").filter({ has: page.locator('[data-testid=row-name][value="TSH"]') });
    await expect(tsh.getByTestId("no-range")).toBeVisible();
    await expect(tsh.locator("[data-flag]")).toHaveAttribute("data-flag", "unknown");
    const hb = page.getByTestId("review-row").filter({ has: page.locator('[data-testid=row-name][value="Hemoglobin"]') });
    await expect(hb.getByTestId("check-note")).toContainText("missing decimal point");
    await expect(page.locator('[data-testid=row-name][value="Lipoprotein (a)"]')).toHaveCount(1);
    const fer = page.getByTestId("review-row").filter({ has: page.locator('[data-testid=row-name][value="Ferritin"]') });
    await expect(fer.getByTestId("row-value")).toHaveValue("<5");
    await hb.getByTestId("row-value").fill("13.2");
    await page.getByTestId("save-report").click();
    await expect(page.getByTestId("report-detail")).toBeVisible();
    const tshCard = page.getByTestId("result-card").filter({ hasText: "TSH" });
    await expect(tshCard.getByTestId("no-range")).toHaveText("Range not on report");
  });

  test("bad files give clear errors and offer typing instead", async ({ page }) => {
    await startPersonal(page);
    await uploadPdf(page, { name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) });
    await expect(page.getByTestId("extract-error")).toContainText("This file is empty.");
    await uploadPdf(page, { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello, this is not a pdf at all") });
    await expect(page.getByTestId("extract-error")).toContainText("not supported");
    await uploadPdf(page, { name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200, 7)]) });
    await expect(page.getByTestId("extract-error")).toContainText("could not be opened");
    const half = fs.readFileSync(path.join(SAMPLES, "sita-2026-06-18.pdf")).subarray(0, 600);
    await uploadPdf(page, { name: "cut.pdf", mimeType: "application/pdf", buffer: half });
    await expect(page.getByTestId("extract-error")).toBeVisible();
    await page.getByRole("link", { name: "Type the values instead" }).click();
    await expect(page.getByTestId("review")).toBeVisible();
  });

  test("manual entry validates rows and date", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/reports/new?method=manual");
    await page.getByTestId("save-report").click();
    await expect(page.getByText("Please enter the report date.")).toBeVisible();
    await expect(page.getByText("Type the test name.")).toBeVisible();
    await page.getByTestId("r-date").fill("2099-01-01");
    const row = page.getByTestId("review-row").first();
    await row.getByTestId("row-name").fill("Hemoglobin");
    await row.getByTestId("row-value").fill("abc");
    await row.getByTestId("row-low").fill("15");
    await row.getByTestId("row-high").fill("12");
    await page.getByTestId("save-report").click();
    await expect(page.getByText("The report date cannot be in the future.")).toBeVisible();
    await expect(page.getByText("Type the result as a number, or remove this line.")).toBeVisible();
    await expect(page.getByText("The lowest normal must be smaller than the highest normal.")).toBeVisible();
  });

  test("reports stay with their own person, and deleting works", async ({ page }) => {
    await startPersonal(page, "Amma", "65", "mother");
    await manualReport(page, "2026-01-10", [{ name: "TSH", value: "5.2", unit: "mIU/L", low: "0.4", high: "4.0" }]);
    await addPerson(page, "Nanna", "70", "father");
    await selectPerson(page, "Nanna");
    await page.goto("./#/reports");
    await expect(page.getByTestId("no-reports")).toBeVisible();
    await page.goto("./#/timeline");
    await expect(page.getByTestId("tl-empty")).toBeVisible();
    await selectPerson(page, "Amma");
    await page.goto("./#/reports");
    await expect(page.getByTestId("report-item")).toHaveCount(1);
    await page.getByTestId("report-item").click();
    await page.getByTestId("delete-report").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("no-reports")).toBeVisible();
  });

  test("photo of a report is read with OCR in the browser and must be reviewed", async ({ page }) => {
    test.setTimeout(150_000);
    await startPersonal(page, "Venkat Rao", "66", "father");
    await page.goto("./#/reports/new?method=image");
    await page.getByTestId("file-input").setInputFiles(path.join(SAMPLES, "venkat-2026-11-18.png"));
    await expect(page.getByTestId("review")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("ocr-note")).toBeVisible();
    expect(await page.getByTestId("review-row").count()).toBeGreaterThanOrEqual(5);
    const cr = page.getByTestId("review-row").filter({ has: page.locator('[data-testid=row-name][value="Creatinine"]') });
    await expect(cr).toHaveCount(1);
  });
});

test("scanned PDF with no text layer is read with OCR", async ({ page }) => {
  test.setTimeout(150_000);
  await startPersonal(page, "Venkat Rao", "66", "father");
  await uploadPdf(page, path.join(SAMPLES, "venkat-2026-11-18-scanned.pdf"));
  await expect(page.getByTestId("review")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("ocr-note")).toBeVisible();
  expect(await page.getByTestId("review-row").count()).toBeGreaterThanOrEqual(5);
});

test("opening another person's report selects that person", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await expect(page.getByTestId("active-person")).toContainText("Arjun");
  await page.goto("./#/reports/demo-sita-2026-11-22");
  await expect(page.getByTestId("report-detail")).toBeVisible();
  await expect(page.getByTestId("active-person")).toContainText("Sita");
  await page.getByRole("link", { name: "See changes over time" }).click();
  await expect(page.getByTestId("tl-person")).toHaveValue("demo-sita");
});
