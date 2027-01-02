// Named testers prodcfg (migration 0071, backend medbridge.saas.testers): the real local SaaS API with every switch as
// render.production.yaml pins it plus ONLY SAAS_NAMED_TESTERS=on and SAAS_BLOB_ADAPTER=postgres_sealed (the run's
// activation, PRODCFG_SET=testers). The tester row is written with psql in each test's own database copy, because the
// Platform Admin add refuses every write on the review site (read only), and this server runs in review mode.
//
// A named tester (Asha, two-step sign-in with her authenticator) sees Which Doctor, the voice assistant, the document
// interpretation, the records library, credits, messaging and medicine information, with the tester banner, the
// "Not clinically approved" labels and the "Made-up data only" reminder, in English, Telugu and Hindi. The same
// account without a tester row, on a server with the same switches (tester switch on), sees today's production
// behaviour: no banner, no restricted tile.
// The non-tester test (tagged @today in its title) runs in its own Playwright run with its own API process
// (--grep @today, then --grep-invert @today for the tester tests), because the API keeps each account's tester answer
// for 15 seconds and the psql insert, unlike the Platform Admin add, does not clear it. No mocked API, no switch set here.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Page, type TestInfo, expect } from "@playwright/test";
import { test } from "../../e2e-review/fixtures";
import { ADMIN, ASHA, axeClean, pageErrors, signIn } from "./support";

const CORPUS = join(import.meta.dirname, "..", "..", "..", "data", "samples", "docintel");
const TSHOTS = process.env.PRODCFG_TESTER_SHOTS ?? "/workspace/work/mbsaas/uat-prod/testers/shots";
const BANNER = {
  en: "Tester mode: features here are not yet clinically approved. Use made-up patient data only.",
  te: "టెస్టర్ మోడ్: ఇక్కడి ఫీచర్లు ఇంకా వైద్యపరంగా ఆమోదించబడలేదు. కల్పిత రోగి సమాచారాన్ని మాత్రమే ఉపయోగించండి.",
  hi: "टेस्टर मोड: यहाँ की सुविधाएँ अभी चिकित्सकीय रूप से स्वीकृत नहीं हैं। केवल काल्पनिक मरीज़ डेटा का उपयोग करें।",
} as const;
const NOT_APPROVED = { en: "Not clinically approved", te: "వైద్యపరంగా ఆమోదించబడలేదు", hi: "चिकित्सकीय रूप से स्वीकृत नहीं" } as const;
const MADE_UP = { en: "Made-up data only.", te: "కల్పిత సమాచారం మాత్రమే.", hi: "केवल काल्पनिक डेटा।" } as const;
const MEDICINE = { en: "Metformin", te: "Amlodipine", hi: "Atorvastatin" } as const;
const RESTRICTED = ["pa-tile-which-doctor", "pa-tile-voice", "pa-tile-messages", "pa-tile-credits", "pa-tile-prescription", "pa-tile-scan"];

