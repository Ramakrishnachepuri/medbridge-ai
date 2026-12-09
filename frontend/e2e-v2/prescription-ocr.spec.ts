import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";
import { mockMedicineApis, startPersonal, watchConsole } from "./helpers";

// Prescription photo OCR on the Medicines page (fix of 2026-12-09). Fixtures in fixtures/rx are
// synthetic printed prescriptions made for these tests (no real patient). Everything is read in the
// browser: the tests also check that no request leaves this site and that there is no CSP violation.

const RX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/rx");
const fx = (f: string) => path.join(RX, f);
const OCR_WAIT = 120_000;

async function open(page: Page) {
  const errors = watchConsole(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.effectiveDirective} blocked ${e.blockedURI}`));
  });
  const offsite: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  page.on("request", (r) => {
    if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) offsite.push(`${r.method()} ${r.url()}`);
  });
  await mockMedicineApis(page);
  await startPersonal(page, "Test Patient", "58", "mother");
  await page.goto("./#/medicines");
  await expect(page.getByTestId("medicines-page")).toBeVisible();
  return {
    errors,
    offsite,
    csp: () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp),
  };
}

/** Picks a file and waits for that reading (not an earlier one) to finish. */
async function upload(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const status = page.getByTestId("rx-status");
  const run = Number(await status.getAttribute("data-run"));
  await page.getByTestId("rx-file").setInputFiles(typeof file === "string" ? fx(file) : file);
  await expect(status).toHaveAttribute("data-run", String(run + 1));
  await expect(status).toHaveAttribute("data-state", "done", { timeout: OCR_WAIT });
  await expect(page.getByTestId("rx-review").or(page.getByTestId("rx-error"))).toBeVisible();
}

const names = (page: Page) => page.getByTestId("rx-name").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
const strengths = (page: Page) => page.getByTestId("rx-strength").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
const ms = async (page: Page) => Number(await page.getByTestId("rx-review").getAttribute("data-ms"));

test.describe("prescription photo OCR", () => {
  test.describe.configure({ timeout: 180_000 });

  test("clear printed prescription: all three medicines, confirmed, edited and saved; nothing leaves the device", async ({ page }) => {
    const w = await open(page);
    await upload(page, "clear.png");
    await expect(page.getByTestId("rx-review")).toBeVisible();
    expect(await names(page)).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
    expect(await strengths(page)).toEqual(["500 mg", "10mg", "40 mg"]);
    await expect(page.getByTestId("rx-instructions").first()).toHaveValue("1-0-1, after food");
    await expect(page.getByTestId("rx-flag")).toHaveCount(0);
    await expect(page.getByTestId("rx-check-note")).toHaveCount(0);
    expect(Number(await page.getByTestId("rx-review").getAttribute("data-confidence"))).toBeGreaterThanOrEqual(85);
    await expect(page.getByTestId("rx-on-device")).toContainText("The photo was not uploaded");
    // nothing is saved before the person confirms
    await expect(page.getByTestId("med-none")).toBeVisible();
    // correct, remove, add
    await page.getByTestId("rx-strength").nth(1).fill("20 mg");
    await page.getByTestId("rx-remove").nth(2).click();
    await expect(page.getByTestId("rx-candidate")).toHaveCount(2);
    await page.getByTestId("rx-add-row").click();
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("rx-row-error")).toBeVisible(); // a new line needs a name, or untick it
    await page.getByTestId("rx-name").nth(2).fill("Aspirin");
    await page.getByTestId("rx-strength").nth(2).fill("75 mg");
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("med-card")).toHaveCount(3);
    await expect(page.getByTestId("med-card").filter({ hasText: "Atorvastatin" })).toContainText("20 mg");
    await expect(page.getByTestId("med-card").filter({ hasText: "Metformin" })).toContainText("1-0-1, after food");
    await expect(page.getByTestId("med-card").filter({ hasText: "Pantoprazole" })).toHaveCount(0);
    await expect(page.getByTestId("med-card").filter({ hasText: "Aspirin" })).toContainText("75 mg");
    expect(await w.csp()).toEqual([]);
    expect(w.offsite).toEqual([]);
    expect(w.errors).toEqual([]);
  });

  test("cancel saves nothing; unticking everything asks for a choice", async ({ page }) => {
    const w = await open(page);
    await upload(page, "clear.png");
    for (const box of await page.getByTestId("rx-on").all()) await box.uncheck();
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("rx-form-error")).toContainText("Tick at least one medicine");
    await page.getByTestId("rx-cancel").click();
    await expect(page.getByTestId("rx-review")).toHaveCount(0);
    await expect(page.getByTestId("med-none")).toBeVisible();
    expect(w.errors).toEqual([]);
  });

  for (const [file, rotation] of [["rot90.png", "90"], ["rot180.png", "180"]] as const) {
    test(`a photo turned ${rotation} degrees is turned back and read`, async ({ page }) => {
      const w = await open(page);
      await upload(page, file);
      expect(await names(page)).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
      await expect(page.getByTestId("rx-review")).toHaveAttribute("data-rotation", rotation);
      await expect(page.getByTestId("rx-rotated")).toBeVisible();
      console.log(`[rx-timing] ${test.info().project.name} ${file} ${await ms(page)} ms`);
      expect(w.errors).toEqual([]);
    });
  }

  test("JPEG, WEBP, a camera photo with EXIF rotation, a low contrast and a slightly blurred photo are read", async ({ page }) => {
    const w = await open(page);
    for (const f of ["clear.jpg", "clear.webp", "exif6.jpg", "lowcontrast.png", "blurred.png"]) {
      await upload(page, f);
      expect(await names(page), f).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
      expect(await strengths(page), f).toEqual(["500 mg", "10mg", "40 mg"]);
      console.log(`[rx-timing] ${test.info().project.name} ${f} ${await ms(page)} ms conf ${await page.getByTestId("rx-review").getAttribute("data-confidence")}`);
      await page.getByTestId("rx-cancel").click();
    }
    expect(w.errors).toEqual([]);
  });

  test("a 3000 pixel phone-size photo is scaled down and read", async ({ page, browser }) => {
    const maker = await browser.newPage({ viewport: { width: 3100, height: 2200 } });
    await maker.setContent(`<body style="margin:0"><div id=c style="font: 95px Arial; padding: 90px; background: #fff; width: 2900px">
      <p>Synthetic test prescription</p><p>1. Tab. Metformin 500 mg 1-0-1 after food</p><p>2. Atorvastatin 10mg OD at night</p><p>3. Pantoprazole 40 mg before breakfast</p></div></body>`);
    const jpg = await maker.locator("#c").screenshot({ type: "jpeg", quality: 90 });
    await maker.close();
    const w = await open(page);
    await upload(page, { name: "phone.jpg", mimeType: "image/jpeg", buffer: jpg });
    await expect(page.getByTestId("rx-review")).toBeVisible();
    expect(await names(page)).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
    console.log(`[rx-timing] ${test.info().project.name} 3000px.jpg ${await ms(page)} ms`);
    expect(w.errors).toEqual([]);
  });

  test("misread and unknown names are marked, left unticked and never changed without the person", async ({ page }) => {
    const w = await open(page);
    await upload(page, "uncertain.png");
    expect(await names(page)).toEqual(["Metformin", "Atorvastatn", "Zyxomab"]);
    const rows = page.getByTestId("rx-candidate");
    await expect(rows.nth(0)).toHaveAttribute("data-uncertain", "false");
    await expect(rows.nth(1)).toHaveAttribute("data-flags", "similar");
    await expect(rows.nth(2)).toHaveAttribute("data-flags", "not_listed");
    await expect(page.getByTestId("rx-check-note")).toBeVisible();
    await expect(rows.nth(0).getByTestId("rx-on")).toBeChecked();
    await expect(rows.nth(1).getByTestId("rx-on")).not.toBeChecked();
    await expect(rows.nth(2).getByTestId("rx-on")).not.toBeChecked();
    await expect(rows.nth(1)).toContainText('read as "Atorvastatn"');
    await expect(rows.nth(2)).toContainText("not on our medicine list");
    // the listed spelling is applied only when the person presses it
    await rows.nth(1).getByTestId("rx-suggest").click();
    await expect(rows.nth(1).getByTestId("rx-name")).toHaveValue("Atorvastatin");
    await expect(rows.nth(1)).toHaveAttribute("data-uncertain", "false");
    await expect(rows.nth(1).getByTestId("rx-on")).not.toBeChecked();
    await rows.nth(1).getByTestId("rx-on").check();
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("med-card")).toHaveCount(2);
    await expect(page.getByTestId("med-card").filter({ hasText: "Zyxomab" })).toHaveCount(0);
    expect(w.errors).toEqual([]);
  });

  test("handwriting-like text: best effort only, nothing ticked or guessed", async ({ page }) => {
    const w = await open(page);
    await upload(page, "handwritten.png");
    if (await page.getByTestId("rx-review").isVisible()) {
      // anything read is marked for checking and left unticked; names are kept as read
      for (const row of await page.getByTestId("rx-candidate").all()) {
        await expect(row).toHaveAttribute("data-uncertain", "true");
        await expect(row.getByTestId("rx-on")).not.toBeChecked();
      }
    } else {
      await expect(page.getByTestId("rx-error")).toContainText(/handwritten/i);
    }
    expect(w.errors).toEqual([]);
  });

  test("a very blurred photo says so, in English, Telugu and Hindi", async ({ page }) => {
    const w = await open(page);
    await upload(page, "veryblurred.png");
    for (const lang of ["en", "te", "hi"] as Lang[]) {
      await page.getByTestId(`lang-${lang}`).click();
      await expect(page.getByTestId("rx-error")).toHaveText(tr("rx_err_blurry", lang));
    }
    await page.getByTestId("lang-en").click();
    await expect(page.getByTestId("med-none")).toBeVisible();
    expect(w.errors).toEqual([]);
  });

  test("unsupported files: GIF, HEIC and a non-image get clear messages without loading the reader", async ({ page }) => {
    const w = await open(page);
    let ocrRequests = 0;
    page.on("request", (r) => (/\/ocr\//.test(r.url()) ? ocrRequests++ : 0));
    await upload(page, "tiny.gif");
    await expect(page.getByTestId("rx-error")).toHaveText(tr("rx_err_unsupported", "en"));
    await upload(page, "fake.heic");
    await expect(page.getByTestId("rx-error")).toHaveText(tr("rx_err_heic", "en"));
    await upload(page, { name: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0) });
    await expect(page.getByTestId("rx-error")).toHaveText(tr("rx_err_empty", "en"));
    expect(ocrRequests).toBe(0);
    expect(w.errors).toEqual([]);
  });

  test("the text reader failing to load gives a clear message quickly, then works when it can load", async ({ page }) => {
    const w = await open(page);
    let block = true;
    await page.route(/\/ocr\/eng\.traineddata\.gz$/, (r) => (block ? r.abort() : r.continue()));
    const t0 = Date.now();
    await upload(page, "clear.png");
    await expect(page.getByTestId("rx-error")).toHaveText(tr("rx_err_ocr_load", "en"));
    expect(Date.now() - t0, "no long hang when the language data cannot load").toBeLessThan(20_000);
    block = false;
    await upload(page, "clear.png");
    expect(await names(page)).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
    // the failed fetch is the one console line expected here
    expect(w.errors.filter((e) => !/traineddata|Failed to fetch|NetworkError|Load failed/.test(e))).toEqual([]);
  });
});
