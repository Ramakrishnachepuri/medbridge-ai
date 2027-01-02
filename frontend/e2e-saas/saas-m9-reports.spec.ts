// SaaS M9 reports (UAT-03, v1 parity) on the demo environment (PGlite with the real migrations, seed and
// row security): a patient adds a report from a PDF and from a photo taken with the phone camera (the
// file input with capture="environment"; a real camera is a manual check), the report is read on the
// device (pdf.js text layer, tesseract.js OCR served from this site), every value is checked and
// corrected before saving, a saved value is corrected later, results over time are drawn, and each value
// is explained in English, Telugu and Hindi with the safety lines (emergency numbers only for a
// confirmed country, v1.1.1). Synthetic sample reports only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { openRecords } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../data/samples/reports");

async function records(page: Page, errors: string[], requests: string[]) {
  page.on("pageerror", (e) => errors.push(String(e)));
  // the report file must never leave the device: record every request body that is not the site's own files
  page.on("request", (r) => {
    if (r.method() !== "GET") requests.push(`${r.method()} ${r.url()} ${r.postData()?.slice(0, 200) ?? ""}`);
  });
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  // M10 Phase 2b (O5): Records > Reports > Upload; a saved report opens the list of reports again
  await openRecords(page, "reports");
}
const toUpload = async (page: Page) => {
  await page.getByTestId("pa-reports-upload").click();
  await expect(page.getByTestId("rep-upload")).toBeVisible();
};
/** Cancel in the review returns to the Upload screen; Back opens the list of reports. */
const toList = (page: Page) => page.getByTestId("pa-back").click();

async function plainCopy(page: Page) {
  const text = await page.locator("[data-testid=pa-records]").innerText();
  expect(text).not.toContain("\u2014");
  expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/); // dates in plain words, never ISO
  expect(text).not.toMatch(/tenant|RLS|\bscope\b|HIPAA|DPDP compliant|clinically validated/i);
}

/** The review line whose test name box holds this name (input values are not text, so read them). */
async function row(page: Page, name: string) {
  const names = await page.getByTestId("rv-name").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  expect(names).toContain(name);
  return page.getByTestId("rv-row").nth(names.indexOf(name));
}
/** The values printed on sita-2026-11-22.png, in order (data/samples/family.json). */
const PHOTO_VALUES = ["11.9", "35.6", "108", "6.4", "2.6", "181", "0.9", "342", "19"];
/** The person compares every line with the paper. A number the OCR was unsure about arrives empty and
 * marked (never guessed) and is typed in; a number read wrongly with confidence (OCR can turn 2.6 into
 * 26) is corrected. At least seven of the nine printed values must be read exactly. */
async function checkOcrRows(page: Page) {
  const rows = page.getByTestId("rv-row");
  let exact = 0;
  for (let i = 0; i < PHOTO_VALUES.length; i++) {
    const r = rows.nth(i);
    const v = await r.getByTestId("rv-value").inputValue();
    if (v === PHOTO_VALUES[i]) exact++;
    else {
      if (v === "") await expect(r.getByTestId("rv-unreadable-note")).toBeVisible();
      await r.getByTestId("rv-value").fill(PHOTO_VALUES[i]);
    }
  }
  expect(exact).toBeGreaterThanOrEqual(7);
}
const report = (page: Page, date: string) => page.locator(`[data-testid=pa-report][data-date="${date}"]`);

