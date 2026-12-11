import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";
import { mockMedicineApis, startPersonal, watchConsole, dobFor } from "./helpers";

test.describe("medicines", () => {
  test("add, look up (saved copy when the APIs are down), calendar file, edit, delete", async ({ page }) => {
    const errors = watchConsole(page);
    await mockMedicineApis(page);
    await startPersonal(page, "Sita Rao", "60", "mother");
    await page.goto("./#/medicines");
    await expect(page.getByTestId("med-none")).toBeVisible();
    await page.getByTestId("med-add").click();
    await page.getByTestId("med-save").click();
    await expect(page.getByText("Type the medicine name.")).toBeVisible();
    await page.getByTestId("med-name").fill("Metformin");
    await page.getByTestId("med-strength").fill("500 mg");
    await page.getByTestId("med-add-time").click();
    await page.getByTestId("med-add-time").click();
    await page.getByTestId("med-time").nth(1).fill("20:00");
    await page.getByTestId("med-instructions").fill("1-0-1 after food");
    await page.getByTestId("med-start").fill("2026-12-08");
    await page.getByTestId("med-end").fill("2026-12-01");
    await page.getByTestId("med-save").click();
    await expect(page.getByText("The end date must be after the start date.")).toBeVisible();
    await page.getByTestId("med-end").fill("2027-01-08");
    await page.getByTestId("med-save").click();
    const card = page.getByTestId("med-card");
    await expect(card).toContainText("08:00, 20:00");
    await expect(card).toContainText("1-0-1 after food");
    await card.getByTestId("med-learn").click();
    await expect(card.getByTestId("med-origin")).toContainText("saved copy", { timeout: 30_000 });
    await expect(card.getByTestId("med-info")).toContainText("Common uses");
    const dl = page.waitForEvent("download");
    await card.getByTestId("med-ics").click();
    const ics = fs.readFileSync(await (await dl).path()!, "utf8");
    expect(ics).toContain("RRULE:FREQ=DAILY");
    expect(ics).toContain("DTSTART:20261208T200000");
    await card.getByTestId("med-edit").click();
    await page.getByTestId("med-strength").fill("1000 mg");
    await page.getByTestId("med-save").click();
    await expect(card).toContainText("1000 mg");
    await card.getByTestId("med-delete").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("med-none")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Indian brand name is explained; unknown medicine says so honestly", async ({ page }) => {
    await mockMedicineApis(page);
    await startPersonal(page);
    await page.goto("./#/medicines");
    await page.getByTestId("med-add").click();
    await page.getByTestId("med-name").fill("Dolo 650");
    await page.getByTestId("med-save").click();
    await page.getByTestId("med-learn").click();
    const info = page.getByTestId("med-info");
    await expect(info).toContainText("Dolo is a brand name of paracetamol");
    await expect(info).toContainText("called acetaminophen");
    await expect(info.getByTestId("med-not-found")).toBeVisible({ timeout: 30_000 });
  });

  test("prescription photo: medicines are read in the browser and confirmed before adding", async ({ page, browser }) => {
    test.setTimeout(150_000);
    const maker = await browser.newPage({ viewport: { width: 900, height: 520 } });
    await maker.setContent(`<body style="font: 28px Arial; padding: 30px; background: #fff; color: #000">
      <p>City Clinic, Hyderabad (synthetic)</p><p>Patient: Test Patient</p><p>Rx</p>
      <p>1. Tab. Metformin 500 mg 1-0-1 after food</p><p>2. Tab. Atorvastatin 10 mg at night</p><p>Review after one month</p></body>`);
    const png = await maker.screenshot();
    await maker.close();
    await startPersonal(page);
    await page.goto("./#/medicines");
    await page.getByTestId("rx-file").setInputFiles({ name: "rx.png", mimeType: "image/png", buffer: png });
    await expect(page.getByTestId("rx-review")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("rx-candidate")).toHaveCount(2);
    await expect(page.getByTestId("rx-name").first()).toHaveValue("Metformin");
    await expect(page.getByTestId("rx-strength").first()).toHaveValue("500 mg");
    await page.getByTestId("rx-on").nth(1).uncheck();
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("med-card")).toHaveCount(1);
    await expect(page.getByTestId("med-card")).toContainText("1-0-1");
  });

  test("a non-image file for the prescription gives a clear error", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/medicines");
    await page.getByTestId("rx-file").setInputFiles({ name: "rx.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
    await expect(page.getByTestId("rx-error")).toContainText("not supported");
  });

  test("medicines belong to one person", async ({ page }) => {
    await startPersonal(page, "Amma", "60", "mother");
    await page.goto("./#/medicines");
    await page.getByTestId("med-add").click();
    await page.getByTestId("med-name").fill("Levothyroxine");
    await page.getByTestId("med-save").click();
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill("Nanna");
    await page.getByTestId("f-dob").fill(dobFor("66"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
    await page.goto("./#/medicines");
    await expect(page.getByTestId("medicines-page")).toContainText("Medicines for Nanna");
    await expect(page.getByTestId("med-none")).toBeVisible();
  });

  test("medicine websites down: the same friendly, translated message in all three languages", async ({ page }) => {
    const errors = watchConsole(page);
    await mockMedicineApis(page);
    await startPersonal(page, "Meena", "61", "mother");
    await page.goto("./#/medicines");
    for (const name of ["Metformin", "Zyxomab"]) {
      await page.getByTestId("med-add").click();
      await page.getByTestId("med-name").fill(name);
      await page.getByTestId("med-save").click();
      await expect(page.getByTestId("med-card").filter({ hasText: name })).toBeVisible();
    }
    const saved = page.getByTestId("med-card").filter({ hasText: "Metformin" });
    const missing = page.getByTestId("med-card").filter({ hasText: "Zyxomab" });
    // one card's information is open at a time
    await saved.getByTestId("med-learn").click();
    await expect(saved.getByTestId("med-origin")).toBeVisible({ timeout: 30_000 });
    for (const lang of ["en", "te", "hi"] as Lang[]) {
      await page.getByTestId(`lang-${lang}`).click();
      const text = (await saved.getByTestId("med-origin").textContent()) ?? "";
      const [before, after] = tr("med_down_saved", lang).split("{date}");
      expect(text.startsWith(before) && text.endsWith(after), `${lang}: ${text}`).toBe(true);
      expect(text.length, "a date is shown").toBeGreaterThan(before.length + after.length + 5);
    }
    await page.getByTestId("lang-en").click();
    await missing.getByTestId("med-learn").click();
    await expect(missing.getByTestId("med-not-found")).toBeVisible({ timeout: 30_000 });
    for (const lang of ["en", "te", "hi"] as Lang[]) {
      await page.getByTestId(`lang-${lang}`).click();
      await expect(missing.getByTestId("med-not-found")).toContainText(tr("med_down_missing", lang));
    }
    expect(errors).toEqual([]);
  });
});
