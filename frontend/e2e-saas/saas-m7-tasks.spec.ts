// SaaS M7 common tasks per role (m7/USABILITY-TEST-PLAN.md section 6, "done when" checked on screen,
// mostly by visible text and roles). Tasks already scripted elsewhere are not repeated: D2 to D4 and
// D6 (saas-m2-clinical), C1 and A1 to A2 (saas-m4-admin), P2, P4, P6 and the emergency after-review
// (saas-m5-patient). Demo environment (PGlite, real migrations, seed and RLS; simulated sign-in).
import { expect, type Page, test } from "@playwright/test";
import { expectInView } from "./inView";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const ASHA_ID = "20000000-0000-0000-0000-000000000001";

async function openWs(page: Page, ws: string, persona?: string, who?: RegExp) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) await persona_(page, persona, who);
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}
async function persona_(page: Page, persona: string, who?: RegExp) {
  await page.getByTestId("demo-persona").selectOption(persona);
  await expect(page.getByTestId("ws-user")).toContainText(who ?? new RegExp(persona, "i"), { timeout: 45_000 });
}
async function stepUp(page: Page) {
  const d = page.getByRole("dialog");
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await expect(d.first()).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}
const indiaDay = (msFromNow: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + msFromNow));

test.describe("M7 common tasks, patient and family", () => {
  test("patient: P1 book a video visit with a doctor who speaks Telugu, P3 share reports but not medicines with her daughter, P5 who opened my records, P7 stop Dr Farah", async ({ page }) => {
    await openWs(page, "patient");
    // P1 (M10 Phase 2b: Visits > See all doctors > Speaks Telugu > Book > a day > a video time > Confirm)
    await page.getByRole("button", { name: /Visits/ }).first().click();
    await page.getByRole("button", { name: "See all doctors" }).click();
    await page.getByRole("button", { name: "Speaks Telugu" }).click();
    const kiran = page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" });
    await expect(page.getByTestId("pa-doctor")).toHaveCount(1);
    await kiran.getByRole("button", { name: "Book" }).click();
    const video = page.locator("[data-testid=pa-slot][data-mode=video]");
    await expect(page.getByTestId("pa-day").first()).toBeVisible();
    for (const day of await page.locator("[data-testid=pa-day]:not([disabled])").all()) {
      if (await video.count()) break;
      await day.click();
    }
    await video.first().click();
    await expect(page.getByTestId("pa-kv-type")).toContainText(/Video/);
    await expectInView(page.getByTestId("pa-book-summary")); // M10: the confirmation opens in view
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByRole("status").first()).toContainText("Booked: Dr Kiran");
    await expectInView(page.getByTestId("pa-ok")); // M10 FUNC-02: the confirmation where the person looks
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" })).toHaveCount(1);
    // P3 (M10 p-family-person: one switch per item, then Save changes)
    await openTab(page, "sharing");
    await page.getByTestId("pa-link").filter({ hasText: "Meena" }).getByRole("button").click();
    await page.getByRole("switch", { name: /^Reports/ }).check({ force: true });
    await page.getByRole("switch", { name: /^Medicines/ }).first().uncheck({ force: true });
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").first()).toContainText("only what you ticked");
    await expect(page.getByRole("switch", { name: /^Reports/ })).toBeChecked();
    await expect(page.getByRole("switch", { name: /^Medicines/ }).first()).not.toBeChecked();
    // P5
    await openTab(page, "privacy");
    await page.getByRole("button", { name: /Who opened my records/ }).click();
    await expect(page.getByRole("heading", { name: /Who opened my records/ })).toBeVisible();
    // P7
    await openTab(page, "sharing");
    const farah = page.getByTestId("pa-grant").filter({ hasText: "Dr Farah" }).first();
    await farah.getByTestId("pa-grant-revoke").click();
    await page.getByRole("button", { name: "Stop access" }).click(); // M10: one confirmation
    await expect(page.getByRole("status").first()).toContainText("The doctor can no longer open your records");
  });

  test("family member: F1 next visit in India time and her own time, F3 medicines not shared and why, F5 stop helping, F4 switch to her own records", async ({ page }) => {
    await openWs(page, "family");
    const asha = page.getByTestId("family-row").filter({ hasText: "Asha" });
    // F1
    await expect(asha).toContainText("India time");
    await openTab(page, "visits");
    await expect(page.getByTestId("fam-visits")).toContainText("India time");
    await expect(page.getByTestId("pa-local-time").first()).toContainText("Your time:");
    // F3
    await openTab(page, "people");
    await asha.getByTestId("fam-open").click();
    // M10 Phase 2b (f-person): a locked row says what is not shared and why; the reports open on their own page
    await expect(page.getByTestId("fam-medicines-locked")).toContainText("has not shared this");
    await expect(page.getByTestId("fam-access")).toContainText("shares:");
    await page.getByTestId("fam-view-summary").click();
    await expect(page.getByTestId("pa-medicines-not-shared")).toContainText("not shared with you");
    await page.getByTestId("fam-sub-back").click();
    // F5 (then F4 from the same session): Stop helping asks first, in one sheet over the page
    await page.getByRole("button", { name: /Stop helping/ }).click();
    await expect(page.getByRole("dialog", { name: /Stop helping .*\?/ })).toBeVisible();
    await page.getByRole("button", { name: "Keep helping" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: /Stop helping/ }).click();
    await page.getByRole("button", { name: "Yes, stop helping" }).click();
    await expect(page.getByTestId("family-row").filter({ hasText: "Asha" })).toHaveCount(0);
    // F4
    await page.getByTestId("switch-workspace-button").click();
    await page.getByTestId("switch-to-patient").click();
    await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-chip")).toContainText("Patient");
  });
});

