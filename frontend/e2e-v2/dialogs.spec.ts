// Dialogs and the emergency card on small phones (live finding of 2026-12-08: a confirm dialog could open
// partly below the fold, and the emergency call numbers could be below the fold). At 320x568 and
// 360x640, with the page scrolled to the bottom first, every dialog's title and buttons are inside the
// viewport and are the top element at their centre (nothing covers them), Tab stays inside the dialog,
// Escape closes it and focus goes back to the button that opened it. Synthetic data only.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addPerson, manualReport, mockMedicineApis, selectPerson, startPersonal } from "./helpers";

const SIZES = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
];

async function inViewAndOnTop(page: Page, el: Locator, what: string) {
  const vp = page.viewportSize()!;
  const box = (await el.boundingBox())!;
  expect(box, `${what} has a box`).not.toBeNull();
  expect(box.y, `${what} top`).toBeGreaterThanOrEqual(0);
  expect(box.x, `${what} left`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${what} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
  expect(box.x + box.width, `${what} right`).toBeLessThanOrEqual(vp.width + 0.5);
  const onTop = await el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 10));
    return !!hit && (hit === node || node.contains(hit));
  });
  expect(onTop, `${what} is not covered by anything`).toBe(true);
}

/** Opens a dialog with `open` (after scrolling to the bottom), checks it, closes it with Escape. */
async function checkDialog(page: Page, opener: Locator, dialogId: string, buttons: string[]) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  await opener.click();
  const dlg = page.getByTestId(dialogId);
  await expect(dlg).toBeVisible();
  await inViewAndOnTop(page, dlg.getByTestId("modal-title"), `${dialogId} title`);
  for (const b of buttons) await inViewAndOnTop(page, dlg.getByTestId(b), `${dialogId} ${b}`);
  // focus starts inside the dialog and Tab keeps it there
  for (let i = 0; i < 6; i++) {
    expect(await dlg.evaluate((d) => d.contains(document.activeElement)), "focus inside the dialog").toBe(true);
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Escape");
  await expect(dlg).not.toBeVisible();
  await expect.poll(() => opener.evaluate((o) => o === document.activeElement), { message: "focus back on the opener" }).toBe(true);
  // and the buttons really work: open again and cancel with a tap
  await opener.click();
  await expect(dlg).toBeVisible();
  await dlg.getByTestId(buttons[0]).click();
  await expect(dlg).not.toBeVisible();
}