test.describe("M9 reports: upload, OCR on the device, review, save, trends, explanations", () => {
  // These tests read PDFs (pdf.js) and photos (tesseract.js) on top of the in-browser database; two of
  // them at once on a two-core CI runner starved each other (run 49488718724, iPad: one page never finished
  // starting the demo in 45 s while the other read its PDFs). They run one after another in one worker
  // ('default' mode: a failure does not stop the others), each with its own page and fresh database.
  test.describe.configure({ mode: "default" });

  test("PDF: read on the device, correct during review, save; the same PDF again is noticed as a duplicate", async ({ page }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    await records(page, errors, requests);
    // the seeded values are clearly labelled as made-up sample data
    await expect(page.getByTestId("pa-report-label").first()).toHaveText("Sample data for review, made up");
    await toUpload(page);
    await expect(page.getByTestId("rep-upload-privacy")).toContainText("The file itself is not uploaded");

    await page.getByTestId("rep-file-pdf").setInputFiles(path.join(SAMPLES, "sita-2025-12-12.pdf"));
    await expect(page.getByTestId("rep-review")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("rv-row")).toHaveCount(8);
    // rc2 (owner UAT 2027-01-02): the review screen shows the safety sentence and the emergency numbers once (its notice)
    await expect(page.getByTestId("pa-report-safety")).toHaveCount(1);
    await expect(page.getByTestId("pa-emergency-line")).toHaveCount(1);
    await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0);
    await expect(page.getByTestId("rv-date")).toHaveValue("2025-12-12");
    const a1c = await row(page, "HbA1c");
    await expect(a1c.getByTestId("rv-value")).toHaveValue("6.1");
    // correct a value in review: the flag is worked out again from the range on the report
    await a1c.getByTestId("rv-value").fill("5.1");
    await expect(a1c.getByTestId("rv-flag")).toHaveText("Within range");
    await a1c.getByTestId("rv-value").fill("6.1");
    await expect(a1c.getByTestId("rv-flag")).toHaveText("Above range");
    await (await row(page, "Ferritin")).getByTestId("rv-remove").click();
    await expect(page.getByTestId("rv-row")).toHaveCount(7);
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toHaveText("Report saved. Every value is as you confirmed it.");
    await expect(page.getByTestId("pa-report")).toHaveCount(2);
    const saved = report(page, "2025-12-12");
    await expect(saved).toContainText("fictional lab");
    await expect(saved.getByTestId("pa-report-label")).toHaveText("Read on the device and confirmed");
    await expect(saved.getByTestId("pa-value")).toHaveCount(7);

    // the same PDF again is noticed as a duplicate (open nothing new, save anyway or not)
    await toUpload(page);
    await page.getByTestId("rep-file-pdf").setInputFiles(path.join(SAMPLES, "sita-2025-12-12.pdf"));
    await expect(page.getByTestId("rv-row")).toHaveCount(8, { timeout: 30_000 });
    await (await row(page, "Ferritin")).getByTestId("rv-remove").click();
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("rv-dup")).toContainText("looks the same as one already saved");
    await page.getByTestId("rv-dup-cancel").click();
    await page.getByTestId("rv-cancel").click();
    await expect(page.getByTestId("rep-upload")).toBeVisible(); // nothing saved, back at the upload screen
    await toList(page);
    await expect(page.getByTestId("pa-report")).toHaveCount(2);
    // nothing but confirmed values went anywhere: no PDF bytes, no file name, no patient name from the file
    expect(requests.join("\n")).not.toMatch(/%PDF|sita-2025|Sita Rao|DEMO-SITA/);
    expect(errors).toEqual([]);
  });

  test("two PDFs: results over time, correct a saved value later, explain in EN, TE and HI with the safety lines", async ({ page }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    await records(page, errors, requests);
    // its own fresh database: save the first PDF as read (review and correction are proven above)
    await toUpload(page);
    await page.getByTestId("rep-file-pdf").setInputFiles(path.join(SAMPLES, "sita-2025-12-12.pdf"));
    await expect(page.getByTestId("rv-row")).toHaveCount(8, { timeout: 30_000 });
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toHaveText("Report saved. Every value is as you confirmed it.");
    await expect(page.getByTestId("pa-report")).toHaveCount(2);

    // a second report from a later date gives a trend line
    await toUpload(page);
    await page.getByTestId("rep-file-pdf").setInputFiles(path.join(SAMPLES, "sita-2026-06-18.pdf"));
    await expect(page.getByTestId("rv-row")).toHaveCount(7, { timeout: 30_000 });
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toBeVisible();
    await expect(page.getByTestId("pa-report")).toHaveCount(3);
    // HbA1c over time: the two PDFs and the seeded sample value from 2 November (M10 O5: Records > Results over time)
    await toList(page);
    await page.getByTestId("rec-tab-trend").click();
    await page.getByTestId("pa-trend-test").selectOption("hba1c");
    const trend = page.getByTestId("pa-trend");
    await expect(trend.getByTestId("trend-chart")).toBeVisible();
    await expect(trend.getByTestId("point-label")).toHaveText(["6.1", "6.6", "7.2"]);
    await expect(trend.getByTestId("pa-trend-text")).toContainText("Going up or down is not good or bad by itself");
    await toList(page);
    await page.getByTestId("rec-tab-reports").click();

    // correct a saved value later
    const june = report(page, "2026-06-18");
    const tsh = june.getByTestId("pa-value").filter({ hasText: "TSH" });
    await tsh.getByTestId("pa-value-correct").click();
    await tsh.getByTestId("fix-value").fill("4.6");
    await tsh.getByTestId("fix-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toHaveText("Correction saved.");
    const tsh2 = report(page, "2026-06-18").getByTestId("pa-value").filter({ hasText: "TSH" });
    await expect(tsh2.getByTestId("pa-value-result")).toHaveText("4.6 mIU/L");
    await expect(tsh2.getByTestId("pa-flag")).toHaveText("High");
    await expect(tsh2.getByTestId("pa-value-corrected")).toBeVisible();

    // explanations in English, Telugu and Hindi, shown without a click (WS3 N8.1). WS2 (owner UAT 2026-12-31, N1.4):
    // exactly one safety notice on the results screen, at its foot (disclaimer and the country's emergency line), not
    // one per explanation or per report
    const hb = report(page, "2026-06-18").getByTestId("pa-value").filter({ hasText: "HbA1c" });
    const safe = page.getByTestId("pa-reports-panel").getByTestId("pa-report-safety");
    await expect(hb.getByTestId("pa-value-explain")).toHaveCount(0);
    await expect(hb.getByTestId("pa-explain")).toBeVisible();
    await expect(hb.getByTestId("pa-explain-meaning")).toContainText("This is above the range printed on your report.");
    await expect(hb.getByTestId("pa-explain-previous")).toContainText("6.1");
    await expect(hb.getByTestId("pa-report-safety")).toHaveCount(0);
    await expect(page.getByTestId("pa-report-safety")).toHaveCount(1);
    await expect(safe.getByTestId("pa-disclaimer")).toContainText("does not diagnose");
    // rc2 (owner UAT 2027-01-02): the footer draws no second safety line on this screen, so the emergency numbers show once
    await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0);
    await expect(page.getByTestId("pa-emergency-line")).toHaveCount(1);
    // emergency numbers only for a confirmed country (v1.1.1 rule; SaaS: Asha's own profile says in India, as Ask MedBridge)
    await expect(safe.getByTestId("pa-emergency-line")).toHaveAttribute("data-country", "IN");
    await expect(safe.getByTestId("pa-emergency-line")).toHaveText("In an emergency, call 112 or 108 straight away.");
    await expect(safe.getByTestId("pa-emergency-line")).not.toContainText("911");
    await expect(safe.getByTestId("pa-ai-language-note")).toHaveCount(0);
    await plainCopy(page);
    for (const [lang, high, script] of [
      ["te", "ఇది మీ రిపోర్ట్‌లో ఇచ్చిన రేంజ్ కంటే ఎక్కువ.", /[\u0C00-\u0C7F]/],
      ["hi", "यह आपकी रिपोर्ट पर दी गई रेंज से ज़्यादा है।", /[\u0900-\u097F]/],
    ] as const) {
      await page.getByTestId("pa-lang").selectOption(lang);
      const h = report(page, "2026-06-18").getByTestId("pa-value").filter({ hasText: "HbA1c" });
      await expect(h.getByTestId("pa-explain")).toBeVisible();
      await expect(h.getByTestId("pa-explain-meaning")).toContainText(high);
      await expect(h.getByTestId("pa-explain-what")).toHaveText(script);
      await expect(safe.getByTestId("pa-emergency-line")).toContainText("108"); // India, in that language
      await expect(safe.getByTestId("pa-ai-language-note")).toContainText("AI");
    }
    await page.getByTestId("pa-lang").selectOption("en");
    await expect(page.getByTestId("pa-report")).toHaveCount(3);
    // nothing but confirmed values went anywhere: no PDF bytes, no file name, no patient name from the file
    expect(requests.join("\n")).not.toMatch(/%PDF|sita-2025|Sita Rao|DEMO-SITA/);
    expect(errors).toEqual([]);
  });

  test("photo with the phone camera: the camera input opens the back camera, OCR on the device, review, save, remove", async ({ page }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    await records(page, errors, requests);
    await toUpload(page);
    const cam = page.getByTestId("rep-file-camera");
    await expect(cam).toHaveAttribute("capture", "environment");
    await expect(cam).toHaveAttribute("accept", "image/*");
    await expect(page.getByTestId("rep-take-photo")).toBeVisible();
    await cam.setInputFiles(path.join(SAMPLES, "sita-2026-11-22.png"));
    await expect(page.getByTestId("rep-review")).toBeVisible({ timeout: 50_000 });
    await expect(page.getByTestId("rep-ocr-note")).toContainText("read from a picture");
    await expect(page.getByTestId("rv-date")).toHaveValue("2026-11-22");
    await expect(page.getByTestId("rv-row")).toHaveCount(9);
    await checkOcrRows(page);
    await expect((await row(page, "HbA1c")).getByTestId("rv-value")).toHaveValue("6.4");
    // a value the person cannot read on the paper is marked unreadable, never guessed
    const fer = await row(page, "Ferritin");
    await fer.getByTestId("rv-unreadable").check();
    await expect(fer.getByTestId("rv-value")).toBeDisabled();
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toBeVisible();
    const saved = report(page, "2026-11-22");
    await expect(saved.getByTestId("pa-value").filter({ hasText: "Ferritin" })).toContainText("Unreadable, not guessed");
    await expect(saved.getByTestId("pa-report-label")).toHaveText("Read on the device and confirmed");
    // remove the report saved from the photo
    await saved.getByTestId("pa-report-remove").click();
    await saved.getByTestId("pa-report-remove-yes").click();
    await expect(page.getByTestId("pa-reports-ok")).toHaveText("Report removed.");
    await expect(page.getByTestId("pa-report")).toHaveCount(1);
    expect(requests.join("\n")).not.toMatch(/PNG|sita-2026|Sita Rao/);
    expect(errors).toEqual([]);
  });

  // v1.1.1 e2e-v2/reports.spec.ts 'bad files give clear errors and offer typing instead' and 'scanned PDF
  // with no text layer is read with OCR', on the SaaS Records tab (UAT-03, owner 23:06 CST)
  test("bad files give clear errors in plain words and offer typing instead; a scanned PDF with no text layer is read with OCR", async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    const requests: string[] = [];
    await records(page, errors, requests);
    await toUpload(page);
    const pdf = page.getByTestId("rep-file-pdf");
    const err = page.getByTestId("rep-extract-error");
    await pdf.setInputFiles({ name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) });
    await expect(err).toContainText("This file is empty.");
    await pdf.setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello, this is not a pdf at all") });
    await expect(err).toContainText("not supported");
    await pdf.setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200, 7)]) });
    await expect(err).toContainText("could not be opened");
    await page.getByTestId("rep-file-pdf").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("this is a text file, not a picture") });
    await expect(err).toContainText("not supported");
    // the same message in Telugu and Hindi
    for (const [lang, empty] of [["te", "ఈ ఫైల్ ఖాళీగా ఉంది."], ["hi", "यह फ़ाइल ख़ाली है।"]] as const) {
      await page.getByTestId("pa-lang").selectOption(lang);
      await pdf.setInputFiles({ name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) });
      await expect(err).toContainText(empty);
    }
    await page.getByTestId("pa-lang").selectOption("en");
    const half = fs.readFileSync(path.join(SAMPLES, "sita-2026-06-18.pdf")).subarray(0, 600);
    await pdf.setInputFiles({ name: "cut.pdf", mimeType: "application/pdf", buffer: half });
    await expect(err).toBeVisible();
    await page.getByTestId("rep-type-instead").click();
    await expect(page.getByTestId("rep-review")).toBeVisible();
    await page.getByTestId("rv-cancel").click();
    await expect(page.getByTestId("rep-upload")).toBeVisible();

    // a scanned PDF (pictures of pages, no text layer) is read with OCR on the device and must be reviewed
    await pdf.setInputFiles(path.join(SAMPLES, "venkat-2026-11-18-scanned.pdf"));
    await expect(page.getByTestId("rep-review")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("rep-ocr-note")).toContainText("read from a picture");
    expect(await page.getByTestId("rv-row").count()).toBeGreaterThanOrEqual(5);
    await page.getByTestId("rv-cancel").click();
    await toList(page);
    await expect(page.getByTestId("pa-report")).toHaveCount(1);
    expect(requests.join("\n")).not.toMatch(/%PDF|venkat-2026|Venkat Rao/);
    expect(errors).toEqual([]);
  });
});
