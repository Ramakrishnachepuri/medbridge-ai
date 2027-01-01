// P2 homepage, unified sign-in and simplified onboarding (owner-approved assessment 2026-12-28, sections 2, 4, 5, 9,
// 12, 13, 14; decisions 4, 6, 7; mockups 01 to 07) end to end on the production build (dist-demo, built with
// Cloudflare's published TEST site key as in the CI e2e-saas jobs), with Turnstile ON and a single-use fake siteverify
// (authStandIn.ts). Runs on every e2e-saas project (desktop Chromium, Firefox, WebKit, Pixel 7, iPhone 13, iPad).
// EN, TE and HI. Synthetic @example.test people only.
import { expect, type Page, test } from "@playwright/test";
import { acceptNotice, api, emailCode, fillCreate, googleCode, PAGE, PASSWORD, press, ready } from "./authStandIn";

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function tall(page: Page, testId: string) {
  const b = (await page.getByTestId(testId).boundingBox())!;
  expect(b.height, `${testId} touch height`).toBeGreaterThanOrEqual(44);
  expect(b.x, `${testId} left`).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width, `${testId} right`).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}
async function countingDown(page: Page, testId: string) {
  await expect(page.getByTestId(testId)).toBeDisabled();
  await expect(page.getByTestId(testId)).toHaveText(/^Send a new code in (1:00|0:[0-5]\d)$/);
}

