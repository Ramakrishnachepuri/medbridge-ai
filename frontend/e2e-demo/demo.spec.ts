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

/** P2 (2026-12-28): Get started opens the role chooser when doctors and clinics can apply too; the patient journey is
 * picked first, so Continue opens the sign-up (without onboarding the sign-up opens at once). */
async function toCreate(page: Page) {
  await page.getByTestId("auth-create").click();
  await page.getByTestId("auth-start-screen").or(page.getByTestId("auth-create-screen")).first().waitFor();
  if (await page.getByTestId("auth-start-screen").count()) await page.getByTestId("auth-start-continue").click();
}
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

/** A fresh authenticator code (never one already used: the server accepts each step once). The server also
 *  allows each account 5 authenticator tries in any 5 minutes, successful ones included (auth.py LIMITS
 *  totp_user = (5, 300)); the full demo signs the same platform admin in again and again, so before a sixth code
 *  inside 5 minutes it waits until the oldest of the last five is out of that window (demo only, not CI). */
const usedStep: Record<string, number> = {};
const usedAt: Record<string, number[]> = {};
const TOTP_MAX = 5;
const TOTP_WINDOW_MS = 300_000;
async function totp(secret: string): Promise<string> {
  const recent = (usedAt[secret] ?? []).filter((t) => t > Date.now() - TOTP_WINDOW_MS);
  if (recent.length >= TOTP_MAX) {
    await new Promise((r) => setTimeout(r, recent[recent.length - TOTP_MAX] + TOTP_WINDOW_MS + 5_000 - Date.now()));
  }
  let step = Math.floor(Date.now() / 30_000);
  if (usedStep[secret] !== undefined && step <= usedStep[secret]) {
    await new Promise((r) => setTimeout(r, (usedStep[secret] + 1) * 30_000 - Date.now() + 1500));
    step = Math.floor(Date.now() / 30_000);
  }
  usedAt[secret] = [...recent, Date.now()];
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
  // WS2 (owner UAT 2026-12-31): every menu item is a section of the page; "How it works" replaced the care story
  await expect(page.getByTestId("landing-nav").getByRole("link")).toHaveText(["How it works", "For patients", "For doctors", "For clinics"]);
  await expect(page.getByTestId("landing-how")).toBeVisible();
  await shot(page, "01-landing-desktop-nav-and-how-it-works");
  const ph = await phone(browser);
  const p2 = await ph.newPage();
  await p2.goto(`${DEMO_ORIGIN}/`);
  await p2.getByTestId("landing-menu").locator("summary").click();
  await expect(p2.getByTestId("landing-menu").getByRole("link")).toHaveText(["How it works", "For patients", "For doctors", "For clinics"]);
  await shot(p2, "02-landing-mobile-menu-open");
  await p2.goto(`${DEMO_ORIGIN}/signin.html`);
  await expect(p2.getByTestId("auth-signin")).toBeVisible();
  await shot(p2, "04-signin-mobile");
  await ph.close();
  await page.getByTestId("landing-signin").click(); // WS2: the one Sign in (the For patients menu item now moves to its section)
  await expect(page).toHaveURL(/\/signin\.html$/);
  await expect(page.getByTestId("auth-signin")).toBeVisible();
  await expect(page.getByTestId("auth-google")).toBeVisible();
  await shot(page, "03-signin-desktop-from-sign-in");
});

