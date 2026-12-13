// SaaS M4: Clinic and Admin workspace on the demo environment (PGlite with the real migrations, seed
// and RLS; simulated sign-in by persona). Front desk, clinic admin, billing, two platform admins.
import { expect, type Page, test } from "@playwright/test";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const PATIENT_NAMES = /Asha \(synthetic\)|Ravi \(synthetic\)|Meena \(synthetic\)/;

async function openAdmin(page: Page, persona: string) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/admin");
  await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  if (persona !== "clinicadmin") {
    await page.getByTestId("demo-persona").selectOption(persona);
  }
  await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 45_000 });
}

async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}

async function noPatientData(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(PATIENT_NAMES);
  expect(text).not.toContain("\u2014");
}

test.describe("M4 Clinic and Admin workspace (demo env)", () => {
  test("clinic admin: overview, members with initials avatars, invitation, clinic settings; no patient names", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openAdmin(page, "clinicadmin");
    await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge");
    await expect(page.getByTestId("adm-overview")).toContainText("Synthetic City Clinic");
    await expect(page.getByTestId("kpi-invites")).toContainText("1");
    await expect(page.getByTestId("admin-appt-row")).toContainText("Dr Farah (synthetic)"); // M1 list kept
    await expect(page.getByTestId("admin-appt-row")).toContainText("India time"); // same clock as the front desk queue, whatever the browser zone
    await expect(page.getByTestId("ws-nav").getByRole("button")).toHaveText(["Home", "Appointments", "Members", "Clinics", "Doctors", "Schedules", "Plan and billing", "Analytics", "Audit log", "Feature flags"]);
    await page.getByTestId("ws-nav-members").click();
    await expect(page.getByTestId("member-row").first()).toBeVisible();
    await expect(page.getByTestId("adm-members").getByTestId("avatar").first()).toHaveText(/^[A-Z]{1,2}$/);
    await expect(page.locator("[data-testid=adm-members] img")).toHaveCount(0); // initials, never photos
    await page.getByTestId("invite-email").fill("real.person@gmail.com");
    await page.getByTestId("invite-send").click();
    await expect(page.getByTestId("adm-error")).toContainText("example.test");
    await page.getByTestId("invite-email").fill("new.assistant@example.test");
    await page.getByTestId("invite-role").selectOption("doctor_assistant");
    await page.getByTestId("invite-send").click();
    await expect(page.getByTestId("adm-ok")).toContainText("new.assistant@example.test");
    await expect(page.getByTestId("invite-row").filter({ hasText: "new.assistant@example.test" })).toContainText("Doctor's assistant");
    await page.getByTestId("ws-nav-clinics").click();
    await expect(page.getByTestId("clinic-row")).toContainText("Synthetic City Clinic, Hyderabad (TG)");
    await page.getByTestId("clinic-edit").click();
    await page.getByTestId("clinic-fee").fill("650");
    await page.getByTestId("clinic-save").click();
    await expect(page.getByTestId("clinic-row")).toContainText("Fee ₹650");
    await page.getByTestId("ws-nav-billing").click();
    await expect(page.getByTestId("billing-inactive")).toHaveText("Billing not active");
    await expect(page.locator("input[autocomplete=cc-number], input[name*=card]")).toHaveCount(0); // L2: no card form
    await expect(page.getByTestId("payment-row")).toContainText("order_mock_seed1");
    await expect(page.getByTestId("refund-open")).toHaveCount(0); // a clinic admin cannot refund
    await page.getByTestId("ws-nav-analytics").click();
    await expect(page.getByTestId("an-suppression")).toContainText("<5");
    await expect(page.getByTestId("an-status").getByTestId("bar-value").first()).toHaveText("<5");
    await page.getByTestId("ws-nav-audit").click();
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
    await page.getByTestId("ws-nav-flags").click();
    await expect(page.getByTestId("flags-readonly")).toBeVisible();
    await noPatientData(page);
    expect(errors).toEqual([]);
  });

  test("front desk: queue without patient names, check-in token, schedules and days off", async ({ page }) => {
    await openAdmin(page, "frontdesk");
    await page.getByTestId("ws-nav-appointments").click();
    await expect(page.getByTestId("adm-queue")).toBeVisible();
    // the seeded appointment starts two hours from now; pick its day in India time
    const row = page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" });
    if ((await row.count()) === 0) {
      const d = new Date(Date.now() + 2 * 3600_000);
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
      await page.getByTestId("queue-day").fill(day);
    }
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("queue-status")).toHaveText("Confirmed");
    await row.getByTestId("queue-checkin").click();
    await expect(page.getByTestId("adm-ok")).toContainText("Checked in");
    await expect(row.getByTestId("queue-token")).toHaveText("C-1");
    await expect(row.getByTestId("queue-status")).toHaveText("Checked in");
    await noPatientData(page);
    await page.getByTestId("ws-nav-schedules").click();
    await expect(page.getByTestId("sched-row").first()).toContainText("Dr Farah (synthetic)");
    await page.getByTestId("sched-day").selectOption("2");
    await page.getByTestId("sched-start").fill("10:00");
    await page.getByTestId("sched-end").fill("09:00");
    await page.getByTestId("sched-add").click();
    await expect(page.getByTestId("adm-error")).toContainText("end after it starts");
    await page.getByTestId("sched-end").fill("11:00");
    await page.getByTestId("sched-add").click();
    await expect(page.getByTestId("adm-ok")).toContainText("Session added");
    await page.getByTestId("sched-weeks").selectOption("1");
    await page.getByTestId("sched-generate").click();
    await expect(page.getByTestId("adm-ok")).toContainText("open for booking");
    await expect(page.getByTestId("sched-open-slots")).not.toHaveText("0 open slots ahead.");
    // no members or billing for the front desk
    await expect(page.getByTestId("ws-nav-members")).toHaveCount(0);
    await expect(page.getByTestId("ws-nav-billing")).toHaveCount(0);
  });

  test("billing admin refunds in test mode after a step-up; the payment shows the part refund", async ({ page }) => {
    await openAdmin(page, "billing");
    await page.getByTestId("ws-nav-billing").click();
    await page.getByTestId("refund-open").click();
    await page.getByTestId("refund-amount").fill("100");
    await page.getByTestId("refund-reason").fill("Synthetic goodwill refund");
    await page.getByTestId("refund-submit").click();
    await stepUp(page);
    await expect(page.getByTestId("adm-ok")).toContainText("Refund done in test mode");
    await expect(page.getByTestId("payment-row").getByTestId("payment-status")).toHaveText("Part refunded");
    await expect(page.getByTestId("payment-row")).toContainText("Refunded ₹100");
  });

  test("two platform admins verify a doctor; the checker cannot be the second reviewer (K1, K2)", async ({ page }) => {
    await openAdmin(page, "padmin1");
    await expect(page.getByTestId("ws-nav").getByRole("button")).toHaveText(["Home", "Appointments", "Members", "Doctors", "Analytics", "Audit log", "Break-glass", "Feature flags", "Organisations"]);
    await page.getByTestId("ws-nav-doctors").click();
    const gopal = page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" });
    await expect(gopal.getByTestId("doctor-checks")).toHaveText("Checks 4 of 6");
    await gopal.getByTestId("doctor-open").click();
    for (const k of ["telemedicine_course", "blacklist_check"]) {
      await gopal.getByTestId("check-kind").selectOption(k);
      await gopal.getByTestId("check-save").click();
      await expect(page.getByTestId("adm-ok")).toContainText("Check recorded");
    }
    await gopal.getByTestId("doctor-verify").click();
    await stepUp(page);
    await expect(page.getByTestId("adm-error")).toContainText("different platform admin");
    // second platform admin
    await page.getByTestId("demo-persona").selectOption("padmin2");
    await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("ws-nav-doctors").click();
    const g2 = page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" });
    await expect(g2.getByTestId("doctor-checks")).toHaveText("Checks 6 of 6");
    await g2.getByTestId("doctor-open").click();
    await g2.getByTestId("doctor-verify").click();
    await stepUp(page);
    await expect(page.getByTestId("adm-ok")).toContainText("Doctor verified");
  });

  test("break-glass needs a second admin and an after-review; organisations and flags", async ({ page }) => {
    await openAdmin(page, "padmin1");
    await page.getByTestId("ws-nav-breakglass").click();
    await page.getByTestId("bg-patient").fill("20000000-0000-0000-0000-000000000001");
    await page.getByTestId("bg-reason").fill("Synthetic emergency drill for testing access");
    await page.getByTestId("bg-request").click();
    await stepUp(page);
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Waiting for a second admin");
    await expect(page.getByTestId("bg-approve")).toHaveCount(0); // not for the requester
    await page.getByTestId("ws-nav-flags").click();
    const scribe = page.getByTestId("flag-row").filter({ hasText: "scribe.enabled" });
    await expect(scribe.getByTestId("flag-effective")).toHaveText("Off");
    await scribe.getByTestId("flag-toggle").click(); // the step-up from the request above is still fresh (5 minutes)
    await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
    await expect(scribe.getByTestId("flag-effective")).toHaveText("On");
    const pay = page.getByTestId("flag-row").filter({ hasText: "adapter.payment" });
    await pay.getByTestId("flag-select").selectOption("razorpay_test");
    await pay.getByTestId("flag-save").click();
    await expect(page.getByTestId("adm-error")).toContainText("mock adapters only");
    await page.getByTestId("ws-nav-organisations").click();
    await page.getByTestId("org-name").fill("Synthetic Riverside Clinic");
    await page.getByTestId("org-slug").fill("synthetic-riverside");
    await page.getByTestId("org-create").click();
    await expect(page.getByTestId("adm-ok")).toContainText("free pilot plan");
    await expect(page.getByTestId("org-row").filter({ hasText: "Synthetic Riverside Clinic" })).toContainText("Plan pilot_free");
    // the second admin approves the break-glass request
    await page.getByTestId("demo-persona").selectOption("padmin2");
    await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("ws-nav-breakglass").click();
    await page.getByTestId("bg-approve").first().click();
    await stepUp(page);
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Active");
    await page.getByTestId("bg-end").first().click();
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Ended, to review");
  });

  test("language switch shows Telugu and Hindi labels with the AI-written note", async ({ page }) => {
    await openAdmin(page, "clinicadmin");
    await page.getByTestId("adm-lang").selectOption("te");
    await expect(page.getByTestId("adm-lang-note")).toContainText("AI");
    await expect(page.getByTestId("ws-nav-schedules")).toHaveText("షెడ్యూల్‌లు");
    await page.getByTestId("adm-lang").selectOption("hi");
    await expect(page.getByTestId("ws-nav-schedules")).toHaveText("समय-सारणी");
    await expect(page.getByTestId("adm-lang-note")).toContainText("AI");
    // narrow screens: nothing wider than the viewport
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
