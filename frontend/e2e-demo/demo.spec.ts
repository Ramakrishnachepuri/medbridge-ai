// M12 follow-up (owner 2026-12-22 21:46 CST): the four goal journeys end to end on the LOCAL stack
// (scripts/demo/capture.sh; never production), with a numbered screenshot of each step (DEMO_OUT).
//   Patient: Create account -> email code (or Continue with Google) -> patient dashboard.
//   Doctor: Work with Us -> application -> platform admin approval (fresh authenticator code) -> emailed link ->
//           account -> authenticator (QR) -> doctor dashboard.
//   Clinic: Partner with Us -> the same -> clinic dashboard.
//   Existing people: Sign in -> their dashboard (a chooser only for several roles).
// Synthetic @example.test people only. Email is the local fake Resend (GET /messages); Google's page is a stand-in
// served by this spec (the API's code exchange and ID token check run for real against scripts/demo/fake_google.py).
import { expect, type Browser, type Page, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { codeAt } from "../e2e-review/creds";
import { openTab } from "../e2e-saas/nav";
import { DEMO_ORIGIN } from "../playwright.demo.config";

const OUT = process.env.DEMO_OUT ?? join(import.meta.dirname, "..", "demo-out");
const RESEND = process.env.DEMO_RESEND_URL ?? "http://127.0.0.1:8798";
const PW = process.env.DEMO_PASSWORD ?? "Demo-only-pass-2026!";
const NEW_PW = "Synthetic-demo-pass-77";
mkdirSync(OUT, { recursive: true });
test.describe.configure({ mode: "serial" });

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400); // fonts and the last paint
  await page.screenshot({ path: join(OUT, `${name}.png`) });
}
type Mail = { to: string | string[]; subject: string; text: string };
/** The newest email to this address (after `after` messages), from the local fake Resend. */
async function mailTo(to: string, after = 0): Promise<Mail> {
  let found: Mail | undefined;
  await expect
    .poll(async () => {
      const all = (await (await fetch(`${RESEND}/messages`)).json()) as Mail[];
      found = all.slice(after).reverse().find((m) => [m.to].flat().includes(to));
      return !!found;
    }, { timeout: 20_000, message: `an email to ${to}` })
    .toBe(true);
  return found!;
}
const mailCount = async () => ((await (await fetch(`${RESEND}/messages`)).json()) as Mail[]).length;
const codeOf = (m: Mail) => /\b(\d{6})\b/.exec(m.text)?.[1] ?? "";
const linkOf = (m: Mail) => new RegExp(`${DEMO_ORIGIN.replace(/[.]/g, "\\.")}/[^\\s"<>]+`).exec(m.text)?.[0] ?? "";

/** A new patient account opens on "Make your profile to start": fill the person's own profile (synthetic age),
 *  save, and the patient home shows. `shotName` captures the filled form. */
async function firstProfile(page: Page, name: string, shotName?: string) {
  const first = page.getByTestId("prof-first");
  await expect(first.or(page.getByTestId("pa-home")).first()).toBeVisible({ timeout: 30_000 });
  if (!(await first.isVisible())) return false;
  const nm = first.getByTestId("prof-name");
  if (!(await nm.inputValue())) await nm.fill(name);
  await first.getByTestId("prof-age").fill("34");
  if (shotName) await shot(page, shotName);
  await first.getByTestId("prof-save").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return true;
}

/** A fresh authenticator code (never one already used: the server accepts each step once). */
const usedStep: Record<string, number> = {};
async function totp(secret: string): Promise<string> {
  let step = Math.floor(Date.now() / 30_000);
  if (usedStep[secret] !== undefined && step <= usedStep[secret]) {
    await new Promise((r) => setTimeout(r, (usedStep[secret] + 1) * 30_000 - Date.now() + 1500));
    step = Math.floor(Date.now() / 30_000);
  }
  usedStep[secret] = step;
  return codeAt(secret.replace(/\s+/g, ""), step);
}

/** Google's page, stood in for: shows the synthetic account, then sends the browser back with a one-time code
 *  that carries the nonce (the local token endpoint signs an ID token for it). */