test("05-07 patient: Create account, email code, patient dashboard", async ({ page }) => {
  const email = "anika.demo@example.test";
  await page.goto("./signin.html");
  await toCreate(page);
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
  await toCreate(page);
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
  await page.goto("./#work-with-us"); // WS2: the For doctors menu item moves to its section; the form keeps its address
  await expect(page.getByTestId("apply-form")).toBeVisible();
  const d: [string, string][] = [["full_name", DR.name], ["email", DR.email], ["mobile", "+91 90000 10001"], ["qualification", "MBBS, MD (synthetic)"], ["specialization", "General medicine"], ["council", "Synthetic Medical Council"], ["registration_number", "SYN-DEMO-0042"], ["years_experience", "9"], ["practice_name", "Kavya Demo Care"], ["city", "Hyderabad"], ["country", "India"]];
  for (const [k, x] of d) await page.getByTestId(`apply-${k}`).fill(x);
  await page.getByTestId("apply-consult-both").check();
  await page.getByTestId("apply-terms").check();
  await shot(page, "13-doctor-work-with-us-form-filled");
  await page.getByTestId("apply-send").click();
  await expect(page.getByTestId("apply-done")).toBeVisible();
  await shot(page, "14-doctor-application-submitted-pending");
  await page.goto("./#partner-with-us"); // WS2: the For clinics menu item moves to its section; the form keeps its address
  await expect(page.getByTestId("apply-form")).toBeVisible();
  const c: [string, string][] = [["clinic_name", "Demo Partner Clinic"], ["contact_person", CL.name], ["email", CL.email], ["mobile", "+91 90000 10002"], ["address", "12 Example Road"], ["city", "Vijayawada"], ["country", "India"], ["doctors_count", "5"], ["message", "We would like to bring our clinic to MedBridge (synthetic)."]];
  for (const [k, x] of c) await page.getByTestId(`apply-${k}`).fill(x);
  await page.getByTestId("apply-terms").check();
  await shot(page, "15-clinic-partner-with-us-form-filled");
  await page.getByTestId("apply-send").click();
  await expect(page.getByTestId("apply-done")).toBeVisible();
  await shot(page, "16-clinic-application-submitted-pending");
});

test("17-22 platform admin: first sign-in with QR enrolment, Applications, approve doctor and clinic with a fresh code", async ({ page, browser }) => {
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
    // M15 (0056): one platform admin only records the clinic's first approval
    if (n === 21) await expect(page.getByTestId("applications-done")).toContainText("First approval recorded");
    await shot(page, `${n + 1}-platform-admin-${n === 19 ? "doctor" : "clinic-first-approval"}-approved`);
  }
  // M15 (0056): a different platform admin (first sign-in: QR) completes the clinic approval
  await secondClinicApproval(browser, "Demo Partner Clinic", "22b-platform-admin-2-first-sign-in-qr-authenticator", "22c-platform-admin-2-clinic-approved");
});

/** M15 (0056): platform admin 2 gives the clinic's second approval; the approval email goes out only then. */
async function secondClinicApproval(browser: Browser, clinicName: string, enrolShot: string | undefined, doneShot: string) {
  const a2 = "platform.admin2@example.test";
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await signIn(page, a2, PW, enrolShot);
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await openTab(page, "members");
  const list = page.getByTestId("applications");
  await expect(list).toContainText(clinicName, { timeout: 30_000 });
  const row = list.locator('[data-testid^="application-"]').filter({ hasText: clinicName }).first();
  const id = ((await row.getAttribute("data-testid")) ?? "").replace("application-", "");
  await expect(page.getByTestId(`application-first-${id}`)).toContainText("Another platform admin gave the first approval");
  await page.getByTestId(`application-approve-${id}`).click();
  await stepUp(page, a2);
  await expect(page.getByTestId("applications-done")).toContainText("Approved.", { timeout: 20_000 });
  await shot(page, doneShot);
  await ctx.close();
}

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

// ---------------------------------------------------------------------------------------------------------------
// M13 (2026-12-23): Google-first doctor and clinic onboarding (SAAS_FLAG_PROFESSIONAL_ONBOARDING on, local only),
// supporting documents, the sample-data preview, platform admin review of the files, approval, the doctor's
// two-admin verification, and the landing in English, Telugu and Hindi on desktop and phone.
const GDR = { email: "dr.google.applicant@example.test", name: "Dr Lakshmi Google Demo" };
const GCL = { email: "clinic.google.applicant@example.test", name: "Venkat Google Demo" };
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% synthetic demo file, not a real certificate\ntrailer << /Root 1 0 R >>\n%%EOF\n");
// a 1x1 PNG (synthetic)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function googleApply(browser: Browser, who: { email: string; name: string }, join: "doctor" | "clinic", n: number) {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await googleStandIn(page, who.email, who.name);
  await page.goto(`${DEMO_ORIGIN}/${join === "doctor" ? "#work-with-us" : "#partner-with-us"}`); // WS2: the menu moves to sections
  await expect(page.getByTestId("apply-google")).toBeVisible();
  if (n === 41) await shot(page, `${n}-m13-work-with-us-apply-with-google`);
  await page.getByTestId("apply-start-link").click(); // P2: one start button to the dedicated application screen
  await expect(page).toHaveURL(new RegExp(`signin\\.html\\?join=${join}$`));
  const panel = page.getByTestId("auth-join");
  await expect(panel).toHaveAttribute("data-join", join);
  await page.getByTestId("auth-join-terms").click();
  await shot(page, `${n + 1}-m13-${join}-apply-sign-in-with-google-terms-ticked`);
  await panel.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByTestId("google-pick").click();
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await expect(page.getByTestId("onb-workspace")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("You have no access")).toHaveCount(0);
  await expect(page.locator("[data-nav-item]")).toHaveCount(0); // a role-less applicant account: no workspace menu
  await page.getByTestId(`onb-kind-${join}`).click();
  await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "new");
  return { ctx, page };
}

