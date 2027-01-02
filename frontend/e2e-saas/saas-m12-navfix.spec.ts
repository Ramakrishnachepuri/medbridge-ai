// M12 follow-up (owner 2026-12-22 21:46 to 21:56 CST, live site): every visible button, link and form on the
// landing page and the sign-in page works, on desktop and on phones (every project of the suite runs this file),
// and (M13, owner 2026-12-23) the hero shows the care story with initials only, no phone preview and no
// Pricing card (no picture, no network call). Production build (dist-demo, the root is the landing
// page), mocked /api/v2, synthetic @example.test people only.
import { expect, type Page, test } from "@playwright/test";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const OPTS = { google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" }, registration: "public", password_sign_in: true, password_reset: true, patient_onboarding: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth";

/** /api/v2 for these two pages; every call is recorded. Nothing leaves for Google: its page is a stand-in. */
async function api(page: Page) {
  const calls: { path: string; body: unknown }[] = [];
  let who = "";
  await page.route("**/api/v2/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    calls.push({ path, body: req.method() === "POST" ? req.postDataJSON() : null });
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/options") return json(200, { ...OPTS, applications: { doctor: true, clinic: true } });
    if (path === "/auth/session") return who ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return who ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" }) : json(401, { error: "invalid_refresh", message: "x" });
    if (path === "/auth/password/login") {
      who = "asha.patient@example.test";
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal2", mfa: "done" });
    }
    if (path === "/auth/password/forgot" || path === "/auth/register/start") return json(200, { flow_id: "f1", expires_in: 900, message: "If the address can be used, we have sent a code." });
    if (path === "/auth/google/start") return json(200, { auth_url: `${GOOGLE}?client_id=e2e&response_type=code&state=s1&code_challenge_method=S256` });
    if (path === "/me" && who) return json(200, { user_id: "u", display_name: "Asha (synthetic)", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] });
    return json(404, { error: "not_found", message: "not found" });
  });
  const google: string[] = [];
  await page.route("https://accounts.google.com/**", async (r) => {
    google.push(r.request().url());
    await r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Google stand-in</title><h1 data-testid=google-standin>Google stand-in</h1>" });
  });
  return { calls, google };
}

