// M10 Phase 2a: the sign-in and account screens of the redesign (mockups a-*) on the review build, at
// 390x844, 820x1180 and 1440x900 (desktop Chromium, npm run test:e2e:review: PW_BROWSERS=chromium).
// 1. Every flag off (the review API as deployed): the site root is today's review sign-in (email, password
//    and authenticator code in one step), drawn in the new style; no Google, passkey or Create an account.
// 2. With the flags on (GET /auth/options and the new auth routes answered by this test, synthetic only),
//    each screen and the result of each press is on screen (toBeInViewport, e2e-saas/inView.ts).
// 3. FR-19 against the real API: a consent change after the 5-minute window asks "Confirm it is you" and the
//    change goes through once the authenticator code is entered.
// The app-shell service worker is blocked here, so Playwright sees every request (P1 report, open item 3).
// Screenshots for the mockup comparison go to M10_SHOTS (local runs only).
import type { Page, Route } from "@playwright/test";
import { expect, reviewSessions, test } from "./fixtures";
import { expectInView, SIZES, type SizeName } from "../e2e-saas/inView";
import { AUTH_TEXT } from "../src/saas/auth/authText";
import { accounts, claimCode } from "./creds";
import { openPrivacy } from "../e2e-saas/patient";

test.use({ serviceWorkers: "block" });
const SHOTS = process.env.M10_SHOTS;
const shot = async (page: Page, name: string, size: SizeName) => (SHOTS ? void (await page.screenshot({ path: `${SHOTS}/${size}/${name}.png`, fullPage: true })) : undefined);
const T = (k: keyof typeof AUTH_TEXT) => AUTH_TEXT[k][0];
const ON = { google: { enabled: true, client_id: "e2e-client.apps.example.test" }, registration: "public", password_sign_in: true, password_reset: true, passkeys: { enabled: true, rp_id: "127.0.0.1" }, google_calendar: false };
const json = (r: Route, status: number, body: unknown) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The new auth routes, answered here (the review API keeps every flag off). */
async function flagsOn(page: Page) {
  const seen: string[] = [];
  await page.route("**/api/v2/auth/**", async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    const body = (r.request().postDataJSON?.() ?? {}) as Record<string, unknown>;
    seen.push(path);
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/password/login") return String(body.email).startsWith("kiran") ? json(r, 200, { step: "verify", flow_id: "f1", methods: ["totp", "passkey"], reasons: ["staff_mfa"], expires_in: 600 }) : json(r, 400, { error: "login_invalid", message: "x" });
    if (path === "/auth/login/verify") return json(r, 400, { error: "code_invalid", message: "x" });
    if (path === "/auth/register/start") return json(r, 202, { flow_id: "r1", expires_in: 600, message: "x" });
    // P1 (D1, 2026-12-28): Send a new code on the sign-up code screen is POST /auth/register/resend (no second Turnstile)
    if (path === "/auth/register/resend") return json(r, 200, { ok: true, expires_in: 600, resend_after: 60, message: "x" });
    if (path === "/auth/register/verify") return json(r, 200, { access_token: "e2e-only", csrf_token: "e2e-only", aal: "aal1", mfa: "not_required" });
    if (path === "/auth/password/forgot") return json(r, 202, { flow_id: "p1", expires_in: 900, message: "x" });
    if (path === "/auth/password/reset") return json(r, 200, { ok: true });
    if (path === "/auth/google/nonce") return json(r, 200, { nonce: "n1", client_id: ON.google.client_id });
    if (path === "/auth/google/signin") return json(r, 200, { step: "link_required", link_ticket: "t1", message: "This email already has a MedBridge account. Sign in with your password first, then link Google." });
    return r.fallback(); // /auth/session and the rest: the real review API
  });
  // Google's own chooser, stood in for here (no request leaves for Google)
  await page.addInitScript(() => {
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: (o: { callback: (r: { credential: string }) => void }) => setTimeout(() => o.callback({ credential: "e2e.fake.jwt" }), 0), prompt: () => {} } } };
  });
  return seen;
}
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const size of Object.keys(SIZES) as SizeName[]) {
  test.describe(`${size} ${SIZES[size].width}x${SIZES[size].height}`, () => {
    test.use({ viewport: SIZES[size] });

    test("every flag off: today's review sign-in in the new style, nothing new offered", async ({ page }) => {
      const options: number[] = [];
      page.on("response", (r) => r.url().endsWith("/api/v2/auth/options") && options.push(r.status()));
      await page.goto("/");
      await expect(page.getByTestId("review-email")).toBeVisible({ timeout: 30_000 });
      expect(options.length).toBe(1); // asked once; the review API answers with every flag off
      for (const id of ["review-password", "review-code", "review-submit", "signin-brand"]) await expectInView(page.getByTestId(id));
      for (const id of ["auth-google", "auth-passkey", "auth-create", "auth-forgot", "signin-ai-note"]) await expect(page.getByTestId(id)).toHaveCount(0);
      await expect(page.getByTestId("signin-brand")).toHaveCSS("color", "rgb(128, 0, 32)");
      await expect(page.locator("body")).not.toContainText(/RSPRS|Powered by/);
      await noSideways(page);
      await shot(page, "review-signin", size);
      // the landing page of the review build: Sign in only, never Get started (invitation only)
      await page.goto("/welcome.html");
      await expect(page.getByTestId("landing-get-started")).toHaveCount(0);
      await expect(page.getByTestId("landing-hero-start")).toHaveCount(0);
      await expect(page.getByTestId("landing-hero-signin")).toHaveAttribute("href", "/");
      await expectInView(page.getByTestId("landing-invite-only"));
      await shot(page, "landing-review", size);
    });

    test("a-signin, a-code, a-passkey: what each press shows is on screen", async ({ page }) => {
      await flagsOn(page);
      await page.goto("/");
      await expect(page.getByTestId("auth-signin")).toBeVisible({ timeout: 30_000 });
      for (const id of ["auth-google", "auth-email", "auth-password", "auth-forgot", "auth-submit"]) await expectInView(page.getByTestId(id));
      await expect(page.getByTestId("auth-passkey")).toBeVisible();
      await expect(page.getByTestId("auth-create")).toBeVisible();
      await shot(page, "a-signin", size);
      // a wrong password: neutral words, next to the form
      await page.getByTestId("auth-email").fill("nobody@example.test");
      await page.getByTestId("auth-password").fill("not-the-password");
      await page.getByTestId("auth-submit").click();
      await expect(page.getByTestId("auth-signin-error")).toHaveText(T("badLogin"));
      await expectInView(page.getByTestId("auth-signin-error"));
      // Google: an existing address must be linked after its own sign-in
      await page.getByTestId("auth-google").click();
      await expectInView(page.getByTestId("auth-info"));
      // the eye shows the password
      await page.getByTestId("auth-password-eye").click();
      await expect(page.getByTestId("auth-password")).toHaveAttribute("type", "text");
      // a doctor: the code step, authenticator or passkey, never an email code
      await page.getByTestId("auth-email").fill("kiran.doctor@example.test");
      await page.getByTestId("auth-password").fill("e2e-only-password");
      await page.getByTestId("auth-submit").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("codeTitle"));
      await expectInView(page.getByTestId("auth-code"));
      await expect(page.getByTestId("auth-email-code")).toHaveCount(0);
      await expectInView(page.getByTestId("auth-code-passkey"));
      await shot(page, "a-code", size);
      await page.getByTestId("auth-code").fill("000000");
      await page.getByTestId("auth-verify").click();
      await expect(page.getByTestId("auth-error")).toHaveText(T("codeBad"));
      await expectInView(page.getByTestId("auth-error"));
      await page.getByTestId("auth-lost").locator("summary").click();
      await expectInView(page.getByTestId("auth-lost-text"));
      await expect(page.getByTestId("auth-lost-text")).toHaveText(T("lostStaff"));
      // passkey sign-in screen and back
      await page.goto("/");
      await page.getByTestId("auth-passkey").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("passkeyTitle"));
      await expectInView(page.getByTestId("auth-passkey-go"));
      await shot(page, "a-passkey", size);
      await page.getByTestId("auth-use-email").click();
      await expectInView(page.getByTestId("auth-email"));
      await noSideways(page);
    });

    test("a-create, a-create-verify, a-create-passkey, a-forgot, a-forgot-sent, a-forgot-reset", async ({ page }) => {
      const seen = await flagsOn(page);
      await page.clock.install(); // P2: the page clock moves past the 60 s countdown on Send a new code below
      await page.goto("/");
      await page.getByTestId("auth-create").click();
      // P2 (mockup 04): a patient's own sign-up says so; doctors and clinics are not offered here, so no role chooser
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("patientCreateTitle"));
      await expect(page.getByTestId("auth-create-steps")).toHaveAttribute("data-step", "1");
      await expectInView(page.getByTestId("auth-google"));
      await shot(page, "a-create", size);
      await page.getByTestId("auth-name").fill("Asha");
      await page.getByTestId("auth-create-email").fill("asha.new@example.test");
      await page.getByTestId("auth-create-password").fill("e2e-only-long-password");
      await page.getByTestId("auth-create-submit").click();
      await expectInView(page.getByTestId("auth-error")); // the terms box first
      await page.getByTestId("auth-terms").check();
      await page.getByTestId("auth-create-submit").click();
      // P1 (D4, D5): the full address just typed (a typo is visible), neutral words; no longer the masked address
      await expect(page.getByTestId("auth-sent-to")).toHaveText(T("regSentTo").replace("{email}", "asha.new@example.test"));
      await expectInView(page.getByTestId("auth-change-address"));
      await expectInView(page.getByTestId("auth-verify-code"));
      await shot(page, "a-create-verify", size);
      // P2: Send a new code first counts down from a minute (disabled, with its words), then works
      await expect(page.getByTestId("auth-resend")).toBeDisabled();
      await expect(page.getByTestId("auth-resend")).toHaveText(/^Send a new code in (1:00|0:[0-5]\d)$/);
      expect(seen).not.toContain("/auth/register/resend");
      await page.clock.fastForward(61_000);
      await expect(page.getByTestId("auth-resend")).toBeEnabled();
      await page.getByTestId("auth-resend").click();
      await expectInView(page.getByTestId("auth-resent"));
      await expect(page.getByTestId("auth-resent")).toHaveText(T("regResent"));
      expect(seen.filter((x) => x === "/auth/register/start")).toHaveLength(1); // P1 (D1): the resend never starts the sign-up again
      expect(seen).toContain("/auth/register/resend");
      await page.getByTestId("auth-verify-code").fill("246810");
      await page.getByTestId("auth-verify-submit").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("easierTitle"));
      await expectInView(page.getByTestId("auth-add-passkey"));
      await expectInView(page.getByTestId("auth-not-now"));
      await shot(page, "a-create-passkey", size);
      expect(seen).toContain("/auth/register/verify");
      // forgot password
      await page.goto("/");
      await page.getByTestId("auth-forgot").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("resetTitle"));
      await shot(page, "a-forgot", size);
      await page.getByTestId("auth-forgot-email").fill("asha.patient@example.test");
      await page.getByTestId("auth-forgot-submit").click();
      await expect(page.getByTestId("auth-sent")).toHaveText(T("sentBody"));
      // M14: the sent screen promises no code, link or time (the email says what to do, for every role)
      await expect(page.getByTestId("auth-sent")).not.toContainText("15 minutes");
      await expect(page.getByTestId("auth-sent")).not.toContainText("link");
      await expectInView(page.getByTestId("auth-sent"));
      await expectInView(page.getByTestId("auth-sent-staff"));
      await expect(page.getByTestId("auth-have-code")).toHaveText(T("haveCode"));
      await shot(page, "a-forgot-sent", size);
      await page.getByTestId("auth-have-code").click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(T("newPwTitle"));
      await expect(page.getByTestId("auth-reset-staff")).toHaveText(T("resetStaff"));
      await shot(page, "a-forgot-reset", size);
      await page.getByTestId("auth-reset-code").fill("135790");
      await page.getByTestId("auth-new-password").fill("e2e-only-new-password");
      await page.getByTestId("auth-new-password2").fill("e2e-only-new-password");
      await page.getByTestId("auth-reset-submit").click();
      await expectInView(page.getByTestId("auth-reset-done"));
      await expect(page.getByTestId("auth-reset-done")).toContainText(T("saved"));
      await noSideways(page);
    });
  });
}