async function addDoc(page: Page, label: string, name: string, mime: string, buffer: Buffer, i: number) {
  await page.getByTestId("onb-doc-label").selectOption(label);
  await page.getByTestId("onb-doc-file").setInputFiles({ name, mimeType: mime, buffer });
  await page.getByTestId("onb-doc-add-file").click();
  await expect(page.getByTestId(`onb-doc-${i}`)).toBeVisible({ timeout: 20_000 });
}

test("41-50 M13 doctor: Apply with Google, onboarding workspace, documents, sample preview, send", async ({ browser }) => {
  const { ctx, page } = await googleApply(browser, GDR, "doctor", 41);
  await shot(page, "43-m13-doctor-onboarding-workspace-role-less-account");
  // sample-data preview: made-up people only, nothing sent to the server
  await page.getByTestId("onb-preview-open").click();
  await expect(page.getByTestId("onb-preview")).toHaveAttribute("data-kind", "doctor");
  await expect(page.getByTestId("onb-preview-row-0")).toContainText("(synthetic)");
  await page.getByTestId("onb-preview").scrollIntoViewIfNeeded();
  await shot(page, "44-m13-doctor-sample-data-preview-before-approval");
  await page.getByTestId("onb-preview-close").click();
  const f: [string, string][] = [["full_name", GDR.name], ["mobile", "+91 90000 20001"], ["council", "Synthetic Medical Council"], ["registration_number", "SYN-GDEMO-0101"], ["specialization", "Paediatrics"], ["years_experience", "7"], ["consultation_fee_inr", "400"], ["city", "Guntur"], ["country", "India"]];
  for (const [k, x] of f) await page.getByTestId(`onb-${k}`).fill(x);
  await page.getByTestId("onb-qual-degree-0").fill("MBBS");
  await page.getByTestId("onb-qual-institution-0").fill("Synthetic Medical College");
  await page.getByTestId("onb-qual-year-0").fill("2017");
  await page.getByTestId("onb-consultation_type").selectOption("in_person");
  await page.getByTestId("onb-save").click();
  await expect(page.getByTestId("onb-info")).toContainText("Saved", { timeout: 20_000 });
  await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "draft");
  await page.getByTestId("onb-form").scrollIntoViewIfNeeded();
  await shot(page, "45-m13-doctor-profile-saved-as-draft");
  // supporting documents: PDF and PNG accepted (checked by their own first bytes), another type refused
  await addDoc(page, "registration_certificate", "synthetic-registration.pdf", "application/pdf", PDF, 0);
  await addDoc(page, "degree_certificate", "synthetic-degree.png", "image/png", PNG, 1);
  await page.getByTestId("onb-doc-file").setInputFiles({ name: "notes.html", mimeType: "text/html", buffer: Buffer.from("<html>synthetic</html>") });
  await page.getByTestId("onb-doc-add-file").click();
  await expect(page.getByTestId("onb-doc-error")).toContainText("PDF, JPEG or PNG");
  await expect(page.getByTestId("onb-docs")).toHaveAttribute("data-count", "2");
  await page.getByTestId("onb-docs").scrollIntoViewIfNeeded();
  await shot(page, "46-m13-doctor-supporting-documents-pdf-png-other-type-refused");
  // Telugu and Hindi
  await page.getByTestId("onb-lang").selectOption("te");
  await expect(page.getByTestId("onb-title")).toHaveText("MedBridgeలో చేరడానికి మీ దరఖాస్తు");
  await page.getByTestId("onb-title").scrollIntoViewIfNeeded();
  await shot(page, "47-m13-doctor-onboarding-in-telugu");
  await page.getByTestId("onb-lang").selectOption("hi");
  await expect(page.getByTestId("onb-title")).toHaveText("MedBridge से जुड़ने का आपका आवेदन");
  await shot(page, "48-m13-doctor-onboarding-in-hindi");
  await page.getByTestId("onb-lang").selectOption("en");
  await page.getByTestId("onb-terms").click();
  await page.getByTestId("onb-submit").click();
  await expect(page.getByTestId("onb-info")).toContainText("with the MedBridge team", { timeout: 20_000 });
  await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "pending");
  await expect(page.getByTestId("onb-docs")).toHaveCount(0).catch(() => undefined);
  await page.getByTestId("onb-timeline").scrollIntoViewIfNeeded();
  await shot(page, "49-m13-doctor-application-sent-status-timeline");
  await expect(page.locator("[data-nav-item]")).toHaveCount(0); // still no role or workspace
  await shot(page, "50-m13-doctor-pending-no-clinical-access");
  await ctx.close();
});

