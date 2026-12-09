import { expect, test, type Page } from "@playwright/test";
import { noHorizontalScroll, watchConsole } from "./helpers";

// Age worked out from the date of birth on the profile form. The browser clock is fixed to a known
// local date so "birthday today / tomorrow" is exact: 9 December 2026, midday.
const DAY = new Date(2026, 11, 9, 12, 0, 0);

async function openFirstProfile(page: Page) {
  await page.clock.setFixedTime(DAY);
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await expect(page.getByTestId("profile-form")).toBeVisible();
}

const card = (page: Page, name: string) => page.getByTestId("profile-card").filter({ hasText: name });

test.describe("profile age from date of birth", () => {
  test("date of birth only: the age is worked out, shown read-only and announced", async ({ page }) => {
    const errors = watchConsole(page);
    await openFirstProfile(page);
    await page.getByTestId("f-name").fill("Ravi Kumar");
    const live = page.getByTestId("age-computed");
    await expect(live).toHaveAttribute("aria-live", "polite");
    await expect(live).toHaveText("");
    // birthday tomorrow: not counted yet
    await page.getByTestId("f-dob").fill("1960-12-10");
    await expect(page.getByTestId("f-age")).toHaveValue("65");
    await expect(live).toHaveText("Age from the date of birth: 65 years");
    // birthday today: counted
    await page.getByTestId("f-dob").fill("1960-12-09");
    await expect(page.getByTestId("f-age")).toHaveValue("66");
    await expect(page.getByTestId("f-age")).toHaveAttribute("readonly", "");
    await expect(page.getByTestId("f-age")).not.toBeEditable();
    await expect(page.getByText("Worked out from the date of birth.", { exact: false })).toBeVisible();
    await expect(live).toHaveText("Age from the date of birth: 66 years");
    await page.getByTestId("f-relationship").selectOption("self");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Ravi");
    await page.goto("./#/family");
    await expect(card(page, "Ravi Kumar")).toContainText("66 years");
    expect(errors).toEqual([]);
  });

  test("age only: the age can be typed when the date of birth is not known", async ({ page }) => {
    await openFirstProfile(page);
    await page.getByTestId("f-name").fill("Saroja");
    await expect(page.getByTestId("f-age")).toBeEditable();
    await page.getByTestId("f-age").fill("45");
    await expect(page.getByTestId("age-computed")).toHaveText("");
    await page.getByTestId("f-relationship").selectOption("mother");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Saroja");
    await page.goto("./#/family");
    await expect(card(page, "Saroja")).toContainText("45 years");
  });

  test("age and date of birth disagree: the date of birth wins; clearing it makes the age typeable again", async ({ page }) => {
    await openFirstProfile(page);
    await page.getByTestId("f-name").fill("Prasad Rao");
    await page.getByTestId("f-age").fill("30");
    await page.getByTestId("f-dob").fill("1958-03-14");
    await expect(page.getByTestId("f-age")).toHaveValue("68");
    await expect(page.getByTestId("f-age")).not.toBeEditable();
    // clearing the date keeps the age that was on screen, now typeable
    await page.getByTestId("f-dob").fill("");
    await expect(page.getByTestId("f-age")).toHaveValue("68");
    await expect(page.getByTestId("f-age")).toBeEditable();
    await expect(page.getByTestId("age-computed")).toHaveText("");
    await page.getByTestId("f-dob").fill("1958-03-14");
    await page.getByTestId("f-relationship").selectOption("father");
    await page.getByTestId("save-profile").click();
    await page.goto("./#/family");
    await expect(card(page, "Prasad Rao")).toContainText("68 years");
  });

  test("editing later: the age comes from the stored date of birth, not the age saved back then", async ({ page }) => {
    await openFirstProfile(page);
    await page.getByTestId("f-name").fill("Lakshmi Devi");
    await page.getByTestId("f-dob").fill("1960-12-10");
    await page.getByTestId("f-relationship").selectOption("mother");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Lakshmi");
    await page.goto("./#/family");
    await expect(card(page, "Lakshmi Devi")).toContainText("65 years");
    // the next day is her birthday: the stored age (65) is now out of date
    await page.clock.setFixedTime(new Date(2026, 11, 10, 12, 0, 0));
    await page.reload();
    await expect(card(page, "Lakshmi Devi")).toContainText("66 years");
    await card(page, "Lakshmi Devi").getByTestId("edit-profile").click();
    await expect(page.getByTestId("f-dob")).toHaveValue("1960-12-10");
    await expect(page.getByTestId("f-age")).toHaveValue("66");
    await expect(page.getByTestId("age-computed")).toHaveText("Age from the date of birth: 66 years");
    await page.getByTestId("f-conditions").fill("thyroid");
    await page.getByTestId("save-profile").click();
    await expect(card(page, "Lakshmi Devi")).toContainText("66 years");
    // the date of birth itself is kept after the edit
    await card(page, "Lakshmi Devi").getByTestId("edit-profile").click();
    await expect(page.getByTestId("f-dob")).toHaveValue("1960-12-10");
  });

  test("a future or too-old date of birth is an error and nothing is saved", async ({ page }) => {
    await openFirstProfile(page);
    await page.getByTestId("f-name").fill("Anand");
    await page.getByTestId("f-dob").fill("2026-12-10");
    await expect(page.getByTestId("age-computed")).toHaveText("");
    await expect(page.getByTestId("f-age")).toBeEditable();
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Date of birth cannot be in the future.")).toBeVisible();
    await expect(page.getByTestId("f-dob")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("f-dob")).toBeFocused();
    await page.getByTestId("f-dob").fill("1905-12-09");
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("This date of birth makes the age over 120.")).toBeVisible();
    await expect(page.getByTestId("profile-form")).toBeVisible();
    // born today is allowed (age 0)
    await page.getByTestId("f-dob").fill("2026-12-09");
    await expect(page.getByTestId("f-age")).toHaveValue("0");
    await page.getByTestId("f-relationship").selectOption("son");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Anand");
  });

  for (const width of [360, 390]) {
    test(`fits a ${width}px phone with the worked-out age shown`, async ({ page }) => {
      await page.setViewportSize({ width, height: 780 });
      await openFirstProfile(page);
      await page.getByTestId("f-dob").fill("1958-03-14");
      await expect(page.getByTestId("age-computed")).toBeVisible();
      await noHorizontalScroll(page);
      const box = await page.getByTestId("age-computed").boundingBox();
      expect(box && box.x + box.width).toBeLessThanOrEqual(width);
    });
  }

  test("Telugu and Hindi: the worked-out age line is translated", async ({ page }) => {
    await openFirstProfile(page);
    await page.getByTestId("f-dob").fill("1958-03-14");
    await page.getByTestId("lang-te").click();
    await expect(page.getByTestId("age-computed")).toHaveText("పుట్టిన తేదీ నుంచి వయస్సు: 68 సంవత్సరాలు");
    await page.getByTestId("lang-hi").click();
    await expect(page.getByTestId("age-computed")).toHaveText("जन्म की तारीख से उम्र: 68 साल");
    await expect(page.getByTestId("f-dob")).toHaveValue("1958-03-14");
  });
});
