// M9 QA-M9-04: on an iPad-size touch screen in Chromium (and an Android tablet), the consultation's
// "Next" button could not be pressed. Root cause: the "Add a problem / Record a vital / Attach a shared
// report" panel split into three columns by SCREEN width (md, 768 px and up) although its own column is
// much narrower beside the side menu, so the vital and report forms were wider than their columns and
// spilled past the right edge. A mobile browser then widens the page to fit (zooming it out), and the
// spilled forms sat on top of the step buttons. The panel now picks its columns by its OWN width.
// This spec walks all five steps on every project and checks, at each step, that nothing is wider than
// the screen and that "Next" (and "Back") take a normal tap: no force, no scrolling tricks.
import { expect, type Page, test } from "@playwright/test";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function noSideways(page: Page, where: string) {
  const width = page.viewportSize()!.width;
  const r = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect(r.doc, `${where}: page is wider than the screen`).toBeLessThanOrEqual(width);
  expect(r.body, `${where}: page is wider than the screen`).toBeLessThanOrEqual(width);
  // every part of the consultation stays inside the screen
  const outside = await page.evaluate((w) => [...document.querySelectorAll('[data-testid="consult-flow"] *')].filter((e) => e.getBoundingClientRect().right > w + 0.5).map((e) => e.getAttribute("data-testid") ?? e.tagName).slice(0, 5), width);
  expect(outside, `${where}: parts past the right edge`).toEqual([]);
}

test("consultation steps fit the screen and Next takes a normal tap at every step", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/doctor");
  await expect(page.getByTestId("demo-workspace")).toBeVisible();
  await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("dash-patient").first().getByRole("button", { name: "Open chart" }).click();
  await page.getByTestId("start-consult").click();
  await expect(page.getByTestId("consult-step-label")).toHaveText(/Step 1 of 5/);
  for (const n of [1, 2, 3, 4]) {
    await noSideways(page, `step ${n}`);
    if (n === 3) {
      await expect(page.getByTestId("entries-panel")).toBeVisible();
      await page.getByTestId("note-manual").click();
      await expect(page.getByTestId("note-save")).toBeVisible();
      await noSideways(page, "step 3 with a note open");
    }
    await page.getByTestId("consult-next").click();
    await expect(page.getByTestId("consult-step-label")).toHaveText(new RegExp(`Step ${n + 1} of 5`));
  }
  await noSideways(page, "step 5");
  await page.getByTestId("consult-back").click();
  await expect(page.getByTestId("consult-step-label")).toHaveText(/Step 4 of 5/);
  expect(errors).toEqual([]);
});
