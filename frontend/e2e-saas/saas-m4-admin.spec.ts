// SaaS M4: Clinic and Admin workspace on the demo environment (PGlite with the real migrations, seed
// and RLS; simulated sign-in by persona). Front desk, clinic admin, billing, two platform admins.
import { expect, type Page, test } from "@playwright/test";
import { navLabels, openTab } from "./nav";
import { expectInView, pageOverflow } from "./inView";
import { pinClock, seededVisitDayOf } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const PATIENT_NAMES = /Asha \(synthetic\)|Ravi \(synthetic\)|Meena \(synthetic\)/;

async function openAdmin(page: Page, persona: string) {
  await pinClock(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/admin");
  await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  if (persona !== "clinicadmin") {
    await page.getByTestId("demo-persona").selectOption(persona);
  }
  // M10 Phase 2b (O9): the clinic opens on Appointments (the queue, or Coming up for roles without it), the platform on Home
  await expect(page.getByTestId("adm-queue").or(page.getByTestId("adm-overview")).or(page.getByTestId("ws-admin-home")).first()).toBeVisible({ timeout: 45_000 });
}

async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}

/** The seeded Dr Farah appointment in the front desk queue. M9-TZ: it is on the India day of the seed's
 * visit (clinic hour at the seed moment + 2 hours, from the page clock openAdmin pinned), not of this
 * test's own "now + 2 hours" (CI run 49589711882). */
