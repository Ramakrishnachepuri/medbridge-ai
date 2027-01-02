// WS6 prodcfg: comprehensive medical document intelligence on the patient upload screen, with every switch exactly as
// render.production.yaml pins it (the upload path is read on the device and needs no switch). Synthetic corpus files
// (data/samples/docintel, invented data) are uploaded through the real file inputs: a spirometry PDF, a spirometry
// photo, an ECG report with a printed STEMI, a scan report, a discharge summary, pathology reports (PDF and photo), a
// printed prescription and a medicine pack photo each give a structured result card instead of the "no results" message, in English, Telugu and
// Hindi. A real (non-synthetic) account sees the facts and the urgent-care line but not the interpretive layer until
// its clinical area is approved (CA-1). No mocked API, no switch set here.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { type Page, expect } from "@playwright/test";
import { test } from "../../e2e-review/fixtures";
import { ASHA, axeClean, pageErrors, shot, signIn } from "./support";

const CORPUS = join(import.meta.dirname, "..", "..", "..", "data", "samples", "docintel");

async function openUpload(page: Page) {
  await signIn(page, ASHA, "/patient.html", "pa-home");
  await page.getByTestId("pa-quick-report").click();
  await expect(page.getByTestId("rep-upload")).toBeVisible({ timeout: 30_000 });
}

async function upload(page: Page, file: string, input: "rep-file-pdf" | "rep-file-photo" = "rep-file-pdf") {
  await page.getByTestId(input).setInputFiles(join(CORPUS, file));
  await expect(page.getByTestId("di-result")).toBeVisible({ timeout: 110_000 });
}

async function again(page: Page) {
  await page.getByTestId("di-start-again").click();
  await expect(page.getByTestId("rep-choose-pdf")).toBeVisible();
}

test("spirometry PDF: values as printed with LLN and z-scores, facts, interpretive layer for a synthetic account", async ({ page }, info) => {
  const errors = pageErrors(page);
  await openUpload(page);
  await upload(page, "pft-us-01.pdf");
  const card = page.getByTestId("di-result");
  await expect(card).toHaveAttribute("data-type", "spirometry");
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  await expect(page.getByTestId("di-spiro-fev1")).toContainText("1.85");
  await expect(page.getByTestId("di-spiro-fev1")).toContainText("-2.9");
  await expect(page.getByTestId("di-spiro-fev1_fvc")).toContainText("70");
  await expect(page.getByTestId("di-field-reference_equation")).toContainText("GLI-2012");
  await expect(page.getByTestId("di-interp")).toContainText("obstruction");
  await expect(page.getByTestId("di-interp")).toContainText("moderate");
  await expect(page.getByTestId("di-urgency")).toBeVisible();
  await expect(page.getByTestId("di-draft")).toContainText("clinician review");
  await page.getByTestId("di-facts").locator("summary").click();
  await expect(page.getByTestId("di-facts")).toContainText("lower limit of normal");
  await axeClean(page);
  await shot(page, info, "ws6", "spirometry-pdf");
  expect(errors).toEqual([]);
});

test("spirometry photo (flat, straight): values as printed, each row read or marked Check on paper", async ({ page }, info) => {
  await openUpload(page);
  await upload(page, "pft-in-01.png", "rep-file-photo");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "spirometry");
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  const fev1 = page.getByTestId("di-spiro-fev1");
  await expect(fev1).toBeVisible();
  if ((await fev1.getAttribute("data-status")) === "read") await expect(fev1).toContainText("1.38");
  else await expect(fev1.getByTestId("di-check")).toBeVisible();
  await axeClean(page);
  await shot(page, info, "ws6", "spirometry-photo");
});

test("spirometry photo (angled): read with the device OCR (straightened), values either right or marked Check on paper", async ({ page }, info) => {
  await openUpload(page);
  await upload(page, "pft-in-01-angled.png", "rep-file-photo");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "spirometry");
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  const fvc = page.getByTestId("di-spiro-fvc");
  await expect(fvc).toBeVisible();
  // a row shown as read carries the printed numbers; anything else is the printed line with "Check on paper"
  if ((await fvc.getAttribute("data-status")) === "read") await expect(fvc).toContainText("2.24");
  else await expect(fvc.getByTestId("di-check")).toBeVisible();
  await axeClean(page);
  await shot(page, info, "ws6", "spirometry-photo-angled");
});

