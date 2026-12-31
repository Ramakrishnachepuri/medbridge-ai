// M12 UI/UX release (owner 2026-12-22), production build (dist-demo: the root is the landing page), mocked /api/v2
// with synthetic @example.test people only. Every landing link and button goes somewhere real: the menu links
// bring their section into view, Sign in opens the one common sign-in page (/signin.html), Work with Us and
// Partner with Us open their forms; the sign-in page finds the role and opens its page (a chooser only for
// several roles), a person already signed in goes straight on, Back to home returns to the landing page; the
// forms show nothing before anyone types, check fields when Send is pressed, and say "not open yet" while the
// server's flag is off. /records/ (v1.1.1) no longer says Powered by RSPRS AI and keeps its device database.
import { expect, type Page, test } from "@playwright/test";
import { pageOverflow } from "./inView";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const OPTS = { google: { enabled: false, client_id: null, mode: null }, registration: "off", password_sign_in: true, password_reset: false, patient_onboarding: false, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
type Who = { roles: [string, string][]; workspaces: string[] };
const PEOPLE: Record<string, Who> = {
  "asha.patient@example.test": { roles: [["patient", PLATFORM]], workspaces: ["patient"] },
  "two.roles@example.test": { roles: [["doctor", CLINIC], ["tenant_admin", CLINIC]], workspaces: ["doctor", "admin"] },
};

/** /api/v2 for these pages: options (forms on or off), password sign-in, resume, /me, the two application routes. */
async function api(page: Page, o: { forms?: boolean; signedIn?: string } = {}) {
  const sent: { path: string; body: unknown; type: string }[] = [];
  let who = o.signedIn ?? "";
  await page.route("**/api/v2/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/options") return json(200, { ...OPTS, applications: { doctor: !!o.forms, clinic: !!o.forms } });
    if (path === "/auth/session") return who ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return who ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal1", mfa: "not_required" }) : json(401, { error: "invalid_refresh", message: "x" });
    if (path === "/auth/password/login") {
      const b = req.postDataJSON() as { email: string };
      if (!PEOPLE[b.email]) return json(401, { error: "bad_login", message: "That email or password is not right." });
      who = b.email;
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal2", mfa: "done" });
    }
    if (path === "/me" && who) {
      const p = PEOPLE[who];
      return json(200, { user_id: "u", display_name: "Synthetic person", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: p.workspaces, memberships: p.roles.map(([role, t]) => ({ tenant_id: t, tenant_name: "Synthetic", tenant_kind: "clinic", role, scope: "tenant" })) });
    }
    if (path.startsWith("/applications/")) {
      sent.push({ path, body: req.postDataJSON(), type: req.headers()["content-type"] ?? "" });
      return json(202, { status: "received", message: "Thank you." });
    }
    return json(404, { error: "not_found", message: "not found" });
  });
  return sent;
}

async function openMenu(page: Page) {
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024; // WS2: the desktop menu shows from 1024 px (lg)
  // opens the phone Menu if it is closed (a second press on Menu would close it again)
  if (!desktop && (await page.getByTestId("landing-menu").getAttribute("open")) === null) await page.getByTestId("landing-menu").locator("summary").click();
  return desktop ? page.getByTestId("landing-nav") : page.getByTestId("landing-menu");
}

