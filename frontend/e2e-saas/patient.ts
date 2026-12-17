// M10 Phase 2b: helpers of the patient specs for the redesigned screens (approved mockups p-*). Records,
// Privacy and Visits are a list of rows; each row opens its own screen with a back arrow (O5). The helpers
// press what a person presses and wait for the screen's title, so a spec reads as the person's path.
import { expect, type Page } from "@playwright/test";
import { openTab } from "./nav";

/** Records > one row (reports, trend, medicines, passport, visit, care), or the Upload screen from Reports. */
export async function openRecords(page: Page, sub: "reports" | "upload" | "trend" | "medicines" | "passport" | "visit" | "care") {
  await openTab(page, "records");
  if (sub === "upload") {
    await page.getByTestId("rec-tab-reports").click();
    await page.getByTestId("pa-reports-upload").click();
    await expect(page.getByTestId("pa-rec-upload")).toBeVisible();
    return;
  }
  await page.getByTestId(`rec-tab-${sub}`).click();
  await expect(page.getByTestId(`pa-rec-${sub}`)).toBeVisible();
}

/** Profile > Privacy > one row (safe, consents, history, export, import, delete). */
export async function openPrivacy(page: Page, row: "safe" | "consents" | "history" | "export" | "import" | "delete") {
  await openTab(page, "privacy");
  await page.getByTestId(`pa-privacy-row-${row}`).click();
  await expect(page.getByTestId(`pa-privacy-row-${row}`)).toHaveCount(0);
}

/** Visits > See all doctors (p-book-1-doctor). */
export async function openDoctors(page: Page) {
  await openTab(page, "bookings");
  await page.getByTestId("pa-see-all-doctors").click();
  await expect(page.getByTestId("pa-directory")).toBeVisible();
}

/** Type a report through the review form (p-upload "Type the values instead", the same form as a read file). */
export async function typeReport(page: Page, r: { date: string; lab: string; name: string; value: string; unit: string; low?: string; high?: string }) {
  await openRecords(page, "upload");
  await page.getByTestId("rep-type-instead").click();
  const review = page.getByTestId("rep-review");
  await expect(review).toBeVisible();
  await review.getByTestId("rv-date").fill(r.date);
  await review.getByTestId("rv-lab").fill(r.lab);
  const row = review.getByTestId("rv-row").first();
  await row.getByTestId("rv-name").fill(r.name);
  await row.getByTestId("rv-value").fill(r.value);
  await row.getByTestId("rv-unit").fill(r.unit);
  if (r.low !== undefined) await row.getByTestId("rv-low").fill(r.low);
  if (r.high !== undefined) await row.getByTestId("rv-high").fill(r.high);
  await review.getByTestId("rv-save").click();
}
