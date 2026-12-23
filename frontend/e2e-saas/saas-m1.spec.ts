// SaaS M1 (acceptance B1, B7, A3 in the UI): the production patient build has no role
// switching or DEMO banner, and the four workspace entry points sign in and load their homes.
import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE, mockApi, TOTP } from "./mockApi";
import { navLabels, openTab } from "./nav";

// Owner decision D1 (replaced 2026-12-20): the production root is the landing page; the v1.1.1 app is at /records/.
async function startDemoHome(page: import("@playwright/test").Page) {
  await page.goto("./records/#/welcome");
  await page.getByTestId("start-demo").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
}

test.describe("production patient build: no simulated role switching (B1)", () => {
  test("bundle has no role switcher, DEMO banner or demo database", () => {
    const dir = join(process.cwd(), "dist-demo/assets");
    const js = readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    for (const needle of ["role-switcher", "Role dashboards", "menu-role-", "acct-role-", "demo-env-banner", "demo-persona", "pglite.wasm"]) expect(js.includes(needle), needle).toBe(false);
  });

  test("profile menu, account page and routes carry no role switching", async ({ page }) => {
    await startDemoHome(page);
    await expect(page.getByTestId("demo-env-banner")).toHaveCount(0);
    await page.getByTestId("profile-icon").click();
    const menu = page.getByTestId("account-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId("role-switcher")).toHaveCount(0);
    await expect(menu.getByTestId("menu-roles")).toHaveCount(0);
    await expect(menu).not.toContainText("Role dashboards");
    for (const id of ["menu-notifications", "menu-account", "menu-family", "menu-add-person", "menu-privacy", "menu-data", "menu-about"]) await expect(menu.getByTestId(id)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("./records/#/account");
    await expect(page.getByTestId("account-page")).toBeVisible();
    await expect(page.getByTestId("acct-roles")).toHaveCount(0);
    for (const r of ["dashboard/doctor", "dashboard/admin", "w/doctor"]) {
      await page.goto(`./records/#/${r}`);
      await expect(page.getByText("This page does not exist.")).toBeVisible();
    }
  });

  test("production build keeps the v1.1.0 logo, Ask AI and the old accent (hardening item 6); page title MedBridge alone (M10 UAT E5)", async ({ page }) => {
    await startDemoHome(page);
    await expect(page.getByTestId("logo")).toContainText("MedBridge AI");
    await expect(page.getByTestId("nav-ask")).toHaveText("Ask AI");
    expect(await page.getByTestId("hero").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(135, 59, 70)");
    expect(await page.evaluate(() => document.documentElement.classList.contains("mb-saas-brand"))).toBe(false);
    await expect(page).toHaveTitle("MedBridge"); // M10 UAT 2026-12-17 (E5): the html title says MedBridge alone
  });

  test("existing features still open in the production build", async ({ page }) => {
    await startDemoHome(page);
    for (const [hash, marker] of [["ask", "ask-input"], ["reports", "nav-home"], ["medicines", "nav-home"], ["consult", "directory-notice"], ["family", "nav-home"]]) {
      await page.goto(`./records/#/${hash}`);
      await expect(page.getByTestId(marker).first()).toBeVisible();
    }
  });
});

test.describe("workspace entry points (mocked /api/v2)", () => {
  test("doctor signs in with email code and must enrol TOTP before the workspace loads (A3)", async ({ page }) => {
    const api = await mockApi(page);
    await page.goto("./doctor.html");
    await expect(page.getByRole("heading", { name: "Sign in to the Doctor workspace" })).toBeVisible();
    await page.getByTestId("signin-email").fill("farah.doctor@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill("111111");
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("signin-error")).toContainText("That code is not right.");
    await page.getByTestId("signin-code").fill(CODE);
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("mfa-secret")).toHaveText("JBSWY3DPEHPK3PXP");
    await expect(page.getByTestId("ws-doctor")).toHaveCount(0);
    expect(api.calls.some((c) => c.startsWith("GET /workspaces"))).toBe(false);
    await page.getByTestId("mfa-code").fill(TOTP);
    await page.getByTestId("mfa-verify").click();
    await expect(page.getByTestId("ws-chip")).toHaveText("Doctor");
    await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge"); // M12 follow-up 2026-12-22: the SaaS workspace says MedBridge only (legacy /records/ keeps its v1.1.1 logo)
    // M7: without the clinical API (this mock) the doctor workspace offers Today and Patients; the M1 list is under Patients
    await expect.poll(() => navLabels(page)).toEqual(["Today", "Patients"]);
    await openTab(page, "patients");
    await expect(page.getByTestId("doctor-patient-row")).toHaveCount(1);
    await page.locator('[data-testid^="open-medicines-"]').click();
    await expect(page.locator('[data-testid^="result-medicines-"]')).toHaveText("No access to this part");
    // M10 BRAND-01 (owner 2026-12-16): MedBridge alone, no "Powered by RSPRS AI" on any screen
    await expect(page.getByText(/RSPRS/)).toHaveCount(0);
  });

  test("patient workspace: sign in, home, consents, link to the health tools", async ({ page }) => {
    await mockApi(page);
    await page.goto("./patient.html");
    await page.getByTestId("signin-email").fill("asha.patient@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill(CODE);
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("ws-patient-home")).toContainText("Asha (synthetic)");
    // M7: Health Passport and My Care Journey are inside My health records; consents and access history inside Privacy
    await expect.poll(() => navLabels(page)).toEqual(["Home", "My health records", "Privacy"]);
    await expect(page.getByTestId("ws-health-tools")).toHaveAttribute("href", "./records/#/"); // D1 (2026-12-20): v1.1.1 moved to /records/
    await openTab(page, "privacy");
    await expect(page.getByTestId("consent-row")).toContainText("Consulting a doctor online");
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
  });

  test("patient-only user opening the doctor or admin workspace sees no access (B7)", async ({ page }) => {
    const api = await mockApi(page);
    for (const ws of ["doctor", "admin"]) {
      await page.goto(`./${ws}.html`);
      await page.getByTestId("signin-email").fill("asha.patient@example.test");
      await page.getByTestId("signin-send").click();
      await page.getByTestId("signin-code").fill(CODE);
      await page.getByTestId("signin-verify").click();
      await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
    }
    expect(api.calls.some((c) => c.startsWith("GET /workspaces"))).toBe(false);
  });

  test("family and admin workspaces load with role-aware nav", async ({ page }) => {
    await mockApi(page);
    await page.goto("./family.html");
    await page.getByTestId("signin-email").fill("meena.family@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill(CODE);
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("family-row")).toContainText("Daughter");
    await expect.poll(() => navLabels(page)).toEqual(["People"]); // M7: no separate Home; M10 Phase 2b: the mockup's name "People"
    const page2 = await page.context().newPage();
    await mockApi(page2);
    await page2.goto("./admin.html");
    await page2.getByTestId("signin-email").fill("clinic.admin@example.test");
    await page2.getByTestId("signin-send").click();
    await page2.getByTestId("signin-code").fill(CODE);
    await page2.getByTestId("signin-verify").click();
    await page2.getByTestId("mfa-code").fill(TOTP);
    await page2.getByTestId("mfa-verify").click();
    await expect.poll(() => navLabels(page2)).toEqual(["Appointments", "Staff"]); // M7: Home and Appointments merged; Members renamed. M10 Phase 2b (mockups c-*): plain names
    await expect(page2.getByTestId("admin-appt-row")).toContainText("Dr Farah (synthetic)");
  });

  test("only test addresses are accepted outside production", async ({ page }) => {
    await mockApi(page);
    await page.goto("./patient.html");
    await page.getByTestId("signin-email").fill("someone@gmail.com");
    await page.getByTestId("signin-send").click();
    await expect(page.getByTestId("signin-error")).toContainText("only @example.test");
  });
});