async function googleStandIn(page: Page, email: string, name: string) {
  await page.route("https://accounts.google.com/**", async (r) => {
    const u = new URL(r.request().url());
    const code = Buffer.from(JSON.stringify({ nonce: u.searchParams.get("nonce"), email, name })).toString("base64url");
    const back = `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}&scope=${encodeURIComponent("openid email profile")}`;
    await r.fulfill({
      status: 200,
      contentType: "text/html",
      body: `<!doctype html><meta name=viewport content="width=device-width"><title>Sign in with Google (local stand-in)</title>
<body style="font-family:sans-serif;display:grid;place-items:center;min-height:90vh;background:#f1f3f4;margin:0">
<main style="background:#fff;border-radius:16px;padding:36px 40px;max-width:420px;box-shadow:0 1px 3px #0003">
<p style="color:#5f6368;margin:0 0 6px">Local stand-in for Google's sign-in page (demo only)</p>
<h1 style="font-weight:400;margin:0 0 18px">Choose an account</h1><p style="margin:0 0 6px">to continue to MedBridge</p>
<a id=pick data-testid=google-pick href="${back}" style="display:flex;gap:12px;align-items:center;border:1px solid #dadce0;border-radius:8px;padding:12px;color:#202124;text-decoration:none">
<span style="background:#800020;color:#fff;border-radius:50%;width:36px;height:36px;display:grid;place-items:center">${name.split(" ").map((w) => w[0]).join("")}</span>
<span><b>${name}</b><br><span style="color:#5f6368">${email}</span></span></a>
<p style="color:#5f6368;font-size:13px">Asked for: openid, email, profile</p></main>`,
    });
  });
}

async function phone(browser: Browser) {
  return browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, serviceWorkers: "block" });
}
async function fresh(browser: Browser) {
  return browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true, serviceWorkers: "block" });
}

test("01-04 landing and sign-in, desktop and phone", async ({ page, browser }) => {
  await page.goto("./");
  await expect(page.getByTestId("landing-nav").getByRole("link")).toHaveText(["Home", "For Patients", "For Doctors", "For Clinics", "About"]);
  await expect(page.getByTestId("landing-story")).toBeVisible(); // M13: the phone preview became the care story
  await shot(page, "01-landing-desktop-fixed-nav-and-dashboard-preview");
  const ph = await phone(browser);
  const p2 = await ph.newPage();
  await p2.goto(`${DEMO_ORIGIN}/`);
  await p2.getByTestId("landing-menu").locator("summary").click();
  await expect(p2.getByTestId("landing-menu").getByRole("link")).toHaveText(["Home", "For Patients", "For Doctors", "For Clinics", "About"]);
  await shot(p2, "02-landing-mobile-menu-open");
  await p2.goto(`${DEMO_ORIGIN}/signin.html`);
  await expect(p2.getByTestId("auth-signin")).toBeVisible();
  await shot(p2, "04-signin-mobile");
  await ph.close();
  await page.getByTestId("landing-nav").getByRole("link", { name: "For Patients" }).click();
  await expect(page).toHaveURL(/\/signin\.html$/);
  await expect(page.getByTestId("auth-signin")).toBeVisible();
  await expect(page.getByTestId("auth-google")).toBeVisible();
  await shot(page, "03-signin-desktop-from-for-patients");
});

test("05-07 patient: Create account, email code, patient dashboard", async ({ page }) => {
  const email = "anika.demo@example.test";
  await page.goto("./signin.html");
  await page.getByTestId("auth-create").click();
  await page.getByTestId("auth-name").fill("Anika Demo");
  await page.getByTestId("auth-create-email").fill(email);
  await page.getByTestId("auth-create-password").fill(NEW_PW);
  await page.getByTestId("auth-terms").check();
  await shot(page, "05-patient-create-account-form");
  const before = await mailCount();
  await page.getByTestId("auth-create-submit").click();
  await expect(page.getByTestId("auth-verify-code")).toBeVisible();
  const code = codeOf(await mailTo(email, before));
  expect(code).toMatch(/^\d{6}$/);
  await page.getByTestId("auth-verify-code").fill(code);
  await shot(page, "06-patient-email-code-step");
  await page.getByTestId("auth-verify-submit").click();
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  expect(await firstProfile(page, "Anika Demo", "07-patient-make-your-profile-to-start"), "a new patient makes a profile first").toBe(true);
  await expect(page.getByTestId("pa-name")).toContainText("Anika");
  await expect(page.getByTestId("pa-next")).toBeVisible();
  // M12 follow-up (demo c): a new patient gets the same India emergency line as every other patient
  await expect(page.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "IN");
  await expect(page.getByTestId("ws-footer-emergency")).toHaveText("In an emergency, call 112 or 108 straight away.");
  await shot(page, "07b-patient-dashboard-after-profile");
});