test.describe("P2 home page (section 2, decision 6, mockup 01)", () => {
  test("one Sign in (header), Get started above the fold, the open pilot line from the server, three journeys", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "open");
    await expect(page.getByTestId("landing-status")).toHaveText("Pilot open: anyone can create a test account until 2027-01-26 (IST).");
    // WS2 (owner D3 2026-12-31): the separate pilot line became the one small dismissible pilot notice at the top,
    // which ends by itself on 2027-01-26 (checked with a fixed clock in saas-ws2-frontdoor.spec.ts)
    await expect(page.getByTestId("landing-pilot-note")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/invitation/i);
    await expect(page.locator("a, button").filter({ hasText: /^Sign in$/ })).toHaveCount(1);
    await expect(page.getByTestId("landing-signin")).toBeInViewport();
    await expect(page.getByTestId("landing-hero-start")).toBeInViewport();
    await expect(page.getByTestId("landing-hero-start")).toHaveText("Get started");
    for (const gone of ["landing-hero-signin", "landing-hero-work", "landing-hero-partner", "landing-patients-cta", "landing-doctors-cta", "landing-clinics-cta", "landing-invite-only"]) await expect(page.getByTestId(gone), gone).toHaveCount(0);
    await expect(page.getByTestId("landing-journey-patient-cta")).toHaveAttribute("href", "/signin.html?start=patient");
    await expect(page.getByTestId("landing-journey-doctor-cta")).toHaveAttribute("href", "/signin.html?join=doctor");
    await expect(page.getByTestId("landing-journey-clinic-cta")).toHaveAttribute("href", "/signin.html?join=clinic");
    for (const id of ["landing-signin", "landing-hero-start", "landing-journey-patient-cta", "landing-journey-doctor-cta", "landing-journey-clinic-cta"]) {
      await page.getByTestId(id).scrollIntoViewIfNeeded();
      await tall(page, id);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // WS2 (owner D2 2026-12-31): real product screens and two licensed photos, all served by this site
    for (const src of await page.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).getAttribute("src")))) expect(src).toMatch(/^\/home\//);
    await expect(page.locator("body")).not.toContainText(/[\u2013\u2014]|HIPAA|DPDP|ABDM/);
  });

  test("the API waking: 'Checking...' first, then the open line; Get started works", async ({ page }) => {
    const S = await api(page, { optionsDown: 1 });
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", /checking|open/);
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "open", { timeout: 20_000 });
    expect(S.optionsCalls).toBe(2);
    await page.getByTestId("landing-hero-start").click();
    await expect(page.getByTestId("auth-start-screen")).toBeVisible();
  });

  test("closed and by invitation: the line says so (no fixed 'invitation only' line)", async ({ page }) => {
    await api(page, { options: { open_pilot: false, open_pilot_until: null, invite_pilot: false, registration: "off" } });
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "closed");
    await expect(page.getByTestId("landing-status")).toHaveText("New accounts are closed right now. If you already have an account, please sign in.");
    await expect(page.getByTestId("landing-pilot-note")).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(page, { options: { open_pilot: false, open_pilot_until: null, invite_pilot: true } });
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "invite");
    await expect(page.getByTestId("landing-status")).toHaveText("By invitation: open the link in your invitation email to create an account.");
  });

  test("Telugu and Hindi: Get started, the journeys and the status line", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "open");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-te").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-hero-start")).toHaveText("ప్రారంభించండి");
    await expect(page.getByTestId("landing-status")).toHaveText("పైలట్ తెరిచి ఉంది: 2027-01-26 (IST) వరకు ఎవరైనా పరీక్ష ఖాతా తెరవవచ్చు.");
    await expect(page.getByTestId("landing-journey-patient-cta")).toHaveText("రోగి ఖాతా తెరవండి");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-hi").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-hero-start")).toHaveText("शुरू करें");
    await expect(page.getByTestId("landing-journey-clinic-cta")).toHaveText("अपना क्लिनिक पंजीकृत करें");
    await expect(page.locator("a, button").filter({ hasText: /^साइन इन$/ })).toHaveCount(1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("P2 patient journey: Get started, the chooser, sign-up with the step bar, the code countdown", () => {
  test("Get started > patient > email: step 1 of 3, the code with its countdown, the pilot notice, the patient workspace", async ({ page }) => {
    const S = await api(page);
    await page.clock.install();
    await page.goto("./");
    await page.getByTestId("landing-hero-start").click();
    await expect(page).toHaveURL(/\/signin\.html\?start$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("How will you use MedBridge?");
    await expect(page.getByTestId("auth-start-patient")).toHaveAttribute("aria-checked", "true");
    await tall(page, "auth-start-continue");
    await page.getByTestId("auth-start-continue").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your patient account");
    await expect(page.getByTestId("auth-create-steps")).toHaveText("Step 1 of 3: your account. Then confirm your email, then the pilot notice.");
    await expect(page.getByTestId("auth-create-screen")).not.toContainText("join by invitation");
    await ready(page);
    await fillCreate(page, "asha.p2@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    await expect(page.getByTestId("auth-sent-to")).toContainText("asha.p2@example.test");
    await countingDown(page, "auth-resend");
    await expect(page.getByTestId("auth-code-life")).toHaveText("The code works for 10 minutes. Only the newest code works. You can ask for 3 codes in 15 minutes.");
    S.advance(61_000);
    await page.clock.fastForward(61_000);
    await expect(page.getByTestId("auth-resend")).toHaveText("Send a new code");
    await press(page, "auth-resend", "/auth/register/resend");
    await countingDown(page, "auth-resend");
    expect(S.codesTo("asha.p2@example.test")).toBe(2);
    await emailCode(page, S, "asha.p2@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page);
    expect(S.accounts.get("asha.p2@example.test")).toMatchObject({ kind: "patient" });
  });

  test("the home page patient card opens the patient sign-up straight away; Change role and Sign in from there", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await page.getByTestId("landing-journey-patient-cta").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your patient account");
    await page.getByTestId("auth-change-role").click();
    await expect(page.getByTestId("auth-start-screen")).toBeVisible();
    await page.getByTestId("auth-start-signin").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
  });
});

test.describe("P2 doctor and clinic journeys (sections 4, 5; mockups 05, 06)", () => {
  test("doctor from the home page card: the dedicated screen (no password form), Google with the check, the code, the application in pilot words", async ({ page }) => {
    const S = await api(page, { googleEmail: "dr.p2@example.test" });
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "open");
    await page.getByTestId("landing-journey-doctor-cta").click();
    await expect(page).toHaveURL(/\/signin\.html\?join=doctor$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Apply to join MedBridge as a doctor");
    await expect(page.getByTestId("auth-apply-steps").locator("li")).toHaveCount(4);
    for (const gone of ["auth-password", "auth-email", "auth-forgot", "auth-submit", "auth-create"]) await expect(page.getByTestId(gone), gone).toHaveCount(0);
    await expect(page.getByTestId("auth-join-lead")).toHaveText("Your application account has no access to patients until our team approves you. During the pilot, you confirm each sign-in with a code from your email.");
    await expect(page.getByTestId("auth-apply-screen")).not.toContainText(/authenticator/i);
    await ready(page);
    await page.getByTestId("auth-google").click();
    await expect(page.getByText("Please tick that you agree first.")).toBeVisible();
    await page.getByTestId("auth-join-terms").check();
    await page.getByTestId("auth-google").click();
    await googleCode(page, S, "dr.p2@example.test");
    expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toMatchObject({ accept_terms: true, intent: "doctor", turnstile: expect.stringMatching(/^fresh-/) });
    await expect(page).toHaveURL(PAGE.applicant);
    await acceptNotice(page);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    await expect(page.getByTestId("onb-workspace")).toContainText("During the pilot, you confirm each sign-in with a code from your email.");
    await expect(page.getByTestId("onb-workspace")).not.toContainText(/authenticator/i);
    await expect(page.getByTestId("onb-step-mfa")).toHaveCount(0);
    expect(S.accounts.get("dr.p2@example.test")).toMatchObject({ kind: "applicant", workspaces: [] });
  });

  test("clinic through Get started: the authorised-to-register agreement, Apply with email instead, the code, the application", async ({ page }) => {
    const S = await api(page);
    await page.goto("./signin.html?start");
    await page.getByTestId("auth-start-clinic").click();
    await page.getByTestId("auth-start-continue").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Apply to bring your clinic to MedBridge");
    await expect(page.getByText("I agree to the Terms and Privacy notice, and I am authorised to register this clinic")).toBeVisible();
    await page.getByTestId("auth-join-terms").check();
    await tall(page, "auth-join-email");
    await ready(page); // the check on the join box has its token, so nothing above the button moves while it is pressed
    await page.getByTestId("auth-join-email").click();
    await expect(page.getByTestId("auth-create-steps")).toHaveText("Step 1 of 4: your account with email. Then confirm your email, add your details and send.");
    await expect(page.getByTestId("auth-google")).toHaveCount(0); // Google was on the step before
    await expect(page.getByTestId("auth-terms")).toBeChecked();
    await ready(page);
    await page.getByTestId("auth-name").fill("Clinic Owner Synthetic");
    await page.getByTestId("auth-create-email").fill("clinic.p2@example.test");
    await page.getByTestId("auth-create-password").fill(PASSWORD);
    await press(page, "auth-create-submit", "/auth/register/start");
    expect((S.calls.find((c) => c.path === "/auth/register/start")!.body as Record<string, unknown>).intent).toBe("clinic");
    await emailCode(page, S, "clinic.p2@example.test");
    await expect(page).toHaveURL(PAGE.applicant);
    await acceptNotice(page);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    await expect(page.getByTestId("onb-workspace")).not.toContainText(/authenticator/i);
  });

  test("Telugu: the chooser and the doctor screen; Back and Change role keep the person on their journey", async ({ page }) => {
    await api(page);
    await page.goto("./signin.html?start");
    await page.getByTestId("signin-lang-te").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("మీరు MedBridgeను ఎలా వాడతారు?");
    await page.getByTestId("auth-start-doctor").click();
    await page.getByTestId("auth-start-continue").click();
    await expect(page.getByTestId("auth-join-email")).toHaveText("బదులుగా ఈమెయిల్‌తో దరఖాస్తు చేయండి");
    await ready(page); // the check on the join box has its token, so nothing above the button moves while it is pressed
    await page.getByTestId("auth-join-email").click();
    await page.getByTestId("auth-back-apply").click();
    await expect(page.getByTestId("auth-join")).toHaveAttribute("data-join", "doctor");
    await page.getByTestId("auth-change-role").click();
    await expect(page.getByTestId("auth-start-doctor")).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("P2 unified sign-in (section 9, mockup 03)", () => {
  test("Sign in: one primary button, no application box, the next-step line; the code countdown; the workspace", async ({ page }) => {
    const S = await api(page);
    await page.clock.install();
    S.add("patient", "pat.p2@example.test");
    await page.goto("./signin.html");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    await expect(page.getByTestId("auth-join")).toHaveCount(0);
    await expect(page.getByTestId("auth-turnstile")).toHaveCount(0);
    await expect(page.locator('button[type="submit"]')).toHaveCount(1);
    await expect(page.getByTestId("auth-signin-next")).toHaveText("Next we email you a 6-digit code. Then you choose a workspace if you have more than one.");
    await expect(page.getByTestId("auth-create")).toHaveText("Get started");
    await tall(page, "auth-submit");
    await page.getByTestId("auth-email").fill("pat.p2@example.test");
    await page.getByTestId("auth-password").fill(PASSWORD);
    await page.getByTestId("auth-submit").click();
    await expect(page.getByTestId("auth-code")).toBeVisible();
    await countingDown(page, "auth-code-resend");
    await expect(page.getByTestId("auth-code-tips")).toHaveText("The code works for 10 minutes. Only the newest code works. Not there? Check Spam and Promotions.");
    await page.clock.fastForward(2_000);
    await expect(page.getByTestId("auth-code-resend")).toHaveText(/^Send a new code in 0:[0-5]\d$/);
    await googleCode(page, S, "pat.p2@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    expect(S.siteverify).toEqual([]);
  });

  test("Hindi sign-in words", async ({ page }) => {
    await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("signin-lang-hi").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("साइन इन");
    await expect(page.getByTestId("auth-create")).toHaveText("शुरू करें");
    await expect(page.getByTestId("auth-signin-next")).toContainText("6 अंकों का कोड");
  });
});

test.describe("P2 workspace pages while the API wakes (section 12)", () => {
  test("patient page: the waking line, then the sign-in (never the old dev sign-in)", async ({ page }) => {
    const S = await api(page, { optionsDown: 2 });
    const sawWaking = page.getByTestId("ws-waking").waitFor({ timeout: 20_000 }).then(() => true, () => false);
    await page.goto("./patient.html");
    await expect(page.getByTestId("auth-signin")).toBeVisible({ timeout: 25_000 });
    expect(await sawWaking).toBe(true);
    expect(S.optionsCalls).toBe(3);
    await expect(page.getByTestId("signin-email")).toHaveCount(0);
  });
});

test.describe("P2 sizes: small phone, phone, tablet, desktop (sections 13, 14)", () => {
  for (const size of [{ name: "small phone", width: 320, height: 640 }, { name: "phone", width: 390, height: 844 }, { name: "tablet", width: 820, height: 1180 }, { name: "desktop", width: 1440, height: 900 }]) {
    test(`${size.name} ${size.width}x${size.height}: home, chooser, doctor step, patient sign-up and sign-in fit with 44 px targets`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await api(page);
      await page.goto("./");
      await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "open");
      await expect(page.getByTestId("landing-hero-start")).toBeInViewport();
      expect(await overflow(page), "home").toBeLessThanOrEqual(0);
      await tall(page, "landing-hero-start");
      await page.goto("./signin.html?start");
      await expect(page.getByTestId("auth-start-screen")).toBeVisible();
      expect(await overflow(page), "chooser").toBeLessThanOrEqual(0);
      for (const id of ["auth-start-patient", "auth-start-doctor", "auth-start-clinic", "auth-start-continue"]) await tall(page, id);
      await page.getByTestId("auth-start-doctor").click();
      await page.getByTestId("auth-start-continue").click();
      await expect(page.getByTestId("auth-apply-screen")).toBeVisible();
      expect(await overflow(page), "doctor step").toBeLessThanOrEqual(0);
      for (const id of ["auth-google", "auth-join-email", "auth-change-role"]) await tall(page, id);
      await page.goto("./signin.html?start=patient");
      await expect(page.getByTestId("auth-create-screen")).toBeVisible();
      expect(await overflow(page), "sign-up").toBeLessThanOrEqual(0);
      await tall(page, "auth-create-submit");
      await page.goto("./signin.html");
      await expect(page.getByTestId("auth-signin")).toBeVisible();
      expect(await overflow(page), "sign-in").toBeLessThanOrEqual(0);
      await tall(page, "auth-submit");
    });
  }
});
