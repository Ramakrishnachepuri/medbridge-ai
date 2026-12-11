// The consent dialog (only in the build with a server) on small phones: title and both buttons on
// screen and not covered, Tab stays inside, Escape closes it and focus returns to the checkbox.
// Same checks as e2e-v2/dialogs.spec.ts for the confirm dialogs. Synthetic data only.
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

const HEALTH = "https://api.medbridge.test/api/v1/health";

async function inViewAndOnTop(page: Page, el: Locator, what: string) {
  const vp = page.viewportSize()!;
  const box = (await el.boundingBox())!;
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

for (const size of [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
]) {
  test(`consent dialog fits a ${size.width}x${size.height} screen, traps focus and closes with Escape`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
    await page.goto("./");
    await page.getByTestId("start-personal").click();
    await page.getByTestId("f-name").fill("Asha Rani");
    await page.getByTestId("f-dob").fill(dobFor("61"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-actions")).toBeVisible();
    await page.getByTestId("lang-hi").click();
    await page.goto("./#/ask");
    await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const box = page.getByTestId("use-data");
    await box.focus();
    await box.click();
    const dlg = page.getByTestId("consent-dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("Asha Rani");
    await inViewAndOnTop(page, dlg.getByTestId("modal-title"), "consent title");
    for (const b of ["consent-no", "consent-yes"]) await inViewAndOnTop(page, dlg.getByTestId(b), b);
    for (let i = 0; i < 5; i++) {
      expect(await dlg.evaluate((d) => d.contains(document.activeElement)), "focus inside the dialog").toBe(true);
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Escape");
    await expect(dlg).not.toBeVisible();
    await expect(box).not.toBeChecked();
    await expect.poll(() => box.evaluate((o) => o === document.activeElement), { message: "focus back on the checkbox" }).toBe(true);
    await box.click();
    await dlg.getByTestId("consent-yes").click();
    await expect(dlg).not.toBeVisible();
    await expect(box).toBeChecked();
  });
}
