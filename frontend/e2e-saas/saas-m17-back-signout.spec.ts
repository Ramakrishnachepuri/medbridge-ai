// M17 UAT-07 (owner, 2026-12-25): the browser Back button from a signed-in workspace to a public page (the sign-in
// page, the landing page, Work with Us) signs the person out on the server; Back and Forward then never show the
// workspace or its data again (the page asks for sign-in). Moving between a person's own workspaces, and Back
// between them, does not sign out. M17 UAT-08: "Already registered? Sign in" on Work with Us and Partner with Us
// opens the sign-in, and the existing routing takes a doctor to Doctor, a clinic admin to Clinic, several roles to
// the chooser. All five workspaces; every project of the suite (desktop and phones). Production build (dist-demo),
// mocked /api/v2 with a cookie-like session that /auth/logout ends, synthetic @example.test people only.
import { expect, type Page, test } from "@playwright/test";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const OPTS = { google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" }, registration: "invite", password_sign_in: true, password_reset: true, patient_onboarding: false, professional_onboarding: true, applications: { doctor: true, clinic: true }, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
type M = { tenant_id: string; tenant_name: string; tenant_kind: string; role: string; scope: string };
const plat = (role: string): M => ({ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role, scope: "tenant" });
const clin = (role: string): M => ({ tenant_id: CLINIC, tenant_name: "Synthetic City Clinic", tenant_kind: "clinic", role, scope: "tenant" });
const PEOPLE: Record<string, { name: string; workspaces: string[]; memberships: M[]; page: RegExp }> = {
  patient: { name: "Asha Synthetic", workspaces: ["patient"], memberships: [plat("patient")], page: /\/patient\.html/ },
  family: { name: "Meena Synthetic", workspaces: ["family"], memberships: [plat("family_member")], page: /\/family\.html/ },
  doctor: { name: "Dr Farah Synthetic", workspaces: ["doctor"], memberships: [clin("doctor")], page: /\/doctor\.html/ },
  "clinic admin": { name: "Clinic Admin Synthetic", workspaces: ["admin"], memberships: [clin("tenant_admin")], page: /\/admin\.html/ },
  "platform admin": { name: "Platform Admin Synthetic", workspaces: ["admin"], memberships: [plat("platform_admin")], page: /\/admin\.html/ },
  "doctor and clinic admin": { name: "Dr Kiran Synthetic", workspaces: ["doctor", "admin"], memberships: [clin("doctor"), clin("tenant_admin")], page: /\/doctor\.html/ },
};

/** /api/v2 with a session the server keeps (like the httpOnly cookie) until /auth/logout ends it. */
async function api(page: Page, who: keyof typeof PEOPLE) {
  const s = { on: false, logouts: 0, afterLogout: [] as string[] };
  await page.route("**/api/v2/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    // login latency (2026-12-27): /auth/resume is the one-call form of /auth/session + /auth/refresh, and /health is
    // the sign-in page's warm-up call (once per page open); neither is workspace data
    if (s.logouts > 0 && !s.on && !["/auth/options", "/auth/session", "/auth/refresh", "/auth/resume", "/auth/logout", "/health"].includes(path)) s.afterLogout.push(path);
    if (path === "/auth/options") return json(200, OPTS);
    if (path === "/auth/session") return s.on ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return s.on ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" }) : json(401, { error: "invalid_refresh", message: "Please sign in." });
    if (path === "/auth/resume") {
      // as the API: the same Origin rule and rotation, plus what GET /me says
      const p = PEOPLE[who];
      const me = { user_id: "u1", display_name: p.name, aal: "aal2", mfa_required: true, mfa_satisfied: true, workspaces: p.workspaces, memberships: p.memberships };
      return s.on ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me }) : json(401, { error: "no_session", message: "Please sign in." });
    }
    if (path === "/auth/password/login") {
      s.on = true;
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal2", mfa: "done" });
    }
    if (path === "/auth/logout") {
      s.logouts += 1;
      s.on = false;
      return json(200, { ok: true });
    }
    if (!s.on) return json(401, { error: "unauthenticated", message: "Please sign in." });
    const p = PEOPLE[who];
    if (path === "/me") return json(200, { user_id: "u1", display_name: p.name, aal: "aal2", mfa_required: true, mfa_satisfied: true, workspaces: p.workspaces, memberships: p.memberships });
    if (path === "/me/pilot") return json(200, { pilot: false, notice_required: false, version: "x" });
    return json(404, { error: "not_found", message: "not found" });
  });
  return s;
}

