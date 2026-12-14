// M8 (LIMITATIONS-TRACKER 17): sign-in in Firefox as a real person has it, with form history ON (Firefox's
// default; every other Playwright Firefox project turns it off, see e2e-firefox.ts and m7/B7-RCA-M7.md).
// Runs only in the firefox-formfill project (playwright.saas.config.ts). Each test first signs in once on
// doctor.html so Firefox remembers the email, then signs in again on admin.html the way a person would:
// the remembered email is offered in Firefox's dropdown and the sign-in must still work.
// Only keyboard input touches the dropdown here: Playwright's mouse (Juggler) closes browser popups before
// each click, so a mouse click on a dropdown entry cannot be simulated; that step is in the owner's manual
// test guide. "Send me a code" is clicked only after the dropdown was closed (entry taken or Escape), never
// while it may still be opening, which is the one moment a synthetic click can be lost (B7).
import { expect, type Page, test } from "@playwright/test";
import { CODE, mockApi } from "./mockApi";

const EMAIL = "asha.patient@example.test";
const email = (page: Page) => page.getByTestId("signin-email");

/** First sign-in: typed like a person and sent with Enter, so Firefox stores the email in form history. */
async function firstSignIn(page: Page) {
  await page.goto("./doctor.html");
  await email(page).click();
  await page.keyboard.type(EMAIL, { delay: 10 });
  await page.keyboard.press("Enter");
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
  await page.goto("./admin.html");
  await expect(email(page)).toHaveValue("");
}

/** Type a prefix at a person's typing speed, then pick Firefox's first suggestion with the keyboard. */
async function chooseFromDropdown(page: Page, prefix = "asha") {
  await email(page).click();
  // 120 ms per key is a fast typist (a person rarely types 4 keys in under half a second). Firefox opens
  // its dropdown after the first matching key; if ArrowDown came before the dropdown was open it would only
  // open it, so the value check below would fail loudly (no retry, no extra wait).
  await page.keyboard.type(prefix, { delay: 120 });
  await page.keyboard.press("ArrowDown"); // highlight the remembered email
  await page.keyboard.press("Enter"); // take it: only Firefox's form history can turn "asha" into the address
  await expect(email(page)).toHaveValue(EMAIL);
}

async function finish(page: Page, api: { calls: string[] }) {
  await expect(page.getByTestId("signin-code")).toBeVisible();
  expect(api.calls.filter((c) => c.includes("/auth/otp/start"))).toHaveLength(2); // one per sign-in, none lost or doubled
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
}

test("this project really runs Firefox with form history on", async ({ browserName }) => {
  expect(browserName).toBe("firefox");
  const prefs = (test.info().project.use.launchOptions?.firefoxUserPrefs ?? {}) as Record<string, unknown>;
  expect(prefs["browser.formfill.enable"]).toBe(true);
});

test("second sign-in: type the remembered email in full and press Enter", async ({ page }) => {
  const api = await mockApi(page);
  await firstSignIn(page);
  await email(page).click();
  await page.keyboard.type(EMAIL, { delay: 20 });
  await page.keyboard.press("Enter"); // nothing highlighted in the dropdown, so Enter sends the form
  await finish(page, api);
});

test("second sign-in: choose the remembered email from the dropdown, then click Send me a code", async ({ page }) => {
  const api = await mockApi(page);
  await firstSignIn(page);
  await chooseFromDropdown(page); // taking the entry closes the dropdown and sends nothing yet
  await expect(page.getByTestId("signin-code")).toHaveCount(0);
  await page.getByTestId("signin-send").click();
  await finish(page, api);
});

test("second sign-in: choose the remembered email from the dropdown, then press Enter to send", async ({ page }) => {
  const api = await mockApi(page);
  await firstSignIn(page);
  await chooseFromDropdown(page);
  await page.keyboard.press("Enter"); // send
  await finish(page, api);
});

test("second sign-in: dismiss the dropdown with Escape, keep typing, then click Send me a code", async ({ page }) => {
  const api = await mockApi(page);
  await firstSignIn(page);
  await email(page).click();
  await page.keyboard.type("asha", { delay: 120 });
  await page.keyboard.press("ArrowDown"); // the dropdown offers the remembered email ...
  await page.keyboard.press("Escape"); // ... and the person says no: closed, what they typed stays
  await expect(email(page)).toHaveValue("asha");
  await expect(page.getByTestId("signin-code")).toHaveCount(0);
  await page.keyboard.type(".patient@example.test", { delay: 20 });
  await page.keyboard.press("Escape"); // close the dropdown again before reaching for the mouse
  await expect(email(page)).toHaveValue(EMAIL);
  await page.getByTestId("signin-send").click();
  await finish(page, api);
});
