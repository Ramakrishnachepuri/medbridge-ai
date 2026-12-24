// M14 public demo (owner 2026-12-23): the production landing page (dist-demo built with
// VITE_PUBLIC_DEMO_URL=http://127.0.0.1:4191/) shows a prominent "Try the demo" button that says it is a demo,
// in English, Telugu and Hindi, on desktop and phone, and it opens the public demo's chooser on its own origin.
import { expect, test } from "@playwright/test";
import { LANDING_PORT, PUBLIC_DEMO_PORT } from "../playwright.public-demo.config";

const LANDING = `http://127.0.0.1:${LANDING_PORT}/`;
const DEMO = `http://127.0.0.1:${PUBLIC_DEMO_PORT}/`;

test("landing: Try the demo in the hero (and header or phone menu), EN/TE/HI, opens the demo chooser", async ({ page, isMobile }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(LANDING);
  const cta = page.getByTestId("landing-demo-cta");
  await expect(cta).toBeVisible();
  await expect(cta).toHaveText("Try the demo");
  await expect(cta).toHaveAttribute("href", DEMO);
  await expect(page.getByTestId("landing-demo")).toContainText("A demo with made-up sample data");
  // in the first screen, above the fold, on every screen size
  const box = (await cta.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height);
  if (isMobile) {
    await page.getByTestId("landing-menu").locator("summary").click();
    await expect(page.getByTestId("landing-menu-demo")).toBeVisible();
    await expect(page.getByTestId("landing-menu-demo")).toHaveAttribute("href", DEMO);
    await page.getByTestId("landing-menu").locator("summary").click();
  } else {
    await expect(page.getByTestId("landing-demo-nav")).toBeVisible();
    await expect(page.getByTestId("landing-demo-nav")).toHaveAttribute("href", DEMO);
  }
  await page.getByTestId("landing-lang").selectOption("te");
  await expect(cta).toHaveText("డెమో ప్రయత్నించండి");
  await page.getByTestId("landing-lang").selectOption("hi");
  await expect(cta).toHaveText("डेमो आज़माएँ");
  await page.getByTestId("landing-lang").selectOption("en");
  await cta.click();
  await expect(page).toHaveURL(DEMO);
  await expect(page).toHaveTitle("MedBridge Demo");
  await expect(page.getByTestId("public-demo-chooser")).toBeVisible();
  expect(errors).toEqual([]);
});