test.describe("M7 common tasks, doctors", () => {
  test("Dr Farah: D1 next patient from Today, D5 follow-up in 3 months, D8 no clinic admin anywhere", async ({ page }) => {
    await openWs(page, "doctor");
    // D1: name, time and visit type in the Next up card
    const next = page.getByTestId("dash-patient").filter({ hasText: "Next up" });
    await expect(next).toContainText("Asha (synthetic)");
    await expect(next).toContainText(/(am|pm)/);
    // D8: a plain clinic doctor has one workspace: no Switch workspace, no admin tab, no solo note
    await expect(page.getByTestId("switch-workspace")).toHaveCount(0);
    await expect(page.getByTestId("role-solo-note")).toHaveCount(0);
    await expect(page.getByTestId("ws-chip")).toContainText("Doctor");
    for (const id of ["schedules", "members", "billing", "audit", "flags"]) await expect(page.getByTestId(`ws-nav-${id}`)).toHaveCount(0);
    // D5: sign the note, then ask the patient to come back in 3 months
    await next.getByRole("button", { name: "Start visit" }).click(); // M10 Phase 2b (d-today)
    await page.getByRole("button", { name: /Skip recording/ }).click();
    await expect(page.getByTestId("consult-step-label")).toContainText("Step 2 of 5");
    await page.getByTestId("consult-next").click();
    await page.getByRole("button", { name: "Write a note" }).click();
    await page.getByTestId("soap-assessment").fill("Type 2 diabetes, stable (synthetic)");
    await page.getByTestId("soap-plan").fill("Continue metformin. Review in 3 months.");
    // the follow-up goes with the note, before signing (a signed note's care plan is locked)
    // M10 Phase 2b (d-visit-5-followup words): Come back in, Reason, Add to care plan for the patient
    await page.getByLabel("Come back in").selectOption("90");
    await page.getByLabel("Reason").fill("Repeat HbA1c and review");
    await page.getByRole("button", { name: "Add to care plan for Asha (synthetic)" }).click();
    await expect(page.getByTestId("fu-list")).toContainText("Repeat HbA1c and review");
    await page.getByTestId("note-approve").click();
    await stepUp(page);
    await expect(page.getByTestId("note-signed")).toBeVisible();
    await page.getByTestId("consult-next").click();
    await page.getByRole("button", { name: /Skip, no prescription needed/ }).click();
    await expect(page.getByTestId("consult-step-5").getByTestId("fu-list")).toContainText("Repeat HbA1c and review");
    await page.getByRole("button", { name: "Finish visit" }).click(); // M10 Phase 2b (d-visit-5-followup)
    await expect(page.getByTestId("consult-finished")).toBeVisible();
    await openTab(page, "followups");
    await expect(page.getByTestId("fu-row").filter({ hasText: "Repeat HbA1c and review" })).toHaveCount(1);
  });

  test("Dr Farah: D9 shows the other clinic's patients with the Clinic picker", async ({ page }) => {
    await openWs(page, "doctor");
    const picker = page.getByRole("combobox", { name: "Clinic", exact: true });
    await expect(picker.locator("option")).toHaveCount(2);
    await expect(page.getByTestId("pt-row").filter({ hasText: "Asha" }).or(page.getByTestId("dash-patient").filter({ hasText: "Asha" })).first()).toBeVisible();
    await picker.selectOption({ label: "Synthetic Group Clinic" });
    await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
    await openTab(page, "patients");
    await expect(page.getByTestId("pt-row").filter({ hasText: "Asha" })).toHaveCount(0);
  });

  test("Dr Kiran: D7 changes his practice's Wednesday hours through Switch workspace and can say why he has that access", async ({ page }) => {
    await openWs(page, "doctor", "kiran");
    await expect(page.getByTestId("role-solo-note")).toContainText("You run this practice, so you also manage its settings");
    await page.getByRole("button", { name: /Switch workspace/ }).click();
    await page.getByTestId("switch-to-clinic_admin").click();
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-chip")).toContainText("Clinic admin");
    await openTab(page, "schedules");
    await page.getByTestId("sched-day").selectOption("3");
    await page.getByTestId("sched-start").fill("16:00");
    await page.getByTestId("sched-end").fill("18:00");
    await page.getByTestId("sched-add").click();
    // UAT 2026-12-19 (owner item 3): one step, the save opens the new hours for booking and says how many
    const saved = /^Saved\. [1-9]\d* new times are open for patients to book\.$/;
    await expect(page.getByTestId("adm-ok")).toHaveText(saved);
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: saved })); // M10 FUNC-17
    await expect(page.getByTestId("sched-open-slots")).not.toHaveText("No open times to book yet.");
    await expect(page.getByTestId("sched-row").filter({ hasText: /Wed/ }).filter({ hasText: /4:00 pm|16:00/ })).toHaveCount(1);
  });
});