test("08-10 patient: Continue with Google (local stand-in for Google's page) to the patient dashboard", async ({ browser }) => {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await googleStandIn(page, "ravi.google.demo@example.test", "Ravi Google Demo");
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-create").click();
  await page.getByTestId("auth-terms").check();
  await shot(page, "08-patient-create-account-continue-with-google");
  await page.getByTestId("auth-google").click();
  await expect(page.getByTestId("google-pick")).toBeVisible();
  await shot(page, "09-google-account-chooser-local-stand-in");
  await page.getByTestId("google-pick").click();
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await firstProfile(page, "Ravi Google Demo", "09a-google-patient-make-your-profile-to-start");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await expect(page).not.toHaveURL(/code=/);
  await shot(page, "10-patient-dashboard-after-google");
  await ctx.close();
});

test("11-12 forgot password", async ({ browser }) => {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-forgot").click();
  await page.getByTestId("auth-forgot-email").fill("anika.demo@example.test");
  await shot(page, "11-forgot-password-form");
  const before = await mailCount();
  await page.getByTestId("auth-forgot-submit").click();
  await expect(page.getByTestId("auth-reset-code").or(page.getByTestId("auth-sent")).first()).toBeVisible();
  expect(codeOf(await mailTo("anika.demo@example.test", before))).toMatch(/^\d{6}$/);
  await shot(page, "12-forgot-password-code-sent");
  await ctx.close();
});

const secrets: Record<string, string> = {};
/** Sign in on the common sign-in page; set up the authenticator by its QR code (typed key read for the code) or
 *  give the authenticator code when one is set up already. `enrolShot` names the QR screenshot. */
async function signIn(page: Page, email: string, password: string, enrolShot?: string) {
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill(password);
  const before = await mailCount();
  await page.getByTestId("auth-submit").click();
  await afterPassword(page, email, enrolShot, before);
}
/** After the password: QR authenticator set-up (first staff sign-in), the authenticator code, or the 6-digit code
 *  emailed to a patient (read from the local fake email server, messages after `mailsBefore`). */
async function afterPassword(page: Page, email: string, enrolShot?: string, mailsBefore?: number) {
  const enrol = page.getByTestId("auth-enrol-secret");
  // a staff page opened right after accepting a role sets the authenticator up in the workspace (same QR code)
  const wsEnrol = page.getByTestId("mfa-secret");
  const code = page.getByTestId("auth-code");
  const out = page.getByTestId("ws-nav-more").or(page.locator("[data-nav-item]")).or(page.getByTestId("role-chooser")).first();
  await expect(enrol.or(wsEnrol).or(code).or(out).first()).toBeVisible({ timeout: 30_000 });
  if (await enrol.isVisible()) {
    await expect(page.getByTestId("auth-enrol-qr")).toBeVisible();
    secrets[email] = (await enrol.innerText()).trim();
    await page.getByTestId("auth-enrol-code").fill(await totp(secrets[email]));
    if (enrolShot) await shot(page, enrolShot);
    await page.getByTestId("auth-enrol-verify").click();
  } else if (await wsEnrol.isVisible()) {
    await expect(page.getByTestId("mfa-qr")).toBeVisible();
    secrets[email] = (await wsEnrol.innerText()).trim();
    await page.getByTestId("mfa-code").fill(await totp(secrets[email]));
    if (enrolShot) await shot(page, enrolShot);
    await page.getByTestId("mfa-verify").click();
  } else if (await code.isVisible()) {
    if (secrets[email]) await code.fill(await totp(secrets[email]));
    else {
      expect(mailsBefore, "an emailed code needs the mail count from before the password step").not.toBeUndefined();
      const c = codeOf(await mailTo(email, mailsBefore));
      expect(c).toMatch(/^\d{6}$/);
      await code.fill(c);
    }
    await page.getByTestId("auth-verify").click();
  }
}
/** Confirm it is you (a fresh authenticator code), when the server asks for it. */
async function stepUp(page: Page, email: string, shotName?: string) {
  const sheet = page.getByTestId("stepup-sheet");
  // isVisible() does not wait; wait up to 10 s for the server's step_up_required answer to open the sheet
  if (!(await sheet.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false))) return false;
  await page.getByTestId("stepup-code").click();
  await page.getByTestId("stepup-code-input").fill(await totp(secrets[email]));
  if (shotName) await shot(page, shotName);
  await page.getByTestId("stepup-check").click();
  await expect(sheet).toHaveCount(0, { timeout: 20_000 });
  return true;
}

