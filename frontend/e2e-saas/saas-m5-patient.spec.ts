// SaaS M5: Patient and Family workspace on the demo environment (PGlite with the real migrations, seed
// and RLS; simulated sign-in by persona). Records and reports, booking with consent, clinic cancellation
// and rebooking, Ask MedBridge with the privacy guard, sharing with family, the scoped family view, and
// an emergency (break-glass) review that the patient sees in Access history.
import { expect, type Page, test } from "@playwright/test";
import { navLabels, openTab } from "./nav";
import { expectInView } from "./inView";
import { pinClock, seededVisitDayOf } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const ASHA_ID = "20000000-0000-0000-0000-000000000001";

async function start(page: Page, ws: string) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
}
async function go(page: Page, ws: string, persona?: string) {
  await page.getByTestId(`demo-ws-${ws}`).click();
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(new RegExp(persona === "frontdesk" ? "Front desk" : persona === "padmin1" ? "Platform admin 1" : persona === "padmin2" ? "Platform admin 2" : persona, "i"), { timeout: 45_000 });
  }
}
async function stepUp(page: Page) {
  await expect(page.getByTestId("stepup-dialog")).toBeVisible();
  await page.getByTestId("stepup-code").fill("246810");
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
}
async function plainCopy(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("\u2014");
  expect(text).not.toMatch(/HIPAA|DPDP compliant|ABDM certified|clinically validated/i);
  expect(await page.locator("[data-testid=ws-patient] img, [data-testid=ws-family] img").count()).toBe(0); // initials, never photos
}

