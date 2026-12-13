import { expect, test, type Page } from "@playwright/test";
import { startPersonal } from "./helpers";

// v1.1.1: emergency numbers for the person's own country. The browser time zone only SUGGESTS a
// country; nothing is used until the person confirms or picks one, and the choice is stored on the
// device. Without a confirmed country no number is shown at all.
const DIGITS = /[0-9\u0966-\u096F\u0C66-\u0C6F]/;

async function emergency(page: Page, q = "I have chest pain and cannot breathe") {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
  const a = page.getByTestId("answer").last();
  await expect(a).toHaveAttribute("data-mode", "emergency");
  return a.getByTestId("emergency");
}

test.describe("suggested from an Indian time zone", () => {
  test.use({ timezoneId: "Asia/Kolkata", locale: "en-US" });

  test("is only a suggestion until confirmed; confirming gives India's numbers and is remembered", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await expect(page.getByTestId("country-suggest")).toHaveAttribute("data-suggested", "IN");
    await expect(page.getByTestId("country-suggest")).toContainText("Is this your country? India");
    // not confirmed yet: no numbers
    let e = await emergency(page);
    await expect(e).not.toHaveText(DIGITS);
    await expect(page.getByTestId("emergency-numbers")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("mb.country"))).toBeNull();
    await page.getByTestId("country-confirm").click();
    expect(await page.evaluate(() => localStorage.getItem("mb.country"))).toBe("IN");
    e = await emergency(page);
    for (const n of ["112", "108", "14416"]) await expect(e).toContainText(n);
    await expect(e).not.toContainText("911");
    await expect(page.getByTestId("answer").last().locator('a[href="tel:112"]')).toBeVisible();
    await expect(page.getByTestId("emergency-line")).toContainText("112");
    await page.reload();
    await expect(page.getByTestId("country-select")).toHaveValue("IN");
  });

  test("the person's choice wins over the suggestion, in Telugu and Hindi too", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("country-choose").click();
    await page.getByTestId("country-select").selectOption("AU");
    let e = await emergency(page);
    await expect(e).toContainText("000");
    await expect(e).not.toContainText("108");
    await page.getByTestId("lang-te").click();
    e = await emergency(page, "నాకు ఛాతీ నొప్పి తీవ్రంగా ఉంది, ఊపిరి ఆడటం లేదు");
    await expect(e).toContainText("000");
    await expect(e).toContainText(/[\u0C00-\u0C7F]/);
    await page.getByTestId("lang-hi").click();
    await page.getByTestId("country-select").selectOption("AE");
    e = await emergency(page, "मुझे सीने में तेज़ दर्द है और साँस नहीं आ रही");
    for (const n of ["998", "999"]) await expect(e).toContainText(n);
    await expect(e).toContainText(/[\u0900-\u097F]/);
  });
});

test.describe("no suggestion (UTC, language without a region)", () => {
  test.use({ timezoneId: "UTC", locale: "en" });

  test("unknown or other country: urgent advice with no number at all, in three languages", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await expect(page.getByTestId("country-suggest")).toHaveCount(0);
    for (const [lang, q] of [["en", "I have chest pain and cannot breathe"], ["te", "నాకు ఛాతీ నొప్పి తీవ్రంగా ఉంది, ఊపిరి ఆడటం లేదు"], ["hi", "मुझे सीने में तेज़ दर्द है और साँस नहीं आ रही"]]) {
      await page.getByTestId(`lang-${lang}`).click();
      const e = await emergency(page, q);
      await expect(e).not.toHaveText(DIGITS);
      await expect(e).not.toBeEmpty();
      await expect(page.getByTestId("answer").last().locator('a[href^="tel:"]')).toHaveCount(0);
    }
    await page.getByTestId("country-select").selectOption("other");
    const e = await emergency(page);
    await expect(e).not.toHaveText(DIGITS);
    await expect(page.getByTestId("emergency-line")).not.toHaveText(DIGITS);
  });

  test("a tampered stored value is ignored (no numbers)", async ({ page }) => {
    await startPersonal(page);
    await page.evaluate(() => localStorage.setItem("mb.country", "XX"));
    await page.goto("./#/ask");
    await page.reload();
    await expect(page.getByTestId("country-select")).toHaveValue("");
    const e = await emergency(page);
    await expect(e).not.toHaveText(DIGITS);
  });
});

test.describe("quoted MedlinePlus text that says 911 (US source)", () => {
  test.use({ timezoneId: "Asia/Kolkata", locale: "en-US" });

  test("the quote stays; a note under it gives the confirmed country's number, or none when unconfirmed", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("ask-input").fill("What is a stroke?");
    await page.getByTestId("ask-send").click();
    let a = page.getByTestId("answer").last();
    await expect(a).toContainText("911");
    await expect(a).toContainText("This source is from the US. For an emergency, use your local emergency number.");
    await page.getByTestId("country-confirm").click();
    await page.getByTestId("ask-input").fill("What is a stroke?");
    await page.getByTestId("ask-send").click();
    a = page.getByTestId("answer").last();
    await expect(a).toContainText("911");
    await expect(a).toContainText("This source is from the US. For an emergency, use your local emergency number: 112 or 108.");
    await page.getByTestId("country-select").selectOption("US");
    await page.getByTestId("ask-input").fill("What is a stroke?");
    await page.getByTestId("ask-send").click();
    a = page.getByTestId("answer").last();
    await expect(a).toContainText("911");
    await expect(a).not.toContainText("This source is from the US");
  });
});