const DR = { email: "dr.demo.applicant@example.test", name: "Dr Kavya Demo" };
const CL = { email: "clinic.demo.applicant@example.test", name: "Suresh Demo" };

test("13-16 doctor Work with Us and clinic Partner with Us: filled, then pending", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("landing-nav").getByRole("link", { name: "For Doctors" }).click();
  await expect(page.getByTestId("apply-form")).toBeVisible();
  const d: [string, string][] = [["full_name", DR.name], ["email", DR.email], ["mobile", "+91 90000 10001"], ["qualification", "MBBS, MD (synthetic)"], ["specialization", "General medicine"], ["council", "Synthetic Medical Council"], ["registration_number", "SYN-DEMO-0042"], ["years_experience", "9"], ["practice_name", "Kavya Demo Care"], ["city", "Hyderabad"], ["country", "India"]];
  for (const [k, x] of d) await page.getByTestId(`apply-${k}`).fill(x);
  await page.getByTestId("apply-consult-both").check();
  await page.getByTestId("apply-terms").check();
  await shot(page, "13-doctor-work-with-us-form-filled");
  await page.getByTestId("apply-send").click();
  await expect(page.getByTestId("apply-done")).toBeVisible();
  await shot(page, "14-doctor-application-submitted-pending");
  await page.goto("./");
  await page.getByTestId("landing-nav").getByRole("link", { name: "For Clinics" }).click();
  await expect(page.getByTestId("apply-form")).toBeVisible();
  const c: [string, string][] = [["clinic_name", "Demo Partner Clinic"], ["contact_person", CL.name], ["email", CL.email], ["mobile", "+91 90000 10002"], ["address", "12 Example Road"], ["city", "Vijayawada"], ["country", "India"], ["doctors_count", "5"], ["message", "We would like to bring our clinic to MedBridge (synthetic)."]];
  for (const [k, x] of c) await page.getByTestId(`apply-${k}`).fill(x);
  await page.getByTestId("apply-terms").check();
  await shot(page, "15-clinic-partner-with-us-form-filled");
  await page.getByTestId("apply-send").click();
  await expect(page.getByTestId("apply-done")).toBeVisible();
  await shot(page, "16-clinic-application-submitted-pending");
});