test("FR-19 on the real API: a consent change after the 5-minute window asks Confirm it is you, then goes through", async ({ page }) => {
  const asha = accounts()["asha.patient@example.test"];
  await page.goto("/patient.html");
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("review-email").fill(asha.email);
  await page.getByTestId("review-password").fill(asha.password);
  await page.getByTestId("review-code").fill(await claimCode(asha));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  reviewSessions(asha.email, "stale"); // the sign-in codes were entered more than 5 minutes ago
  const withdraws: number[] = [];
  page.on("response", (r) => /\/patient\/consents\/[^/]+\/withdraw$/.test(r.url()) && withdraws.push(r.status()));
  // M10 Phase 2b (approved p-profile, p-privacy): Profile lists Privacy as a row, and Privacy lists
  // "Consents" as a row that opens its own screen (no level-2 switch any more)
  await openPrivacy(page, "consents");
  await expect(page.getByTestId("pa-consents")).toBeVisible();
  const row = page.getByTestId("pa-consent").filter({ has: page.getByTestId("pa-consent-withdraw") }).first();
  await row.getByTestId("pa-consent-withdraw").click();
  await page.getByTestId("pa-withdraw-yes").click();
  await expectInView(page.getByTestId("stepup-sheet"));
  await expect.poll(() => withdraws).toEqual([403]);
  await page.getByTestId("stepup-code").click();
  await page.getByTestId("stepup-code-input").fill(await claimCode(asha));
  await page.getByTestId("stepup-check").click();
  await expect(page.getByTestId("stepup-sheet")).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => withdraws).toEqual([403, 200]);
  await expectInView(page.getByTestId("pa-ok"));
});