test.describe("M12 landing: every link and button works, each audience said once", () => {
  test("nav fix: every menu item visibly moves the person (How it works, For patients, For doctors, For clinics), no Pricing item", async ({ page }) => {
    // live site 2026-12-22: the menu items all scrolled to one place; WS2 (owner UAT 2026-12-31): the doctor and clinic
    // items opened their forms straight from the menu and read as broken. Each item now moves the person to its section
    // (each step checks the movement the person sees), and the section's own button opens the form (next test).
    await api(page);
    await page.goto("./");
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    const nav0 = await openMenu(page);
    await expect(nav0.getByRole("link")).toHaveText(["How it works", "For patients", "For doctors", "For clinics"]);
    await expect(page.locator("header").getByRole("link", { name: "Pricing" })).toHaveCount(0);
    let last = 0;
    for (const [name, id] of [["How it works", "landing-how"], ["For patients", "landing-patients"], ["For doctors", "landing-doctors"], ["For clinics", "landing-clinics"]] as const) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(y).toBe(0);
      await (await openMenu(page)).getByRole("link", { name, exact: true }).click();
      await expect.poll(y).toBeGreaterThan(0);
      await expect(page.getByTestId(id)).toBeInViewport();
      await expect(page.getByTestId("landing-menu")).not.toHaveAttribute("open", "");
      const now = await y();
      expect(now, name).toBeGreaterThanOrEqual(last); // each section is further down the page than the one before
      last = now;
    }
    // the brand returns to the very top
    await page.getByTestId("landing-brand").first().click(); // the header logo (the footer logo is checked in saas-m12-navfix)
    await expect.poll(y).toBe(0);
    await expect(page.getByTestId("landing-title")).toBeInViewport();
    // the doctor and clinic forms still open at their own top from a scrolled page (the section buttons and #work-with-us)
    for (const [cta, id] of [["landing-journey-doctor-cta", "apply-doctor"], ["landing-journey-clinic-cta", "apply-clinic"]] as const) {
      await page.getByTestId(cta).scrollIntoViewIfNeeded();
      await page.getByTestId(cta).click();
      await expect(page.getByTestId(id)).toBeVisible();
      await expect(page.getByTestId("landing")).toHaveCount(0);
      await expect(page.getByTestId("apply-back-home")).toBeInViewport();
      await expect.poll(y).toBe(0);
      await page.getByTestId("apply-back-home").click();
      await expect(page.getByTestId("landing-title")).toBeInViewport();
      await expect.poll(y).toBe(0);
    }
    // For patients: the section's button is the patient journey (signin.html?start=patient). This server has sign-up off,
    // so that screen says accounts are by invitation and offers Sign in (no dead end), which opens the common sign-in page
    await page.getByTestId("landing-journey-patient-cta").scrollIntoViewIfNeeded();
    await page.getByTestId("landing-journey-patient-cta").click();
    await expect(page).toHaveURL(/\/signin\.html\?start=patient$/);
    await expect(page.getByTestId("auth-invite-only")).toBeVisible();
    await page.getByTestId("auth-to-signin").click();
    await expect(page.getByTestId("auth-signin")).toBeVisible();
  });

  test("Patients, Doctors and Clinics each have their own working button", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await expect(page.getByTestId("landing-audiences")).toHaveCount(0); // the repeated audience cards are gone
    await expect(page.getByTestId("landing-signin-list")).toHaveCount(0); // so is the list of five workspace links
    // P2 (owner 2026-12-28, mockup 01): each audience's one button is its journey card under the hero (no Sign in in the
    // sections any more); this server offers no doctor and clinic onboarding and has sign-up off, so the doctor and
    // clinic cards open their forms and the patient card says accounts are by invitation, with Sign in (no dead end)
    for (const gone of ["landing-patients-cta", "landing-doctors-cta", "landing-clinics-cta"]) await expect(page.getByTestId(gone)).toHaveCount(0);
    await expect(page.getByTestId("landing-journey-patient-cta")).toHaveAttribute("href", "/signin.html?start=patient");
    await expect(page.getByTestId("landing-status")).not.toHaveAttribute("data-state", "checking");
    await page.getByTestId("landing-journey-doctor-cta").click();
    await expect(page.getByTestId("apply-doctor")).toBeVisible();
    await page.getByTestId("apply-back-home").click();
    await expect(page.getByTestId("landing")).toBeVisible();
    await page.getByTestId("landing-journey-clinic-cta").click();
    await expect(page.getByTestId("apply-clinic")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("landing")).toBeVisible();
    await page.getByTestId("landing-journey-patient-cta").click();
    await expect(page).toHaveURL(/\/signin\.html\?start=patient$/);
    await expect(page.getByTestId("auth-invite-only")).toBeVisible();
    await page.getByTestId("auth-to-signin").click();
    await expect(page.getByTestId("auth-signin")).toBeVisible();
  });

  test("hero: Get started, one Sign in (header), the doctor and clinic journeys; burgundy and white, MedBridge alone, no sideways scroll", async ({ page }) => {
    await api(page);
    await page.goto("./");
    // WS2 (owner D2 2026-12-31, premium redesign): a white header bar; burgundy is the main button (Get started)
    expect(await page.locator("header").first().evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/^(rgba?\(255, 255, 255|oklab\(0\.99\d* 0\.0000\d+ 0\.0000\d+)/); // white (Tailwind 4 writes white/95 in oklab)
    expect(await page.getByTestId("landing-hero-start").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(128, 0, 32)");
    await expect(page.locator("body")).not.toContainText(/RSPRS|Powered by|MedBridge AI|[\u2013\u2014]/);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await expect(page.getByTestId("landing-hero-start")).toHaveAttribute("href", "/signin.html?start");
    await expect(page.getByTestId("landing-status")).not.toHaveAttribute("data-state", "checking");
    await page.getByTestId("landing-journey-doctor-cta").click();
    await expect(page).toHaveURL(/#work-with-us$/);
    await expect(page.getByTestId("apply-title")).toHaveText("Work with Us");
    await page.goto("./");
    await expect(page.getByTestId("landing-status")).not.toHaveAttribute("data-state", "checking");
    await page.getByTestId("landing-journey-clinic-cta").click();
    await expect(page.getByTestId("apply-title")).toHaveText("Partner with Us");
    await page.goto("./");
    await page.getByTestId("landing-signin").click();
    await expect(page).toHaveURL(/\/signin\.html$/);
    await page.getByTestId("auth-back-home").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("landing")).toBeVisible();
  });
});

test.describe("M12 forms: Work with Us and Partner with Us", () => {
  test("flag off (the production default): the form says it is not open yet and sends nothing", async ({ page }) => {
    const sent = await api(page, { forms: false });
    await page.goto("./#work-with-us");
    await expect(page.getByTestId("apply-closed")).toBeVisible();
    await expect(page.getByTestId("apply-form")).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test("doctor: no message before typing, each missing field named on Send, then one JSON application and Thank you", async ({ page }) => {
    const sent = await api(page, { forms: true });
    await page.goto("./#work-with-us");
    await expect(page.getByTestId("apply-form")).toBeVisible();
    await expect(page.locator('[role="alert"], [aria-invalid="true"]')).toHaveCount(0);
    await page.getByTestId("apply-send").click();
    await expect(page.getByTestId("apply-full_name")).toBeFocused();
    await expect(page.getByTestId("apply-terms-error")).toBeVisible();
    expect(sent).toEqual([]);
    const v: [string, string][] = [["full_name", "Dr Applicanta Synthetica"], ["email", "dr.applicant@example.test"], ["mobile", "+91 90000 00001"], ["qualification", "MBBS"], ["specialization", "General medicine"], ["council", "Synthetic Medical Council"], ["registration_number", "SYN-REG-0001"], ["years_experience", "7"], ["city", "Hyderabad"], ["country", "India"]];
    for (const [k, x] of v) await page.getByTestId(`apply-${k}`).fill(x);
    await page.getByTestId("apply-consult-in_person").check();
    await page.getByTestId("apply-terms").check();
    await page.getByTestId("apply-send").click();
    await expect(page.getByTestId("apply-done")).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/applications/doctor");
    expect(sent[0].type).toContain("application/json");
    expect(sent[0].body).toMatchObject({ full_name: "Dr Applicanta Synthetica", years_experience: 7, consultation_type: "in_person", accept_terms: true });
    // nothing about the applicant is kept on this device
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain("applicant");
  });

  test("clinic: registration and enquiry in one form", async ({ page }) => {
    const sent = await api(page, { forms: true });
    await page.goto("./#partner-with-us");
    for (const [k, x] of [["clinic_name", "Synthetic Partner Clinic"], ["contact_person", "Partnera Synthetica"], ["email", "clinic.applicant@example.test"], ["mobile", "+91 90000 00002"], ["city", "Vijayawada"], ["country", "India"], ["doctors_count", "4"], ["message", "We would like to know more."]] as const) await page.getByTestId(`apply-${k}`).fill(x);
    await page.getByTestId("apply-terms").check();
    await page.getByTestId("apply-send").click();
    await expect(page.getByTestId("apply-done")).toBeVisible();
    expect(sent.map((s) => s.path)).toEqual(["/applications/clinic"]);
    expect(sent[0].body).toMatchObject({ clinic_name: "Synthetic Partner Clinic", doctors_count: 4 });
  });
});

test.describe("M12 common sign-in: one page, the role decides where it goes", () => {
  test("one role: straight to its page, with no chooser", async ({ page }) => {
    await api(page);
    await page.goto("./signin.html");
    await expect(page).toHaveTitle("MedBridge: Sign in");
    await expect(page.locator('[role="alert"], [aria-invalid="true"]')).toHaveCount(0); // nothing before typing
    await page.getByTestId("auth-email").fill("asha.patient@example.test");
    await page.getByTestId("auth-password").fill("synthetic-pw-123");
    await page.getByTestId("auth-password-eye").click();
    await expect(page.getByTestId("auth-password")).toHaveAttribute("type", "text");
    await page.getByTestId("auth-submit").click();
    await expect(page).toHaveURL(/\/patient\.html$/);
  });

  test("several roles: the chooser lists only that person's roles, and each opens its page", async ({ page }) => {
    await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("auth-email").fill("two.roles@example.test");
    await page.getByTestId("auth-password").fill("synthetic-pw-123");
    await page.getByTestId("auth-submit").click();
    await expect(page.getByTestId("role-chooser").getByRole("listitem").getByRole("button")).toHaveText(["Doctor", "Clinic admin"]);
    await expect(page.getByTestId("role-chooser").getByTestId("signin-signout")).toHaveText("Sign out");
    await page.getByTestId("choose-clinic_admin").click();
    await expect(page).toHaveURL(/\/admin\.html#clinic$/);
  });

  test("someone already signed in goes straight to their page", async ({ page }) => {
    await api(page, { signedIn: "asha.patient@example.test" });
    await page.goto("./signin.html");
    await expect(page).toHaveURL(/\/patient\.html$/);
  });
});

test.describe("M12: /records/ (v1.1.1) without the RSPRS AI tagline", () => {
  test("no Powered by RSPRS AI on the v1.1.1 page, and its device database keeps its name and version", async ({ page }) => {
    await page.goto("./records/");
    await expect(page.getByTestId("logo")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Powered by|RSPRS/);
    await expect(page.getByTestId("brand-powered")).toHaveCount(0);
    await expect(page.getByTestId("logo")).toHaveAttribute("aria-label", "MedBridge AI: home");
    await expect.poll(async () => page.evaluate(async () => (await indexedDB.databases()).map((d) => `${d.name}:${d.version}`).filter((n) => n.startsWith("medbridge-")))).toContainEqual(expect.stringMatching(/^medbridge-(personal|demo):2$/));
  });
});