test("17-22 platform admin: first sign-in with QR enrolment, Applications, approve doctor and clinic with a fresh code", async ({ page }) => {
  const admin = "platform.admin1@example.test";
  await signIn(page, admin, PW, "17-platform-admin-first-sign-in-qr-authenticator");
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  // M12 follow-up (demo e): Home says how many applications wait and opens them; Settings > Members keeps them too
  const waiting = page.getByTestId("adm-needs-applications");
  await expect(waiting).toContainText("2 applications are waiting for you", { timeout: 30_000 });
  await expect(page.getByTestId("kpi-applications")).toContainText("2");
  await shot(page, "17b-platform-admin-home-pending-applications");
  await waiting.click();
  const list = page.getByTestId("applications");
  await expect(list).toBeVisible({ timeout: 30_000 });
  await openTab(page, "home");
  await openTab(page, "members");
  await expect(list).toBeVisible({ timeout: 30_000 });
  await expect(list).toContainText(DR.name);
  await expect(list).toContainText("Demo Partner Clinic");
  // M12 follow-up (demo b): the consultation type in words, not the stored code
  await expect(list.locator('[data-testid^="application-"]').filter({ hasText: DR.name }).first()).toContainText("In person and video");
  await expect(list).not.toContainText(/Consultation\s*:?\s*both/);
  await list.scrollIntoViewIfNeeded();
  await shot(page, "18-platform-admin-applications-list");
  // A code counts as fresh for 5 minutes (settings.step_up_window_s = 300). To show the step-up check each
  // decision asks for, the demo waits past that window on this same page before each approval (demo only, not CI).
  test.setTimeout(240_000 + 2 * 330_000);
  for (const [who, n] of [[DR.name, 19], ["Demo Partner Clinic", 21]] as const) {
    const row = list.locator('[data-testid^="application-"]').filter({ hasText: who }).first();
    const id = ((await row.getAttribute("data-testid")) ?? "").replace("application-", "");
    await page.getByTestId(`application-note-${id}`).fill("Registration checked against the council list (synthetic demo)");
    await page.waitForTimeout(310_000);
    await page.getByTestId(`application-approve-${id}`).click();
    const asked = await stepUp(page, admin, `${n}-platform-admin-approve-${n === 19 ? "doctor" : "clinic"}-step-up-code`);
    expect(asked, "an approval after the 5 minute window asks for a fresh authenticator code").toBe(true);
    await expect(page.getByTestId("applications-done")).toBeVisible({ timeout: 20_000 });
    await shot(page, `${n + 1}-platform-admin-${n === 19 ? "doctor" : "clinic"}-approved`);
  }
});

/** The approved applicant follows the emailed single-use link: creates the sign-in (email code), accepts the
 *  role, sets up the authenticator by QR code, and lands on the workspace. */
async function staffOnboard(page: Page, who: { email: string; name: string }, n: number, kind: "doctor" | "clinic") {
  const mail = await mailTo(who.email);
  expect(mail.subject).toMatch(/approved|MedBridge/i);
  const link = linkOf(mail);
  expect(link).toContain("#/create?t=");
  await page.goto(link);
  await expect(page.getByTestId("auth-create-screen")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("auth-name").fill(who.name);
  const em = page.getByTestId("auth-create-email");
  if (!(await em.inputValue())) await em.fill(who.email);
  await page.getByTestId("auth-create-password").fill(NEW_PW);
  await page.getByTestId("auth-terms").check();
  await shot(page, `${n}-${kind}-emailed-link-create-sign-in`);
  const before = await mailCount();
  await page.getByTestId("auth-create-submit").click();
  await expect(page.getByTestId("auth-verify-code")).toBeVisible();
  await page.getByTestId("auth-verify-code").fill(codeOf(await mailTo(who.email, before)));
  await page.getByTestId("auth-verify-submit").click();
  const accept = page.getByTestId("my-invite-accept");
  const enrol = page.getByTestId("auth-enrol-secret");
  await expect(accept.or(enrol).first()).toBeVisible({ timeout: 30_000 });
  if (await accept.isVisible()) {
    // M12 follow-up (demo a): the waiting invitation first, and no access-denied notice while it waits
    await expect(page.getByText("You have no access")).toHaveCount(0);
    await shot(page, `${n}b-${kind}-accept-role`);
    await accept.click();
  }
  // first sign-in to the staff workspace: the authenticator first (QR code), then the dashboard
  await afterPassword(page, who.email, `${n + 1}-${kind}-first-sign-in-qr-authenticator`);
  if (!secrets[who.email]) {
    // the accepted role opened its page signed out (a fresh page): sign in, which asks for the QR set-up
    await signIn(page, who.email, NEW_PW, `${n + 1}-${kind}-first-sign-in-qr-authenticator`);
  }
  expect(secrets[who.email], "the authenticator was set up by QR").toBeTruthy();
}

test("23-28 approved doctor and clinic admin: emailed link, sign-in, QR authenticator, their dashboards", async ({ browser }) => {
  for (const [who, n, kind, page_] of [[DR, 23, "doctor", /\/doctor\.html/], [CL, 26, "clinic", /\/admin\.html/]] as const) {
    const ctx = await fresh(browser);
    const page = await ctx.newPage();
    await staffOnboard(page, who, n, kind);
    await expect(page).toHaveURL(page_, { timeout: 30_000 });
    await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/no access/i)).toHaveCount(0);
    await shot(page, `${n + 2}-${kind === "doctor" ? "doctor" : "clinic-admin"}-dashboard-after-enrolment`);
    await ctx.close();
  }
});

