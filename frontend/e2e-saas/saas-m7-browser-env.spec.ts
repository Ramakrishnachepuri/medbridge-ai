// M7 test-environment guard for B7 (m7/B7-RCA-M7.md). In Firefox, an email typed at an earlier
// sign-in is kept in the profile-wide form history and offered back in a browser-chrome autocomplete
// popup as soon as the next sign-in's email is filled; that popup can take the next click on "Send me
// a code" as its close click, so the page never gets the click. Every Playwright config turns Firefox
// form history off (e2e-firefox.ts); this keeps it that way.
import { expect, test } from "@playwright/test";
import { firefoxPrefs } from "../e2e-firefox";

test("Firefox runs with browser form history off, so no autocomplete popup can take a click (B7 cause)", async ({ browserName }) => {
  expect(firefoxPrefs["browser.formfill.enable"]).toBe(false);
  if (browserName === "firefox") {
    const prefs = (test.info().project.use.launchOptions?.firefoxUserPrefs ?? {}) as Record<string, unknown>;
    expect(prefs["browser.formfill.enable"]).toBe(false);
  }
});
