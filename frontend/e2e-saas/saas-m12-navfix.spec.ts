// M12 follow-up (owner 2026-12-22 21:46 to 21:56 CST, live site): every visible button, link and form on the
// landing page and the sign-in page works, on desktop and on phones (every project of the suite runs this file),
// and the hero shows a preview of the patient Home built from the real design-system parts with made-up data
// (no grey placeholder bars, no picture, no network call). Production build (dist-demo, the root is the landing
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

const desktopOf = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1280;
const y = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test.describe("M12 follow-up: the landing page, every visible control", () => {
  test("hero preview: the patient Home with made-up data, readable labels, initials, no placeholder bars, no picture, no network", async ({ page }) => {
    const outside: string[] = [];
    page.on("request", (q) => !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(q.url()) && outside.push(q.url()));
    await api(page);
    await page.goto("./");
    const pv = page.getByTestId("landing-preview");
    await expect(pv).toBeVisible();
    await expect(page.getByTestId("landing-phone")).toHaveCount(0); // the drawn phone of grey bars is gone
    await expect(page.getByTestId("landing-preview-frame")).toHaveAttribute("role", "img");
    await expect(page.getByTestId("landing-preview-frame")).toHaveAttribute("aria-label", /patient home with made-up data/);
    await expect(page.getByTestId("landing-preview-hello")).toHaveText("Good morning, Anika");
    for (const label of ["Book a doctor", "Health records", "My medicines", "Upcoming appointment", "Dr Meera Iyer", "Thu 8 Jan, 10:30 am · Video visit", "Recent reports", "Report from City Lab", "All in range", "Medicines today", "Next: 8:00 pm", "2 medicines", "My family"]) {
      await expect(pv.getByText(label, { exact: true }), label).toBeVisible();
    }
    await expect(page.getByTestId("landing-preview-family")).toContainText("Ravi Rao");
    await expect(page.getByTestId("landing-preview-family")).toContainText("Lakshmi Rao");
    await expect(page.getByTestId("landing-preview-avatar")).toHaveText("AR");
    await expect(page.getByTestId("landing-preview-doctor")).toHaveText("MI");
    await expect(page.getByTestId("landing-preview-member")).toHaveText(["RR", "LR"]);
    // no skeleton: no drawn bars, no picture, nothing to press, every box holds words or an icon
    // the only drawings are the small design-system icons (24 px at most), never a drawn screen of bars
    const bigDrawings = await pv.evaluate((root) => [...root.querySelectorAll("svg")].filter((g) => g.getBoundingClientRect().width > 32 || g.getBoundingClientRect().height > 32).length);
    expect(bigDrawings).toBe(0);
    await expect(pv.locator("img, image, button, a, input")).toHaveCount(0);
    const empty = await pv.evaluate((root) => [...root.querySelectorAll<HTMLElement>("span, div")].filter((e) => e.offsetWidth > 40 && e.offsetHeight > 6 && !e.textContent?.trim() && !e.querySelector("svg")).length);
    expect(empty).toBe(0);
    const box = await pv.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await page.getByTestId("landing-lang").selectOption("hi");
    await expect(pv.getByText("आज की दवाइयाँ", { exact: true })).toBeVisible();
    await page.getByTestId("landing-lang").selectOption("en");
    expect(outside).toEqual([]);
  });

  test("the MedBridge logos (top bar and footer) return to the top; the phone Menu opens and closes", async ({ page }) => {
    await api(page);
    await page.goto("./");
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
      await expect(m.getByRole("link", { name: "About", exact: true })).toBeVisible();
      await m.locator("summary").click();
      await expect(m).not.toHaveAttribute("open", "");
    } else await expect(page.getByTestId("landing-menu")).toBeHidden();
  });

  test("language: English, Telugu and Hindi change the page and are kept", async ({ page }) => {
    await api(page);
    await page.goto("./");
    await page.getByTestId("landing-lang").selectOption("te");
    await expect(page.getByTestId("landing-title")).toHaveText("మీ ఆరోగ్యం, జీవితాంతం అనుసంధానంగా");
    await page.getByTestId("landing-lang").selectOption("hi");
    await expect(page.getByTestId("landing-title")).toHaveText("आपकी सेहत, हमेशा जुड़ी हुई");
    await page.reload();
    await expect(page.getByTestId("landing-title")).toHaveText("आपकी सेहत, हमेशा जुड़ी हुई");
    await page.getByTestId("landing-lang").selectOption("en");
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
  });

  test("every Sign in on the page opens the sign-in page; every Work with Us and Partner with Us opens its form", async ({ page }) => {
    await api(page);
    for (const id of ["landing-signin", "landing-hero-signin", "landing-patients-cta"]) {
      await page.goto("./");
      await page.getByTestId(id).click();
      await expect(page, id).toHaveURL(/\/signin\.html$/);
      await expect(page.getByTestId("auth-signin")).toBeVisible();
    }
    for (const [id, form] of [["landing-hero-work", "apply-doctor"], ["landing-doctors-cta", "apply-doctor"], ["landing-hero-partner", "apply-clinic"], ["landing-clinics-cta", "apply-clinic"]] as const) {
      await page.goto("./");
      await page.getByTestId(id).click();
      await expect(page.getByTestId(form), id).toBeVisible();
      await expect.poll(() => y(page)).toBe(0);
      await page.getByTestId("apply-back-home").click();
      await expect(page.getByTestId("landing-title")).toBeInViewport();
    }
  });

  test("footer Terms of Use and Privacy Notice open their texts, and each text leads back home", async ({ page }) => {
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