test.describe("M7 common tasks, clinic admin", () => {
  test("clinic admin: C2 Dr Farah's day off, C3 invite a front desk person, C6 ask to turn the scribe off, C7 who opened Reports today", async ({ page }) => {
    await openWs(page, "admin");
    // C2: next Friday off for Dr Farah
    await openTab(page, "schedules");
    const d = new Date(Date.now() + 5.5 * 3600_000);
    const toFri = ((5 - d.getUTCDay() + 7) % 7) + 7;
    const friday = indiaDay(toFri * 86_400_000);
    await page.getByTestId("dayoff-date").fill(friday);
    const ws = page.getByTestId("ws-admin");
    await ws.getByLabel("Day off for").selectOption({ label: "Dr Farah (synthetic)" });
    await ws.getByLabel("Reason for the day off").fill("Leave");
    await page.getByRole("button", { name: "Add day off" }).click();
    await expect(page.getByTestId("adm-ok")).toContainText("Day off added");
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: "Day off added" })); // M10: the result at its form
    await expect(page.getByTestId("dayoff-row").filter({ hasText: "Dr Farah" })).toHaveCount(1);
    // C3
    await openTab(page, "members");
    await page.getByTestId("invite-open").click(); // M10 Phase 2b (c-invite)
    await page.getByTestId("invite-email").fill("new.frontdesk@example.test");
    await page.getByTestId("invite-role-front_desk").check();
    await page.getByTestId("invite-send").click();
    await expect(page.getByTestId("invite-row").filter({ hasText: "new.frontdesk@example.test" })).toContainText("Front desk");
    // C6: Request a change, never a setting the clinic can flip itself
    await openTab(page, "clinics");
    await page.getByRole("button", { name: "Request a change" }).click();
    await page.getByTestId("freq-key").selectOption({ label: "AI Medical Scribe" });
    await page.getByTestId("freq-wanted").selectOption("off");
    await page.getByTestId("freq-note").fill("Our doctors prefer typing (synthetic)");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByTestId("freq-mine").first()).toContainText("Turn off AI Medical Scribe");
    await expect(page.getByTestId("freq-mine").first()).toContainText("Waiting for the MedBridge team");
    // C7
    await openTab(page, "analytics");
    await expect(page.getByTestId("adm-analytics")).toBeVisible();
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").filter({ hasText: "opened Reports" }).first()).toBeVisible();
    await expect(page.getByTestId("audit-row").filter({ hasText: "asked for a feature change" }).or(page.getByTestId("audit-row").filter({ hasText: /feature/i })).first()).toBeVisible();
  });
});

