// M10 UAT defects found by the local automated UAT on 6d2caca (2026-12-18), against the real SaaS API in review
// mode and the review build's HTTP adapters (the demo-env PGlite adapters did not show P1). Each test starts on
// its own fresh copy of the synthetic database (fixtures.ts), so the final deletion below reaches no other test.
//   P1  Profile > Privacy > Delete opened a white screen (a detached call of restore.deletionExceptions)
//   P2 P5 the delete request needs the identity check, and the final deletion leaves an empty workspace
//   E4  "What is dengue fever and how is it treated?" after "What is fever?" was answered with the Fever page
//   M1 to M3 signing in at the site root and going offline disabled the whole workspace under the sign-in notice
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode, wrongCode } from "./creds";
import { openTab } from "../e2e-saas/nav";

const ASHA = "asha.patient@example.test";

async function signInAtRoot(page: Page) {
  const a = accounts()[ASHA];
  await page.goto("/");
  await expect(page.getByTestId("review-common-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("ws-nav").locator("[data-nav-item]").first()).toBeVisible({ timeout: 45_000 });
}

async function toDelete(page: Page) {
  await openTab(page, "privacy");
  await page.getByTestId("pa-privacy-row-delete").click();
  await expect(page.getByTestId("dr-section")).toBeVisible({ timeout: 30_000 });
}

async function ask(page: Page, q: string) {
  await page.getByTestId("pa-ask-input").fill(q);
  await page.getByTestId("pa-ask-submit").click();
  const yes = page.getByTestId("pa-ask-consent-yes");
  if (await yes.isVisible({ timeout: 1500 }).catch(() => false)) await yes.click();
  const turn = page.getByTestId("pa-ask-turn").last();
  await expect(turn.getByTestId("pa-ask-q")).toContainText(q, { timeout: 30_000 });
  const a = turn.getByTestId("pa-ask-answer");
  await expect(a).toBeVisible({ timeout: 60_000 });
  return a;
}

test("UAT P1 P2 P5: Delete opens with the server's exceptions (no white screen); the delete needs the identity check; delete all leaves an empty workspace", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await signInAtRoot(page);
  await toDelete(page);
  // P1: the seven exceptions from GET /patient/data-rights/exceptions, drawn without a page error
  await expect(page.getByTestId("dr-exception")).toHaveCount(7);
  for (const id of ["dr-open-items", "dr-delete-all", "dr-close-account", "dr-exceptions"]) await expect(page.getByTestId(id)).toBeVisible();
  expect(errors).toEqual([]);
  // P2: refused without the identity check and with a wrong code
  await page.getByTestId("dr-delete-all").click();
  const dlg = page.getByTestId("dr-confirm");
  await expect(dlg).toBeVisible();
  await page.getByTestId("dr-word").fill("DELETE");
  await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled();
  await page.getByTestId("dr-reauth-send").click();
  await page.getByTestId("dr-reauth-code").fill(wrongCode(accounts()[ASHA]));
  await page.getByTestId("dr-reauth-check").click();
  await expect(page.getByTestId("dr-confirm-err")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled();
  await page.getByTestId("dr-reauth-code").fill(await claimCode(accounts()[ASHA]));
  await page.getByTestId("dr-reauth-check").click();
  await expect(page.getByTestId("dr-reauth-ok")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("dr-confirm-yes")).toBeEnabled();
  // P5: the final deletion (this test's own synthetic database copy only)
  await page.getByTestId("dr-confirm-yes").click();
  await expect(dlg).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  // Delete all removes the profile too, so the workspace opens on the first-profile form: nothing of Asha's is left
  await expect(page.getByTestId("prof-first")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("prof-first").getByRole("textbox").first()).toHaveValue("");
  expect(errors).toEqual([]);
});

test("UAT E4: dengue after fever is not covered (never the Fever page as a follow-up); a question about fever still follows on", async ({ page }) => {
  await signInAtRoot(page);
  await openTab(page, "ask");
  const a1 = await ask(page, "What is fever?");
  await expect(a1).toHaveAttribute("data-kind", "library");
  const a2 = await ask(page, "What is dengue fever and how is it treated?");
  await expect(a2).toHaveAttribute("data-kind", "not_covered");
  await expect(a2.getByTestId("pa-ask-citations")).toHaveCount(0);
  await expect(a2).not.toContainText(/aspirin/i);
  await expect(page.getByTestId("pa-ask-turn").last().getByTestId("pa-ask-followup")).toHaveCount(0);
  const a3 = await ask(page, "How is it treated?");
  await expect(a3).toHaveAttribute("data-kind", "library");
  await expect(a3.getByTestId("pa-ask-citations").getByRole("link").first()).toHaveAttribute("href", "https://medlineplus.gov/fever.html");
});

test("UAT M1 to M3: signed in at the site root, offline gates each tab as on patient.html, never the sign-in notice; back online works", async ({ page, context }) => {
  await signInAtRoot(page);
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("signin-offline-gate-notice")).toHaveCount(0);
  await expect(page.getByTestId("signin-offline-gate")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Signing in needs the internet");
  // the header and menu still work offline (they were disabled under the sign-in gate)
  await openTab(page, "ask");
  await expect(page.getByTestId("pa-ask-input")).toBeEnabled();
  await openTab(page, "records");
  const gate = page.locator('[data-testid="offline-gate"][data-offline="1"]').first();
  await expect(gate).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("main")).toContainText(/needs the internet/i);
  await context.setOffline(false);
  await expect(page.getByTestId("online-again")).toContainText("You are back online.", { timeout: 20_000 });
  await page.getByTestId("rec-tab-reports").click();
  await expect(page.getByTestId("pa-report").first()).toBeVisible({ timeout: 30_000 });
});