async function signIn(page: Page, email: string) {
  await expect(page.getByTestId("auth-signin")).toBeVisible();
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill("synthetic-pass-123");
  await page.getByTestId("auth-submit").click();
}
const inWorkspace = (page: Page) => expect(page.getByTestId("ws-header").first()).toBeVisible();
async function signedOutHere(page: Page, name: string) {
  await expect(page.getByTestId("auth-signin")).toBeVisible();
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(name);
}

for (const who of ["patient", "family", "doctor", "clinic admin", "platform admin"] as const) {
  test(`UAT-07 ${who}: Back to the sign-in page signs out; Forward and Back never show the workspace again`, async ({ page }) => {
    const s = await api(page, who);
    const p = PEOPLE[who];
    await page.goto("./signin.html");
    await signIn(page, `${who.replace(/ /g, ".")}@example.test`);
    await expect(page).toHaveURL(p.page);
    await inWorkspace(page);
    await expect(page.locator("body")).toContainText(p.name);
    expect(s.logouts).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/signin\.html/);
    await expect.poll(() => s.logouts).toBe(1);
    await signedOutHere(page, p.name);
    await page.goForward();
    await expect(page).toHaveURL(p.page);
    await signedOutHere(page, p.name);
    await page.goBack();
    await expect(page).toHaveURL(/\/signin\.html/);
    await signedOutHere(page, p.name);
    expect(s.on).toBe(false);
    expect(s.afterLogout, "no workspace data asked for after sign-out").toEqual([]);
  });
}

for (const [label, start] of [["the landing page", "./"], ["Work with Us", "./#work-with-us"]] as const) {
  test(`UAT-07 patient: Back from the workspace to ${label} signs out`, async ({ page }) => {
    const s = await api(page, "patient");
    await page.goto(start);
    await page.goto("./patient.html");
    await signIn(page, "patient@example.test");
    await inWorkspace(page);
    await page.goBack();
    await expect(page.getByTestId(start === "./" ? "landing-title" : "apply-title")).toBeVisible();
    await expect.poll(() => s.logouts).toBe(1);
    await page.goForward();
    await signedOutHere(page, PEOPLE.patient.name);
  });
}

test("UAT-07: moving between a person's own workspaces, and Back between them, does not sign out", async ({ page }) => {
  const s = await api(page, "doctor and clinic admin");
  await page.goto("./signin.html");
  await signIn(page, "kiran.doctor@example.test");
  // several roles: the existing chooser
  await page.getByTestId("choose-doctor").click();
  await expect(page).toHaveURL(/\/doctor\.html/);
  await inWorkspace(page);
  await page.goto("./admin.html#clinic");
  await inWorkspace(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/doctor\.html/);
  await inWorkspace(page);
  await page.goForward();
  await expect(page).toHaveURL(/\/admin\.html/);
  await inWorkspace(page);
  await page.reload();
  await inWorkspace(page);
  expect(s.logouts).toBe(0);
  expect(s.on).toBe(true);
});

for (const [kind, hash, who, dest] of [
  ["Work with Us", "#work-with-us", "doctor", /\/doctor\.html/],
  ["Partner with Us", "#partner-with-us", "clinic admin", /\/admin\.html/],
] as const) {
  test(`UAT-08 ${kind}: Already registered? Sign in opens the sign-in and the ${who} opens their workspace`, async ({ page }) => {
    await api(page, who);
    await page.goto(`./${hash}`);
    // P2 (assessment sections 4 and 5, mockups 05 and 06): the line under the one start button now reads "Applied
    // already? Sign in to see your status" (same link, same sign-in, same workspace routing)
    await expect(page.getByTestId("apply-signin")).toHaveText("Applied already? Sign in to see your status");
    await page.getByTestId("apply-signin-link").click();
    await expect(page).toHaveURL(/\/signin\.html/);
    await signIn(page, `${who.replace(/ /g, ".")}@example.test`);
    await expect(page).toHaveURL(dest);
    await inWorkspace(page);
  });
}