test.describe("M7 Emergency access (all controls kept)", () => {
  test("A3 step by step: record number, reason with a counter, send for approval with a code; waiting for another admin; logged; A4 a second admin approves", async ({ page }) => {
    await openWs(page, "admin", "padmin1", /Platform admin 1/);
    await openTab(page, "breakglass");
    await page.getByTestId("bg-open").click(); // M10 Phase 2b (x-access): Request opens the form
    const steps = page.getByTestId("bg-steps");
    await expect(steps).toHaveAttribute("aria-label", "Step 1 of 3");
    await expect(page.getByTestId("bg-reason")).toHaveCount(0); // step 2 appears only after a valid record number
    await page.getByTestId("bg-patient").fill("asha");
    await expect(page.getByTestId("bg-patient-help")).toContainText("does not look like a record number");
    await page.getByTestId("bg-patient").fill(ASHA_ID);
    await expect(steps).toHaveAttribute("aria-label", "Step 2 of 3");
    await page.getByTestId("bg-reason").fill("Unconscious");
    await expect(page.getByTestId("bg-reason-count")).toHaveText("11 of at least 20 characters");
    await expect(page.getByTestId("bg-request")).toHaveCount(0); // cannot send a short reason
    await page.getByTestId("bg-reason").fill("Unconscious in casualty, synthetic drill");
    await expect(page.getByTestId("bg-reason-count")).toHaveText("40 of at least 20 characters");
    await expect(steps).toHaveAttribute("aria-label", "Step 3 of 3");
    await expect(page.getByTestId("bg-confirm")).toContainText("record ending 0001");
    await expect(page.getByTestId("bg-confirm")).toContainText("up to 60 minutes");
    await page.getByRole("button", { name: "Send for approval" }).click();
    await stepUp(page); // the authenticator code is still asked
    const row = page.getByTestId("bg-row").first();
    await expect(row.getByTestId("bg-state")).toHaveText("Waiting for a second admin");
    await expect(row).toContainText("record ending 0001");
    await expect(row).not.toContainText(ASHA_ID); // lists show only the last 4 characters
    await expect(row).toContainText("Waiting for another platform admin. You cannot approve your own request.");
    await expect(row.getByTestId("bg-approve")).toHaveCount(0);
    // the request is in the activity log
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").filter({ hasText: "asked for emergency access" }).first()).toBeVisible();
    // A4: the second admin approves for 60 minutes
    await persona_(page, "padmin2", /Platform admin 2/);
    await openTab(page, "breakglass");
    await page.getByRole("button", { name: "Approve as second admin" }).first().click();
    await stepUp(page);
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Active");
    await openTab(page, "audit");
    await expect(page.getByTestId("audit-row").filter({ hasText: "approved emergency access" }).first()).toBeVisible();
  });

  test("A5 turn off the AI Medical Scribe for the platform with a code; A6 pause and restore an organisation", async ({ page }) => {
    await openWs(page, "admin", "padmin1", /Platform admin 1/);
    await openTab(page, "flags");
    const scribe = page.getByTestId("flag-row").filter({ hasText: "AI Medical Scribe" }).first();
    const before = await scribe.getByTestId("flag-effective").innerText();
    await scribe.getByTestId("flag-toggle").click();
    await stepUp(page);
    await expect(scribe.getByTestId("flag-effective")).not.toHaveText(before);
    await openTab(page, "organisations");
    const org = page.getByTestId("org-row").filter({ hasText: "Synthetic Group Clinic" }).first();
    await org.getByRole("button", { name: /Pause/ }).click();
    // M10 Phase 2b (approved design, FUNC-17 family): pausing an organisation asks first, at its row
    await expect(org.getByTestId("org-status-confirm")).toBeVisible();
    await org.getByTestId("org-status-yes").click();
    await expect(page.getByTestId("adm-ok")).toContainText("is paused");
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: "is paused" }));
    await org.getByRole("button", { name: "Start again" }).click();
    await expect(page.getByTestId("adm-ok")).toContainText("is active again");
    await expectInView(page.getByTestId("adm-ok").filter({ hasText: "is active again" }));
  });
});
