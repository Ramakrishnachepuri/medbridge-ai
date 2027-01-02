// M10 Phase 2a: the redesign's foundation as a person sees it, at 390x844, 820x1180 and 1440x900 in desktop
// Chromium and on every other project's own screen (e2e-saas/inView.ts): the shell (burgundy bar with
// MedBridge only, at most five menu items, the Activity log inside Settings, O8), the workspace switch as
// one sheet (a-switch), "Confirm it is you" then the same change once more (FR-19), and the landing page
// redrawn in the same style (O7). Synthetic data only. Screenshots for the mockup comparison go to
// M10_SHOTS (local runs only).
import { expect, type Page, test } from "@playwright/test";
import { eachSize, expectInView, pageOverflow, pressAndSee } from "./inView";
import { CODE, mockApi } from "./mockApi";
import { navLabels, openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
const SHOTS = process.env.M10_SHOTS;
async function shot(page: Page, name: string, size: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size}/${name}.png`, fullPage: true });
}
async function startDemo(page: Page, ws: "patient" | "family" | "doctor" | "admin", persona?: string) {
  await page.goto(`${DEMO}`);
  await page.getByTestId("start-demo").click();
  await page.goto(`${DEMO}#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(persona === "padmin1" ? /Platform admin 1/i : new RegExp(persona, "i"), { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}
const noSideways = async (page: Page) => expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

eachSize((size) => {
  test("shell: burgundy bar with MedBridge only, five menu items at most, Activity log inside Settings (O8)", async ({ page }) => {
    await startDemo(page, "admin", "padmin1");
    const bar = page.getByTestId("ws-topbar");
    await expect(bar).toHaveCSS("background-color", "rgb(128, 0, 32)");
    await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge");
    await expect(page.getByTestId("ws-header")).not.toContainText(/RSPRS|Powered by|AI-written/);
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Directory", "Emergency access", "Settings"]); // M10 Phase 2b (mockups x-*); P4.1: Directory holds Accounts, Applications, Organisations, Doctor checks
    await expect(page.getByTestId("ws-nav-directory").first()).toHaveAttribute("data-nav-children", "accounts applications organisations doctors");
    if (await page.getByTestId("ws-nav-more").count()) throw new Error("no More button: five items fit");
    // Settings opens its first part; the switch on the page is in view and holds the Activity log
    await pressAndSee(page.getByTestId("ws-nav-settings"), page.getByTestId("ws-subnav"));
    await expect(page.getByTestId("ws-nav-settings")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("ws-nav-flags")).toHaveAttribute("aria-current", "page");
    await pressAndSee(page.getByTestId("ws-nav-audit"), page.getByTestId("page-title"));
    await expect(page.getByTestId("page-title")).toHaveText("Activity log");
    await expect(page.getByTestId("ws-nav-settings")).toHaveAttribute("aria-current", "page");
    await shot(page, "shell-platform-settings-audit", size);
    // back to a plain item: the switch goes away
    await openTab(page, "home");
    await expect(page.getByTestId("ws-subnav")).toHaveCount(0);
    await noSideways(page);
  });

  test("shell: patient Profile holds Family and sharing and Privacy; clinic Team and Settings", async ({ page }) => {
    await startDemo(page, "patient");
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Visits", "Ask MedBridge", "My health records", "Profile"]);
    await shot(page, "shell-patient-home", size);
    // M10 Phase 2b (p-profile): the Profile page opens at its title and lists Family and sharing and Privacy
    // as rows, no switch (on a 390x844 phone the approved p-profile has the Privacy row under the first screen)
    await pressAndSee(page.getByTestId("ws-nav-profile"), page.getByTestId("page-title"));
    await expect(page.getByTestId("page-title")).toHaveText("Profile");
    await expect(page.getByTestId("pa-profile-privacy")).toBeVisible();
    await expect(page.getByTestId("ws-subnav")).toHaveCount(0);
    await pressAndSee(page.getByTestId("pa-profile-privacy"), page.getByTestId("page-title"));
    await expect(page.getByTestId("page-title")).toHaveText("Privacy");
    await expect(page.getByTestId("ws-nav-profile")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("demo-ws-admin").click();
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Appointments", "Team", "Schedules", "Settings"]); // M10 Phase 2b (O9, mockups c-*)
    await openTab(page, "audit"); // through Settings
    await expectInView(page.getByTestId("page-title"));
    await expect(page.getByTestId("page-title")).toHaveText("Activity log");
    await noSideways(page);
  });

  test("workspace switch (a-switch): one sheet over the page with a row per workspace, the open one marked", async ({ page }) => {
    await startDemo(page, "doctor", "kiran"); // Dr Kiran: doctor and clinic admin of the practice he runs
    await pressAndSee(page.getByTestId("switch-workspace-button"), page.getByTestId("switch-workspace-menu"));
    const sheet = page.getByTestId("switch-workspace-menu");
    await expect(sheet).toHaveAttribute("role", "dialog");
    await expect(sheet.getByRole("radio", { checked: true })).toHaveAttribute("data-testid", "switch-to-doctor");
    await expectInView(page.getByTestId("switch-to-clinic_admin"));
    await expect(sheet.locator("img")).toHaveCount(0); // initials only (O6)
    await shot(page, "a-switch-kiran", size);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await page.getByTestId("switch-workspace-button").click();
    await page.getByTestId("switch-to-clinic_admin").click();
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  });

  test("step-up (FR-19): a consent change refused for an old check asks Confirm it is you, then goes through once", async ({ page }) => {
    await mockApi(page);
    let withdraws = 0;
    await page.route("**/api/v2/consents/*/withdraw", (r) => (++withdraws === 1 ? r.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "step_up_required", message: "Please confirm it is you again first." }) }) : r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' })));
    await page.route("**/api/v2/auth/reauth/start", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ method: "authenticator" }) }));
    await page.route("**/api/v2/auth/reauth/verify", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
    await page.goto("./patient.html");
    await page.getByTestId("signin-email").fill("asha.patient@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill(CODE);
    await page.getByTestId("signin-verify").click();
    await openTab(page, "privacy");
    await pressAndSee(page.getByTestId("withdraw-0003"), page.getByTestId("stepup-sheet"));
    await expect(page.getByTestId("stepup-sheet")).toContainText("Confirm it is you");
    await shot(page, "stepup-sheet", size);
    await page.getByTestId("stepup-code").click();
    await page.getByTestId("stepup-code-input").fill("123456");
    await page.getByTestId("stepup-check").click();
    await expect(page.getByTestId("stepup-sheet")).toHaveCount(0);
    await expect.poll(() => withdraws).toBe(2); // refused once, confirmed, then the same change once more
    await expect(page.getByTestId("withdraw-error")).toHaveCount(0);
  });

  test("landing (O7; WS2 white bar): MedBridge only, Sign in, sections reachable in view", async ({ page }) => {
    await page.goto("./welcome.html");
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
    await expectInView(page.getByTestId("landing-title"));
    await expectInView(page.getByTestId("landing-signin"));
    await expect(page.getByTestId("landing-brand").first()).toContainText("MedBridge");
    await expect(page.locator("body")).not.toContainText(/RSPRS|Powered by|AI-written/);
    // WS2 (owner D2 2026-12-31): real product screens and two licensed photos, all served by this site
    for (const src of await page.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).getAttribute("src")))) expect(src).toMatch(/^\/home\//);
    // P2 (owner 2026-12-28, mockup 01): one Sign in (header) to the common sign-in page, one Get started in the hero
    // (the role chooser; the old M10 "landing-get-started" stays gone), the three journey cards
    await expect(page.getByTestId("landing-get-started")).toHaveCount(0);
    await expect(page.getByTestId("landing-hero-start")).toHaveAttribute("href", /signin\.html\?start$/);
    await expect(page.getByTestId("landing-signin")).toHaveAttribute("href", /signin\.html$/);
    await expectInView(page.getByTestId("landing-hero-start"));
    for (const j of ["patient", "doctor", "clinic"]) await expect(page.getByTestId(`landing-journey-${j}-cta`)).toBeAttached();
    await shot(page, "landing", size);
    // a menu choice brings its section into view (FUNC-19), on every size. WS2 (2026-12-31): every menu item is a
    // section of the page; the one checked here is For clinics (the last one)
    const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
    if (desktop) await page.getByTestId("landing-nav").getByRole("link", { name: "For clinics" }).click();
    else {
      await page.getByTestId("landing-menu").locator("summary").click();
      await page.getByTestId("landing-menu").getByRole("link", { name: "For clinics" }).click();
      await expect(page.getByTestId("landing-menu")).not.toHaveAttribute("open", "");
    }
    await expectInView(page.getByTestId("landing-clinics"));
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-hi").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-title")).toHaveText("आपकी सेहत, हमेशा जुड़ी हुई");
    await expect(page.getByTestId("landing-ai-note")).toHaveCount(0);
    await noSideways(page);
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-en").click(); // WS2 17:33 CST: language listbox
    // M14 (owner, 2026-12-23; WS2 one safety line in the footer): no health disclaimer banner on the public landing page (desktop and phones,
    // English, Telugu and Hindi, whatever country this device chose); the legal links stay in the footer
    await page.evaluate(() => localStorage.setItem("mb.country", "IN"));
    await page.reload();
    for (const l of ["en", "te", "hi"]) {
      await page.getByTestId("landing-lang").click(); await page.getByTestId(`landing-lang-option-${l}`).click(); // WS2 17:33 CST: language listbox
      await expect(page.getByTestId("landing-emergency")).toHaveCount(0);
      const foot = await page.locator("footer").innerText();
      // WS2 (owner UAT 2026-12-31, N1.4): still no disclaimer banner and no country numbers, but the footer carries the
      // one concise safety line (general emergency sentence, since no country is known on the public page)
      expect(foot).not.toMatch(/not medical advice|వైద్య సలహా|चिकित्सा सलाह|\b(112|108|911|999)\b/i);
      await expect(page.getByTestId("landing-footer-safety")).toHaveCount(1);
      await expect(page.getByTestId("landing-legal-terms")).toBeVisible();
    }
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-en").click(); // WS2 17:33 CST: language listbox
    await page.evaluate(() => localStorage.removeItem("mb.country"));
  });
});
