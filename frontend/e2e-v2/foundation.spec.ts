import { expect, test } from "@playwright/test";
import { addPerson, noHorizontalScroll, selectPerson, startPersonal, watchConsole, dobFor, pickLang } from "./helpers";

test.describe("onboarding, profiles, routing, language", () => {
  test("first visit shows the two entry points and the privacy page", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./");
    await expect(page).toHaveURL(/#\/welcome$/);
    await expect(page.getByTestId("start-personal")).toBeVisible();
    await expect(page.getByTestId("start-demo")).toBeVisible();
    await page.getByRole("link", { name: /data is kept private/i }).click();
    await expect(page.getByTestId("privacy-page")).toContainText("only in this browser");
    await expect(page.getByTestId("privacy-page")).toContainText("never leave this device");
    expect(errors).toEqual([]);
  });

  test("profile validation: required name and date of birth, age bounds, future date of birth", async ({ page }) => {
    await page.goto("./");
    await page.getByTestId("start-personal").click();
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Please type a name.")).toBeVisible();
    await expect(page.getByText("Please enter the date of birth.")).toBeVisible();
    await page.getByTestId("f-name").fill("Ravi");
    // the age cannot be typed: it is worked out from the date of birth
    await expect(page.getByTestId("f-age")).not.toBeEditable();
    await page.getByTestId("f-dob").fill(dobFor(121));
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("This date of birth makes the age over 120.")).toBeVisible();
    await page.getByTestId("f-dob").fill("2099-01-01");
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Date of birth cannot be in the future.")).toBeVisible();
    await page.getByTestId("f-dob").fill(dobFor(120));
    await expect(page.getByTestId("f-age")).toHaveValue("120");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Ravi");
  });

  test("age 0 and date of birth are accepted", async ({ page }) => {
    await startPersonal(page, "Baby Anu", "0", "daughter");
    await addPerson(page, "Prasad Rao", "", "father").catch(() => {});
    await expect(page.getByText("Please enter the date of birth.")).toBeVisible();
    await page.getByTestId("f-dob").fill("1958-03-14");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-card").filter({ hasText: "Prasad Rao" })).toContainText("Father");
  });

  test("add, edit, switch and delete family members", async ({ page }) => {
    await startPersonal(page, "Lakshmi Devi", "62", "mother");
    await addPerson(page, "Suresh Kumar", "35", "self");
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await selectPerson(page, "Lakshmi Devi");
    await page.goto("./");
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Lakshmi");
    await selectPerson(page, "Suresh Kumar");
    await page.goto("./");
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Suresh");
    // edit
    await page.goto("./#/family");
    await page.getByTestId("profile-card").filter({ hasText: "Lakshmi" }).getByTestId("edit-profile").click();
    await expect(page.getByTestId("f-name")).toHaveValue("Lakshmi Devi");
    await page.getByTestId("f-dob").fill(dobFor("63"));
    await page.getByTestId("f-conditions").fill("thyroid");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-card").filter({ hasText: "Lakshmi" })).toContainText("63 years");
    // delete with confirmation, cancel first
    await page.getByTestId("profile-card").filter({ hasText: "Lakshmi" }).getByTestId("delete-profile").click();
    await page.getByTestId("confirm-cancel").click();
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await page.getByTestId("profile-card").filter({ hasText: "Lakshmi" }).getByTestId("delete-profile").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("profile-card")).toHaveCount(1);
    await expect(page.getByText("Lakshmi Devi was deleted.")).toBeVisible();
    // persists after reload
    await page.reload();
    await expect(page.getByTestId("profile-card")).toHaveCount(1);
  });

  test("language choice persists, refresh keeps the page, Back works", async ({ page }) => {
    await startPersonal(page);
    await pickLang(page, "te");
    await expect(page.getByTestId("service-labs")).toContainText("ల్యాబ్ ఇంటెలిజెన్స్");
    await page.getByTestId("service-journey").click();
    await page.getByTestId("journey-timeline").click();
    await expect(page).toHaveURL(/#\/timeline$/);
    await page.reload();
    await expect(page).toHaveURL(/#\/timeline$/);
    await expect(page.locator("h1")).toHaveText("కాలంతో ఆరోగ్యం");
    expect(await page.evaluate(() => document.documentElement.lang)).toBe("te");
    await page.goBack();
    await expect(page.getByTestId("care-journey-page")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("service-grid")).toBeVisible();
    await pickLang(page, "hi");
    await expect(page.getByTestId("service-journey")).toContainText("मेरी केयर जर्नी");
  });

  test("unknown route shows a clear message", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/nope/123");
    await expect(page.getByText("This page does not exist.")).toBeVisible();
  });

  test("demo mode is separate from personal data", async ({ page }) => {
    await startPersonal(page, "Asha Reddy", "40", "self");
    await page.goto("./#/welcome");
    await page.getByTestId("start-demo").click();
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await page.goto("./#/family");
    await expect(page.getByTestId("profile-card")).toHaveCount(3);
    await expect(page.getByTestId("profile-list")).not.toContainText("Asha Reddy");
    await page.getByTestId("exit-demo").click();
    await page.getByTestId("start-personal").click();
    await page.goto("./#/family");
    await expect(page.getByTestId("profile-card")).toHaveCount(1);
    await expect(page.getByTestId("profile-list")).toContainText("Asha Reddy");
  });

  test("every page renders in all three languages without sideways scrolling", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./");
    await page.getByTestId("start-demo").click();
    await expect(page.getByTestId("active-person")).toBeVisible(); // as in notice.spec.ts: the menu is complete once the person is loaded
    for (const lang of ["en", "te", "hi"]) {
      await pickLang(page, lang);
      for (const r of ["", "family", "family/new", "reports", "reports/new", "reports/new?method=manual", "reports/demo-sita-2026-11-22", "timeline", "doctor", "privacy", "data", "medicines", "ask"]) {
        await page.goto(`./#/${r}`);
        await page.waitForTimeout(r === "timeline" ? 400 : 150);
        await noHorizontalScroll(page);
      }
    }
    expect(errors).toEqual([]);
  });
});
