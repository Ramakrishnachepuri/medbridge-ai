import { expect, test } from "@playwright/test";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";
import { watchConsole, pickLang } from "./helpers";

// fix-latency-style, local mode (no server configured): one notice under the chat box, no server
// status lines, and the Privacy page has no AI-provider section because nothing is sent anywhere.
test("local mode: one short notice in English, Telugu and Hindi, and no server lines", async ({ page }) => {
  const errors = watchConsole(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/ask");
  // M9 final (run 49628570740, Firefox): the menu gains its "Showing for" line when the demo person loads,
  // which moved the language buttons down under a click already aimed at them. Open the menu once the
  // person is loaded (the header chip shows the same person).
  await expect(page.getByTestId("active-person")).toBeVisible();
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await pickLang(page, lang);
    const form = page.getByTestId("ask-form");
    await expect(form.getByRole("note")).toHaveCount(1);
    const note = form.getByTestId("ask-note");
    await expect(note).toContainText(tr("ask_notice_edu", lang));
    await expect(note).toContainText(tr("ask_local_note", lang));
    await expect(note).toContainText(tr("ask_adult", lang, { age: 18 }));
    await expect(form.getByTestId("server-status")).toHaveCount(0);
  }
  await page.goto("./#/privacy");
  await expect(page.getByTestId("privacy-page")).toBeVisible();
  await expect(page.getByTestId("privacy-ai")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("local answers keep rendering as plain paragraphs", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/ask");
  await page.getByTestId("suggestion").first().click();
  const g = page.getByTestId("answer").last().getByTestId("answer-general");
  await expect(g).toBeVisible();
  await expect(g).not.toContainText("###");
  expect((await g.innerText()).trim().length).toBeGreaterThan(20);
});