test("ECG with a printed STEMI: the urgent-care line first, intervals as printed, QTc formula", async ({ page }, info) => {
  await openUpload(page);
  await upload(page, "ecg-ge-03.pdf");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "ecg");
  await expect(page.getByTestId("di-emergency")).toBeVisible();
  await expect(page.getByTestId("di-emergency")).toContainText("112");
  await expect(page.getByTestId("di-field-qtc")).toContainText("455");
  await expect(page.getByTestId("di-field-qtc_formula")).toContainText("Bazett");
  // urgency floor (owner 2027-01-01): the explanation's urgency is never lower than the urgent-care line
  await expect(page.getByTestId("di-urgency")).toContainText("emergency");
  await expect(page.getByTestId("di-next")).toContainText("now");
  await expect(page.getByTestId("di-interp")).not.toContainText(/one to two weeks|next visit/i);
  await axeClean(page);
  await shot(page, info, "ws6", "ecg-stemi");
});

test("scan report, discharge summary, prescription and medicine pack each get their own card", async ({ page }, info) => {
  await openUpload(page);
  await upload(page, "rad-xr-02.pdf");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "radiology");
  await expect(page.getByTestId("di-section-impression")).toContainText("pneumothorax");
  await expect(page.getByTestId("di-emergency")).toBeVisible();
  await axeClean(page);
  await shot(page, info, "ws6", "radiology-xray");
  await again(page);
  await upload(page, "dis-in-01.pdf");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "discharge_summary");
  await expect(page.getByTestId("di-items").getByTestId("di-item")).toHaveCount(5);
  await expect(page.getByTestId("di-section-follow_up")).toContainText("1 week");
  await axeClean(page);
  await shot(page, info, "ws6", "discharge-summary");
  await again(page);
  await upload(page, "rx-in-01.pdf");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "prescription");
  await expect(page.getByTestId("di-items")).toContainText("Azithromycin");
  await expect(page.getByTestId("di-items")).toContainText("1-0-0");
  await expect(page.getByTestId("di-items")).toContainText("never works out a dose");
  await axeClean(page);
  await shot(page, info, "ws6", "prescription-printed");
  await again(page);
  await upload(page, "pack-in-01.png", "rep-file-photo");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "medicine_package");
  await expect(page.getByTestId("di-field-brand")).toHaveAttribute("data-status", "uncertain");
  await axeClean(page);
  await shot(page, info, "ws6", "medicine-pack-photo");
});

test("pathology report (Indian PDF, its photo, US PDF): diagnosis section and grade as printed, no urgent line", async ({ page }, info) => {
  const errors = pageErrors(page);
  await openUpload(page);
  for (const [file, input, grade, name] of [
    ["path-in-01.pdf", "rep-file-pdf", "Nottingham grade 2", "pathology-in-pdf"],
    ["path-in-01.png", "rep-file-photo", "Nottingham grade 2", "pathology-in-photo"],
    ["path-us-01.pdf", "rep-file-pdf", "Gleason score 3+4=7", "pathology-us-pdf"],
  ] as const) {
    await upload(page, file, input);
    const card = page.getByTestId("di-result");
    await expect(card).toHaveAttribute("data-type", "pathology");
    await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
    await expect(page.getByTestId("di-section-pathology_diagnosis")).toBeVisible();
    const gradeField = page.getByTestId("di-field-grade_stage");
    await expect(gradeField).toBeVisible();
    // a field shown as read carries the grade exactly as printed; a photo line the reader was unsure of is Check on paper
    if ((await gradeField.getAttribute("data-status")) === "read") await expect(gradeField).toContainText(grade);
    else await expect(gradeField.getByTestId("di-check")).toBeVisible();
    await expect(page.getByTestId("di-emergency")).toHaveCount(0);
    await expect(page.getByTestId("di-urgency")).not.toContainText("emergency");
    await axeClean(page);
    await shot(page, info, "ws6", name);
    await again(page);
  }
  expect(errors).toEqual([]);
});

