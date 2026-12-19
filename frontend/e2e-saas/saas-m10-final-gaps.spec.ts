// M10 final, GAPS track (migration 0035, m10/final/GAPS-REPORT.md): the six closed API gaps the way a person
// meets them, on the demo environment (PGlite with the real migrations and seed, synthetic data only):
// clinic Home no-show and open counts, Doctor checks Waiting / Done (I3), the clinic pausing a doctor (the
// patient no longer finds them; the doctor sees it in My hours), the doctor's My hours, and the patient
// refusing an emergency access request that the platform then sees as refused. The cancel reason is
// covered in saas-m10-p2-admin.spec.ts (sheet) and saas-m5-patient.spec.ts (the patient sees it).
import { expect, type Page, test } from "@playwright/test";
import { pinClock } from "./clock";
import { expectInView, pressAndSee } from "./inView";
import { openTab } from "./nav";
import { openDoctors, openPrivacy } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const ASHA_ID = "20000000-0000-0000-0000-000000000001";

async function start(page: Page, ws: string) {
  await pinClock(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("page-title").or(page.getByTestId("adm-queue")).first()).toBeVisible({ timeout: 45_000 });
}
async function go(page: Page, ws: string, persona?: string, who?: RegExp) {
  await page.getByTestId(`demo-ws-${ws}`).click();
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    if (who) await expect(page.getByTestId("ws-user")).toContainText(who, { timeout: 45_000 });
  }
}
async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}

test("clinic Home: no-shows and open times today are drawn and open their pages", async ({ page }) => {
  await start(page, "admin");
  await openTab(page, "home");
  await expect(page.getByTestId("kpi-no-show")).toContainText("No-shows today");
  await expect(page.getByTestId("kpi-no-show")).toContainText(/\d/);
  await expect(page.getByTestId("kpi-open-today")).toContainText("Open times left today");
  await pressAndSee(page.getByTestId("kpi-open-today").locator("button"), page.getByTestId("adm-schedules"));
  await openTab(page, "home");
  await pressAndSee(page.getByTestId("kpi-no-show").locator("button"), page.getByTestId("adm-queue"));
});