for (const size of SIZES) {
  test.describe(`small screen ${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test("every confirm dialog fits on screen, is on top, traps focus and closes with Escape", async ({ page }) => {
      await mockMedicineApis(page);
      await startPersonal(page, "Lakshmi Devi", "62");
      await page.getByTestId("lang-te").click(); // the longest dialog texts
      await addPerson(page, "Ravi Kumar", "66");

      // Family: delete a person
      await page.goto("./#/family");
      await checkDialog(page, page.getByTestId("profile-card").filter({ hasText: "Ravi Kumar" }).getByTestId("delete-profile"), "confirm-dialog", ["confirm-cancel", "confirm-ok"]);

      // Report: delete it; and the duplicate-report question with its three buttons
      await manualReport(page, "2026-05-01", [{ name: "HbA1c", value: "6.8", unit: "%" }]);
      await checkDialog(page, page.getByTestId("delete-report"), "confirm-dialog", ["confirm-cancel", "confirm-ok"]);
      await manualReport(page, "2026-05-01", [{ name: "HbA1c", value: "6.8", unit: "%" }], { expectDuplicate: true });
      const dup = page.getByTestId("confirm-dialog");
      await expect(dup).toBeVisible();
      for (const b of ["confirm-cancel", "dup-open", "confirm-ok"]) await inViewAndOnTop(page, dup.getByTestId(b), `duplicate ${b}`);
      await inViewAndOnTop(page, dup.getByTestId("modal-title"), "duplicate title");
      await page.keyboard.press("Escape");
      await expect(dup).not.toBeVisible();
      await checkDialog(page, page.getByTestId("save-report"), "confirm-dialog", ["confirm-cancel", "dup-open", "confirm-ok"]);

      // Medicines: delete one
      await page.goto("./#/medicines");
      await page.getByTestId("med-add").click();
      await page.getByTestId("med-name").fill("Metformin");
      await page.getByTestId("med-save").click();
      await expect(page.getByTestId("med-card")).toHaveCount(1);
      await checkDialog(page, page.getByTestId("med-delete"), "confirm-dialog", ["confirm-cancel", "confirm-ok"]);

      // My data: delete everything
      await page.goto("./#/data");
      await checkDialog(page, page.getByTestId("clear-all"), "confirm-dialog", ["confirm-cancel", "confirm-ok"]);
      // nothing was deleted by any of the checks
      await page.goto("./#/family");
      await expect(page.getByTestId("profile-card")).toHaveCount(2);
    });

    test("the emergency call numbers are on screen without scrolling", async ({ page }) => {
      await startPersonal(page, "Lakshmi Devi", "62");
      await page.getByTestId("lang-te").click();
      await page.goto("./#/ask");
      await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
      if (await page.getByTestId("country-choose").isVisible()) await page.getByTestId("country-choose").click();
      await page.getByTestId("country-select").selectOption("IN");
      await page.getByTestId("ask-input").fill("I have chest pain and sweating");
      await page.getByTestId("ask-send").click();
      const nums = page.getByTestId("emergency-numbers");
      await expect(nums).toBeVisible();
      await expect(page.getByTestId("answer")).toHaveAttribute("data-mode", "emergency");
      for (const n of ["112", "108", "14416"]) await inViewAndOnTop(page, nums.getByRole("link", { name: n, exact: true }), `call ${n}`);
      await expect(nums.getByRole("link", { name: "108", exact: true })).toHaveAttribute("href", "tel:108");
    });
  });
}

test("switching person never carries one person's doctor-visit notes, medicine form or reports to another", async ({ page }) => {
  await mockMedicineApis(page);
  await startPersonal(page, "Lakshmi Devi", "62");
  await manualReport(page, "2026-05-01", [{ name: "HbA1c", value: "7.4", unit: "%", low: "4", high: "5.6" }]);
  await addPerson(page, "Ravi Kumar", "66");
  await selectPerson(page, "Lakshmi Devi");

  // doctor visit: symptoms typed for Lakshmi do not appear in Ravi's summary
  await page.goto("./#/doctor");
  await page.getByTestId("doc-symptoms").fill("tired after lunch");
  await expect(page.getByTestId("doc-summary")).toContainText("tired after lunch");
  await expect(page.getByTestId("doc-summary")).toContainText("7.4");
  await page.getByTestId("doc-person").selectOption({ label: "Ravi Kumar" });
  await expect(page.getByTestId("active-person")).toContainText("Ravi Kumar");
  await expect(page.getByTestId("doc-summary")).toContainText("Ravi Kumar");
  await expect(page.getByTestId("doc-summary")).not.toContainText("tired after lunch");
  await expect(page.getByTestId("doc-summary")).not.toContainText("7.4");
  await expect(page.getByTestId("doc-summary")).not.toContainText("Lakshmi");
  await expect(page.getByTestId("doc-symptoms")).toHaveValue("");

  // medicines: a half-typed medicine for Ravi is not saved to Lakshmi after a switch
  await page.goto("./#/medicines");
  await page.getByTestId("med-add").click();
  await page.getByTestId("med-name").fill("Atorvastatin");
  await selectPerson(page, "Lakshmi Devi");
  await page.goto("./#/medicines");
  await expect(page.getByTestId("med-name")).toHaveCount(0);
  await expect(page.getByTestId("med-none")).toBeVisible();
  await selectPerson(page, "Ravi Kumar");
  await page.goto("./#/medicines");
  await expect(page.getByTestId("med-none")).toBeVisible();

  // reports and trends: Ravi sees none of Lakshmi's values
  await page.goto("./#/reports");
  await expect(page.locator("main")).not.toContainText("7.4");
  await page.goto("./#/timeline");
  await expect(page.locator("main")).not.toContainText("7.4");
  await expect(page.getByTestId("active-person")).toContainText("Ravi Kumar");
});