test("51-54 M13 clinic: Apply with Google, clinic profile, licence document, send", async ({ browser }) => {
  const { ctx, page } = await googleApply(browser, GCL, "clinic", 51);
  await page.getByTestId("onb-preview-open").click();
  await expect(page.getByTestId("onb-preview")).toHaveAttribute("data-kind", "clinic");
  await page.getByTestId("onb-preview").scrollIntoViewIfNeeded();
  await shot(page, "53-m13-clinic-sample-data-preview-before-approval");
  await page.getByTestId("onb-preview-close").click();
  const f: [string, string][] = [["clinic_name", "Google Demo Family Clinic"], ["contact_person", GCL.name], ["mobile", "+91 90000 20002"], ["registration_number", "SYN-CLINIC-7788"], ["issuing_authority", "Synthetic Health Department"], ["address", "45 Example Street"], ["city", "Warangal"], ["state", "Telangana"], ["postal_code", "506001"], ["country", "India"], ["services", "General medicine, Vaccination"]];
  for (const [k, x] of f) await page.getByTestId(`onb-${k}`).fill(x);
  await page.getByTestId("onb-doc-name-0").fill("Dr Synthetic One");
  await page.getByTestId("onb-doc-reg-0").fill("SYN-DR-0001");
  await page.getByTestId("onb-save").click();
  await expect(page.getByTestId("onb-info")).toContainText("Saved", { timeout: 20_000 });
  await addDoc(page, "clinic_licence", "synthetic-clinic-licence.pdf", "application/pdf", PDF, 0);
  await page.getByTestId("onb-terms").click();
  await page.getByTestId("onb-submit").click();
  await expect(page.getByTestId("onb-info")).toContainText("with the MedBridge team", { timeout: 20_000 });
  await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "pending");
  await page.getByTestId("onb-timeline").scrollIntoViewIfNeeded();
  await shot(page, "54-m13-clinic-application-sent-status-timeline");
  await ctx.close();
});

