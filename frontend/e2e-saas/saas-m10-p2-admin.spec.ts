// M10 Phase 2b: the clinic admin and platform admin workspaces redrawn to the approved mockups (c-* and x-*,
// owner approval 2026-12-16), checked the way a person sees them at 390x844, 820x1180 and 1440x900 in desktop
// Chromium and on every other project's own screen (e2e-saas/inView.ts): the clinic opens on Appointments
// (O9), five menu items at most (O8), the cancel question as one sheet, the invite and add forms checked when
// pressed with the message at the field, results on screen at the row. Demo environment (PGlite with the
// real migrations and seed). Synthetic data only. Screenshots for the mockup comparison go to M10_SHOTS
// (local runs only).
import { expect, type Page, test } from "@playwright/test";
import { pinClock, seededVisitDayOf } from "./clock";
import { eachSize, expectInView, pageOverflow, pressAndSee } from "./inView";
import { navLabels, openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const SHOTS = process.env.M10_SHOTS;
const PATIENT_NAMES = /Asha \(synthetic\)|Ravi \(synthetic\)|Meena \(synthetic\)/;

async function shot(page: Page, name: string, size: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${size}/${name}.png` });
}
async function start(page: Page, persona: "clinicadmin" | "padmin1") {
  await pinClock(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/admin");
  await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  if (persona === "padmin1") {
    await page.getByTestId("demo-persona").selectOption("padmin1");
    await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}
async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}
const noSideways = async (page: Page) => expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

eachSize((size) => {
  test("clinic admin opens on Appointments (O9); Home has the numbers and what needs attention; five menu items (O8)", async ({ page }) => {
    await start(page, "clinicadmin");
    await expect(page.getByTestId("page-title")).toHaveText("Appointments");
    await expectInView(page.getByTestId("adm-queue"));
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Appointments", "Team", "Schedules", "Settings"]);
    if (await page.getByTestId("ws-nav-more").count()) throw new Error("no More button: five items fit");
    await expect(page.getByTestId("queue-today")).toHaveAttribute("aria-pressed", "true");
    await shot(page, "c-queue", size);
    await pressAndSee(page.getByTestId("queue-tomorrow"), page.getByTestId("queue-row").or(page.getByTestId("queue-empty")).first());
    await expect(page.getByTestId("queue-tomorrow")).toHaveAttribute("aria-pressed", "true");
    await openTab(page, "home");
    await expect(page.getByTestId("page-title")).toHaveText(/Synthetic City Clinic/);
    await expectInView(page.getByTestId("adm-overview"));
    await expectInView(page.getByTestId("kpi-today"));
    await expect(page.getByTestId("adm-needs")).toBeVisible();
    await shot(page, "c-home", size);
    // a number opens its page, at the top
    await pressAndSee(page.getByTestId("kpi-today").getByRole("button"), page.getByTestId("adm-queue"));
    await expect(page.getByTestId("page-title")).toHaveText("Appointments");
    expect(await page.locator("body").innerText()).not.toMatch(PATIENT_NAMES);
    await noSideways(page);
  });

  test("clinic admin: Cancel asks in one sheet (c-cancel); Keep leaves the visit; Cancel visit shows the result at the row", async ({ page }) => {
    await start(page, "clinicadmin");
    await page.getByTestId("queue-day").fill(seededVisitDayOf(page));
    const row = page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" });
    await expect(row).toHaveCount(1);
    await pressAndSee(row.getByTestId("queue-cancel"), page.getByTestId("queue-cancel-confirm"));
    await expect(page.getByTestId("queue-cancel-confirm")).toContainText("Dr Farah (synthetic)");
    await shot(page, "c-cancel", size);
    await page.getByTestId("queue-cancel-no").click();
    await expect(page.getByTestId("queue-cancel-confirm")).toHaveCount(0);
    await expect(row.getByTestId("queue-status")).toHaveText("Confirmed");
    await row.getByTestId("queue-cancel").click();
    // M10 final (gap 2): Cancel visit with no reason picked says so at the reasons and cancels nothing
    await pressAndSee(page.getByTestId("queue-cancel-yes"), page.getByTestId("queue-why-missing"));
    await expect(row.getByTestId("queue-status")).toHaveText("Confirmed");
    await page.getByTestId("queue-why-clinic_closed").check();
    await pressAndSee(page.getByTestId("queue-cancel-yes"), page.getByTestId("adm-ok").filter({ hasText: "Cancelled" }));
    await expect(row.getByTestId("queue-status")).toHaveText(/Cancelled/);
    await expect(row.getByTestId("queue-cancel-reason")).toHaveText("The clinic is closed");
  });

  test("clinic admin: Team (c-team, c-doctor, c-staff, c-invite): invite checks the email and the role on press, at the field", async ({ page }) => {
    await start(page, "clinicadmin");
    await openTab(page, "doctors");
    await expect(page.getByTestId("doctor-row").first()).toBeVisible();
    await expect(page.getByTestId("adm-doctors").getByTestId("avatar").first()).toHaveText(/^[A-Z]{1,2}$/);
    await shot(page, "c-team", size);
    await pressAndSee(page.getByTestId("doctor-open").first(), page.getByTestId("doctor-profile"));
    await shot(page, "c-doctor", size);
    await openTab(page, "members");
    await expect(page.getByTestId("member-row").first()).toBeVisible();
    await expect(page.locator("[data-testid=adm-members] img")).toHaveCount(0); // O6: initials, never photos
    await shot(page, "c-staff", size);
    await pressAndSee(page.getByTestId("invite-open"), page.getByTestId("invite-form"));
    // the button is filled and pressable before anything is typed; pressing it shows what is missing, at the field
    await expect(page.getByTestId("invite-send")).toBeEnabled();
    await pressAndSee(page.getByTestId("invite-send"), page.getByTestId("invite-email-error"));
    await expectInView(page.getByTestId("invite-role-error"));
    await page.getByTestId("invite-email").fill("p2b.desk@example.test");
    await page.getByTestId("invite-role-front_desk").check();
    await expect(page.getByTestId("invite-email-error")).toHaveCount(0);
    await shot(page, "c-invite", size);
    await pressAndSee(page.getByTestId("invite-send"), page.getByTestId("adm-ok").filter({ hasText: "p2b.desk@example.test" }));
    await expect(page.getByTestId("invite-row").filter({ hasText: "p2b.desk@example.test" })).toContainText("Front desk");
    await noSideways(page);
  });

  test("clinic admin: Schedules (c-schedules) and Settings: clinic details checked on Save (c-details), payments clearly not live (c-billing), reports, activity log", async ({ page }) => {
    await start(page, "clinicadmin");
    await openTab(page, "schedules");
    await expect(page.getByTestId("sched-row").first()).toBeVisible();
    await shot(page, "c-schedules", size);
    await openTab(page, "clinics");
    await expect(page.getByTestId("clinic-row").first()).toBeVisible();
    const city = page.getByTestId("clinic-row").filter({ hasText: "Synthetic City Clinic" }).first();
    await pressAndSee(city.getByTestId("clinic-edit"), city.getByTestId("clinic-form"));
    await shot(page, "c-details", size);
    const fee = await city.getByTestId("clinic-fee").inputValue();
    await city.getByTestId("clinic-name").fill("");
    await pressAndSee(city.getByTestId("clinic-save"), city.getByTestId("clinic-name-error"));
    await city.getByTestId("clinic-form").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("clinic-form")).toHaveCount(0);
    // nothing was saved: the name and the fee are as before (FUNC-06 data loss guard)
    await city.getByTestId("clinic-edit").click();
    await expect(city.getByTestId("clinic-name")).toHaveValue(/Synthetic City Clinic/);
    await expect(city.getByTestId("clinic-fee")).toHaveValue(fee);
    await openTab(page, "billing");
    await expectInView(page.getByTestId("billing-mock"));
    await expect(page.getByTestId("billing-inactive")).toHaveText("Billing not active");
    await shot(page, "c-billing", size);
    await openTab(page, "analytics");
    await expect(page.getByTestId("an-suppression")).toBeVisible();
    await shot(page, "c-analytics", size);
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
    await shot(page, "c-audit", size);
    await noSideways(page);
  });

  test("platform admin: Home (x-home), Organisations with Add checked on press (x-orgs, x-org-new), Doctor checks (x-doctors, x-verify)", async ({ page }) => {
    await start(page, "padmin1");
    // P4.1: Organisations and Doctor checks sit in Directory with Accounts and Applications (still five or fewer, O8)
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Directory", "Emergency access", "Settings"]);
    await expect(page.getByTestId("page-title")).toHaveText("Platform overview");
    await expectInView(page.getByTestId("kpi-tenants"));
    await expect(page.getByTestId("adm-needs")).toBeVisible();
    await shot(page, "x-home", size);
    await openTab(page, "organisations");
    await expect(page.getByTestId("org-row").first()).toBeVisible();
    await shot(page, "x-orgs", size);
    await pressAndSee(page.getByTestId("org-add"), page.getByTestId("org-form"));
    await pressAndSee(page.getByTestId("org-create"), page.getByTestId("org-name-error"));
    await page.getByTestId("org-kind-independent_doctor").click();
    await page.getByTestId("org-name").fill("Synthetic Eye Care");
    await page.getByTestId("org-slug").fill("synthetic-eye-care");
    await pressAndSee(page.getByTestId("org-create"), page.getByTestId("org-solo-error"));
    await page.getByTestId("org-solo-no").check();
    await shot(page, "x-org-new", size);
    await page.getByTestId("org-create").click();
    await stepUp(page); // creating an organisation asks for the admin's code again
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: "free pilot plan" }));
    await expect(page.getByTestId("org-row").filter({ hasText: "Synthetic Eye Care" })).toBeVisible();
    // Pause asks first, at the row
    const eye = page.getByTestId("org-row").filter({ hasText: "Synthetic Eye Care" });
    await pressAndSee(eye.getByTestId("org-status"), eye.getByTestId("org-status-confirm"));
    await pressAndSee(eye.getByTestId("org-status-yes"), eye.getByTestId("adm-ok").filter({ hasText: "paused" }));
    await openTab(page, "doctors");
    await expect(page.getByTestId("doctor-row").first()).toBeVisible();
    await shot(page, "x-doctors", size);
    await pressAndSee(page.getByTestId("doctor-open").first(), page.getByTestId("checks-panel"));
    await shot(page, "x-verify", size);
    await noSideways(page);
  });

  test("platform admin: Emergency access opens its request on Request (x-access); Settings with features, team and Activity log (x-settings, x-audit)", async ({ page }) => {
    await start(page, "padmin1");
    await openTab(page, "breakglass");
    await expect(page.getByTestId("bg-intro")).toBeVisible();
    await expect(page.getByTestId("bg-form")).toHaveCount(0);
    await shot(page, "x-access", size);
    await pressAndSee(page.getByTestId("bg-open"), page.getByTestId("bg-form"));
    await page.getByTestId("bg-patient").fill("asha");
    await expectInView(page.getByTestId("bg-patient-help"));
    await shot(page, "x-access-review", size);
    await openTab(page, "flags");
    await expect(page.getByTestId("flag-row").first()).toBeVisible();
    await shot(page, "x-settings", size);
    await openTab(page, "members");
    await expect(page.getByTestId("member-row").first()).toBeVisible();
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
    await pressAndSee(page.getByTestId("audit-chain"), page.getByTestId("audit-chain-result"));
    await shot(page, "x-audit", size);
    await noSideways(page);
  });
});