const desktopOf = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024; // WS2: the desktop menu shows from 1024 px (lg)
const y = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test.describe("M12 follow-up: the landing page, every visible control", () => {
  test("hero (WS2): how it works in three steps, the trust section, no Pricing card, pictures only from this site, no outside call", async ({ page }) => {
    const outside: string[] = [];
    page.on("request", (q) => !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(q.url()) && outside.push(q.url()));
    await api(page);
    await page.goto("./");
    // owner 2026-12-23: the phone dashboard preview and the Pricing "Coming soon" card are removed; WS2 (owner brief
    // 2026-12-31 15:41 CST): the made-up care story became "How it works" in three steps beside real product screens
    for (const gone of ["landing-preview", "landing-preview-frame", "landing-pricing", "landing-story"]) await expect(page.getByTestId(gone), gone).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/Coming soon|Pricing/);
    const how = page.getByTestId("landing-how");
    await expect(how.getByRole("heading", { level: 2 })).toHaveText("How it works");
    await expect(page.getByTestId("landing-step")).toHaveCount(3);
    for (const title of ["Create your account", "Add your reports", "Share and book"]) await expect(how.getByText(title, { exact: true }), title).toBeVisible();
    // trust and safety in plain words, no compliance claims
    const safety = page.getByTestId("landing-safety");
    await expect(safety.getByRole("heading", { level: 2 })).toHaveText("How we look after your records");
    await expect(page.getByTestId("landing-safety-item")).toHaveCount(4);
    for (const title of ["A second check at sign in", "Doctors are checked first", "Your records stay private", "Important actions are written down"]) await expect(safety.getByText(title, { exact: true }), title).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/HIPAA|DPDP|ABDM|complian|certified|\u2013|\u2014/i);
    // every picture is served by this site (self-hosted screens and photos), and the steps are inside the window
    for (const src of await page.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).getAttribute("src")))) expect(src).toMatch(/^\/home\//);
    const box = await how.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-hi").click(); // WS2 17:33 CST: language listbox
    await expect(how.getByRole("heading", { level: 2 })).toHaveText("यह कैसे काम करता है");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-te").click(); // WS2 17:33 CST: language listbox
    await expect(safety.getByRole("heading", { level: 2 })).toHaveText("మీ రికార్డులను మేము ఎలా కాపాడతాం");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-en").click(); // WS2 17:33 CST: language listbox
    expect(outside).toEqual([]);
  });

  test("the MedBridge logos (top bar and footer) return to the top; the phone Menu opens and closes", async ({ page }) => {
    await api(page);
    await page.goto("./");
    // CI #555 (iPad, WebKit): "load" can fire before React commits the landing page (createRoot renders in a later
    // task), and a scroll to the bottom of the still-empty document is a no-op. Scroll only once both logos (top
    // bar and footer) are on the page, so the page has its full height.
    await expect(page.getByTestId("landing-brand")).toHaveCount(2);
    for (const which of [0, 1]) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => y(page)).toBeGreaterThan(0);
      await page.getByTestId("landing-brand").nth(which).click();
      await expect.poll(() => y(page)).toBe(0);
    }
    if (!desktopOf(page)) {
      const m = page.getByTestId("landing-menu");
      await m.locator("summary").click();
      await expect(m).toHaveAttribute("open", "");
      await expect(m.getByRole("link", { name: "For clinics", exact: true })).toBeVisible(); // WS2 menu
      await m.locator("summary").click();
      await expect(m).not.toHaveAttribute("open", "");
    } else await expect(page.getByTestId("landing-menu")).toBeHidden();
  });

  test("language: English, Telugu and Hindi change the page and are kept", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-te").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-title")).toHaveText("మీ ఆరోగ్యం, జీవితాంతం అనుసంధానంగా");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-hi").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-title")).toHaveText("आपकी सेहत, हमेशा जुड़ी हुई");
    await page.reload();
    await expect(page.getByTestId("landing-title")).toHaveText("आपकी सेहत, हमेशा जुड़ी हुई");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-en").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
  });

  // P2 (owner 2026-12-28 section 2, mockup 01): Sign in only in the header; Get started (hero) and the patient journey
  // open the sign-up (this server offers no doctor and clinic onboarding, so no chooser); the doctor and clinic journeys
  // of such a server open Work with Us and Partner with Us. Stricter than M12: exactly one Sign in link on the page.
  test("the one Sign in opens the sign-in page; Get started and each journey open their first screen or form", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await expect(page.locator("a, button").filter({ hasText: /^Sign in$/ })).toHaveCount(1);
    await page.getByTestId("landing-signin").click();
    await expect(page).toHaveURL(/\/signin\.html$/);
    await expect(page.getByTestId("auth-signin")).toBeVisible();
    for (const [id, url] of [["landing-hero-start", /\/signin\.html\?start$/], ["landing-journey-patient-cta", /\/signin\.html\?start=patient$/]] as const) {
      await page.goto("./");
      await page.getByTestId(id).click();
      await expect(page, id).toHaveURL(url);
      await expect(page.getByTestId("auth-create-screen"), id).toBeVisible();
    }
    for (const [id, form] of [["landing-journey-doctor-cta", "apply-doctor"], ["landing-journey-clinic-cta", "apply-clinic"]] as const) {
      await page.goto("./");
      await expect(page.getByTestId("landing-status")).not.toHaveAttribute("data-state", "checking");
      await page.getByTestId(id).click();
      await expect(page.getByTestId(form), id).toBeVisible();
      await expect.poll(() => y(page)).toBe(0);
      await page.getByTestId("apply-back-home").click();
      await expect(page.getByTestId("landing-title")).toBeInViewport();
    }
  });

  test("footer Terms and Conditions and Privacy Policy open their texts, and each text leads back home", async ({ page }) => {
    await api(page);
    for (const doc of ["terms", "privacy"]) {
      await page.goto("./");
      await page.getByTestId(`landing-legal-${doc}`).click();
      await expect(page.getByTestId("legal-page")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`#${doc}$`));
      await page.getByTestId("legal-page").getByTestId("landing-brand").or(page.getByRole("link", { name: /Back to home/ })).first().click();
      await expect(page.getByTestId("landing-title")).toBeVisible();
    }
  });
  // The two forms themselves (every field, Send, the server answer) are filled and sent in saas-m12-uiux.spec.ts
  // ("doctor: no message before typing ..." and "clinic: registration and enquiry in one form").
});

