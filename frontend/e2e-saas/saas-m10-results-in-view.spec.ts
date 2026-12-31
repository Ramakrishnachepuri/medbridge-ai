// M10 Phase 1: every flow of the functional audit (m10/func-audit/FUNC-AUDIT.md, FUNC-01..27) and the main
// patient, family, doctor, clinic and platform flows, checked the way a person sees them: right after each
// press the result is on screen (e2e-saas/inView.ts: in the viewport, above the phone's bottom bar), at
// 390x844, 820x1180 and 1440x900 in desktop Chromium and on every other project's own screen. Demo
// environment (PGlite with the real migrations and seed). Synthetic data only.
import { expect, type Page, test } from "@playwright/test";
import { eachSize, expectInView, expectOnFirstScreen, pressAndSee, pressAndSeePage } from "./inView";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function start(page: Page, ws: "patient" | "family" | "doctor" | "admin", persona?: string) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(persona === "clinicadmin" ? /clinic admin/i : /Platform admin 1/i, { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}
const toBottom = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
/** Open a tab from the bottom of the current page (the audit's S1-S3: the old tab's scroll offset must not carry over). */
async function tabFromBottom(page: Page, id: string) {
  await toBottom(page);
  await openTab(page, id);
  await expectInView(page.getByTestId("page-title"));
}

eachSize(() => {
  // M10 Phase 2b (approved mockups p-*): booking is its own screens (p-book-1 to p-book-5). Each press shows
  // its result on screen: the location list, the times, the confirmation (O11: fee, length, place, type before
  // Book), the message at the box that is missing, Visit booked, the visit page, the cancel sheet.
  test("patient booking: one card per doctor, its places, times on their own screen, fee, length, place and type before Book, sharing unticked, consent message at the box, booked and cancelled in view", async ({ page }) => {
    await start(page, "patient");
    await openTab(page, "bookings");
    await pressAndSee(page.getByTestId("pa-see-all-doctors"), page.getByTestId("pa-doctor").first());
    await expect(page.getByTestId("pa-doctor-name")).toHaveText(["Dr Farah (synthetic)", "Dr Kiran (synthetic)"]);
    const farah = page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah" });
    // FUNC-03 / DEF-02: one card, then a screen with her two places; a place with no times says so (DEF-01)
    await pressAndSee(farah.getByTestId("pa-doctor-times"), page.getByTestId("pa-doctor-place").first());
    await expect(page.getByTestId("pa-doctor-place")).toHaveCount(2);
    await expect(page.getByTestId("pa-doctor-place").filter({ hasText: "Vijayawada" })).toContainText("No open times in the next 14 days");
    await pressAndSee(page.getByTestId("pa-doctor-place").filter({ hasText: "Vijayawada" }).getByRole("button"), page.getByTestId("pa-no-slots"));
    await page.getByTestId("pa-back").click();
    // FUNC-01: the times on screen at once, the first open day already chosen
    await pressAndSee(page.getByTestId("pa-doctor-place").filter({ hasText: "Synthetic City Clinic" }).getByRole("button"), page.getByTestId("pa-slot").first());
    await expect(page.getByTestId("pa-day").first()).toHaveAttribute("aria-pressed", "true");
    // O11: a time opens the confirmation directly
    await pressAndSee(page.getByTestId("pa-slot").first(), page.getByTestId("pa-book-summary"));
    const form = page.getByTestId("pa-book-form");
    await expect(form.getByTestId("pa-kv-type")).toContainText(/Video|In clinic|Phone|Chat/);
    await expect(form.getByTestId("pa-kv-place")).toContainText("Synthetic City Clinic");
    await expect(form.getByTestId("pa-kv-length")).toContainText(/\d+ minutes/);
    await expect(form.getByTestId("pa-kv-fee")).toContainText(/₹|Fee not set by the clinic yet/);
    await expect(form.getByTestId("pa-book-share-reports")).not.toBeChecked();
    await expect(form.getByTestId("pa-book-share-medicines")).not.toBeChecked();
    // filled Book visit, checked on press: the message at the consent box
    await pressAndSee(form.getByTestId("pa-book-submit"), form.getByTestId("pa-book-consent-error"));
    await form.getByTestId("pa-book-consent").check();
    // FUNC-02: the confirmation where the person is looking
    await pressAndSee(form.getByTestId("pa-book-submit"), page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Farah" }));
    await pressAndSee(page.getByTestId("pa-booked-done"), page.getByTestId("pa-visits"));
    // FUNC-14: the visit page, the cancel sheet and the result in view
    await pressAndSee(page.getByTestId("pa-appt").last().getByTestId("pa-appt-open"), page.getByTestId("pa-visit-kv"));
    await pressAndSee(page.getByTestId("pa-appt-cancel"), page.getByTestId("pa-cancel-confirm"));
    await pressAndSee(page.getByTestId("pa-cancel-yes"), page.getByTestId("pa-ok").filter({ hasText: "Visit cancelled" }));
    // FUNC-23: Change time opens the times of that doctor on screen
    await pressAndSee(page.getByTestId("pa-appt").first().getByTestId("pa-appt-open"), page.getByTestId("pa-visit-kv"));
    const change = page.getByTestId("pa-appt-rebook");
    if (await change.count()) {
      await change.click();
      if (await page.getByTestId("pa-places").isVisible()) await page.getByTestId("pa-place-open").first().click();
      await expectInView(page.getByTestId("pa-picker").getByTestId("page-title"));
    }
  });

  test("patient Home (O1, P5.3): every module tile and row opens what it names, at the top of its screen; Ask and Family open from the menu", async ({ page }) => {
    await start(page, "patient");
    const tiles: [string, string][] = [
      ["pa-quick-book", "pa-directory"],
      ["pa-quick-report", "rep-upload"],
      ["pa-quick-medicines", "pa-medicines"], // FUNC-04
      ["pa-tile-records", "rec-tab-reports"],
      ["pa-next-row", "pa-visit-kv"], // FUNC-05 (H8): the next visit opens its own page
      ["pa-recent-row", "pa-report"],
      ["pa-recent-head-action", "pa-report"],
      ["pa-meds-today-row", "pa-medicines"], // FUNC-04
    ];
    for (const [tile, target] of tiles) {
      await openTab(page, "home");
      await expect(page.getByTestId("pa-home")).toBeVisible();
      await toBottom(page);
      await pressAndSee(page.getByTestId(tile), page.getByTestId(target).first());
      await expectInView(page.getByTestId("page-title"));
    }
    // P5.3: the Ask MedBridge and My family tiles are gone; the menu opens both at the top of their screens
    await openTab(page, "home");
    await expect(page.getByTestId("pa-tile-ask")).toHaveCount(0);
    await expect(page.getByTestId("pa-quick-share")).toHaveCount(0);
    await toBottom(page);
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-input")).toBeVisible();
    await expectInView(page.getByTestId("page-title"));
    await toBottom(page);
    await openTab(page, "sharing");
    await expect(page.getByTestId("pa-family").first()).toBeVisible();
    await expectInView(page.getByTestId("page-title"));
    // FUNC-05 S1-S3: a tab opened from the bottom of another opens at its top
    await tabFromBottom(page, "records");
    await tabFromBottom(page, "sharing");
    await tabFromBottom(page, "privacy");
    await tabFromBottom(page, "home");
  });

  test("patient records: each row its own screen; the review opens at its heading, saved and corrected in view, typed-report error at its field, explanations in view", async ({ page }) => {
    await start(page, "patient");
    await openTab(page, "records");
    for (const id of ["reports", "trend", "medicines", "passport", "visit", "care"]) {
      await pressAndSee(page.getByTestId(`rec-tab-${id}`), page.getByTestId(`pa-rec-${id}`).getByTestId("page-title"));
      await pressAndSee(page.getByTestId("pa-back"), page.getByTestId("rec-tab-reports"));
    }
    await page.getByTestId("rec-tab-reports").click();
    await pressAndSee(page.getByTestId("pa-reports-upload"), page.getByTestId("rep-drop"));
    // FUNC-10: the review of a read report opens at its heading
    await page.getByTestId("rep-sample-sita-2026-06-18.pdf").click();
    await expect(page.getByTestId("rv-save")).toBeVisible({ timeout: 30_000 });
    await expectInView(page.getByTestId("rep-review-title"));
    // FUNC-08: Report saved, in view
    await pressAndSee(page.getByTestId("rv-save"), page.getByTestId("pa-reports-ok").filter({ hasText: "Report saved" }));
    await expect(page.getByTestId("pa-rec-reports")).toBeVisible(); // saved: back on Reports with its message
    // FUNC-20: the correction form opens in view (the last value of the newest report, near the fold); WS3 N8.1: its
    // explanation is already on the page, no button to press
    const last = page.getByTestId("pa-report").first().getByTestId("pa-value").last();
    await expect(last.getByTestId("pa-value-explain")).toHaveCount(0);
    await expect(last.getByTestId("pa-explain")).toHaveCount(1);
    await pressAndSee(last.getByTestId("pa-value-correct"), last.getByTestId("pa-fix"));
    // FUNC-08: Correction saved, at the value (a real change: an unchanged value is refused, "Nothing was changed.")
    const fixValue = last.getByTestId("fix-value");
    const was = Number(await fixValue.inputValue());
    expect(Number.isFinite(was)).toBe(true);
    await fixValue.fill(String(Math.round((was + 0.1) * 10) / 10));
    await pressAndSee(last.getByTestId("fix-save"), last.getByTestId("pa-reports-ok").filter({ hasText: "Correction saved" }));
    // FUNC-09: typed values go through the review form; its error is at the field, in view
    await pressAndSeePage(page.getByTestId("pa-reports-upload"), page.getByTestId("pa-rec-upload").getByTestId("page-title"), page.getByTestId("rep-type-instead"));
    await pressAndSee(page.getByTestId("rep-type-instead"), page.getByTestId("rep-review-title"));
    await page.getByTestId("rv-save").click();
    await expectInView(page.getByTestId("rep-review").locator("[aria-invalid=true]").first());
  });

  test("patient medicines: form, missing name and Saved in view", async ({ page }) => {
    await start(page, "patient");
    await openTab(page, "home");
    await pressAndSee(page.getByTestId("pa-quick-medicines"), page.getByTestId("pa-medicines"));
    const meds = page.getByTestId("pa-medicines");
    await pressAndSee(meds.getByTestId("med-add"), meds.getByTestId("med-form"));
    // FUNC-11: the missing name is shown at its field, brought into view
    await meds.getByTestId("med-save").click();
    await expectInView(meds.getByTestId("med-form").getByRole("alert").first());
    await meds.getByTestId("med-name").fill("Synthetic test tablet");
    await pressAndSee(meds.getByTestId("med-save"), meds.getByTestId("rs-ok"));
  });

  test("patient Profile, sharing and privacy: rows open their pages; saved, invite messages at the fields, withdraw question and result at the row, download message, delete exceptions", async ({ page }) => {
    await start(page, "patient");
    // FUNC-18: the people the person manages are on Profile
    await openTab(page, "account");
    await expectInView(page.getByTestId("prof-row").first());
    await pressAndSee(page.getByTestId("pa-profile-language"), page.getByTestId("pa-lang-sheet"));
    await page.getByTestId("pa-lang-done").click();
    await pressAndSee(page.getByTestId("pa-profile-sharing"), page.getByTestId("pa-family"));
    // FUNC-12
    await pressAndSee(page.getByTestId("pa-link-open").first(), page.getByTestId("pa-link-scopes"));
    await pressAndSee(page.getByTestId("pa-link-save"), page.getByTestId("pa-ok"));
    await page.getByTestId("pa-back").click();
    await pressAndSee(page.getByTestId("pa-invite"), page.getByTestId("inv-email"));
    await page.getByTestId("inv-consent").check();
    // IV:154 (decided in M10 final: the FIRST message): with the email, relationship and shared items missing, the
    // email's message (the first problem) is on screen with the cursor in the email box, on every screen height,
    // including the short iPhone 13 (390x664); the other messages are at their fields further down
    await pressAndSee(page.getByTestId("inv-send"), page.getByTestId("pa-invite-form").getByRole("alert").first());
    await expect(page.getByTestId("pa-invite-form").getByRole("alert").first()).toHaveText(/email/i);
    await expect(page.getByTestId("inv-email")).toBeFocused();
    await expect(page.getByTestId("inv-scopes-error")).toBeVisible();
    // FUNC-13: withdraw at the consent pressed
    await openTab(page, "privacy");
    await pressAndSee(page.getByTestId("pa-privacy-row-consents"), page.getByTestId("pa-consents"));
    // the last consent that can be withdrawn, held by its place in the list (after withdrawing it has no button)
    const rowsC = page.getByTestId("pa-consent");
    await expect(rowsC.first()).toBeVisible();
    const can = await rowsC.evaluateAll((els) => els.map((e) => Boolean(e.querySelector("[data-testid=pa-consent-withdraw]"))));
    const consent = rowsC.nth(can.lastIndexOf(true));
    await pressAndSee(consent.getByTestId("pa-consent-withdraw"), consent.getByTestId("pa-withdraw-confirm"));
    await pressAndSee(consent.getByTestId("pa-withdraw-yes"), consent.getByTestId("pa-ok").filter({ hasText: /withdrawn/i }));
    await page.getByTestId("pa-back").click();
    if (await page.getByTestId("pa-privacy-row-export").count()) {
      await pressAndSee(page.getByTestId("pa-privacy-row-export"), page.getByTestId("pa-download-button"));
      const download = page.waitForEvent("download");
      await pressAndSee(page.getByTestId("pa-download-button"), page.getByTestId("pa-download-ok"));
      await download;
      await page.getByTestId("pa-back").click();
    }
    // O3: Delete my data explains what is kept, and why, before anything is pressed. M10 D-P1B (owner UAT
    // 46b04e2, d9770ce): the explanation comes first, so the screen opens at its title with "Deleting is
    // immediate ..." and "What is kept, and why" on screen; the delete choices follow all seven explanations
    // (CI #204: below the first screen on every project) and are reached by scrolling to them, as a person does
    const del = page.getByTestId("dr-section");
    await pressAndSeePage(page.getByTestId("pa-privacy-row-delete"), del.getByTestId("page-title"), del.getByTestId("dr-immediate"));
    await expectOnFirstScreen(del.locator("#dr-exceptions-h"));
    await expect(page.getByTestId("dr-exception")).toHaveCount(7);
    const explainedFirst = await del.evaluate((s) => {
      const ex = s.querySelector("[data-testid=dr-exceptions]");
      const first = s.querySelector("[data-testid=dr-open-items]");
      return Boolean(ex && first && ex.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(explainedFirst).toBe(true);
    await page.getByTestId("dr-open-items").scrollIntoViewIfNeeded();
    await expectInView(page.getByTestId("dr-open-items"));
    await pressAndSee(page.getByTestId("dr-delete-all"), page.getByTestId("dr-confirm"));
    await page.getByTestId("dr-confirm-no").click();
    await expect(page.getByTestId("dr-confirm")).toHaveCount(0);
  });

  test("family: open a person, Book for them and See times in view, care plan from the summary in view", async ({ page }) => {
    await start(page, "family");
    const row = page.getByTestId("family-row").filter({ has: page.getByTestId("fam-open") }).first();
    await pressAndSee(row.getByTestId("fam-open"), page.getByTestId("fam-person"));
    // FUNC-15: the booking opens in view, the doctor list first
    const book = page.getByTestId("fam-view-book");
    if (await book.count()) {
      await pressAndSee(book, page.getByTestId("fam-person").getByTestId("pa-directory"));
      const card = page.getByTestId("fam-person").getByTestId("pa-doctor").first();
      await pressAndSee(card.getByTestId("pa-doctor-times"), card.getByTestId("pa-picker"));
      await toBottom(page);
      await pressAndSee(page.getByTestId("fam-sub-back"), page.getByTestId("fam-sub"));
    }
    // FUNC-15 (F4) and FUNC-26, M10 Phase 2b (f-person): each row opens its page at the top, also after scrolling
    for (const id of ["fam-view-summary", "fam-view-care"]) {
      const rowBtn = page.getByTestId(id);
      if (!(await rowBtn.count())) continue;
      await toBottom(page);
      await pressAndSee(rowBtn, page.getByTestId("fam-sub"));
      await expectInView(page.getByTestId("fam-view"));
      await toBottom(page);
      await pressAndSee(page.getByTestId("fam-sub-back"), page.getByTestId("fam-access"));
    }
  });

  test("doctor: Open chart and Start consultation open at the top, each consultation step opens at its top", async ({ page }) => {
    await start(page, "doctor");
    // M10 Phase 2b (d-today, d-appointments): a schedule row's Chart is on Schedule > Appointments now (Today's
    // Later list holds only the visits after the next one); Next up keeps Open chart and Start visit
    await openTab(page, "appointments");
    await toBottom(page);
    // d-chart: an open chart is its own page; its back header "Patient chart" is the page heading (no shell title)
    await pressAndSee(page.getByTestId("appt-open").first(), page.getByTestId("chart-back-header")); // FUNC-05 / FUNC-24
    await expect(page.getByTestId("page-title")).toHaveCount(0);
    for (const [btn, top] of [["dr-next-chart", "chart-back-header"], ["dr-next-start", "consult-back-header"]] as const) {
      await openTab(page, "today");
      await expect(page.getByTestId("dr-today")).toBeVisible();
      await toBottom(page);
      // FUNC-05 / FUNC-24 (the visit's own heading "Visit: name" is its page title, d-visit-1)
      await pressAndSee(page.getByTestId(btn).first(), page.getByTestId(top));
    }
    // FUNC-27: Next at the foot of a step opens the next step at its top
    await expect(page.getByTestId("consult-flow")).toBeVisible();
    await toBottom(page);
    await pressAndSee(page.getByTestId("consult-next"), page.getByTestId("consult-steps"));
    await toBottom(page);
    await pressAndSee(page.getByTestId("consult-next"), page.getByTestId("consult-steps"));
    await toBottom(page);
    await pressAndSee(page.getByTestId("consult-back"), page.getByTestId("consult-steps"));
  });

  test("clinic admin: Edit after Add clinic loads that clinic and keeps fee and hours; pause access and withdraw ask first; results in view", async ({ page }) => {
    await start(page, "admin", "clinicadmin");
    // M10 Phase 2b (O9): the clinic opens on Appointments, the queue at the top of the page
    await expectInView(page.getByTestId("adm-queue"));
    // FUNC-21: the day's numbers (on Home) lead to the queue
    await openTab(page, "home");
    await expect(page.getByTestId("adm-insights")).toBeVisible();
    await pressAndSee(page.getByTestId("kpi-today"), page.getByTestId("adm-queue"));
    await expectInView(page.getByTestId("adm-queue"));
    // FUNC-06 (data loss): Add clinic, then Edit on another clinic, Save without changes
    await openTab(page, "clinics");
    const rows = page.getByTestId("clinic-row");
    await expect(rows.first()).toBeVisible(); // the list has loaded (CI #175: read before it had, 0 rows)
    // each clinic's name, fee, modes, tokens, doctors and hours (the row without any result line)
    const facts = () => rows.evaluateAll((els) => els.map((e) => [...e.children].filter((c) => c.tagName === "SPAN").map((c) => (c as HTMLElement).innerText).join(" | ")));
    const before = await facts();
    expect(before.length).toBeGreaterThan(0);
    // first a second clinic is added (the clinic admin's real sequence: Add, Save, then Edit another)
    await pressAndSee(page.getByTestId("clinic-new"), page.getByTestId("clinic-form"));
    const add = page.getByTestId("clinic-form");
    await add.getByTestId("clinic-name").fill("Synthetic Second Clinic");
    await add.getByTestId("clinic-city").fill("Guntur");
    await add.getByTestId("clinic-state").fill("AP");
    await add.getByTestId("clinic-fee").fill("300");
    await pressAndSee(add.getByTestId("clinic-save"), page.getByTestId("adm-ok").filter({ hasText: "Clinic saved" }));
    await expect(rows).toHaveCount(before.length + 1);
    await expect(rows.filter({ hasText: "Synthetic Second Clinic, Guntur (AP)" })).toContainText("₹300");
    const withSecond = await facts();
    // then the audit's sequence: Add clinic opened (not saved), Edit on the City Clinic, Save without changes
    await pressAndSee(page.getByTestId("clinic-new"), page.getByTestId("clinic-form"));
    const city = rows.filter({ hasText: "Synthetic City Clinic" }).first();
    await pressAndSee(city.getByTestId("clinic-edit"), city.getByTestId("clinic-form"));
    await expect(page.getByTestId("clinic-form")).toHaveCount(1);
    await expect(city.getByTestId("clinic-name")).toHaveValue(/Synthetic City Clinic/);
    await expect(city.getByTestId("clinic-fee")).not.toHaveValue("");
    await pressAndSee(city.getByTestId("clinic-save"), city.getByTestId("adm-ok"));
    await expect(rows).toHaveCount(before.length + 1);
    expect(await facts()).toEqual(withSecond); // same names, fees, hours and doctors: nothing overwritten
    // and Edit on the new clinic loads its own values, not the City Clinic's
    const second = rows.filter({ hasText: "Synthetic Second Clinic" }).first();
    await pressAndSee(second.getByTestId("clinic-edit"), second.getByTestId("clinic-form"));
    await expect(second.getByTestId("clinic-name")).toHaveValue("Synthetic Second Clinic");
    await expect(second.getByTestId("clinic-fee")).toHaveValue("300");
    await second.getByTestId("clinic-form").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("clinic-form")).toHaveCount(0);
    expect(await facts()).toEqual(withSecond);
    // FUNC-17: Pause access asks first, at the row; the result there
    await openTab(page, "members");
    const member = page.getByTestId("member-row").filter({ has: page.getByTestId("member-suspend") }).first();
    await pressAndSee(member.getByTestId("member-suspend"), member.getByTestId("member-suspend-confirm"));
    await pressAndSee(member.getByTestId("member-suspend-no"), member.getByTestId("member-suspend"));
    await member.getByTestId("member-suspend").click();
    await pressAndSee(member.getByTestId("member-suspend-yes"), page.getByTestId("adm-ok").filter({ hasText: "suspended" }));
    const inv = page.getByTestId("invite-row").filter({ has: page.getByTestId("invite-revoke") }).first();
    if (await inv.count()) {
      await pressAndSee(inv.getByTestId("invite-revoke"), inv.getByTestId("invite-revoke-confirm"));
      await pressAndSee(inv.getByTestId("invite-revoke-yes"), page.getByTestId("adm-ok").filter({ hasText: "Invitation withdrawn" }));
    }
    // FUNC-17: Session added, at its form
    await openTab(page, "schedules");
    await pressAndSee(page.getByTestId("sched-add"), page.getByTestId("sched-form").locator("[data-testid=adm-ok], [data-testid=adm-error]"));
  });

  // CI #176 (Chromium 390x844): a section that loads below what the person is looking at must not move it.
  // Scrolled to the end of a short page, the browser anchored the page on the footer, so content arriving
  // above the footer scrolled the result off the screen. Here the clinic's insights are held back the same
  // way (hidden until what is above them is in view, then shown), so the check does not depend on load timing.
  // M10 Phase 2b (O9): the queue has its own page (Appointments); the insights sit under the Home numbers.
  test("clinic admin: insights arriving under the Home numbers leave what needs attention on screen", async ({ page }) => {
    await start(page, "admin", "clinicadmin");
    await openTab(page, "home");
    await expect(page.getByTestId("adm-insights")).toBeVisible();
    await page.getByTestId("adm-insights").evaluate((e) => ((e as HTMLElement).style.display = "none"));
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expectInView(page.getByTestId("adm-needs"));
    await page.getByTestId("adm-insights").evaluate((e) => ((e as HTMLElement).style.display = ""));
    await expect(page.getByTestId("adm-insights")).toBeVisible();
    await expectInView(page.getByTestId("adm-needs"));
  });

  test("platform admin: tabs open at their top, a doctor's review opens under the row", async ({ page }) => {
    await start(page, "admin", "padmin1");
    for (const id of ["doctors", "organisations", "breakglass", "flags", "members", "audit", "home"]) await tabFromBottom(page, id);
    await openTab(page, "doctors");
    // M10 final gap 5 (I3): the platform's Doctor checks show Waiting / Done instead of the status filters.
    // Done is the list that holds verified doctors (the old All); it is one server list split on screen, so
    // the rows drawn are the ones Review is pressed on (CI #176, iPhone: a reload once drew another doctor first).
    await pressAndSee(page.getByTestId("doc-stage-done"), page.getByTestId("doctor-row").getByTestId("doctor-status").filter({ hasText: "Verified" }).first());
    const open = page.getByTestId("doctor-open").first();
    await pressAndSee(open, page.getByTestId("adm-doctors").locator("li").filter({ has: page.getByTestId("doctor-open") }).first());
  });
});

// Once per project (no size tags): the words on the screen do not depend on the screen size.
// BRAND-01 (owner 2026-12-16): MedBridge alone. Every tab of every workspace, and the landing page.
const noTagline = async (page: Page, where: string) => {
  expect(await page.title(), `${where} title`).not.toMatch(/RSPRS|Powered by/i);
  await expect(page.locator("body"), where).not.toContainText(/RSPRS|Powered by/i);
};
test("BRAND-01: the landing page and its title say MedBridge alone, no Powered by or built by RSPRS AI", async ({ page }) => {
  await page.goto("./welcome.html");
  await expect(page.getByTestId("landing-title")).toBeVisible();
  await noTagline(page, "landing");
});
for (const [ws, persona] of [["patient"], ["family"], ["doctor"], ["admin", "clinicadmin"], ["admin", "padmin1"]] as const) {
  test(`BRAND-01: no tab of the ${persona ?? ws} workspace, nor its page title, says Powered by RSPRS AI`, async ({ page }) => {
    await start(page, ws, persona);
    const tabs = [...new Set(await page.getByTestId("ws-nav").locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-item") ?? "")))];
    expect(tabs.length).toBeGreaterThan(0);
    for (const id of tabs) {
      await openTab(page, id);
      await expect(page.getByTestId("page-title")).toBeVisible();
      await noTagline(page, `${persona ?? ws} ${id}`);
    }
  });
}