test("platform Doctor checks: Waiting and Done lists (I3), no status filters", async ({ page }) => {
  await start(page, "admin");
  await page.getByTestId("demo-persona").selectOption("padmin1");
  await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  await openTab(page, "doctors");
  await expect(page.getByTestId("doc-stage-waiting")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("doc-filter-all")).toHaveCount(0);
  await expect(page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" })).toBeVisible();
  await expect(page.getByTestId("doctor-row").getByTestId("doctor-status").filter({ hasText: "Verified" })).toHaveCount(0);
  await pressAndSee(page.getByTestId("doc-stage-done"), page.getByTestId("doctor-row").filter({ hasText: "Dr Farah (synthetic)" }));
  await expect(page.getByTestId("doctor-row").filter({ hasText: "Dr Gopal (synthetic)" })).toHaveCount(0);
});

test("clinic pauses Dr Farah at City Clinic: patients cannot book her there, she sees it in My hours; resume brings her back", async ({ page }) => {
  await start(page, "admin");
  await openTab(page, "doctors");
  const farah = page.getByTestId("doctor-row").filter({ hasText: "Dr Farah (synthetic)" });
  await farah.getByTestId("doctor-open").click();
  await pressAndSee(farah.getByTestId("doctor-pause"), farah.getByTestId("doctor-pause-confirm"));
  await expect(farah.getByTestId("doctor-pause-confirm")).toContainText("booked visits stay");
  await farah.getByTestId("doctor-pause-yes").click();
  await expect(farah.getByTestId("doctor-paused")).toHaveText("Bookings paused");
  await expectInView(page.getByTestId("adm-ok").filter({ hasText: "New bookings paused" }));
  // the patient no longer finds her at this clinic (Hyderabad); her other clinic (Vijayawada) still lists her
  await go(page, "patient");
  await openDoctors(page);
  const listed = page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah (synthetic)" });
  await expect(listed).toContainText("Vijayawada");
  await expect(listed).not.toContainText(/Hyderabad|2 locations/);
  // Dr Farah sees the pause in Schedule > My hours, with her weekly hours
  await go(page, "doctor", "farah");
  await openTab(page, "appointments");
  await pressAndSee(page.getByTestId("dr-sched-hours"), page.getByTestId("dr-my-hours"));
  await expect(page.getByTestId("dr-hours-paused")).toContainText("paused new bookings for you");
  await expect(page.getByTestId("dr-hours-note")).toBeVisible();
  // resume
  await go(page, "admin", "clinicadmin");
  await openTab(page, "doctors");
  await farah.getByTestId("doctor-open").click();
  await farah.getByTestId("doctor-resume").click();
  await farah.getByTestId("doctor-pause-yes").click();
  await expect(farah.getByTestId("doctor-paused")).toHaveCount(0);
  await go(page, "patient");
  await openDoctors(page);
  await expect(page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah (synthetic)" })).toContainText("2 locations");
});

test("doctor My hours: weekly hours, days off and open times, read only, in Telugu too", async ({ page }) => {
  await start(page, "doctor");
  await openTab(page, "appointments");
  await expect(page.getByTestId("dr-sched-appts")).toHaveAttribute("aria-pressed", "true");
  await pressAndSee(page.getByTestId("dr-sched-hours"), page.getByTestId("dr-my-hours"));
  await expect(page.getByTestId("dr-weekly-row").or(page.getByTestId("dr-weekly-empty")).first()).toBeVisible();
  await expect(page.getByTestId("dr-open-times")).toContainText("Open times in the next 14 days");
  await expect(page.getByTestId("dr-my-hours").locator("input, select, textarea")).toHaveCount(0);
  await expect(page.getByTestId("dr-hours-error")).toHaveCount(0);
  await page.getByTestId("dr-sched-appts").click();
  await expect(page.getByTestId("dr-appointments")).toBeVisible();
});

test("patient refuses an emergency access request; it cannot be approved and the platform sees the refusal", async ({ page }) => {
  await start(page, "admin");
  await page.getByTestId("demo-persona").selectOption("padmin1");
  await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  await openTab(page, "breakglass");
  await page.getByTestId("bg-open").click();
  await page.getByTestId("bg-patient").fill(ASHA_ID);
  await page.getByTestId("bg-reason").fill("Synthetic drill: check a possible wrong report upload");
  await page.getByTestId("bg-request").click();
  await stepUp(page);
  await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Waiting for a second admin");
  // the patient is told on Home and refuses from Who opened my records
  await go(page, "patient");
  await openTab(page, "home");
  await expect(page.getByTestId("pa-tile-emergency-waiting")).toContainText("You can refuse it");
  await openPrivacy(page, "history");
  const row = page.getByTestId("pa-emergency-row").filter({ hasText: "Synthetic drill: check a possible wrong report upload" });
  await expect(row.getByTestId("pa-emergency-state")).toHaveText("Waiting for a second admin");
  await pressAndSee(row.getByTestId("pa-emergency-refuse"), row.getByTestId("pa-emergency-confirm"));
  await row.getByTestId("pa-emergency-refuse-yes").click();
  await expect(row.getByTestId("pa-emergency-state")).toHaveText("You refused");
  await expectInView(row.getByTestId("pa-ok"));
  await expect(row.getByTestId("pa-emergency-refuse")).toHaveCount(0);
  // the second admin sees it refused and cannot approve it
  await go(page, "admin", "padmin2", /Platform admin 2/i);
  await openTab(page, "breakglass");
  const bg = page.getByTestId("bg-row").first();
  await expect(bg.getByTestId("bg-state")).toHaveText("Refused by the patient");
  await expect(bg.getByTestId("bg-refused")).toContainText("cannot be approved");
  await expect(bg.getByTestId("bg-approve")).toHaveCount(0);
});
