// GAPS (a), P3-5: the doctor and clinic application journeys after Continue with Google's redirect, end to end on the
// production build (dist-demo) against the auth stand-in API (authStandIn.ts). Google returns to /patient.html as in
// production (SAAS_GOOGLE_SIGNIN_REDIRECT_URI) and the callback answers the journey back as `apply` (accounts.with_apply).
// A new applicant lands on the application; a person with two workspaces opens the application without the role
// chooser, after Google and after the email sign-in on the common sign-in page. Synthetic @example.test people only.
import { expect, type Page, test } from "@playwright/test";
import { acceptNotice, type Api, api, googleCode, PAGE, PASSWORD, ready } from "./authStandIn";

/** A patient who is also a doctor at a clinic: two workspaces, both without an admin section. */
function twoWorkspaces(S: Api, email: string) {
  const a = S.add("patient", email);
  const d = S.add("doctor", "role.source@example.test");
  S.accounts.delete(d.email);
  a.workspaces = [...a.workspaces, ...d.workspaces];
  a.memberships = [...a.memberships, ...d.memberships];
  a.staff = true;
  return a;
}

async function googleJourney(page: Page, S: Api, join: "doctor" | "clinic", email: string) {
  await page.goto(`./signin.html?join=${join}`);
  await expect(page.getByTestId("auth-join")).toHaveAttribute("data-join", join);
  await ready(page);
  await page.getByTestId("auth-join-terms").check();
  await page.getByTestId("auth-google").click();
  await expect(page).toHaveURL(/\/patient\.html\?code=/); // Google's return, as in production
  await googleCode(page, S, email);
  expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toMatchObject({ accept_terms: true, intent: join });
}

test.describe("GAPS (a) application journeys after Google's redirect (P3-5)", () => {
  test("a new applicant through Work with Us and Google lands on the doctor application on patient.html", async ({ page }) => {
    const S = await api(page, { googleEmail: "dr.gaps@example.test", googleBack: "/patient.html" });
    await googleJourney(page, S, "doctor", "dr.gaps@example.test");
    await expect(page).toHaveURL(PAGE.applicant);
    await expect(page).not.toHaveURL(/[?&](code|state)=/);
    await acceptNotice(page);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    await expect(page.getByTestId("onb-kind-doctor")).toHaveAttribute("aria-pressed", "true");
    expect(S.accounts.get("dr.gaps@example.test")).toMatchObject({ kind: "applicant", workspaces: [] });
    expect(S.accounts.size).toBe(1);
  });

  test("a new applicant through Partner with Us and Google lands on the clinic application", async ({ page }) => {
    const S = await api(page, { googleEmail: "clinic.gaps@example.test", googleBack: "/patient.html" });
    await googleJourney(page, S, "clinic", "clinic.gaps@example.test");
    await expect(page).toHaveURL(PAGE.applicant);
    await acceptNotice(page);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    await expect(page.getByTestId("onb-kind-clinic")).toHaveAttribute("aria-pressed", "true");
  });

  test("a two-workspace account through Partner with Us and Google opens the clinic application, no role chooser", async ({ page }) => {
    const S = await api(page, { roles: true, googleEmail: "two.gaps@example.test", googleBack: "/patient.html" });
    twoWorkspaces(S, "two.gaps@example.test");
    await googleJourney(page, S, "clinic", "two.gaps@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.getByTestId("role-chooser")).toHaveCount(0);
    await expect(page.getByTestId("add-role")).toHaveAttribute("data-kind", "clinic");
    await expect(page.getByTestId("onb-kind-clinic")).toHaveAttribute("aria-pressed", "true");
    expect(S.accounts.size).toBe(1);
    // read once: a reload opens the workspace itself
    await page.reload();
    await expect(page.getByTestId("ws-patient")).toBeVisible();
    await expect(page.getByTestId("switch-workspace")).toBeVisible(); // two workspaces: Switch workspace, no chooser first
    await expect(page.getByTestId("add-role")).toHaveCount(0);
  });
});

test.describe("GAPS (a) common sign-in page, a two-workspace account with an application journey (P3-5)", () => {
  test("Work with Us, then 'Applied already? Sign in' with email: the doctor application opens, no role chooser", async ({ page }) => {
    const S = await api(page, { roles: true });
    twoWorkspaces(S, "two.email@example.test");
    await page.goto("./signin.html?join=doctor");
    await ready(page); // the check on the join box has its token, so nothing above the link moves while it is pressed (CI #479 WebKit)
    await page.getByTestId("auth-apply-signin-link").click();
    await page.getByTestId("auth-email").fill("two.email@example.test");
    await page.getByTestId("auth-password").fill(PASSWORD);
    await page.getByTestId("auth-submit").click();
    await googleCode(page, S, "two.email@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.getByTestId("role-chooser")).toHaveCount(0);
    await expect(page.getByTestId("add-role")).toHaveAttribute("data-kind", "doctor");
    await expect(page.getByTestId("onb-kind-doctor")).toHaveAttribute("aria-pressed", "true");
  });

  test("without a journey the same account still gets the role chooser", async ({ page }) => {
    const S = await api(page, { roles: true });
    twoWorkspaces(S, "two.plain@example.test");
    await page.goto("./signin.html");
    await page.getByTestId("auth-email").fill("two.plain@example.test");
    await page.getByTestId("auth-password").fill(PASSWORD);
    await page.getByTestId("auth-submit").click();
    await googleCode(page, S, "two.plain@example.test");
    await expect(page.getByTestId("role-chooser")).toBeVisible();
    await expect(page.getByTestId("choose-patient")).toBeVisible();
    await expect(page.getByTestId("choose-doctor")).toBeVisible();
  });
});
