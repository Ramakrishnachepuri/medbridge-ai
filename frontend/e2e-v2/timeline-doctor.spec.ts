import { expect, test } from "@playwright/test";
import { manualReport, noHorizontalScroll, startPersonal } from "./helpers";

test.describe("timeline and doctor visit", () => {
  test("out-of-order reports, unit conversion, unsafe units flagged, single result", async ({ page }) => {
    await startPersonal(page, "Ravi Kumar", "55", "self");
    // entered newest first on purpose
    await manualReport(page, "2026-09-01", [
      { name: "Fasting blood glucose", value: "126", unit: "mg/dL", low: "70", high: "99" },
      { name: "TSH", value: "2.0", unit: "mIU/L", low: "0.4", high: "4.0" },
    ]);
    await manualReport(page, "2025-09-01", [{ name: "Fasting blood glucose", value: "5.5", unit: "mmol/L", low: "3.9", high: "5.5" }]);
    await manualReport(page, "2026-03-01", [{ name: "Fasting blood glucose", value: "1.1", unit: "g/L" }]);
    await page.goto("./#/timeline");
    const g = page.getByTestId("trend").filter({ hasText: "Fasting blood glucose" });
    const rows = g.getByTestId("trend-table").locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("99.09 mg/dL");
    await expect(rows.nth(0)).toContainText("(5.5 mmol/L)");
    await expect(rows.nth(1)).toContainText("126 mg/dL");
    await expect(g.getByTestId("skipped-units")).toContainText("g/L");
    await expect(g.getByTestId("trend-text")).toContainText("has increased from the one before");
    await expect(g.getByTestId("trend-text")).not.toContainText(/improv/i);
    const labels = await g.getByTestId("point-label").allTextContents();
    expect(labels).toEqual(["99.1", "126"]);
    const tsh = page.getByTestId("trend").filter({ hasText: "TSH" });
    await expect(tsh.getByTestId("trend-text")).toContainText("Only one result so far");
    // filters
    await page.getByTestId("tl-category").selectOption("thyroid");
    await expect(page.getByTestId("trend")).toHaveCount(1);
    await page.getByTestId("tl-category").selectOption("all");
    await page.getByTestId("tl-from").fill("2026-06-01");
    await expect(page.getByTestId("trend")).toHaveCount(2);
    await page.getByTestId("tl-to").fill("2026-06-30");
    await expect(page.getByTestId("tl-no-match")).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("same date twice: exact duplicates merge, different values are flagged", async ({ page }) => {
    await startPersonal(page);
    await manualReport(page, "2026-01-05", [{ name: "HbA1c", value: "6.1", unit: "%", low: "4", high: "5.6" }]);
    await manualReport(page, "2026-01-05", [{ name: "HbA1c", value: "6.1", unit: "%", low: "4", high: "5.6" }], { expectDuplicate: true });
    await expect(page.getByTestId("confirm-dialog")).toContainText("looks the same");
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("report-detail")).toBeVisible();
    await manualReport(page, "2026-01-05", [{ name: "HbA1c", value: "6.6", unit: "%", low: "4", high: "5.6" }], { expectDuplicate: true });
    await expect(page.getByTestId("report-detail")).toBeVisible();
    await page.goto("./#/timeline");
    const t = page.getByTestId("trend").filter({ hasText: "HbA1c" });
    await expect(t).toContainText("1 repeated result(s) from the same date were counted once.");
    await expect(t.getByTestId("conflict")).toBeVisible();
    await expect(t.getByTestId("trend-source")).toHaveAttribute("href", /medlineplus\.gov/);
    await expect(t.getByTestId("trend-about")).toContainText("blood sugar");
  });

  test("doctor visit without reports has a clear next step", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/doctor");
    await expect(page.getByTestId("doc-no-reports")).toBeVisible();
    await expect(page.getByTestId("doc-questions").locator("li")).toHaveCount(3);
    await page.getByTestId("doc-symptoms").fill("tired in the evenings");
    await expect(page.getByTestId("doc-questions")).toContainText("I have noticed: tired in the evenings");
    await page.getByTestId("doc-add-report").click();
    await expect(page).toHaveURL(/#\/reports\/new$/);
  });

  test("doctor visit with reports lists out-of-range results and questions; copy works", async ({ page, context, browserName }) => {
    await startPersonal(page);
    await manualReport(page, "2025-06-01", [{ name: "LDL cholesterol", value: "150", unit: "mg/dL", high: "100" }]);
    await manualReport(page, "2026-06-01", [
      { name: "LDL cholesterol", value: "170", unit: "mg/dL", high: "100" },
      { name: "Hemoglobin", value: "13", unit: "g/dL", low: "12", high: "15.5" },
    ]);
    await page.goto("./#/doctor");
    await expect(page.getByTestId("doc-outside")).toContainText("LDL");
    await expect(page.getByTestId("doc-questions")).toContainText("went from 150 to 170");
    await expect(page.getByTestId("doc-outside")).not.toContainText("Hemoglobin");
    if (browserName === "chromium") {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.getByTestId("doc-copy").click();
      await expect(page.getByText("Copied.")).toBeVisible();
    }
    // select both reports: no duplicated questions
    await page.getByTestId("doc-report").nth(1).check();
    const qs = await page.getByTestId("doc-questions").locator("li").allTextContents();
    expect(new Set(qs).size).toBe(qs.length);
  });

  test("delete all my data", async ({ page }) => {
    await startPersonal(page);
    await manualReport(page, "2026-01-05", [{ name: "TSH", value: "2", unit: "mIU/L" }]);
    await page.goto("./#/data");
    await expect(page.getByTestId("data-summary")).toContainText("1 people, 1 reports");
    await page.getByTestId("clear-all").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("profile-form")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("profile-form")).toBeVisible();
  });
});
