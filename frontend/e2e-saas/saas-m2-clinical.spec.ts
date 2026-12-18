// SaaS M2: doctor, patient and family clinical flows on the demo environment (PGlite with the real
// migrations, seed and RLS; simulated sign-in by persona). No network beyond the local preview.
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function openWs(page: Page, ws: string, persona?: string) {
  await page.goto("./");
  await page.getByTestId("start-demo").click(); // demo mode first (the app's own entry point)
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId("demo-workspace")).toBeVisible();
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    // switching persona re-renders the workspace; wait for the new user, not the first persona's view
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(new RegExp(persona, "i"), { timeout: 45_000 });
    await expect(page.getByTestId(`ws-${ws}`)).toBeVisible();
  }
}

test.describe("M2 doctor workspace (demo env)", () => {
  test("scribe with consent, AI draft, step-up approval; patient then sees the signed note", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openWs(page, "doctor"); // M7: the doctor workspace opens on Today (no separate Clinical workspace tab)
    await expect(page.getByTestId("doctor-clinical")).toBeVisible();
    await expect(page.getByTestId("mb-brand").first()).toContainText("MedBridge");
    // hardening item 6: the workspace header uses the SaaS demo brand too, not the v1.1.0 name
    await expect(page.getByTestId("ws-brand")).toHaveText("MedBridge");
    await expect(page.getByTestId("kpi-today")).toBeVisible();
    await page.getByTestId("dash-patient").first().getByRole("button", { name: "Open chart" }).click();
    await expect(page.getByTestId("chart-header")).toContainText("Asha");
    await page.getByTestId("start-consult").click();
    await expect(page.getByTestId("consult-header")).toContainText("first consultation");
    // consent first
    // M10 Phase 2b (d-visit-1, open item 8 of 2a): the filled button validates on press, the message at the tick box
    await page.getByTestId("scribe-consent-save").click();
    await expect(page.getByTestId("scribe-consent-error")).toContainText("clearly said yes");
    await expect(page.getByTestId("scribe-consent")).toBeVisible();
    await page.getByTestId("scribe-consent-check").check();
    await page.getByTestId("scribe-consent-save").click();
    await expect(page.getByTestId("scribe-consent-on")).toBeVisible();
    await page.getByTestId("scribe-script").selectOption("diabetes-te");
    await page.getByTestId("scribe-transcribe").click();
    await expect(page.getByTestId("scribe-transcript")).toContainText("audio not kept");
    await page.getByTestId("scribe-draft").click();
    await expect(page.getByTestId("note-label")).toHaveText("Simulated, demo only. AI draft, not reviewed by a doctor");
    await expect(page.getByTestId("note-panel").getByTestId("sim-badge")).toHaveText("Simulated");
    await expect(page.getByTestId("scribe-transcript")).toContainText("Simulated transcript");
    await expect(page.getByTestId("soap-plan")).toHaveValue(/metformin/);
    await page.getByTestId("soap-plan").fill("Continue metformin 500 mg twice a day. Walk daily. Repeat HbA1c in 3 months.");
    await page.getByTestId("note-approve").click();
    await expect(page.getByTestId("stepup-dialog")).toBeVisible();
    await page.getByTestId("stepup-code").fill("000000");
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("stepup-dialog").getByRole("alert")).toBeVisible();
    await page.getByTestId("stepup-code").fill("246810");
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("note-signed")).toBeVisible();
    await expect(page.getByTestId("note-label")).toContainText("Signed by Dr Farah");
    await page.getByTestId("consult-next").click(); // M7: the consultation is five steps; step 4 is the prescription
    // prescription: List B refused at a first consult, List A allowed by video, allergy check acknowledged
    await page.getByTestId("rx-new").click();
    await page.getByTestId("rx-diagnosis").fill("Type 2 diabetes (synthetic)");
    await page.getByTestId("rx-diagnosis-save").click();
    await page.getByTestId("rx-med").selectOption({ label: "sitagliptin 50 mg (List B)" });
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("consult-error")).toContainText("follow-up");
    await page.getByTestId("rx-med").selectOption({ label: "amoxicillin 500 mg (List A)" });
    await page.getByTestId("rx-add").click();
    await expect(page.getByTestId("rx-item")).toHaveCount(1);
    await page.getByTestId("rx-run-checks").click();
    await expect(page.getByTestId("rx-check").first()).toContainText("Penicillin");
    await page.getByTestId("rx-approve").click();
    await expect(page.getByTestId("consult-error")).toContainText("acknowledge");
    await page.getByTestId("rx-ack").check();
    await page.getByTestId("rx-approve").click();
    await expect(page.getByTestId("rx-signed")).toContainText("DEMO ONLY - NOT A VALID PRESCRIPTION");
    const qr = await page.getByTestId("rx-qr-text").innerText();
    const dl = page.waitForEvent("download");
    await page.getByTestId("rx-issue").click();
    expect((await dl).suggestedFilename()).toMatch(/^MedBridge-demo-prescription-/);
    await expect(page.getByTestId("rx-issued")).toBeVisible();
    await openTab(page, "prescriptions"); // M7: "Check a printed prescription" is inside Prescriptions
    await page.getByTestId("verify-input").fill(qr);
    await page.getByTestId("verify-submit").click();
    await expect(page.getByTestId("verify-result")).toContainText("Matches a signed demo prescription");
    // patient (same in-browser database): sees the signed note, prescription and care journey
    await page.getByTestId("demo-ws-patient").click();
    await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
    await openTab(page, "records"); // M7: My Care Journey is inside My health records
    await page.getByTestId("rec-tab-care").click();
    await expect(page.getByTestId("signed-note")).toHaveCount(1);
    await expect(page.getByTestId("signed-note")).toContainText("Simulated, demo only"); // signing never makes it a real record
    await expect(page.getByTestId("signed-rx")).toContainText("amoxicillin");
    await page.getByTestId("pa-back").click(); // M10 O5: each Records row is its own screen
    await page.getByTestId("rec-tab-passport").click(); // M7: Health Passport is inside My health records
    await expect(page.getByTestId("passport-rx")).toContainText("amoxicillin");
    expect(errors).toEqual([]);
  });

  // M10 G7 (d-sign, d-notes): a signed note is locked; the doctor amends it in the visit and from Notes > Signed.
  // The amendment is a new version that replaces the signed one once it is signed itself (step-up kept).
  test("G7: amend a signed note in the visit and from Notes; the signed version is kept and marked replaced", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openWs(page, "doctor");
    await page.getByTestId("dash-patient").first().getByRole("button", { name: "Open chart" }).click();
    await expect(page.getByTestId("chart-header")).toContainText("Asha");
    await page.getByTestId("start-consult").click();
    await page.getByTestId("scribe-skip").click(); // write the note without recording
    await page.getByTestId("note-manual").click();
    await page.getByTestId("soap-subjective").fill("Cough for 2 days (synthetic)");
    await page.getByTestId("soap-assessment").fill("Viral cough (synthetic)");
    await page.getByTestId("soap-plan").fill("Rest and fluids.");
    await page.getByTestId("note-approve").click();
    await page.getByTestId("stepup-code").fill("246810");
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("note-signed")).toContainText("Any change needs an amendment");
    await expect(page.getByTestId("soap-plan")).toHaveAttribute("readonly", "");
    // amend in the visit: the signed text comes across, editable, and says which version it replaces
    await page.getByTestId("note-amend").click();
    await expect(page.getByTestId("note-amend-draft")).toContainText("amendment to signed version 1");
    await expect(page.getByTestId("soap-plan")).toHaveValue("Rest and fluids.");
    await expect(page.getByTestId("soap-plan")).not.toHaveAttribute("readonly", "");
    await page.getByTestId("soap-plan").fill("Rest and fluids. Review in 1 week.");
    await page.getByTestId("note-approve").click();
    const stepUp = page.getByTestId("stepup-dialog");
    await expect(stepUp.or(page.getByTestId("note-signed")).first()).toBeVisible();
    if (await stepUp.isVisible()) {
      await page.getByTestId("stepup-code").fill("246810");
      await page.getByTestId("stepup-submit").click();
    }
    await expect(page.getByTestId("note-signed")).toBeVisible();
    await expect(page.getByTestId("note-amend-draft")).toHaveCount(0);
    await expect(page.getByTestId("soap-plan")).toHaveValue("Rest and fluids. Review in 1 week.");
    // Notes > Signed: version 1 kept and marked replaced (no Amend), version 2 signed with Amend
    await openTab(page, "notes");
    await page.getByTestId("notes-filter-signed").click();
    await page.getByTestId("notes-patient-row").filter({ hasText: "Asha" }).getByTestId("notes-patient-open").click();
    const rows = page.getByTestId("notes-signed-row");
    await expect(rows).toHaveCount(2);
    const replaced = page.locator('[data-testid="notes-signed-row"][data-status="amended"]');
    const signed = page.locator('[data-testid="notes-signed-row"][data-status="signed"]');
    await expect(replaced).toContainText("version 1");
    await expect(replaced).toContainText("Replaced by a newer version");
    await expect(replaced.getByTestId("notes-amend")).toHaveCount(0);
    await expect(signed).toContainText("version 2");
    await signed.getByTestId("notes-amend").click();
    // the visit opens at its note step on the new amendment draft (version 3)
    await expect(page.getByTestId("consult-step-label")).toContainText("Step 3 of 5");
    await expect(page.getByTestId("note-amend-draft")).toContainText("amendment to signed version 2");
    await expect(page.getByTestId("soap-plan")).toHaveValue("Rest and fluids. Review in 1 week.");
    // a second Amend from Notes opens the same draft, it does not add another
    await openTab(page, "notes");
    await page.getByTestId("notes-filter-signed").click();
    await page.getByTestId("notes-patient-row").filter({ hasText: "Asha" }).getByTestId("notes-patient-open").click();
    await expect(page.locator('[data-testid="notes-signed-row"][data-status="signed"]').getByTestId("notes-amend")).toHaveText("Open the amendment");
    expect(errors).toEqual([]);
  });

  test("Ask MedBridge answers with citations or says not covered", async ({ page }) => {
    await openWs(page, "doctor");
    await page.getByTestId("dc-nav-assistant").click(); // M7: Medical reference in the top bar of every doctor screen
    await page.getByTestId("ask-input").fill("What does a high HbA1c mean?");
    await page.getByTestId("ask-submit").click();
    await expect(page.getByTestId("ask-citations").getByRole("link").first()).toHaveAttribute("href", /^https:\/\/medlineplus\.gov\//);
    await page.getByTestId("ask-input").fill("How to treat a snake bite?");
    await page.getByTestId("ask-submit").click();
    await expect(page.getByTestId("ask-answer")).toContainText("not covered");
    await expect(page.getByTestId("ask-citations")).toHaveCount(0);
  });

  test("Dr Kiran sees no medicines for Ravi (scope) and a due follow-up; Telugu shows no AI-written notice in the header (O10)", async ({ page }) => {
    await openWs(page, "doctor", "kiran");
    await expect(page.getByTestId("dash-followups")).toContainText("Follow-up consultation with Dr Kiran");
    await page.getByTestId("dc-lang").selectOption("te");
    await expect(page.getByTestId("dc-lang-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await openTab(page, "patients");
    await page.getByTestId("pt-row").first().click();
    await expect(page.getByTestId("chart-no-medicines")).toBeVisible();
    await expect(page.getByTestId("chart-problems")).toContainText("I10");
  });

  test("family member sees the care plan but not notes (scope view_summary only)", async ({ page }) => {
    await openWs(page, "family");
    await page.getByTestId("family-row").first().getByTestId("fam-open").click(); // M10 Phase 2b: person page, then its care plan row
    await page.getByRole("button", { name: /Care plan and summary/ }).click();
    await expect(page.getByTestId("care-journey")).toBeVisible();
    await expect(page.getByTestId("signed-records")).toContainText("Nothing shared with you yet");
  });
});