test.describe("M5 Patient and Family workspace (demo env)", () => {
  test("patient: home, records with unreadable values, add a report, directory with labelled drafts, book with consent, cancel", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await start(page, "patient");
    await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge");
    // M10 BRAND-01 (owner 2026-12-16): MedBridge alone in the header, no "Powered by RSPRS AI"
    await expect(page.getByTestId("ws-header")).not.toContainText("RSPRS");
    // M7: nine tabs became six (feature inventory in m7/FEATURE-INVENTORY.md; saas-m7-inventory.spec.ts opens each one)
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Visits", "Ask MedBridge", "My health records", "Profile"]); // M10 Phase 2a (O8): Profile holds Family and sharing and Privacy
    await expect(page.getByTestId("pa-name")).toHaveText("Asha (synthetic)");
    await expect(page.getByTestId("pa-next")).toContainText("Dr Farah (synthetic)");
    await expect(page.getByTestId("pa-next")).toContainText("India time");
    await expect(page.getByTestId("avatar").first()).toHaveText(/^[A-Z]{1,2}$/);
    // records
    await openTab(page, "records");
    const hba1c = page.getByTestId("pa-value").filter({ hasText: "HbA1c (synthetic)" });
    await expect(hba1c.getByTestId("pa-flag")).toHaveText("High");
    await expect(page.getByTestId("pa-value").filter({ hasText: "Haemoglobin" })).toContainText("Unreadable, not guessed");
    await page.getByTestId("pa-add-report").locator("summary").click();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 86_400_000));
    await page.getByTestId("rep-date").fill(today);
    await page.getByTestId("rep-lab").fill("Synthetic Lab");
    await page.getByTestId("rep-name").fill("TSH (synthetic)");
    await page.getByTestId("rep-value").fill("6.1");
    await page.getByTestId("rep-unit").fill("mIU/L");
    await page.getByTestId("rep-low").fill("0.4");
    await page.getByTestId("rep-high").fill("4");
    await page.getByTestId("rep-save").click();
    await expect(page.getByTestId("pa-ok")).toContainText("Report saved");
    await expect(page.getByTestId("pa-value").filter({ hasText: "TSH (synthetic)" }).getByTestId("pa-flag")).toHaveText("High");
    // directory and booking
    await openTab(page, "bookings");
    await expect(page.getByTestId("dir-synthetic-note")).toBeVisible();
    // M10 FUNC-03 / DEF-02: one card per doctor; Dr Farah works at two places, chosen on her one card
    await expect(page.getByTestId("pa-doctor-name")).toHaveText(["Dr Farah (synthetic)", "Dr Kiran (synthetic)"]);
    await expect(page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah" }).getByTestId("pa-doctor-place")).toHaveCount(2);
    await expect(page.getByTestId("pa-directory")).not.toContainText("Dr Gopal"); // under review: not listed
    await expect(page.getByTestId("dir-draft")).toHaveCount(6);
    await expect(page.getByTestId("dir-draft-label").first()).toHaveText("Draft profile, pending verification");
    await expect(page.getByTestId("dir-drafts").getByRole("button")).toHaveCount(0); // drafts are never bookable
    await page.getByTestId("dir-language").selectOption("te");
    await expect(page.getByTestId("pa-doctor-name")).toHaveText(["Dr Kiran (synthetic)"]);
    await page.getByTestId("dir-language").selectOption("");
    await page.getByTestId("pa-doctor").filter({ hasText: "Synthetic City Clinic" }).getByTestId("pa-doctor-times").click();
    await expectInView(page.getByTestId("pa-picker")); // M10 FUNC-01: the times open in view, in the card
    await page.getByTestId("pa-slot").first().click();
    await expectInView(page.getByTestId("pa-book-form")); // O11: a time opens the confirmation
    await page.getByTestId("pa-book-reason").fill("Synthetic: sugar follow-up");
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText("accept the online consultation notice");
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-ok")).toContainText("Booked: Dr Farah (synthetic)");
    await expectInView(page.getByTestId("pa-ok")); // M10 FUNC-02
    const visits = page.getByTestId("pa-visits").getByTestId("pa-appt");
    await expect(visits).toHaveCount(2);
    const fresh = visits.filter({ has: page.getByTestId("pa-appt-cancel") }).last();
    await fresh.getByTestId("pa-appt-cancel").click();
    await page.getByTestId("pa-cancel-yes").click();
    await expect(page.getByTestId("pa-ok")).toContainText("Visit cancelled");
    await expectInView(page.getByTestId("pa-ok").filter({ hasText: "Visit cancelled" })); // M10 FUNC-14
    await expect(page.getByTestId("pa-appt-status").filter({ hasText: "Cancelled by you" })).toHaveCount(1);
    await plainCopy(page);
    expect(errors).toEqual([]);
  });

  test("clinic cancels a visit, the time opens again and the patient rebooks", async ({ page }) => {
    await pinClock(page); // M9-TZ: the seed moment is known, so is the seeded visit's day
    await start(page, "admin");
    await go(page, "admin", "frontdesk");
    await openTab(page, "appointments");
    const row = page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" });
    if ((await row.count()) === 0) {
      await page.getByTestId("queue-day").fill(seededVisitDayOf(page));
    }
    await expect(row).toHaveCount(1);
    await row.getByTestId("queue-cancel").click();
    await page.getByTestId("queue-cancel-yes").click();
    await expect(page.getByTestId("adm-ok")).toContainText("Cancelled");
    await go(page, "patient");
    await openTab(page, "bookings");
    const cancelled = page.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" });
    await expect(cancelled).toHaveCount(1);
    await cancelled.getByTestId("pa-appt-rebook").click();
    await expect(page.getByTestId("pa-picker")).toContainText("Pick a new time with Dr Farah (synthetic)");
    await expectInView(page.getByTestId("pa-picker")); // M10 FUNC-23: the picker opens under the visit pressed
    await page.getByTestId("pa-slot").nth(1).click();
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-ok")).toContainText("Rebooked: Dr Farah (synthetic)");
    await expectInView(page.getByTestId("pa-ok")); // M10 FUNC-02: the result where the person was looking (at the visit)
    // the new visit's ", rebooked" line (the "Rebooked: ..." result now sits at the visit pressed, M10 FUNC-23)
    await expect(page.getByTestId("pa-appt").filter({ hasText: ", rebooked" })).toHaveCount(1);
    await expect(page.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" }).getByTestId("pa-appt-rebook")).toHaveCount(0); // once only
  });

  test("Ask MedBridge: a private question uses no AI; a general one is cited from MedlinePlus; emergencies point to 108", async ({ page }) => {
    await start(page, "patient");
    await openTab(page, "ask");
    await page.getByTestId("pa-ask-input").fill("My HbA1c is 7.2, is that bad?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "private");
    await expect(page.getByTestId("pa-ask-noai")).toHaveText("Kept private, no AI used");
    await expect(page.getByTestId("pa-ask-ai-chip")).toHaveCount(0);
    await page.getByTestId("pa-ask-input").fill("What does a high HbA1c mean?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-ai-chip")).toHaveText("AI, not reviewed by a doctor");
    await expect(page.getByTestId("pa-ask-citations").getByRole("link").first()).toHaveAttribute("href", /^https:\/\/medlineplus\.gov\//);
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("pa-lang-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await page.getByTestId("pa-ask-input").fill("I have severe chest pain right now");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "emergency");
    await expect(page.getByTestId("pa-ask-text")).toContainText("108");
    await expect(page.getByTestId("ws-nav-ask")).toHaveAccessibleName("MedBridge से पूछें"); // M7: phones show the short label "पूछें" on the bar
  });

  test("Ask MedBridge (M9 UAT-02): 'What is fever?' is answered from the fever page once, in English, Telugu and Hindi; the emergency line follows the patient's country", async ({ page }) => {
    await start(page, "patient");
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "IN"); // Asha's profile: in India
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText("112");
    const fever = "https://medlineplus.gov/fever.html";
    for (const [lang, q, words] of [
      ["en", "What is fever?", "A fever is a body temperature that is higher than normal."],
      ["te", "జ్వరం అంటే ఏమిటి?", "జ్వరం అంటే శరీర ఉష్ణోగ్రత"],
      ["hi", "bukhar kya hai?", "बुखार का मतलब है"],
    ] as const) {
      if (lang !== "en") await page.getByTestId("pa-lang").selectOption(lang);
      await page.getByTestId("pa-ask-input").fill(q);
      await page.getByTestId("pa-ask-submit").click();
      await expect(page.getByTestId("pa-ask-text")).toContainText(words);
      await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
      await expect(page.getByTestId("pa-ask-text")).not.toContainText(/ferritin|white blood/i);
      await expect(page.getByTestId("pa-ask-citations").getByRole("link")).toHaveCount(1);
      await expect(page.getByTestId("pa-ask-citations").getByRole("link")).toHaveAttribute("href", fever);
    }
  });

  test("sharing: the patient narrows what family sees; the family view shows only what is shared", async ({ page }) => {
    await start(page, "family");
    await expect.poll(() => navLabels(page)).toEqual(["People", "Visits", "Updates", "Profile"]); // M10 Phase 2b (O8, NAVIGATION-MAP.md section 3)
    const asha = page.getByTestId("family-row").filter({ hasText: "Asha (synthetic)" });
    await expect(asha.getByTestId("fam-status")).toHaveText("Active");
    await asha.getByTestId("fam-open").click();
    await expect(page.getByTestId("fam-access")).toContainText("Reports");
    // M10 Phase 2b (f-person > f-records): the person's page lists what they share; Reports opens the reports
    await expect(page.getByTestId("fam-medicines-locked")).toContainText("has not shared this");
    await page.getByTestId("fam-view-summary").click();
    await expect(page.getByTestId("fam-records-note")).toContainText("has not allowed changes");
    await expect(page.getByTestId("pa-value").filter({ hasText: "HbA1c (synthetic)" })).toHaveCount(1);
    await expect(page.getByTestId("pa-medicines-not-shared")).toContainText("not shared with you");
    await expect(page.getByTestId("pa-rx-not-shared")).toBeVisible();
    await expect(page.getByTestId("pa-add-report")).toHaveCount(0); // no manage_records scope
    await page.getByTestId("fam-sub-back").click();
    await expect(page.getByTestId("fam-add-locked")).toContainText("has not allowed this");
    await page.getByTestId("fam-view-book").click();
    await expect(page.getByTestId("pa-directory")).toBeVisible();
    // the patient removes reports from what the daughter sees
    await go(page, "patient");
    await openTab(page, "sharing");
    const link = page.getByTestId("pa-link").filter({ hasText: "Meena" });
    await expect(link.getByTestId("pa-link-status")).toHaveText("Active");
    await link.getByTestId("scope-view_reports").uncheck();
    await link.getByTestId("pa-link-save").click();
    await expect(page.getByTestId("pa-ok")).toContainText("only what you ticked");
    await expect(page.getByTestId("pa-grant").first()).toContainText("Dr Farah (synthetic)");
    // invite a caregiver: nothing is shared until they accept
    await page.getByTestId("pa-invite").locator("summary").click();
    await page.getByTestId("inv-email").fill("ravi.patient@example.test");
    await page.getByTestId("inv-rel").fill("nephew");
    await expect(page.getByTestId("inv-send")).toBeDisabled();
    await page.getByTestId("inv-consent").check();
    await page.getByTestId("inv-send").click();
    await expect(page.getByTestId("pa-ok")).toContainText("They see nothing until they accept");
    await expect(page.getByTestId("pa-link").filter({ hasText: "Ravi" }).getByTestId("pa-link-status")).toContainText("Invited");
    await go(page, "family");
    const asha2 = page.getByTestId("family-row").filter({ hasText: "Asha (synthetic)" });
    await asha2.getByTestId("fam-open").click();
    await expect(page.getByTestId("fam-reports-locked")).toContainText("has not shared this"); // M10 Phase 2b: the locked row says why
    await plainCopy(page);
    // the patient's access history shows the family reads
    await go(page, "patient");
    await openTab(page, "privacy"); // M7: access history is on Privacy
    await expect(page.getByTestId("pa-event").filter({ hasText: "Your daughter" }).first()).toBeVisible();
  });

  test("emergency review by two platform admins appears in the patient's access history", async ({ page }) => {
    await start(page, "admin");
    await go(page, "admin", "padmin1");
    await openTab(page, "breakglass");
    await page.getByTestId("bg-open").click(); // M10 Phase 2b (x-access): Request opens the form
    await page.getByTestId("bg-patient").fill(ASHA_ID);
    await page.getByTestId("bg-reason").fill("Synthetic drill: check a possible wrong report upload");
    await page.getByTestId("bg-request").click();
    await stepUp(page);
    await go(page, "admin", "padmin2");
    await openTab(page, "breakglass");
    await page.getByTestId("bg-approve").first().click();
    await stepUp(page);
    await page.getByTestId("bg-end").first().click();
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Ended, to review");
    await go(page, "patient");
    await openTab(page, "privacy");
    await expect(page.getByTestId("pa-emergency-row").getByTestId("pa-emergency-state")).toHaveText("Ended, review pending");
    // the other admin reviews it afterwards; the patient is told
    await go(page, "admin", "padmin2");
    await openTab(page, "breakglass");
    await page.getByTestId("bg-review").first().click();
    await stepUp(page); // a new demo sign-in for this persona, so the authenticator code is asked again
    await expect(page.getByTestId("bg-row").first().getByTestId("bg-state")).toHaveText("Reviewed, patient told");
    await go(page, "patient");
    await openTab(page, "privacy");
    const row = page.getByTestId("pa-emergency-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("emergency review, approved by a second admin");
    await expect(row).toContainText("Synthetic drill: check a possible wrong report upload");
    await expect(row.getByTestId("pa-emergency-state")).toHaveText("Reviewed afterwards by another admin");
    await expect(page.getByTestId("pa-event").filter({ hasText: "Told you about an emergency review" })).toHaveCount(1);
    await openTab(page, "home");
    await expect(page.getByTestId("pa-tile-emergency")).toContainText("1");
  });

  test("narrow screens: nothing wider than the viewport on the patient screens", async ({ page }) => {
    await start(page, "patient");
    // M7: consents and access history are both on Privacy
    for (const [t, panel] of [["home", "home"], ["records", "records"], ["bookings", "bookings"], ["ask", "ask"], ["sharing", "sharing"], ["privacy", "consents"], ["privacy", "history"]]) {
      await openTab(page, t);
      await expect(page.getByTestId(`ws-nav-${t}`)).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId(`pa-${panel}`)).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, t).toBeLessThanOrEqual(0);
    }
  });
});