test("handwritten prescription photo: each medicine either read exactly as written or shown as printed with Check on paper, never a wrong value", async ({ page }, info) => {
  // the device marks a prescription "handwritten" only when the OCR confidence is low (below 55); a clear cursive
  // photo reads with higher confidence, so what matters here is that nothing shown as read differs from the paper
  const truth = [
    { name: "Amlodipine", strength: "5 mg", frequency: "1-0-0" },
    { name: "Telmisartan", strength: "40 mg", frequency: "0-0-1" },
  ];
  await openUpload(page);
  await upload(page, "rx-hand-01.png", "rep-file-photo");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "prescription");
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  const items = page.getByTestId("di-items").getByTestId("di-item");
  expect(await items.count()).toBeGreaterThan(0);
  for (const it of await items.all()) {
    if ((await it.getAttribute("data-status")) === "uncertain") {
      await expect(it.getByTestId("di-check")).toBeVisible();
      continue;
    }
    const text = (await it.innerText()).replace(/\s+/g, " ");
    const t = truth.find((x) => text.includes(x.name));
    expect(t, `a medicine shown as read is on the paper: ${text}`).toBeTruthy();
    expect(text).toContain(t!.strength);
    expect(text).toContain(t!.frequency);
  }
  await expect(page.getByTestId("di-items")).toContainText("never works out a dose");
  await axeClean(page);
  await shot(page, info, "ws6", "prescription-handwritten");
});

test("other medical document (referral letter): its text as printed with the other-document help, never a bare error", async ({ page }, info) => {
  await openUpload(page);
  await upload(page, "other-ref-01.pdf");
  await expect(page.getByTestId("di-result")).toHaveAttribute("data-type", "other_medical");
  await expect(page.getByTestId("di-other-help")).toBeVisible();
  await expect(page.getByTestId("di-result")).toContainText("lower back pain");
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  await expect(page.getByTestId("di-emergency")).toHaveCount(0);
  await axeClean(page);
  await shot(page, info, "ws6", "other-referral");
});

test("poor photo of a lab report (WS6 part 2b): never silent, the poor-photo safety line and a retake tip, never a bare error", async ({ page }, info) => {
  // lab-us-poor-01.jpg: a synthetic US lab report photographed badly (development set fh, invented data)
  await openUpload(page);
  await page.getByTestId("rep-file-photo").setInputFiles(join(CORPUS, "lab-us-poor-01.jpg"));
  const card = page.getByTestId("di-result");
  const review = page.getByTestId("rep-review");
  await expect(card.or(review)).toBeVisible({ timeout: 110_000 });
  await expect(page.getByTestId("rep-extract-error")).toHaveCount(0);
  if (await card.isVisible()) {
    await expect(page.getByTestId("di-poor-photo")).toBeVisible();
    await expect(page.getByTestId("di-retake")).toBeVisible();
    // a possible lab report with a critical-looking value says check the paper today, never a sure emergency
    if (await page.getByTestId("di-possible-lab").count()) await expect(page.getByTestId("di-possible-lab")).not.toHaveAttribute("data-level", /emergency|doctor_today/);
  } else await expect(page.getByTestId("rv-poor-photo")).toBeVisible();
  await axeClean(page);
  await shot(page, info, "ws6", "lab-poor-photo");
});

test("a blood test PDF still goes to the lab review", async ({ page }) => {
  await openUpload(page);
  await page.getByTestId("rep-file-pdf").setInputFiles(join(CORPUS, "lab-in-01.pdf"));
  await expect(page.getByTestId("di-result")).toHaveCount(0);
  await expect(page.getByTestId("rep-review")).toBeVisible({ timeout: 60_000 });
});

test("Telugu and Hindi: the card, facts and urgent line in the chosen language", async ({ page }, info) => {
  await openUpload(page);
  for (const [lang, word] of [["te", "అత్యవసరం"], ["hi", "तुरंत"]] as const) {
    await page.getByTestId("pa-lang").selectOption(lang);
    await upload(page, "ecg-ge-03.pdf");
    await expect(page.getByTestId("di-emergency")).toContainText(word);
    await shot(page, info, "ws6", `ecg-stemi-${lang}`);
    await again(page);
  }
});

test("real account: facts and the urgent line, the interpretive layer waits for clinical approval", async ({ page }, info) => {
  // this test's own database copy: Asha as a real (non-synthetic) account
  const r = spawnSync("psql", [process.env.SAAS_DATABASE_URL ?? "", "-v", "ON_ERROR_STOP=1", "-c", `UPDATE mb.users SET is_synthetic = false WHERE email = '${ASHA}'`], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  await openUpload(page);
  await upload(page, "pft-us-01.pdf");
  await expect(page.getByTestId("di-spiro-fev1")).toContainText("1.85");
  await expect(page.getByTestId("di-interp")).toHaveCount(0);
  await expect(page.getByTestId("di-awaiting")).toBeVisible();
  await shot(page, info, "ws6", "real-account-awaiting-review");
  await again(page);
  await upload(page, "ecg-ge-03.pdf");
  await expect(page.getByTestId("di-emergency")).toBeVisible();
  await expect(page.getByTestId("di-interp")).toHaveCount(0);
});
