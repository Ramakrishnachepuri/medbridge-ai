// M3 review site against the real SaaS API in review mode (playwright.review.config.ts).
// Each browser project signs in as its own invited synthetic account; the tablet shares the
// patient account with Chromium and only tries an unknown email. M9: every test starts on its own fresh
// copy of the database (fixtures.ts), so no sign-in try or rate-limit bucket carries over between tests;
// the limits (5 tries per 5 minutes per account, 30 per 15 minutes per IP) are unchanged.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { REVIEW_BANNER_TEXT, REVIEW_LOGIN_INVALID } from "../src/saas/reviewText";
import { st } from "../src/saas/signinText";
import { accounts, claimCode, codeAt, stepNow, wrongCode } from "./creds";
import { REVIEW_API_PORT } from "../playwright.review.config";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`; // the port the config started the API on (default 8766)

const PLAN: Record<string, { email: string; ws: "patient" | "family" | "doctor" | "admin"; wrongFactors: boolean }> = {
  chromium: { email: "asha.patient@example.test", ws: "patient", wrongFactors: true },
  mobile: { email: "meena.family@example.test", ws: "family", wrongFactors: true },
  firefox: { email: "kiran.doctor@example.test", ws: "doctor", wrongFactors: true },
  webkit: { email: "clinic.admin@example.test", ws: "admin", wrongFactors: true },
  iphone: { email: "platform.admin1@example.test", ws: "admin", wrongFactors: true },
  tablet: { email: "asha.patient@example.test", ws: "patient", wrongFactors: false },
};
const BURGUNDY = "rgb(128, 0, 32)";

function plan(name: string) {
  const p = PLAN[name];
  if (!p) throw new Error(`no review plan for project ${name}`);
  return { ...p, account: accounts()[p.email] };
}

async function fill(page: Page, email: string, password: string, code: string) {
  await page.getByTestId("review-email").fill(email);
  await page.getByTestId("review-password").fill(password);
  await page.getByTestId("review-code").fill(code);
  await page.getByTestId("review-submit").click();
}

async function expectRefused(page: Page) {
  const err = page.getByTestId("review-signin-error");
  await expect(err).toBeVisible({ timeout: 30_000 });
  await expect(err).toHaveText(REVIEW_LOGIN_INVALID);
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
  await expect(page.getByTestId("review-code")).toHaveValue(""); // the code is cleared after a refusal
}

test("review banner, MedBridge burgundy brand and the three-factor sign-in form", async ({ page }, info) => {
  const { ws } = plan(info.project.name);
  await page.goto(`/${ws}.html`);
  const banner = page.getByTestId("review-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText(REVIEW_BANNER_TEXT);
  await expect(banner).toHaveCSS("background-color", BURGUNDY);
  await expect(page).toHaveTitle(/^MedBridge review: /);
  const form = page.getByTestId("review-signin");
  await expect(form).toBeVisible();
  await expect(form).toContainText("MedBridge");
  await expect(form).not.toContainText("RSPRS"); // M10 BRAND-01: MedBridge alone
  await expect(page.getByTestId("review-password")).toHaveAttribute("type", "password");
  await expect(page.getByTestId("review-code")).toHaveAttribute("autocomplete", "one-time-code");
  await expect(page.getByTestId("review-submit")).toHaveCSS("background-color", BURGUNDY);
  // M10 Phase 2b (owner acceptance): filled and pressable before anything is typed; pressed empty, the
  // message sits under each field, the cursor goes to the first one and nothing is sent
  let posted = 0;
  await page.route("**/api/v2/auth/review/login", (route) => (posted++, route.continue()));
  await expect(page.getByTestId("review-submit")).toBeEnabled();
  await page.getByTestId("review-submit").click();
  for (const k of ["needEmail", "needPassword", "needCode"] as const) await expect(form).toContainText(st("en", k));
  await expect(page.getByTestId("review-email")).toBeFocused();
  await expect(page.getByTestId("review-code")).toHaveAttribute("aria-invalid", "true");
  expect(posted).toBe(0);
  await expect(page.getByTestId("signin-send")).toHaveCount(0); // no email-code sign-in on review
  await expect(page.getByTestId("demo-env-banner")).toHaveCount(0);
  await expect(page.getByTestId("role-switcher")).toHaveCount(0);
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("\u2014"); // no em dashes
  expect(text).not.toContain("MedBridge AI");
  // fits a narrow phone: nothing wider than the viewport
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("M9 WP-O: the review build's app-shell service worker is active and controls the page (these specs run with it)", async ({ page }, info) => {
  const { ws } = plan(info.project.name);
  await page.goto(`/${ws}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  const active = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL ?? "");
  expect(new URL(active).pathname).toBe("/sw.js");
  // M15 (CI #275, iPad WebKit): the first worker claims this first visit; that is never "a new version is ready"
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect(page.getByTestId("update-ready")).toHaveCount(0);
  // the next load of the page goes through the worker (a reload signs nobody out here: no one is signed in)
  await page.reload();
  await expect(page.getByTestId("review-signin")).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? "")).toBe(active);
  await expect(page.getByTestId("update-ready")).toHaveCount(0);
});

test("health and noindex headers from the API in review mode", async ({ request }) => {
  const r = await request.get(`${API}/api/v2/health`);
  expect(r.status()).toBe(200);
  expect(await r.json()).toEqual({ status: "ok", env: "review", database: "ok" });
  expect(r.headers()["x-robots-tag"]).toContain("noindex");
  const otp = await request.post(`${API}/api/v2/auth/otp/start`, { data: { email: "asha.patient@example.test" } });
  expect(otp.status()).toBe(404); // email codes are off on review
});

test("any wrong factor shows the same message and never says which one", async ({ page }, info) => {
  const { ws, account, wrongFactors } = plan(info.project.name);
  await page.goto(`/${ws}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  // a too-short password is refused by input validation (422) and must read the same
  await fill(page, account.email, "short", codeAt(account.secret, stepNow()));
  await expectRefused(page);
  // an email that is not invited
  await fill(page, "nobody.invited@example.test", account.password, codeAt(account.secret, stepNow()));
  await expectRefused(page);
  if (wrongFactors) {
    // wrong password with the right, current code (the code alone is not enough)
    await fill(page, account.email, `${account.password}x`, codeAt(account.secret, stepNow()));
    await expectRefused(page);
    // right password with a wrong code
    await fill(page, account.email, account.password, wrongCode(account));
    await expectRefused(page);
  }
});

test("email + password + authenticator code opens the workspace; sign out returns to sign-in", async ({ page }, info) => {
  const { ws, account } = plan(info.project.name);
  await page.goto(`/${ws}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  const code = await claimCode(account);
  await fill(page, account.email, account.password, code);
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge");
  await expect(page.getByTestId("review-banner")).toBeVisible();
  await expect(page.getByTestId("review-signin-error")).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
  await page.getByTestId("ws-signout").click();
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
});
