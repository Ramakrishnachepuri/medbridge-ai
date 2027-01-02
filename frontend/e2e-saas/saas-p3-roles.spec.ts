// P3 one account, several workspaces (owner-approved consolidated assessment 2026-12-28, section 6, mockup 08) end to
// end on the production build (dist-demo) against the auth stand-in API (authStandIn.ts, opt roles): My roles from a
// one-workspace account, Add a role (the same account applies), and Work with Us / Partner with Us with an account
// that already exists. Runs on every e2e-saas project (desktop Chromium, Firefox, WebKit, Pixel 7, iPhone 13, iPad).
// EN, TE and HI. Synthetic @example.test people only.
import { expect, type Page, test } from "@playwright/test";
import { type Api, api, googleCode, PAGE, PASSWORD, ready } from "./authStandIn";

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function signIn(page: Page, S: Api, email: string, from = "./signin.html") {
  if (from) await page.goto(from);
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill(PASSWORD);
  await page.getByTestId("auth-submit").click();
  await googleCode(page, S, email);
}

test.describe("P3 My roles and Add a role (section 6 items 1 and 2, mockup 08)", () => {
  test("a patient opens My roles (in Profile and settings, WS3), applies as a clinic with the same account, saves, goes back; EN, TE, HI", async ({ page }) => {
    const S = await api(page, { roles: true });
    S.add("patient", "pat.p3@example.test");
    await signIn(page, S, "pat.p3@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.getByTestId("ws-patient")).toBeVisible();
    // one workspace: no Switch workspace; WS3 (N4.1, D6): no My roles button in the header, My roles is in Profile and settings
    await expect(page.getByTestId("switch-workspace")).toHaveCount(0);
    await expect(page.getByTestId("ws-roles-button")).toHaveCount(0);
    await expect(page.getByTestId("ws-context").getByText("My roles")).toHaveCount(0);
    await expect(page.getByTestId("ws-profile-button")).toContainText("Profile and settings");
    const b = (await page.getByTestId("ws-profile-button").boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const before = S.calls.filter((c) => c.path === "/onboarding").length;
    await page.getByTestId("ws-profile-button").click();
    await expect(page.getByTestId("ws-profile-menu")).toBeVisible();
    await expect(page.getByTestId("ws-roles")).toContainText("My roles");
    await expect(page.getByTestId("ws-role-patient")).toHaveAttribute("data-state", "open");
    await expect(page.getByTestId("ws-role-apply-doctor")).toHaveAttribute("data-state", "none");
    await expect(page.getByTestId("ws-role-apply-clinic")).toHaveAttribute("data-state", "none");
    expect(S.calls.filter((c) => c.path === "/onboarding").length).toBe(before + 1); // read once, when the list opens
    await expect(page.getByTestId("ws-profile-menu")).not.toContainText(/[\u2013\u2014]/);
    await page.getByTestId("ws-role-apply-clinic-action").click();
    await expect(page.getByTestId("ws-profile-menu")).toHaveCount(0);
    await expect(page.getByTestId("add-role")).toHaveAttribute("data-kind", "clinic");
    await expect(page.getByTestId("onb-workspace")).toHaveAttribute("data-kind", "clinic");
    await expect(page.getByTestId("onb-kind-clinic")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("onb-workspace")).toContainText("You apply with this same account.");
    await page.getByTestId("onb-clinic_name").fill("Synthetic P3 Clinic");
    await page.getByTestId("onb-save").click();
    await expect(page.getByTestId("onb-info")).toBeVisible();
    expect(S.calls.some((c) => c.path === "/onboarding/clinic" && (c.body?.details as { clinic_name?: string })?.clinic_name === "Synthetic P3 Clinic")).toBe(true);
    expect(S.accounts.size).toBe(1); // still one account
    expect(S.calls.some((c) => c.path.startsWith("/auth/register"))).toBe(false);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId("add-role-back").click();
    await expect(page.getByTestId("add-role")).toHaveCount(0);
    await page.getByTestId("ws-profile-button").click();
    await expect(page.getByTestId("ws-role-apply-clinic")).toHaveAttribute("data-state", "draft");
    await expect(page.getByTestId("ws-role-apply-clinic-action")).toHaveText("Continue");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ws-profile-menu")).toHaveCount(0);
    // Telugu and Hindi
    await page.getByTestId("pa-lang").selectOption("te");
    await expect(page.getByTestId("ws-profile-button")).toContainText("ప్రొఫైల్, సెట్టింగ్‌లు");
    await page.getByTestId("ws-profile-button").click();
    await expect(page.getByTestId("ws-roles")).toContainText("నా పాత్రలు");
    await expect(page.getByTestId("ws-role-apply-doctor-action")).toHaveText("దరఖాస్తు చేయండి");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ws-profile-menu")).toHaveCount(0);
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("ws-profile-button")).toContainText("प्रोफ़ाइल और सेटिंग");
    await page.getByTestId("ws-profile-button").click();
    await expect(page.getByTestId("ws-roles")).toContainText("मेरी भूमिकाएँ");
    await expect(page.getByTestId("ws-role-apply-clinic-state")).toHaveText("ड्राफ़्ट सहेजा गया");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("P3 Work with Us and Partner with Us with an existing account (section 6 item 3)", () => {
  test("already signed in: Apply with this account opens the doctor application in the same account", async ({ page }) => {
    const S = await api(page, { roles: true });
    S.add("patient", "pat.join@example.test");
    await signIn(page, S, "pat.join@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await page.goto("./signin.html?join=doctor");
    await expect(page.getByTestId("signin-join-signed-in")).toBeVisible();
    await expect(page.getByTestId("signin-join-signed-in")).toContainText("You can apply with this same account");
    await expect(page.getByTestId("signin-join-apply")).toHaveText("Apply with this account");
    await page.getByTestId("signin-join-apply").click();
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.getByTestId("add-role")).toHaveAttribute("data-kind", "doctor");
    await expect(page.getByTestId("onb-kind-doctor")).toHaveAttribute("aria-pressed", "true");
    expect(S.accounts.size).toBe(1);
    // used once: a reload opens the workspace itself
    await page.reload();
    await expect(page.getByTestId("ws-patient")).toBeVisible();
    await expect(page.getByTestId("ws-profile-button")).toBeVisible();
    await expect(page.getByTestId("add-role")).toHaveCount(0);
  });

  test("Partner with Us, then 'Applied already? Sign in': the clinic application opens after sign-in (Telugu)", async ({ page }) => {
    const S = await api(page, { roles: true });
    S.add("patient", "pat.partner@example.test");
    await page.goto("./signin.html?join=clinic");
    await page.getByTestId("signin-lang-te").click();
    await expect(page.getByTestId("auth-join")).toHaveAttribute("data-join", "clinic");
    await ready(page); // the check on the join box has its token, so nothing above the link moves while it is pressed (CI #479 WebKit)
    await page.getByTestId("auth-apply-signin-link").click();
    await signIn(page, S, "pat.partner@example.test", "");
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.getByTestId("add-role")).toHaveAttribute("data-kind", "clinic");
    await expect(page.getByTestId("add-role")).toContainText("పాత్రను జోడించండి");
    await page.getByTestId("add-role-back").click();
    await expect(page.getByTestId("add-role")).toHaveCount(0);
    expect(S.accounts.size).toBe(1);
  });
});