async function farahQueueRow(page: Page) {
  const row = page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" });
  if ((await row.count()) === 0) {
    await page.getByTestId("queue-day").fill(seededVisitDayOf(page));
  }
  await expect(row).toHaveCount(1);
  return row;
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
    // M10 Phase 2b (O9): the clinic opens on Appointments, the visit is in its queue, in India time; Home has the numbers
    await expect(page.getByTestId("page-title")).toHaveText("Appointments");
    await farahQueueRow(page);
    await expect(page.getByTestId("adm-queue")).toContainText("India time"); // same clock as the front desk queue, whatever the browser zone
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Appointments", "Team", "Schedules", "Settings"]); // M10 Phase 2a: Team holds doctors and staff, Settings the details, payments, reports and Activity log; 2b: Home (O9)
    await openTab(page, "home");
    await expect(page.getByTestId("adm-overview")).toBeVisible();
    await expect(page.getByTestId("page-title")).toContainText("Synthetic City Clinic");
    await expect(page.getByTestId("kpi-invites")).toContainText("1");
    await openTab(page, "members");
    await expect(page.getByTestId("member-row").first()).toBeVisible();
    await expect(page.getByTestId("adm-members").getByTestId("avatar").first()).toHaveText(/^[A-Z]{1,2}$/);
    await expect(page.locator("[data-testid=adm-members] img")).toHaveCount(0); // initials, never photos
    await page.getByTestId("invite-open").click(); // M10 Phase 2b (c-invite): Invite opens the form; the role is chosen explicitly
    await page.getByTestId("invite-email").fill("real.person@gmail.com");
    await page.getByTestId("invite-role-doctor_assistant").check();
    await page.getByTestId("invite-send").click();
    await expect(page.getByTestId("adm-error")).toContainText("example.test");
    await page.getByTestId("invite-email").fill("new.assistant@example.test");
    await page.getByTestId("invite-role-doctor_assistant").check();
    await page.getByTestId("invite-send").click();
    await expect(page.getByTestId("adm-ok")).toContainText("new.assistant@example.test");
    await expect(page.getByTestId("invite-row").filter({ hasText: "new.assistant@example.test" })).toContainText("Doctor's assistant");
    await openTab(page, "clinics");
    await expect(page.getByTestId("clinic-row")).toContainText("Synthetic City Clinic, Hyderabad (TG)");
    await page.getByTestId("clinic-edit").click();
    await page.getByTestId("clinic-fee").fill("650");
    await page.getByTestId("clinic-save").click();
    await expect(page.getByTestId("clinic-row")).toContainText("Fee ₹650");
    await openTab(page, "billing");
    await expect(page.getByTestId("billing-inactive")).toHaveText("Billing not active");
    await expect(page.locator("input[autocomplete=cc-number], input[name*=card]")).toHaveCount(0); // L2: no card form
    await expect(page.getByTestId("payment-row")).toContainText("Test payment (no money moved)"); // M7: plain words, no provider codes
    await expect(page.getByTestId("refund-open")).toHaveCount(0); // a clinic admin cannot refund
    await openTab(page, "analytics");
    await expect(page.getByTestId("an-suppression")).toContainText("Fewer than 5"); // M7: "<5" in words
    await expect(page.getByTestId("an-status").getByTestId("bar-value").first()).toHaveText("Fewer than 5");
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").first()).toBeVisible();
    // M7: no developer settings for the clinic; "Features on your plan" is read-only with "Request a change"
    await expect(page.getByTestId("ws-nav-flags")).toHaveCount(0);
    await openTab(page, "clinics");
    await expect(page.getByTestId("plan-features")).toBeVisible();
    await expect(page.getByTestId("plan-features").getByTestId("flag-toggle")).toHaveCount(0);
    await expect(page.getByTestId("freq-open")).toBeVisible();
    await noPatientData(page);
    expect(errors).toEqual([]);
  });

  test("front desk: queue without patient names, check-in token, schedules and days off", async ({ page }) => {
    await openAdmin(page, "frontdesk");
    await openTab(page, "appointments");
    await expect(page.getByTestId("adm-queue")).toBeVisible();
    const row = await farahQueueRow(page);
    await expect(row.getByTestId("queue-status")).toHaveText("Confirmed");
    await row.getByTestId("queue-checkin").click();
    await expect(page.getByTestId("adm-ok")).toContainText("Checked in");
    await expect(row.getByTestId("queue-token")).toHaveText("C-1");
    await expect(row.getByTestId("queue-status")).toHaveText("Checked in");
    await noPatientData(page);
    await openTab(page, "schedules");
    await expect(page.getByTestId("sched-row").first()).toContainText("Dr Farah (synthetic)");
    await page.getByTestId("sched-day").selectOption("2");
    await page.getByTestId("sched-start").fill("10:00");
    await page.getByTestId("sched-end").fill("09:00");
    await page.getByTestId("sched-add").click();
    await expect(page.getByTestId("adm-error")).toContainText("end after it starts");
    await page.getByTestId("sched-end").fill("11:00");
    await page.getByTestId("sched-add").click();
    // UAT 2026-12-19 (owner item 3): saving weekly hours opens their times at once and says how many
    await expect(page.getByTestId("adm-ok")).toHaveText(/^Saved\. [1-9]\d* new times are open for patients to book\.$/);
    await expect(page.getByTestId("sched-open-slots")).not.toHaveText("No open times to book yet.");
    await page.getByTestId("sched-weeks").selectOption("1");
    await page.getByTestId("sched-generate").click();
    await expect(page.getByTestId("adm-ok")).toContainText("open for booking");
    await expect(page.getByTestId("sched-open-slots")).not.toHaveText("No open times to book yet."); // M7 wording for zero
    // no members or billing for the front desk
    await expect(page.getByTestId("ws-nav-members")).toHaveCount(0);
    await expect(page.getByTestId("ws-nav-billing")).toHaveCount(0);
  });

  test("billing admin refunds in test mode after a step-up; the payment shows the part refund", async ({ page }) => {
    await openAdmin(page, "billing");
    await openTab(page, "billing");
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
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Directory", "Emergency access", "Settings"]); // P4.1: Directory holds Accounts, Applications, Organisations and Doctor checks; M10 Phase 2a (O8): Settings holds platform settings, the team and the Activity log; 2b: names of mockups x-*
    await openTab(page, "doctors");
    const gopal = page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" });
    await expect(gopal.getByTestId("doctor-checks")).toHaveText("4 of 6 checks done");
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
    await openTab(page, "doctors");
    const g2 = page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" });
    await expect(g2.getByTestId("doctor-checks")).toHaveText("6 of 6 checks done");
    await g2.getByTestId("doctor-open").click();
    await g2.getByTestId("doctor-verify").click();
    await stepUp(page);
    await expect(page.getByTestId("adm-ok")).toContainText("Doctor verified");
    // M10 Phase 1 (CI #175): once the Under review list has reloaded without Dr Gopal, the confirmation is
    // still there and on screen (it used to go with his row)
    await expect(g2).toHaveCount(0);
    await expect(page.getByTestId("doctors-empty")).toBeVisible();
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: "Doctor verified" }));
  });

  test("break-glass needs a second admin and an after-review; organisations and flags", async ({ page }) => {
    await openAdmin(page, "padmin1");
    await openTab(page, "breakglass");
    await page.getByTestId("bg-open").click(); // M10 Phase 2b (x-access): Request opens the form
    await page.getByTestId("bg-patient").fill("20000000-0000-0000-0000-000000000001");
    await page.getByTestId("bg-reason").fill("Synthetic emergency drill for testing access");
    await page.getByTestId("bg-request").click();
    await stepUp(page);
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Waiting for a second admin");
    await expect(page.getByTestId("bg-approve")).toHaveCount(0); // not for the requester
    await openTab(page, "flags");
    const scribe = page.getByTestId("flag-row").filter({ hasText: "scribe.enabled" });
    await expect(scribe.getByTestId("flag-effective")).toHaveText("Off");
    await scribe.getByTestId("flag-toggle").click(); // the step-up from the request above is still fresh (5 minutes)
    await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
    await expect(scribe.getByTestId("flag-effective")).toHaveText("On");
    const pay = page.getByTestId("flag-row").filter({ hasText: "adapter.payment" });
    await pay.getByTestId("flag-select").selectOption("razorpay_test");
    await pay.getByTestId("flag-save").click();
    await expect(page.getByTestId("adm-error")).toContainText("mock adapters only");
    await openTab(page, "organisations");
    await page.getByTestId("org-add").click(); // M10 Phase 2b (x-orgs): Add opens the form (x-org-new)
    await page.getByTestId("org-name").fill("Synthetic Riverside Clinic");
    await page.getByTestId("org-slug").fill("synthetic-riverside");
    await page.getByTestId("org-create").click();
    await expect(page.getByTestId("adm-ok")).toContainText("free pilot plan");
    await expect(page.getByTestId("org-row").filter({ hasText: "Synthetic Riverside Clinic" })).toContainText("Free pilot plan"); // M7: plan in words
    // the second admin approves the break-glass request
    await page.getByTestId("demo-persona").selectOption("padmin2");
    await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 45_000 });
    await openTab(page, "breakglass");
    await page.getByTestId("bg-approve").first().click();
    await stepUp(page);
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Active");
    await page.getByTestId("bg-end").first().click();
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Ended, to review");
  });

  test("language switch shows Telugu and Hindi labels, with no AI-written notice in the header (O10)", async ({ page }) => {
    await openAdmin(page, "clinicadmin");
    await page.getByTestId("adm-lang").selectOption("te");
    await expect(page.getByTestId("adm-lang-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    // M10 Phase 2b (mockups c-*): the phone bottom bar (below 768 px) shows the short name "Hours" and keeps the
    // full name in the button's accessible name; the side menu shows the full name. CI #211 (axe
    // label-content-name-mismatch): a phone bar name starts with the word it shows when that word is not a
    // word of the full name (navConfig barName), so Telugu reads "<short>, <full>"; Hindi "समय" is a word of
    // "समय-सारणी", so its name stays the full name alone.
    const phoneBar = (page.viewportSize()?.width ?? 1280) < 768;
    const sched = page.getByTestId("ws-nav-schedules");
    await expect(sched).toHaveAccessibleName(phoneBar ? "సమయాలు, షెడ్యూల్‌లు" : "షెడ్యూల్‌లు");
    await expect(sched).toHaveText(phoneBar ? "సమయాలు" : "షెడ్యూల్‌లు");
    await page.getByTestId("adm-lang").selectOption("hi");
    await expect(sched).toHaveAccessibleName("समय-सारणी");
    await expect(sched).toHaveText(phoneBar ? "समय" : "समय-सारणी");
    await expect(page.getByTestId("adm-lang-note")).toHaveCount(0);
    // narrow screens: nothing wider than the viewport
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});
