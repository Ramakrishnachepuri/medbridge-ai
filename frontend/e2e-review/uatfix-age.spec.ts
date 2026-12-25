// M16 UAT-01 (committed in M17): Age from date of birth on the patient and family member profiles, in a real
// browser against the review API: valid DOB fills Age read-only, DOB change recalculates, a cleared DOB makes Age
// editable, DOB wins again, and the saved age after reload equals the DOB age. Synthetic accounts only.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { openTab } from "../e2e-saas/nav";

const ASHA = "asha.patient@example.test";

async function signIn(page: Page) {
  const a = accounts()[ASHA];
  await page.goto("/");
  await expect(page.getByTestId("review-common-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await ready(page);
}
async function ready(page: Page) {
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("ws-nav").locator("[data-nav-item]").first()).toBeVisible({ timeout: 45_000 });
}
async function reloadSignedIn(page: Page) {
  await page.reload();
  const hdr = page.getByTestId("ws-header"), si = page.getByTestId("review-common-signin");
  await expect(hdr.or(si).first()).toBeVisible({ timeout: 60_000 });
  if (await si.isVisible()) await signIn(page); else await ready(page);
}
// the age the browser itself works out (device local date), the same rule as src/app/lib/age.ts
const ageIn = (page: Page, dob: string) =>
  page.evaluate((d) => { const [y, m, dd] = d.split("-").map(Number); const n = new Date(); let a = n.getFullYear() - y; if (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < dd)) a -= 1; return a; }, dob);

async function checkAgeBehaviour(page: Page) {
  const dob = page.getByTestId("prof-dob"), age = page.getByTestId("prof-age");
  // (1) a valid DOB fills Age, read-only
  await dob.fill("1990-05-15");
  const a1 = await ageIn(page, "1990-05-15");
  await expect(age).toHaveValue(String(a1));
  await expect(age).toHaveAttribute("readonly", "");
  await expect(age).toHaveAttribute("data-from-dob", "true");
  // typing into the read-only field changes nothing
  await age.press("End").catch(() => {});
  await page.keyboard.type("9");
  await expect(age).toHaveValue(String(a1));
  // (2) a changed DOB recalculates
  await dob.fill("2000-12-31");
  const a2 = await ageIn(page, "2000-12-31");
  expect(a2).not.toBe(a1);
  await expect(age).toHaveValue(String(a2));
  await expect(age).toHaveAttribute("readonly", "");
  // (3) a cleared DOB: Age editable and takes a typed value
  await dob.fill("");
  await expect(age).not.toHaveAttribute("readonly", "");
  await expect(age).toHaveAttribute("data-from-dob", "false");
  await age.fill("47");
  await expect(age).toHaveValue("47");
  // (4) DOB back on: the DOB age wins over the typed one
  await dob.fill("1985-08-20");
  const a3 = await ageIn(page, "1985-08-20");
  await expect(age).toHaveValue(String(a3));
  await expect(age).toHaveAttribute("readonly", "");
  return a3;
}

test("UAT-01 patient profile: Age from date of birth, read-only, recalculates, manual without DOB, saved age equals DOB age", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await signIn(page);
  await openTab(page, "account");
  await page.getByTestId("pa-profile-me").getByTestId("prof-edit").click();
  await expect(page.getByTestId("prof-form")).toBeVisible({ timeout: 30_000 });
  const a3 = await checkAgeBehaviour(page);
  if (info.project.name === "chromium") await page.getByTestId("prof-form").screenshot({ path: info.outputPath("patient-age-dob.png") });
  const rep = page.getByTestId("prof-replace-unreadable");
  if (await rep.isVisible().catch(() => false)) await rep.check();
  await page.getByTestId("prof-save").click();
  await expect(page.getByTestId("pa-ok")).toBeVisible({ timeout: 30_000 });
  await reloadSignedIn(page);
  await openTab(page, "account");
  const me = page.getByTestId("pa-profile-me");
  await expect(me).toContainText(`${a3} years`);
  await expect(page.getByTestId("prof-row").first()).toContainText(`${a3} years`);
  await me.getByTestId("prof-edit").click();
  await expect(page.getByTestId("prof-dob")).toHaveValue("1985-08-20", { timeout: 30_000 });
  await expect(page.getByTestId("prof-age")).toHaveValue(String(a3));
  await expect(page.getByTestId("prof-age")).toHaveAttribute("readonly", "");
  expect(errors).toEqual([]);
});

test("UAT-01 family member profile: add and edit, same Age behaviour, saved age equals DOB age", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await signIn(page);
  await openTab(page, "account");
  await page.getByTestId("prof-add").click();
  await expect(page.getByTestId("prof-form")).toBeVisible({ timeout: 30_000 });
  const kind = page.getByTestId("prof-kind-dependent");
  if (await kind.count()) await expect(kind).toBeChecked();
  await page.getByTestId("prof-name").fill("Lakshmi Agetest");
  const a3 = await checkAgeBehaviour(page);
  if (info.project.name === "chromium") await page.getByTestId("prof-form").screenshot({ path: info.outputPath("family-age-dob.png") });
  await page.getByTestId("prof-save").click();
  await expect(page.getByTestId("pa-ok")).toBeVisible({ timeout: 30_000 });
  await reloadSignedIn(page);
  await openTab(page, "account");
  const row = page.getByTestId("prof-row").filter({ hasText: "Lakshmi Agetest" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`${a3} years`);
  // edit the family member: recheck the behaviour on an existing dependent and save again
  await row.getByTestId("prof-select").click();
  await row.getByTestId("prof-current").click();
  await expect(page.getByTestId("prof-dob")).toHaveValue("1985-08-20", { timeout: 30_000 });
  await expect(page.getByTestId("prof-age")).toHaveValue(String(a3));
  await page.getByTestId("prof-dob").fill("1970-01-02");
  const a4 = await ageIn(page, "1970-01-02");
  await expect(page.getByTestId("prof-age")).toHaveValue(String(a4));
  await expect(page.getByTestId("prof-age")).toHaveAttribute("readonly", "");
  await page.getByTestId("prof-save").click();
  await expect(page.getByTestId("pa-ok")).toBeVisible({ timeout: 30_000 });
  await reloadSignedIn(page);
  await openTab(page, "account");
  const row2 = page.getByTestId("prof-row").filter({ hasText: "Lakshmi Agetest" });
  await expect(row2).toContainText(`${a4} years`);
  if (await row2.getByTestId("prof-select").count()) await row2.getByTestId("prof-select").click();
  await row2.getByTestId("prof-current").click();
  await expect(page.getByTestId("prof-dob")).toHaveValue("1970-01-02", { timeout: 30_000 });
  await expect(page.getByTestId("prof-age")).toHaveValue(String(a4));
  expect(errors).toEqual([]);
});