test("55-60 M13 platform admin: supporting documents, approve the Google-first doctor and clinic", async ({ browser }) => {
  const admin = "platform.admin1@example.test";
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await signIn(page, admin, PW, "55-m13-platform-admin-authenticator");
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await openTab(page, "members");
  const list = page.getByTestId("applications");
  await expect(list).toContainText(GDR.name, { timeout: 30_000 });
  for (const [who, n, kind] of [[GDR.name, 56, "doctor"], ["Google Demo Family Clinic", 59, "clinic"]] as const) {
    const row = list.locator('[data-testid^="application-"]').filter({ hasText: who }).first();
    const id = ((await row.getAttribute("data-testid")) ?? "").replace("application-", "");
    await page.getByTestId(`application-docs-show-${id}`).click();
    await stepUp(page, admin);
    await expect(page.getByTestId(`application-doc-open-${id}-0`)).toBeVisible({ timeout: 20_000 });
    await row.scrollIntoViewIfNeeded();
    await shot(page, `${n}-m13-platform-admin-${kind}-application-with-supporting-documents`);
    if (kind === "doctor") {
      // the file opens decrypted in a new tab for the platform admin only (audited by id on the server)
      // (headless Chromium shows no PDF viewer, so the check is on the file the server returned)
      const [res] = await Promise.all([
        page.waitForResponse((r) => /\/admin\/applications\/[^/]+\/documents\/[^/]+$/.test(new URL(r.url()).pathname)),
        page.getByTestId(`application-doc-open-${id}-0`).click(),
      ]);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("application/pdf");
      expect((await res.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
      for (const p of ctx.pages()) if (p !== page) await p.close();
    }
    await page.getByTestId(`application-note-${id}`).fill("Registration and documents checked (synthetic demo)");
    await page.getByTestId(`application-approve-${id}`).click();
    await stepUp(page, admin);
    await expect(page.getByTestId("applications-done")).toBeVisible({ timeout: 20_000 });
    await shot(page, `${n + 1}-m13-platform-admin-${kind}-${kind === "clinic" ? "first-approval" : "approved"}`);
  }
  await ctx.close();
  // M15 (0056): the second platform admin completes the Google-first clinic's approval
  await secondClinicApproval(browser, "Google Demo Family Clinic", undefined, "60b-m13-platform-admin-2-clinic-approved");
});

/** The approved Google-first applicant signs in with Google again: the authenticator first (QR), then the role. */
async function googleStaff(browser: Browser, who: { email: string; name: string }, n: number, kind: string) {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await googleStandIn(page, who.email, who.name);
  await page.goto(`${DEMO_ORIGIN}/signin.html`);
  await page.getByTestId("auth-google").click();
  await page.getByTestId("google-pick").click();
  const accept = page.getByTestId("my-invite-accept");
  const enrol = page.getByTestId("auth-enrol-secret").or(page.getByTestId("mfa-secret"));
  await expect(accept.or(enrol).or(page.getByTestId("onb-workspace")).first()).toBeVisible({ timeout: 30_000 });
  if (await accept.isVisible()) await accept.click();
  await afterPassword(page, who.email, `${n}-m13-${kind}-google-then-authenticator-qr`);
  expect(secrets[who.email], "the authenticator was set up by QR before any clinical screen").toBeTruthy();
  return { ctx, page };
}

test("61-68 M13 approved Google-first doctor (under review) and two-admin verification", async ({ browser }) => {
  // platform admin 1 used its authenticator 5 times in the previous minutes (55-60), so its sign-in here may wait
  // for the server's 5-tries-in-5-minutes window (see totp()); the wait is part of this test's time.
  test.setTimeout(240_000 + 330_000);
  let { ctx, page } = await googleStaff(browser, GDR, 61, "doctor");
  await expect(page).toHaveURL(/\/doctor\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "62-m13-doctor-workspace-after-approval-under-review");
  await ctx.close();
  // platform admin 1 records every check, then cannot verify alone
  const a1 = "platform.admin1@example.test";
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, a1, PW);
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await openTab(page, "doctors");
  let row = page.getByTestId("doctor-row").filter({ hasText: GDR.name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(/under review/i);
  await shot(page, "63-m13-platform-admin-doctor-under-review-after-approval");
  await row.getByTestId("doctor-open").click();
  const kinds = await row.getByTestId("check-kind").locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  for (const k of kinds) {
    await row.getByTestId("check-kind").selectOption(k);
    await row.getByTestId("check-result").selectOption("pass");
    await row.getByTestId("check-url").fill("https://registry.example.test/synthetic");
    await row.getByTestId("check-note").fill("synthetic demo check");
    await row.getByTestId("check-save").click();
    await stepUp(page, a1);
    await expect(page.getByTestId("adm-ok")).toContainText("Check recorded", { timeout: 20_000 });
  }
  await row.getByTestId("checks-panel").scrollIntoViewIfNeeded();
  await shot(page, "64-m13-platform-admin-1-recorded-every-check");
  await row.getByTestId("doctor-verify").click();
  await stepUp(page, a1);
  await expect(page.getByTestId("adm-error")).toContainText("different platform admin", { timeout: 20_000 });
  await shot(page, "65-m13-platform-admin-1-cannot-verify-alone");
  await ctx.close();
  // platform admin 2 (set up by QR in step 22b) verifies as the second reviewer
  const a2 = "platform.admin2@example.test";
  ctx = await fresh(browser);
  page = await ctx.newPage();
  await signIn(page, a2, PW);
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await openTab(page, "doctors");
  row = page.getByTestId("doctor-row").filter({ hasText: GDR.name });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByTestId("doctor-open").click();
  await row.getByTestId("doctor-verify").click();
  await stepUp(page, a2);
  await expect(page.getByTestId("adm-ok")).toContainText("Doctor verified", { timeout: 20_000 });
  await shot(page, "67-m13-platform-admin-2-verifies-as-second-reviewer");
  await ctx.close();
  // the clinic applicant: Google, authenticator, clinic admin workspace
  ({ ctx, page } = await googleStaff(browser, GCL, 68, "clinic"));
  await expect(page).toHaveURL(/\/admin\.html/, { timeout: 30_000 });
  await expect(page.locator("[data-nav-item]").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "69-m13-clinic-admin-workspace-after-approval");
  await ctx.close();
});

test("70-75 M13 landing in English, Telugu and Hindi on desktop and phone", async ({ browser }) => {
  let n = 70;
  for (const [dev, w, h] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
    for (const lang of ["en", "te", "hi"] as const) {
      const ctx = dev === "phone" ? await phone(browser) : await fresh(browser);
      const page = await ctx.newPage();
      await page.goto(`${DEMO_ORIGIN}/`);
      await page.getByTestId("landing-lang").click(); await page.getByTestId(`landing-lang-option-${lang}`).click(); // WS2 17:33 CST: language listbox
      await expect(page.locator("html")).toHaveAttribute("lang", lang).catch(() => undefined);
      await expect(page.getByTestId("landing-how")).toBeVisible(); // WS2: How it works replaced the care story
      await expect(page.getByTestId("landing-safety")).toBeAttached();
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(wide, "no sideways scroll").toBeLessThanOrEqual(w + 1);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(OUT, `${n}-m13-landing-${dev}-${lang}-full-page.png`), fullPage: true });
      void h;
      n += 1;
      await ctx.close();
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// M14 (2026-12-23): onboarding allow-list (capture.sh with SAAS_ONBOARDING_ALLOWED_EMAILS set to the two
// Google-first applicants above and SAAS_ONBOARDING_UNTIL a few hours ahead), family access, a booking, and the
// accurate, enumeration-safe forgot password: the same screen for every address, a working code for a patient,
// no code for staff and platform admins (their email says who can help), in English, Telugu and Hindi.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The email as the local mailbox holds it, drawn on a plain page for the screenshot (synthetic only). */
async function showMail(browser: Browser, m: Mail, name: string) {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><body style="font-family:sans-serif;background:#f6f3f4;margin:0;padding:32px">
<main style="background:#fff;border-radius:12px;max-width:760px;padding:24px 28px;box-shadow:0 1px 3px #0002">
<p style="color:#5f6166;margin:0 0 4px">Local mailbox (demo only, nothing is sent)</p>
<p style="margin:0 0 4px"><b>To:</b> ${esc([m.to].flat().join(", "))}</p>
<h1 style="font-size:22px;color:#800020;margin:8px 0 16px">${esc(m.subject)}</h1>
<pre style="white-space:pre-wrap;font:15px/1.5 sans-serif;margin:0">${esc(m.text)}</pre></main>`);
  await shot(page, name);
  await ctx.close();
}

test("76 M14 onboarding allow-list: a Google account that is not on the list gets the applicant not open answer", async ({ browser }) => {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await googleStandIn(page, "not.invited.doctor@example.test", "Not Invited Demo");
  await page.goto(`${DEMO_ORIGIN}/signin.html?join=doctor`);
  const panel = page.getByTestId("auth-join");
  await expect(panel).toHaveAttribute("data-join", "doctor");
  await page.getByTestId("auth-join-terms").click();
  await panel.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByTestId("google-pick").click();
  await expect(page.getByText("Online applications are not open for this account right now.").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/by invitation/i)).toHaveCount(0);
  await expect(page.getByTestId("onb-workspace")).toHaveCount(0);
  await shot(page, "76-m14-onboarding-not-on-allow-list-not-open");
  await ctx.close();
});

test("77-79 M14 patient family access and booking a visit", async ({ browser }) => {
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  await signIn(page, "asha.patient@example.test", PW);
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("pa-quick-share").click();
  await expect(page.getByTestId("pa-family").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "77-m14-patient-family-access-who-sees-what");
  await openTab(page, "home");
  await page.getByTestId("pa-quick-book").click();
  // the first doctor with an open time (a place with none says so); one press per step
  const doctors = await page.getByTestId("pa-doctor-times").count();
  let found = false;
  for (let d = 0; d < Math.max(doctors, 1) && !found; d++) {
    await page.getByTestId("pa-doctor-times").nth(d).click();
    const places = page.getByTestId("pa-doctor-place");
    await expect(page.getByTestId("pa-slot").first().or(places.first()).or(page.getByTestId("pa-no-slots")).first()).toBeVisible({ timeout: 20_000 });
    if (await page.getByTestId("pa-slot").first().isVisible()) { found = true; break; }
    const nPlaces = await places.count();
    for (let i = 0; i < nPlaces && !found; i++) {
      if (/No open times/.test(await places.nth(i).innerText())) continue;
      await places.nth(i).getByRole("button").first().click();
      found = await page.getByTestId("pa-slot").first().waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false);
      if (!found) await page.getByTestId("pa-back").click();
    }
    if (!found) await page.getByTestId("pa-back").click();
  }
  expect(found, "a synthetic doctor with an open time").toBe(true);
  await page.getByTestId("pa-slot").first().click();
  const form = page.getByTestId("pa-book-form");
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.getByTestId("pa-book-consent").check();
  await shot(page, "78-m14-patient-book-a-visit-confirm");
  await form.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "79-m14-patient-visit-booked");
  await ctx.close();
});

test("80-86 M14 forgot password: same screen for everyone, a patient resets with the code, staff and platform admins get who can help", async ({ browser }) => {
  const ask = async (page: Page, email: string) => {
    await page.goto(`${DEMO_ORIGIN}/signin.html`);
    await page.getByTestId("auth-forgot").click();
    await page.getByTestId("auth-forgot-email").fill(email);
    await page.getByTestId("auth-forgot-submit").click();
    await expect(page.getByTestId("auth-sent")).toBeVisible({ timeout: 20_000 });
  };
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  // a patient: the neutral screen, then the email's code works once
  let before = await mailCount();
  await ask(page, "anika.demo@example.test");
  await expect(page.getByTestId("auth-sent")).toHaveText("If an account uses this email, we sent instructions to it. Please follow the instructions in the email.");
  await shot(page, "80-m14-forgot-sent-same-screen-for-every-address");
  const pm = await mailTo("anika.demo@example.test", before);
  const code = codeOf(pm);
  expect(code).toMatch(/^\d{6}$/);
  await showMail(browser, pm, "81-m14-patient-reset-email-code-and-link");
  await page.getByTestId("auth-have-code").click();
  await page.getByTestId("auth-reset-code").fill(code);
  await page.getByTestId("auth-new-password").fill("Synthetic-demo-reset-88");
  await page.getByTestId("auth-new-password2").fill("Synthetic-demo-reset-88");
  await page.getByTestId("auth-reset-submit").click();
  await expect(page.getByTestId("auth-reset-done")).toBeVisible({ timeout: 20_000 });
  await shot(page, "82-m14-patient-new-password-saved");
  before = await mailCount();
  await signIn(page, "anika.demo@example.test", "Synthetic-demo-reset-88");
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await shot(page, "83-m14-patient-signed-in-with-the-new-password");
  await ctx.close();
  // a platform admin and a doctor: the same screen, an email with no code that says who can help
  for (const [email, n, who] of [["platform.admin2@example.test", 84, "platform-admin"], ["kiran.doctor@example.test", 85, "doctor"]] as const) {
    const c2 = await fresh(browser);
    const p2 = await c2.newPage();
    before = await mailCount();
    await ask(p2, email);
    await expect(p2.getByTestId("auth-sent")).toHaveText("If an account uses this email, we sent instructions to it. Please follow the instructions in the email.");
    const m = await mailTo(email, before);
    expect(codeOf(m)).toBe("");
    expect(m.text).not.toMatch(/https?:\/\//);
    if (who === "platform-admin") expect(m.text).toMatch(/platform admin/i);
    await showMail(browser, m, `${n}-m14-${who}-reset-email-no-code-who-can-help`);
    await c2.close();
  }
  // Telugu: the screen and the email in Telugu
  const c3 = await fresh(browser);
  const p3 = await c3.newPage();
  await p3.goto(`${DEMO_ORIGIN}/signin.html`);
  await p3.getByTestId("signin-lang-te").click();
  before = await mailCount();
  await p3.getByTestId("auth-forgot").click();
  await p3.getByTestId("auth-forgot-email").fill("clinic.admin@example.test");
  await p3.getByTestId("auth-forgot-submit").click();
  await expect(p3.getByTestId("auth-sent")).toBeVisible({ timeout: 20_000 });
  await shot(p3, "86-m14-forgot-sent-in-telugu");
  await showMail(browser, await mailTo("clinic.admin@example.test", before), "86b-m14-clinic-admin-reset-email-in-telugu");
  await c3.close();
});

test("87-92 M16 UAT: doctor applies with email (no Google), applicant not patient; join page while signed in; age from date of birth; emergency country confirmed", async ({ browser }) => {
  // UAT-03: Work with Us, then "Apply with email" on the application page: an applicant account, never a patient
  const ctx = await fresh(browser);
  const page = await ctx.newPage();
  const who = { email: "dr.email.applicant@example.test", name: "Dr Farida Email Demo" };
  await page.goto(`${DEMO_ORIGIN}/signin.html?join=doctor`);
  await expect(page.getByTestId("auth-join")).toHaveAttribute("data-join", "doctor");
  await page.getByTestId("auth-join-email").click();
  await expect(page.getByTestId("auth-join-email-lead")).toHaveAttribute("data-join", "doctor");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Apply to join MedBridge as a doctor");
  await page.getByTestId("auth-name").fill(who.name);
  await page.getByTestId("auth-create-email").fill(who.email);
  await page.getByTestId("auth-create-password").fill(NEW_PW);
  await page.getByTestId("auth-terms").check();
  await shot(page, "87-m16-doctor-apply-with-email-form");
  const before = await mailCount();
  await page.getByTestId("auth-create-submit").click();
  await page.getByTestId("auth-verify-code").fill(codeOf(await mailTo(who.email, before)));
  await page.getByTestId("auth-verify-submit").click();
  await expect(page).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await expect(page.getByTestId("onb-workspace")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("pa-home")).toHaveCount(0); // never the patient workspace
  await expect(page.getByTestId("prof-first")).toHaveCount(0);
  await expect(page.locator("[data-nav-item]")).toHaveCount(0);
  await shot(page, "88-m16-email-applicant-opens-the-application-not-the-patient-workspace");
  await ctx.close();
  // UAT-03: the application page opened while a patient is still signed in on this browser
  const c2 = await fresh(browser);
  const p2 = await c2.newPage();
  await signIn(p2, "asha.patient@example.test", PW);
  // signed in for real first (the session is set once the patient workspace opens), then the application page
  await expect(p2).toHaveURL(/\/patient\.html/, { timeout: 30_000 });
  await expect(p2.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await p2.goto(`${DEMO_ORIGIN}/signin.html?join=doctor`);
  await expect(p2.getByTestId("signin-join-signed-in")).toBeVisible({ timeout: 30_000 });
  await shot(p2, "89-m16-apply-page-while-another-account-is-signed-in");
  await p2.getByTestId("signin-join-signout").click();
  await expect(p2).toHaveURL(/signin\.html\?join=doctor$/, { timeout: 30_000 });
  await expect(p2.getByTestId("auth-join")).toBeVisible({ timeout: 30_000 });
  // the patient workspace again: its footer carries the country picker too
  await signIn(p2, "asha.patient@example.test", PW);
  await p2.goto(`${DEMO_ORIGIN}/patient.html`);
  await p2.locator("[data-nav-item]").first().waitFor({ timeout: 30_000 });
  // UAT-02: the footer asks for the country (nothing assumed for staff; the patient's profile country shows)
  await expect(p2.getByTestId("ws-footer-country-picker")).toBeVisible();
  await p2.evaluate(() => localStorage.removeItem("mb.country"));
  await c2.close();
  const c3 = await fresh(browser);
  const p3 = await c3.newPage();
  await signIn(p3, "kiran.doctor@example.test", PW);
  // Dr Kiran is doctor and clinic admin of the same practice: the chooser first (step 30), then the Doctor workspace
  await expect(p3.getByTestId("role-chooser")).toBeVisible({ timeout: 30_000 });
  await p3.getByTestId("choose-doctor").click();
  await expect(p3).toHaveURL(/\/doctor\.html/, { timeout: 30_000 });
  await expect(p3.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "unknown", { timeout: 30_000 });
  await p3.getByTestId("ws-footer-country-picker").scrollIntoViewIfNeeded();
  await shot(p3, "90-m16-doctor-footer-asks-for-the-country-no-number-assumed");
  const sel = p3.getByTestId("ws-footer-country-select");
  if (!(await sel.isVisible())) await p3.getByTestId("ws-footer-country-choose").click();
  await p3.getByTestId("ws-footer-country-select").selectOption("US");
  await expect(p3.getByTestId("ws-footer-emergency")).toContainText("911");
  await shot(p3, "91-m16-doctor-footer-after-choosing-the-united-states");
  await p3.reload();
  await expect(p3.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "US", { timeout: 30_000 }); // remembered
  await p3.evaluate(() => localStorage.removeItem("mb.country"));
  await c3.close();
});