test("29-35 existing people: multi-role chooser and the five dashboards", async ({ browser }) => {
  // multi-role: doctor and clinic admin of the same practice (seeded synthetic Dr Kiran)
  let ctx = await fresh(browser);
  let page = await ctx.newPage();
  await signIn(page, "kiran.doctor@example.test", PW, "29-multi-role-staff-first-sign-in-qr-authenticator");
  await expect(page.getByTestId("role-chooser")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("role-chooser").getByRole("listitem")).toHaveCount(2); // Doctor and Clinic admin (plus Sign out)
  await shot(page, "30-multi-role-workspace-chooser");
  await page.getByTestId("choose-doctor").click();
  await expect(page).toHaveURL(/\/doctor\.html/);
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "31-dashboard-doctor");
  await ctx.close();
  // patient (seeded synthetic Asha, with records)
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, "asha.patient@example.test", PW);
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await shot(page, "32-dashboard-patient");
  await ctx.close();
  // family (seeded synthetic Meena: patient and family member, so the chooser first)
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, "meena.family@example.test", PW);
  const chooser = page.getByTestId("role-chooser");
  await expect(chooser.or(page.locator("[data-nav-item]")).first()).toBeVisible({ timeout: 30_000 });
  if (await chooser.isVisible()) await page.getByTestId("choose-family").click();
  await expect(page).toHaveURL(/\/family\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "33-dashboard-family");
  await ctx.close();
  // clinic admin (seeded synthetic clinic with doctors and visits)
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, "clinic.admin@example.test", PW);
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "34-dashboard-clinic-admin");
  await ctx.close();
  // platform admin (set up in step 17)
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, "platform.admin1@example.test", PW);
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "35-dashboard-platform-admin");
  await ctx.close();
});

test("36-40 Continue with Google for an existing platform admin: linked only after password and authenticator, then the code is still asked", async ({ browser }) => {
  // M12 follow-up (owner 2026-12-22 22:58 CST): the owner's platform admin email is also his Google account.
  const admin = "platform.admin1@example.test";
  expect(secrets[admin], "the platform admin set up the authenticator in step 17").toBeTruthy();
  let ctx = await fresh(browser);
  let page = await ctx.newPage();
  await googleStandIn(page, admin, "Platform Admin One");
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-google").click();
  await page.getByTestId("google-pick").click();
  // an account already has this address: no session from Google, sign in with the account's own password first
  await expect(page.getByTestId("auth-info")).toContainText("Sign in with your password once", { timeout: 30_000 });
  await expect(page.getByTestId("auth-email")).toBeVisible();
  await expect(page.locator("[data-nav-item]")).toHaveCount(0);
  await shot(page, "36-google-existing-admin-asked-for-password-first");
  await page.getByTestId("auth-email").fill(admin);
  await page.getByTestId("auth-password").fill(PW);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("auth-code")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-nav-item]")).toHaveCount(0); // nothing before the authenticator code
  await page.getByTestId("auth-code").fill(await totp(secrets[admin]));
  await shot(page, "37-google-link-needs-the-authenticator-code-too");
  await page.getByTestId("auth-verify").click();
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "38-google-linked-platform-admin-dashboard");
  await ctx.close();
  // a later Continue with Google: linked now (no password asked), but the authenticator code still comes first
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await googleStandIn(page, admin, "Platform Admin One");
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-google").click();
  await page.getByTestId("google-pick").click();
  await expect(page.getByTestId("auth-code")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("auth-email-code")).toHaveCount(0); // staff: never an email code instead
  await expect(page.locator("[data-nav-item]")).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/admin\.html/);
  await shot(page, "39-google-sign-in-still-asks-the-authenticator-code");
  await page.getByTestId("auth-code").fill(await totp(secrets[admin]));
  await page.getByTestId("auth-verify").click();
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  // Google granted no role: the same platform admin workspace, nothing more
  await expect(page.getByTestId("ws-chip")).toHaveText("Platform admin");
  await shot(page, "40-google-then-code-platform-admin-dashboard-same-role");
  await ctx.close();
});
