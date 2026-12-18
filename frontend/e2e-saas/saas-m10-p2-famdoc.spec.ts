// M10 Phase 2b: the redesigned family and doctor workspaces (mockups f-* and d-*, NAVIGATION-MAP.md
// sections 3 and 4) on the demo environment (PGlite, synthetic data). Five level-1 items at most (O8), every
// old page still reachable inside its group, initials avatars only (O6), and after every press the result
// is on screen without scrolling (inView.ts): desktop Chromium runs 390x844, 820x1180 and 1440x900, every
// other project its own screen.
import { expect, type Page, test } from "@playwright/test";
import { eachSize, expectInView, pressAndSee } from "./inView";
import { navLabels, openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function start(page: Page, ws: "family" | "doctor") {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}
const toBottom = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
/** O6: no photo of a person anywhere on the page (initials avatars only). */
async function noPhotos(page: Page) {
  expect(await page.locator("main img").count()).toBe(0);
}

eachSize(() => {
  test("family: People, Visits, Updates, Profile; a person's page, their reports, switch person, stop helping asks first; each result in view", async ({ page }) => {
    await start(page, "family");
    await expect.poll(() => navLabels(page)).toEqual(["People", "Visits", "Updates", "Profile"]);
    await expect(page.getByTestId("page-title")).toHaveText(/^Hello, /);
    await noPhotos(page);
    const row = page.getByTestId("family-row").filter({ has: page.getByTestId("fam-open") }).first();
    await expect(row.getByTestId("ds-avatar")).toBeVisible();
    await toBottom(page);
    await pressAndSee(row.getByTestId("fam-open"), page.getByTestId("fam-sub"));
    // the person's own heading replaces the page heading (one title, with a back arrow)
    await expect(page.getByTestId("page-title")).toHaveCount(0);
    await expectInView(page.getByTestId("fam-access"));
    await expect(page.getByTestId("fam-leave")).toBeVisible();
    // what is not shared or not allowed is a locked row that says why, never a dead button
    const locked = page.locator('[data-testid$="-locked"], [data-testid="fam-visits-not-shared"]');
    for (const el of await locked.all()) await expect(el).toContainText(/has not (shared|allowed) this/);
    // their reports on their own page, opened at its top
    const reports = page.getByTestId("fam-view-summary");
    if (await reports.count()) {
      await toBottom(page);
      await pressAndSee(reports, page.getByTestId("fam-sub"));
      await expectInView(page.getByTestId("fam-records-note"));
      await expect(page.getByTestId("fam-records-note")).toContainText(/has not allowed changes|lets you add reports/);
      await pressAndSee(page.getByTestId("fam-sub-back"), page.getByTestId("fam-access"));
    }
    // switch person: one sheet listing only the people who share with you (and invitations)
    const sw = page.getByTestId("fam-switch");
    if (await sw.count()) {
      await pressAndSee(sw, page.getByTestId("fam-switch-sheet"));
      await expect(page.getByTestId("fam-switch-sheet")).toContainText("Who are you helping?");
      await page.getByTestId("fam-switch-sheet-close").click();
      await expect(page.getByTestId("fam-switch-sheet")).toHaveCount(0);
    }
    // Stop helping asks first, in a sheet over the page; Keep helping closes it and keeps the person
    await toBottom(page);
    await pressAndSee(page.getByTestId("fam-leave"), page.getByTestId("fam-leave-confirm"));
    await page.getByTestId("fam-leave-no").click();
    await expect(page.getByTestId("fam-leave-confirm")).toHaveCount(0);
    await expect(page.getByTestId("fam-person")).toBeVisible();
    // back to People (the menu item, as a person does), then Visits in India time and theirs
    await openTab(page, "people");
    await expectInView(page.getByTestId("page-title"));
    await expect(page.getByTestId("fam-person")).toHaveCount(0);
    await toBottom(page);
    await openTab(page, "visits");
    await expectInView(page.getByTestId("page-title"));
    await expectInView(page.getByTestId("fam-visit-row").or(page.getByTestId("fam-visits-empty")).first());
    if (await page.getByTestId("fam-visit-row").count()) await expect(page.getByTestId("fam-visit-row").first()).toContainText("India time");
    await openTab(page, "updates");
    await expectInView(page.getByTestId("updates-list").or(page.getByTestId("updates-empty")).first());
    // Profile: language, devices, sign out (as the patient Profile)
    await openTab(page, "profile");
    await expectInView(page.getByTestId("fam-profile"));
    await page.getByTestId("fam-lang-te").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "te");
    await expect(page.getByTestId("fam-lang-te")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("fam-lang-en").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    // Sign out is offered here exactly when the shell offers it (the demo has no sign-out: Closing the tab clears it)
    await expect(page.getByTestId("fam-signout")).toHaveCount(await page.getByTestId("ws-signout").count());
    await expect(page.getByTestId("fam-profile-me")).toContainText("Family member");
    await noPhotos(page);
  });

  test("doctor: Today, Schedule, Patients, Notes, Prescriptions; day strip, follow-up filter, chart and back, five visit steps each at its top, permission checked on press", async ({ page }) => {
    await start(page, "doctor");
    await expect.poll(() => navLabels(page)).toEqual(["Today", "Schedule", "Patients", "Notes", "Prescriptions"]);
    await noPhotos(page);
    // Today: the numbers open where they count, the next patient first
    await expect(page.getByTestId("dash-patient")).toContainText("Next up");
    await expect(page.getByTestId("dr-attention")).toContainText("Needs you");
    await toBottom(page);
    await pressAndSee(page.getByTestId("kpi-today"), page.getByTestId("ws-subnav"));
    await expect(page.getByTestId("ws-nav-appointments")).toHaveAttribute("aria-current", "page");
    // Schedule: the visit and the scribe pages are inside it (level 2), the day strip filters
    await expect(page.getByTestId("ws-nav-consultations")).toBeVisible();
    await expect(page.getByTestId("ws-nav-scribe")).toBeVisible();
    await pressAndSee(page.getByTestId("dr-day-all"), page.getByTestId("appt-row").first());
    await expect(page.getByTestId("dr-day-all")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("dr-hours-note")).toContainText("set by your clinic");
    // Patients: follow-ups and documents inside it; the follow-up filter; a chart is its own page with a back arrow
    await openTab(page, "patients");
    await expect(page.getByTestId("ws-nav-followups")).toBeVisible();
    await expect(page.getByTestId("ws-nav-documents")).toBeVisible();
    await pressAndSee(page.getByTestId("pt-filter-due"), page.getByTestId("pt-row").or(page.getByTestId("pt-empty")).first());
    await page.getByTestId("pt-filter-all").click();
    await toBottom(page);
    await pressAndSee(page.getByTestId("pt-row").first(), page.getByTestId("chart-back-header"));
    await expect(page.getByTestId("chart-header")).toBeVisible();
    // d-chart: the chart's back header is the only heading; no level-2 switch over it
    await expect(page.getByTestId("ws-subnav")).toHaveCount(0);
    await expect(page.getByTestId("page-title")).toHaveCount(0);
    await pressAndSee(page.getByTestId("chart-back-header-back"), page.getByTestId("pt-search"));
    await expect(page.getByTestId("ws-subnav")).toBeVisible();
    // Notes: Waiting and Signed are one switch on the page
    await openTab(page, "notes");
    await pressAndSee(page.getByTestId("notes-filter-signed"), page.getByTestId("notes-patient").or(page.getByTestId("notes-patient-empty")).first());
    await expect(page.getByTestId("notes-filter-signed")).toHaveAttribute("aria-pressed", "true");
    // Prescriptions: the list, then the printed prescription check
    await openTab(page, "prescriptions");
    await expect(page.getByTestId("dr-check-rx")).toBeVisible();
    // Medical reference from any doctor page, over the page
    await pressAndSee(page.getByTestId("dc-nav-assistant"), page.getByTestId("medref-panel"));
    await page.getByTestId("medref-close").click();
    // the visit: Start visit opens step 1 at its top; the filled button checks the patient's yes on press
    await openTab(page, "today");
    await toBottom(page);
    await pressAndSee(page.getByTestId("dr-next-start"), page.getByTestId("consult-back-header"));
    await expect(page.getByTestId("consult-back-header")).toContainText("Visit: ");
    await expect(page.getByTestId("consult-steps")).toContainText("Permission");
    await expect(page.getByTestId("consult-join")).toHaveCount(0); // flags off: native visit, no video link
    await pressAndSee(page.getByTestId("scribe-consent-save"), page.getByTestId("scribe-consent-error"));
    await page.getByTestId("scribe-consent-check").check();
    await expect(page.getByTestId("scribe-consent-error")).toHaveCount(0);
    await toBottom(page);
    await pressAndSee(page.getByTestId("scribe-consent-save"), page.getByTestId("consult-steps"));
    await expect(page.getByTestId("consult-step-label")).toContainText("Step 2 of 5: Listen");
    await expectInView(page.getByTestId("scribe-panel"));
    // each later step opens at its top; the note step keeps the human check of the AI draft
    for (const [n, name] of [[3, "Note"], [4, "Prescribe"], [5, "Follow-up"]] as const) {
      await toBottom(page);
      await pressAndSee(page.getByTestId("consult-next"), page.getByTestId("consult-steps"));
      await expect(page.getByTestId("consult-step-label")).toContainText(`Step ${n} of 5: ${name}`);
    }
    await expect(page.getByTestId("close-consult")).toHaveText(/Finish visit/);
    await pressAndSee(page.getByTestId("consult-steps-3"), page.getByTestId("consult-steps"));
    await expect(page.getByTestId("note-panel")).toContainText(/AI draft|Write a note|Draft with the AI Medical Scribe/);
  });
});

// UAT N2 (2026-12-18): the Stop helping sheet kept no keyboard focus (Tab left the dialog). Now Tab and Shift+Tab
// go round the sheet's own controls, Escape closes it, and focus goes back to Stop helping.
test("UAT N2: the Stop helping sheet keeps Tab inside, Escape closes it, focus returns to Stop helping", async ({ page }) => {
  await start(page, "family");
  const row = page.getByTestId("family-row").filter({ has: page.getByTestId("fam-open") }).first();
  await row.getByTestId("fam-open").click();
  await expect(page.getByTestId("fam-leave")).toBeVisible();
  await page.getByTestId("fam-leave").focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByTestId("fam-leave-confirm");
  await expect(sheet).toBeVisible();
  const inside = () => sheet.evaluate((d) => d.contains(document.activeElement));
  await expect.poll(inside).toBe(true);
  const seen = new Set<string>();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await inside(), `Tab ${i + 1} stays in the sheet`).toBe(true);
    seen.add(await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""));
  }
  expect([...seen].sort()).toEqual(["fam-leave-confirm-close", "fam-leave-no", "fam-leave-yes"]); // round its three controls
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await inside(), `Shift+Tab ${i + 1} stays in the sheet`).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("fam-leave")).toBeFocused();
  await expect(page.getByTestId("fam-person")).toBeVisible(); // Escape keeps helping
});