test.describe("M12 follow-up: the sign-in page, every visible control", () => {
  test("Back to home, the three languages, Terms and Privacy", async ({ page }) => {
    await api(page);
    await page.goto("./signin.html");
    await expect(page.getByTestId("auth-signin")).toBeVisible();
    await page.getByTestId("signin-lang-te").click();
    await expect(page.getByTestId("signin-lang-te")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#auth-title")).not.toHaveText("Sign in");
    await page.getByTestId("signin-lang-hi").click();
    await expect(page.getByTestId("signin-lang-hi")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("signin-lang-en").click();
    await expect(page.getByTestId("signin-lang-en")).toHaveAttribute("aria-pressed", "true");
    for (const doc of ["terms", "privacy"]) {
      await page.goto("./signin.html");
      await page.getByTestId(`signin-legal-${doc}`).click();
      await expect(page.getByTestId("legal-page")).toBeVisible();
    }
    await page.goto("./signin.html");
    await page.getByTestId("auth-back-home").click();
    await expect(page.getByTestId("landing-title")).toBeVisible();
  });

  test("the sign-in page fills the window: no white band under the card (demo item d)", async ({ page }) => {
    await api(page);
    // the common sign-in page and a workspace page's own sign-in (same screen inside the page frame)
    for (const url of ["./signin.html", "./patient.html"]) {
      await page.goto(url);
      await expect(page.getByTestId("auth-signin")).toBeVisible();
      const box = await page.evaluate(() => {
        const r = document.querySelector<HTMLElement>("[data-testid=auth-page]")!.getBoundingClientRect();
        return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: document.documentElement.clientWidth, h: window.innerHeight };
      });
      // the page's own background reaches every edge of the window (1440x900 left a white band under it)
      expect(box.bottom, url).toBeGreaterThanOrEqual(box.h - 0.5);
      expect(box.top, url).toBeLessThanOrEqual(0.5);
      expect(box.left, url).toBeLessThanOrEqual(0.5);
      expect(box.right, url).toBeGreaterThanOrEqual(box.w - 0.5);
    }
  });

  test("Sign in with email and password opens the patient's page", async ({ page }) => {
    const { calls } = await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("auth-email").fill("asha.patient@example.test");
    await page.getByTestId("auth-password").fill("synthetic-pass-123");
    await page.getByTestId("auth-submit").click();
    await expect(page).toHaveURL(/\/patient\.html/);
    expect(calls.some((c) => c.path === "/auth/password/login")).toBe(true);
  });

  test("Forgot password: the form sends and Back to sign in returns", async ({ page }) => {
    const { calls } = await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("auth-forgot").click();
    await page.getByTestId("auth-forgot-email").fill("asha.patient@example.test");
    await page.getByTestId("auth-forgot-submit").click();
    await expect.poll(() => calls.some((c) => c.path === "/auth/password/forgot")).toBe(true);
    await expect(page.getByTestId("auth-reset-code").or(page.getByTestId("auth-sent")).first()).toBeVisible();
    await page.goto("./signin.html");
    await page.getByTestId("auth-forgot").click();
    await page.getByTestId("auth-back").click();
    await expect(page.getByTestId("auth-signin")).toBeVisible();
  });

  test("Create account: the form sends and asks for the email code; I have an account returns", async ({ page }) => {
    const { calls } = await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("auth-create").click();
    await page.getByTestId("auth-name").fill("NavFix Patient");
    await page.getByTestId("auth-create-email").fill("navfix.patient@example.test");
    await page.getByTestId("auth-create-password").fill("synthetic-pass-123456");
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-create-submit").click();
    await expect(page.getByTestId("auth-verify-code")).toBeVisible();
    expect(calls.find((c) => c.path === "/auth/register/start")?.body).toMatchObject({ email: "navfix.patient@example.test", accept_terms: true });
    await page.goto("./signin.html");
    await page.getByTestId("auth-create").click();
    await page.getByTestId("auth-to-signin").click();
    await expect(page.getByTestId("auth-signin")).toBeVisible();
  });

  test("Continue with Google goes to Google's page (a stand-in here)", async ({ page }) => {
    const { google } = await api(page);
    await page.goto("./signin.html");
    await page.getByTestId("auth-google").click();
    await expect(page.getByTestId("google-standin")).toBeVisible();
    expect(google[0]).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?client_id=e2e/);
  });
});