function psql(sql: string) {
  const r = spawnSync("psql", [process.env.SAAS_DATABASE_URL ?? "", "-q", "-v", "ON_ERROR_STOP=1", "-Atc", sql], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}

/** This test's own database copy: Asha becomes an open named tester for 30 days (added by the platform admin). */
function makeTester() {
  const n = psql(
    `INSERT INTO mb.named_testers (user_id, added_by, expires_at, reason)
     SELECT u.id, a.id, now() + interval '30 days', 'Named tester e2e (made-up data)' FROM mb.users u, mb.users a
     WHERE u.email = '${ASHA}' AND a.email = '${ADMIN}' RETURNING 1`,
  );
  expect(n).toBe("1");
  expect(psql(`SELECT mb.tester_active(id) FROM mb.users WHERE email = '${ASHA}'`)).toBe("t");
}

async function shot(page: Page, info: TestInfo, name: string) {
  mkdirSync(TSHOTS, { recursive: true });
  const kind = info.project.name.includes("mobile") ? "mobile" : "desktop";
  await page.screenshot({ path: `${TSHOTS}/${name}-${kind}.png`, fullPage: true });
}

async function home(page: Page) {
  await signIn(page, ASHA, "/patient.html", "pa-home");
}

async function toHome(page: Page) {
  await page.getByTestId("ws-nav-home").filter({ visible: true }).first().click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
}

async function whichDoctor(page: Page, lang: "en" | "te" | "hi") {
  await page.getByTestId("pa-tile-which-doctor").click();
  await expect(page.getByTestId("wd-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("wd-text").fill("Itchy red rash on my arms for two weeks");
  await page.getByTestId("wd-none").check();
  await page.getByTestId("wd-duration-weeks_1_2").click();
  await page.getByTestId("wd-severity-mild").click();
  await page.getByTestId("wd-submit").click();
  await expect(page.getByTestId("wd-answer")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("wd-answer").getByTestId("tester-not-approved")).toHaveText(NOT_APPROVED[lang]);
}

async function medicineInfo(page: Page, lang: "en" | "te" | "hi") {
  await page.getByTestId("pa-quick-medicines").click();
  await expect(page.getByTestId("pa-medicines")).toBeVisible({ timeout: 30_000 });
  // a medicine typed by the tester (a made-up entry); its information comes from the saved public label copy. One
  // medicine per language: the API remembers a repeated identical save for a while (replay), and the database copy
  // is restored between tests while the API process is not.
  const name = MEDICINE[lang];
  await page.getByTestId("med-add").click();
  await page.getByTestId("med-name").fill(name);
  await page.getByTestId("med-strength").fill("500 mg");
  await page.getByTestId("med-instructions").fill("after breakfast");
  await page.getByTestId("med-add-time").click();
  await page.getByTestId("med-save").click();
  const card = page.getByTestId("med-card").filter({ has: page.getByTestId("med-card-name").getByText(name, { exact: true }) });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByTestId("med-learn").click();
  const info = page.getByTestId("med-info-screen");
  await expect(info).toBeVisible({ timeout: 30_000 });
  await expect(info.getByTestId("med-info-uses")).toBeVisible({ timeout: 30_000 });
  await expect(info.getByTestId("med-sources")).toBeVisible();
  await expect(info.getByTestId("tester-not-approved")).toHaveText(NOT_APPROVED[lang]);
}

test("@today non-tester with the tester switch on: today's production behaviour (no banner, no restricted feature)", async ({ page }, info) => {
  const errors = pageErrors(page);
  await home(page);
  await expect(page.getByTestId("pa-tiles")).toBeVisible();
  await expect(page.getByTestId("tester-banner")).toHaveCount(0);
  for (const id of RESTRICTED) await expect(page.getByTestId(id)).toHaveCount(0);
  await axeClean(page);
  await shot(page, info, "non-tester-home-en");
  await page.getByTestId("pa-tile-records").click();
  await expect(page.getByTestId("rec-tab-reports")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("rec-tab-library")).toHaveCount(0); // the records library is off, as in production
  await expect(page.getByTestId("rec-add-files")).toHaveCount(0);
  await expect(page.getByTestId("tester-made-up")).toHaveCount(0);
  await toHome(page);
  await page.getByTestId("pa-quick-report").click();
  await expect(page.getByTestId("rep-upload")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("tester-made-up")).toHaveCount(0);
  await page.getByTestId("rep-file-pdf").setInputFiles(join(CORPUS, "pft-us-01.pdf"));
  await expect(page.getByTestId("di-result")).toBeVisible({ timeout: 110_000 });
  await expect(page.getByTestId("tester-not-approved")).toHaveCount(0);
  await toHome(page);
  await medicineInfoNoLabel(page);
  expect(errors).toEqual([]);
});

async function medicineInfoNoLabel(page: Page) {
  await page.getByTestId("pa-quick-medicines").click();
  await expect(page.getByTestId("pa-medicines")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("tester-made-up")).toHaveCount(0);
}

test("named tester (English): every restricted feature with the banner, the labels and the made-up data reminder", async ({ page }, info) => {
  const errors = pageErrors(page);
  makeTester();
  await home(page);
  await expect(page.getByTestId("tester-banner")).toContainText(BANNER.en);
  await expect(page.getByTestId("tester-until")).toBeVisible();
  for (const id of RESTRICTED) await expect(page.getByTestId(id)).toBeVisible();
  await axeClean(page);
  await shot(page, info, "tester-home-en");

  // Which Doctor
  await whichDoctor(page, "en");
  await axeClean(page);
  await shot(page, info, "tester-which-doctor-en");
  await toHome(page);

  // the voice assistant
  await page.getByTestId("pa-tile-voice").click();
  await expect(page.getByTestId("va-body")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("va-body").getByTestId("tester-not-approved")).toHaveText(NOT_APPROVED.en);
  await axeClean(page);
  await shot(page, info, "tester-voice-en");
  await toHome(page);

  // document interpretation (the interpretive layer, labelled), the upload screen says made-up data only
  await page.getByTestId("pa-quick-report").click();
  await expect(page.getByTestId("rep-upload")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("tester-made-up").first()).toContainText(MADE_UP.en);
  await page.getByTestId("rep-file-pdf").setInputFiles(join(CORPUS, "pft-us-01.pdf"));
  await expect(page.getByTestId("di-result")).toBeVisible({ timeout: 110_000 });
  await expect(page.getByTestId("di-interp")).toContainText("obstruction");
  await expect(page.getByTestId("di-result").getByTestId("tester-not-approved")).toHaveText(NOT_APPROVED.en);
  await axeClean(page);
  await shot(page, info, "tester-docintel-en");
  await toHome(page);

  // the records library
  await page.getByTestId("pa-tile-records").click();
  await page.getByTestId("rec-tab-library").click();
  await expect(page.getByTestId("rec-add-files")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("tester-made-up").first()).toContainText(MADE_UP.en);
  await axeClean(page);
  await shot(page, info, "tester-records-en");
  await toHome(page);

  // credits
  await page.getByTestId("pa-tile-credits").click();
  await expect(page.getByTestId("cr-screen")).toBeVisible({ timeout: 30_000 });
  await axeClean(page);
  await shot(page, info, "tester-credits-en");
  await toHome(page);

  // messaging
  await page.getByTestId("pa-tile-messages").click();
  await expect(page.getByTestId("msg-patient")).toBeVisible({ timeout: 30_000 });
  await axeClean(page);
  await shot(page, info, "tester-messages-en");
  await toHome(page);

  // medicine information
  await medicineInfo(page, "en");
  await axeClean(page);
  await shot(page, info, "tester-medicine-info-en");
  expect(errors).toEqual([]);
});

for (const lang of ["te", "hi"] as const) {
  test(`named tester (${lang === "te" ? "Telugu" : "Hindi"}): banner, Which Doctor and medicine information labels`, async ({ page }, info) => {
    const errors = pageErrors(page);
    makeTester();
    await home(page);
    await page.getByTestId("pa-lang").selectOption(lang);
    await expect(page.getByTestId("tester-banner")).toContainText(BANNER[lang]);
    for (const id of RESTRICTED) await expect(page.getByTestId(id)).toBeVisible();
    await axeClean(page);
    await shot(page, info, `tester-home-${lang}`);
    await whichDoctor(page, lang);
    await axeClean(page);
    await shot(page, info, `tester-which-doctor-${lang}`);
    await toHome(page);
    await medicineInfo(page, lang);
    await axeClean(page);
    await shot(page, info, `tester-medicine-info-${lang}`);
    expect(errors).toEqual([]);
  });
}
