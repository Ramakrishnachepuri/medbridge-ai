// The selected person must survive a fresh load right after a new person is saved. Saving selects the
// new person; the remembered selection used to be written one step late, so a refresh (or Safari
// loading the same address again) showed the person before the new one (CI 48354142814, iPhone).
import { expect, test } from "@playwright/test";
import { startPersonal, watchConsole, dobFor } from "./helpers";

test.describe("selected person after saving a new one", () => {
  test("a refresh right after adding each person keeps that person selected", async ({ page }) => {
    const errors = watchConsole(page);
    await startPersonal(page, "Kamala Devi", "64", "mother");
    await page.reload();
    await expect(page.getByTestId("active-person")).toContainText("Kamala Devi");
    for (const name of ["Ramesh Babu", "Divya Sri"]) {
      await page.goto("./#/family/new");
      await page.getByTestId("f-name").fill(name);
      await page.getByTestId("f-dob").fill(dobFor("40"));
      await page.getByTestId("save-profile").click();
      await expect(page.getByTestId("profile-list")).toBeVisible();
      await expect(page.getByTestId("active-person")).toContainText(name);
      await page.reload();
      await expect(page.getByTestId("profile-card")).not.toHaveCount(0);
      await expect(page.getByTestId("active-person")).toContainText(name);
      await expect(page.getByTestId("profile-card").filter({ hasText: name }).getByTestId("select-profile")).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

  test("loading the same address again right after adding a person keeps that person selected", async ({ page }) => {
    // Safari loads the page again when it is sent to the address it is already on.
    await startPersonal(page, "Kamala Devi", "64", "mother");
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill("Ramesh Babu");
    await page.getByTestId("f-dob").fill(dobFor("68"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
    await page.evaluate(() => location.reload());
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await expect(page.getByTestId("active-person")).toContainText("Ramesh Babu");
    await page.goto(page.url());
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await expect(page.getByTestId("active-person")).toContainText("Ramesh Babu");
  });

  test("switching on the family page right after a save, then refreshing, keeps the switched person", async ({ page }) => {
    await startPersonal(page, "Kamala Devi", "64", "mother");
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill("Ramesh Babu");
    await page.getByTestId("f-dob").fill(dobFor("68"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
    await page.getByTestId("profile-card").filter({ hasText: "Kamala Devi" }).getByTestId("select-profile").click();
    await expect(page.getByTestId("active-person")).toContainText("Kamala Devi");
    await page.reload();
    await expect(page.getByTestId("active-person")).toContainText("Kamala Devi");
    await page.goto("./#/family");
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await expect(page.getByTestId("profile-card").filter({ hasText: "Kamala Devi" }).getByTestId("select-profile")).toHaveCount(0);
  });
});
