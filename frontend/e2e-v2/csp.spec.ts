import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { mockMedicineApis, SAMPLES, startPersonal, watchConsole } from "./helpers";

// The built site carries a Content Security Policy in a <meta> tag (src/build/csp.ts). These tests run
// the parts that need the most from it (pdf.js and its worker, tesseract's blob: worker and WebAssembly
// core, self-hosted fonts, medicine lookups, the offline assistant) and fail on any CSP violation.

async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.effectiveDirective} blocked ${e.blockedURI} (${e.sourceFile}:${e.lineNumber})`));
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

test("the page carries the expected Content Security Policy", async ({ page }) => {
  const errors = watchConsole(page);
  const violations = await watchCsp(page);
  await page.goto("./");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(csp).not.toContain("'unsafe-inline'");
  expect(csp).not.toContain("'unsafe-eval'");
  expect(csp).toContain("https://rxnav.nlm.nih.gov https://api.fda.gov https://connect.medlineplus.gov");
  // self-hosted fonts for all three languages load under the policy
  await page.getByTestId("lang-te").click();
  await page.getByTestId("lang-hi").click();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].filter((f) => f.status === "error").length)).toBe(0);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

for (const [name, method, file, ocr] of [
  ["PDF text layer (pdf.js worker)", "pdf", "venkat-2026-06-12.pdf", false],
  ["scanned PDF (pdf.js render + tesseract OCR)", "pdf", "venkat-2026-11-18-scanned.pdf", true],
  ["photo (tesseract blob: worker + WebAssembly core)", "image", "venkat-2026-11-18.png", true],
] as const) {
  test(`report ${name} works under the policy`, async ({ page }) => {
    test.setTimeout(150_000);
    const errors = watchConsole(page);
    const violations = await watchCsp(page);
    await startPersonal(page, "Venkat Rao", "66", "father");
    await page.goto(`./#/reports/new?method=${method}`);
    await page.getByTestId("file-input").setInputFiles(path.join(SAMPLES, file));
    await expect(page.getByTestId("review")).toBeVisible({ timeout: 120_000 });
    if (ocr) await expect(page.getByTestId("ocr-note")).toBeVisible();
    expect(await page.getByTestId("review-row").count()).toBeGreaterThanOrEqual(5);
    expect(await violations()).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("medicine lookup and the offline assistant work under the policy", async ({ page }) => {
  const errors = watchConsole(page);
  const violations = await watchCsp(page);
  await mockMedicineApis(page);
  await startPersonal(page);
  await page.goto("./#/medicines");
  await page.getByTestId("med-add").click();
  await page.getByTestId("med-name").fill("Metformin");
  await page.getByTestId("med-strength").fill("500 mg");
  await page.getByTestId("med-save").click();
  const card = page.getByTestId("med-card");
  await expect(card).toHaveCount(1);
  // the lookup calls RxNav/openFDA/MedlinePlus Connect (allowed by connect-src; aborted here) and
  // then reads the saved copy from this site
  await card.getByTestId("med-learn").click();
  await expect(card.getByTestId("med-origin")).toContainText("saved copy", { timeout: 30_000 });
  await page.goto("./#/ask");
  await page.getByTestId("suggestion").first().click();
  await expect(page.getByTestId("answer").last().getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});
