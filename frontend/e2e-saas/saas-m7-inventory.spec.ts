// SaaS M7 feature inventory (m7/FEATURE-INVENTORY.md): every feature that existed before M7 (saas-m6
// c6095d7) is still reachable, through the M7 navigation only (sidebar, phone bottom bar or More).
// Demo environment (PGlite with the real migrations, seed and RLS; simulated sign-in by persona), so
// each test has its own in-browser database. Nothing here changes an existing assertion.
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";
import { pinClock, seededVisitDayOf } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function openWs(page: Page, ws: string, persona?: string, who?: RegExp) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(who ?? new RegExp(persona, "i"), { timeout: 45_000 });
  }
  await expect(page.getByTestId("ws-nav").first()).toBeVisible({ timeout: 45_000 });
}

/** Every id is on screen (the first match is visible). */
async function seeAll(page: Page, ids: string[]) {
  for (const id of ids) await expect(page.getByTestId(id).first(), id).toBeVisible();
}
/** M10 Phase 2b (mockups c-staff, x-orgs, x-access): these pages open their form from a button beside the heading. */
const FORM_BUTTON: Record<string, string> = { members: "invite-open", organisations: "org-add", breakglass: "bg-open" };
async function openForm(page: Page, tab: string) {
  const b = FORM_BUTTON[tab];
  if (b) await page.getByTestId(b).click();
}

test.describe("M7 feature inventory: nothing from before M7 is lost", () => {
  test("doctor (Dr Farah): Today, appointments, chart, five-step consultation, scribe, notes, prescriptions with check, follow-ups, documents, Medical reference", async ({ page }) => {
    await openWs(page, "doctor");
    await seeAll(page, ["dr-today", "kpi-today", "kpi-pending", "kpi-consults", "kpi-followups", "dash-patient", "dr-next-start", "dc-lang", "ws-tenant"]);
    await openTab(page, "appointments");
    await seeAll(page, ["dr-appointments", "appt-row", "appt-open", "appt-start"]);
    await openTab(page, "scribe");
    await seeAll(page, ["dr-scribe", "kpi-scribe", "scribe-start"]);
    await openTab(page, "notes");
    await seeAll(page, ["dr-notes", "notes-filter-waiting", "notes-filter-signed"]);
    await openTab(page, "prescriptions");
    await seeAll(page, ["dr-prescriptions", "dr-check-rx", "verify-input", "verify-submit"]);
    await openTab(page, "followups");
    await expect(page.getByTestId("dr-followups").or(page.getByTestId("fu-empty")).first()).toBeVisible();
    await openTab(page, "documents");
    await seeAll(page, ["docs-patient-row"]);
    // Medical reference: one tap from any doctor page (was the Ask MedBridge tab)
    await page.getByTestId("dc-nav-assistant").click();
    await seeAll(page, ["medref-panel", "ask-input", "ask-submit"]);
    await page.getByTestId("medref-close").click();
    await expect(page.getByTestId("medref-panel")).toHaveCount(0);
    // Patients: search and the full chart (was Clinical workspace > Patients and My patients)
    await openTab(page, "patients");
    await seeAll(page, ["pt-search", "pt-row"]);
    await page.getByTestId("pt-row").first().click();
    await seeAll(page, ["chart-header", "chart-problems", "chart-vitals", "chart-reports", "chart-history", "consult-mode", "start-consult"]);
    await expect(page.getByTestId("chart-medicines").or(page.getByTestId("chart-no-medicines")).first()).toBeVisible();
    await page.getByTestId("start-consult").click();
    // step 1: consent; step 2: listen (microphone and practice conversation); step 3: note and entries;
    // step 4: prescription; step 5: follow-ups and finish
    await seeAll(page, ["consult-flow", "consult-header", "scribe-consent", "scribe-consent-check", "scribe-consent-save"]);
    await page.getByTestId("scribe-consent-check").check();
    await page.getByTestId("scribe-consent-save").click();
    await seeAll(page, ["scribe-panel", "scribe-consent-on", "scribe-script", "scribe-transcribe", "scribe-withdraw", "scribe-draft"]);
    // the microphone button wherever the browser reports MediaRecorder + getUserMedia (the product's own
    // feature detection, no user-agent check); then the full flow: record (fake microphone, see
    // playwright.saas.config.ts), stop, transcript. Only a browser without the APIs (Playwright WebKit on
    // Linux) gets the not-available note and uses the practice conversation instead.
    const canRecord = await page.evaluate(() => typeof window.MediaRecorder === "function" && typeof navigator.mediaDevices?.getUserMedia === "function");
    console.log(`[recorder-capability] ${test.info().project.name}: MediaRecorder+getUserMedia=${canRecord}`); // evidence in the CI log
    await expect(page.getByTestId(canRecord ? "rec-start" : "rec-unsupported")).toBeVisible();
    await expect(page.getByTestId(canRecord ? "rec-unsupported" : "rec-start")).toHaveCount(0);
    if (canRecord) {
      await page.getByTestId("rec-start").click();
      await expect(page.getByTestId("rec-live")).toContainText("Recording (with consent)");
      await page.getByTestId("rec-stop").click();
      await expect(page.getByTestId("rec-live")).toHaveCount(0);
      await expect(page.getByTestId("rec-start")).toBeVisible();
      await seeAll(page, ["scribe-transcript"]);
    } else {
      await page.getByTestId("scribe-transcribe").click();
      await seeAll(page, ["scribe-transcript"]);
    }
    await page.getByTestId("scribe-draft").click();
    await seeAll(page, ["note-panel", "note-label", "soap-subjective", "soap-plan", "note-save", "note-approve", "entries-panel", "vital-kind", "vital-value", "problem-input"]);
    await expect(page.getByTestId("consult-step-label")).toContainText("Step 3 of 5");
    await page.getByTestId("soap-plan").fill("Continue metformin 500 mg twice a day. Review in 3 months.");
    // the follow-up is part of the note's care plan, so it is added before signing (0004 care_plan_guard)
    await seeAll(page, ["fu-before-sign", "fu-form", "fu-days", "fu-title", "fu-add"]);
    await page.getByTestId("note-approve").click(); // signing still asks for the authenticator code
    await expect(page.getByTestId("stepup-dialog")).toBeVisible();
    await page.getByTestId("stepup-code").fill("246810");
    await page.getByTestId("stepup-submit").click();
    await seeAll(page, ["note-signed"]);
    await page.getByTestId("consult-next").click();
    await seeAll(page, ["rx-panel", "rx-new"]);
    await page.getByTestId("rx-new").click();
    await seeAll(page, ["rx-diagnosis", "rx-diagnosis-save", "rx-med", "rx-add"]);
    await page.getByTestId("consult-next").click();
    await seeAll(page, ["consult-step-5", "fu-locked", "close-consult"]);
  });

  test("solo practice owner (Dr Kiran): role badge note and Switch workspace to his clinic admin side", async ({ page }) => {
    await openWs(page, "doctor", "kiran");
    await seeAll(page, ["role-badge", "role-solo-note", "switch-workspace-button", "dr-today"]);
    await page.getByTestId("switch-workspace-button").click();
    await page.getByTestId("switch-to-clinic_admin").click();
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
    await seeAll(page, ["adm-queue", "role-solo-note"]); // M10 Phase 2b (O9): the clinic opens on Appointments
    await openTab(page, "home");
    await seeAll(page, ["adm-overview"]);
    for (const [tab, ids] of [
      ["schedules", ["adm-schedules", "sched-form"]],
      ["members", ["adm-members", "invite-send"]],
      ["clinics", ["adm-clinics", "plan-features", "freq-open"]],
      ["billing", ["adm-billing", "plan-card"]],
      ["analytics", ["adm-analytics"]],
      ["audit", ["adm-audit", "audit-row"]],
    ] as const) {
      await openTab(page, tab);
      await openForm(page, tab);
      await seeAll(page, [...ids]);
    }
  });

  test("patient (Asha): home, visits and directory, records with passport and care journey, ask, profile, sharing, privacy with permissions, history and emergency access notices", async ({ page }) => {
    await openWs(page, "patient");
    // M10 Phase 2b (O1), P5.3 (8.1, 8.2): the four always modules, the text size control (WS3) and three short rows; Ask opens from the menu and Family from Profile (both below)
    await expect(page.getByTestId("pa-tile-ask")).toHaveCount(0);
    await expect(page.getByTestId("pa-quick-share")).toHaveCount(0);
    await seeAll(page, ["pa-home", "pa-tiles", "pa-text-size", "pa-quick-book", "pa-quick-report", "pa-quick-medicines", "pa-tile-records", "pa-next", "pa-recent", "pa-meds-today", "pa-lang"]);
    await openTab(page, "bookings");
    await seeAll(page, ["pa-bookings", "pa-visits-upcoming", "pa-visits-past", "pa-visits", "pa-appt", "pa-see-all-doctors"]);
    await page.getByTestId("pa-appt-open").first().click();
    await seeAll(page, ["pa-visit", "pa-visit-kv", "pa-appt-cancel", "pa-visit-calendar", "pa-visit-prepare"]);
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-see-all-doctors").click();
    await seeAll(page, ["pa-directory", "dir-search", "dir-chips", "dir-chip-all", "dir-drafts", "pa-doctor", "pa-doctor-times"]);
    await openTab(page, "records");
    await seeAll(page, ["pa-records-hub", "rec-tab-reports", "rec-tab-trend", "rec-tab-medicines", "rec-tab-passport", "rec-tab-visit", "rec-tab-care"]);
    await page.getByTestId("rec-tab-reports").click();
    await seeAll(page, ["pa-report", "pa-flag", "pa-reports-upload"]);
    await page.getByTestId("pa-reports-upload").click();
    await seeAll(page, ["rep-upload", "rep-choose-pdf", "rep-take-photo", "rep-type-instead"]);
    await page.getByTestId("rep-type-instead").click();
    await seeAll(page, ["rep-review", "rv-date", "rv-lab", "rv-name", "rv-value", "rv-unit", "rv-save"]);
    await openTab(page, "records");
    await page.getByTestId("rec-tab-medicines").click();
    await seeAll(page, ["pa-medicines", "med-card", "med-add", "rx-photo"]);
    // M9 restore: the medicine form (v1.1.1 fields) replaced the two-box form of M5
    await page.getByTestId("med-add").click();
    await seeAll(page, ["med-name", "med-strength", "med-instructions", "med-add-time", "med-start", "med-end", "med-notes", "med-save"]);
    await page.getByTestId("med-cancel").click();
    await page.getByTestId("pa-back").click();
    await page.getByTestId("rec-tab-passport").click();
    await seeAll(page, ["passport", "passport-problems", "passport-vitals"]);
    await page.getByTestId("pa-back").click();
    await page.getByTestId("rec-tab-care").click();
    await seeAll(page, ["care-journey", "timeline", "pa-rx"]);
    await openTab(page, "ask");
    await seeAll(page, ["pa-ask", "pa-ask-input", "pa-ask-submit", "pa-ask-privacy", "pa-ask-langs"]);
    await openTab(page, "account");
    await seeAll(page, ["pa-profile", "prof-row", "prof-add", "pa-profile-language", "pa-profile-country", "pa-profile-sharing", "pa-profile-privacy"]);
    await openTab(page, "sharing");
    await seeAll(page, ["pa-sharing", "pa-family", "pa-link", "pa-invite", "pa-grants", "pa-grant", "pa-grant-revoke"]);
    await page.getByTestId("pa-link-open").first().click();
    await seeAll(page, ["pa-link-scopes", "pa-link-save", "pa-link-remove"]);
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-invite").click();
    await seeAll(page, ["inv-email", "inv-rel", "inv-nri", "inv-scopes", "inv-consent", "inv-send"]);
    await openTab(page, "privacy");
    await seeAll(page, ["pa-privacy", "pa-privacy-row-safe", "pa-privacy-row-consents", "pa-privacy-row-history", "pa-privacy-row-export", "pa-privacy-row-import", "pa-privacy-row-delete"]);
    await page.getByTestId("pa-privacy-row-history").click();
    await seeAll(page, ["pa-history", "pa-events", "pa-emergency"]);
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-privacy-row-consents").click();
    await seeAll(page, ["pa-consents", "pa-consent", "pa-consent-withdraw"]);
    await page.getByTestId("pa-back").click();
    // "Download my records" (M6): since M9 restore WP-D the demo offers it too (PGlite export, the owner's own records)
    await page.getByTestId("pa-privacy-row-export").click();
    await expect(page.getByTestId("pa-download")).toBeVisible();
    await expect(page.getByTestId("pa-download-button")).toBeVisible();
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-privacy-row-delete").click();
    await seeAll(page, ["dr-section", "dr-open-items", "dr-delete-person", "dr-delete-all", "dr-close-account", "dr-exceptions"]);
  });

  test("family member (Meena): people I care for, the shared view of a person, care plan, your access, visits, updates, Switch workspace", async ({ page }) => {
    await openWs(page, "family");
    await seeAll(page, ["family-row", "fam-name", "fam-status", "fam-next", "fam-open", "pa-can-see", "switch-workspace-button"]);
    await page.getByTestId("fam-open").first().click();
    await seeAll(page, ["fam-view-summary", "fam-access", "fam-leave"]);
    await openTab(page, "visits");
    await seeAll(page, ["fam-visits", "pa-local-time"]);
    await openTab(page, "updates");
    await expect(page.getByTestId("updates-list").or(page.getByTestId("updates-empty")).first()).toBeVisible();
    await page.getByTestId("switch-workspace-button").click();
    await expect(page.getByTestId("switch-to-patient")).toBeVisible();
  });

  test("clinic admin: today at the clinic with the queue, schedules and days off, doctors, staff and invitations, clinic details with plan features and request, payments, reports, activity log", async ({ page }) => {
    await openWs(page, "admin");
    await seeAll(page, ["adm-queue", "queue-day", "adm-lang"]); // M10 Phase 2b (O9): Appointments first, the numbers on Home
    await openTab(page, "home");
    await seeAll(page, ["adm-overview", "kpi-today", "kpi-invites", "adm-insights"]);
    for (const [tab, ids] of [
      ["schedules", ["adm-schedules", "sched-form", "sched-doctor", "sched-day", "sched-start", "sched-end", "sched-add", "sched-generate", "sched-weeks", "sched-open-slots", "dayoff-date", "dayoff-add"]],
      ["doctors", ["adm-doctors", "doc-filter-all", "doc-filter-verified", "doctor-row", "doctor-status", "doctor-open"]],
      ["members", ["adm-members", "member-row", "member-suspend", "invite-email", "invite-role", "invite-send", "invite-row", "invite-revoke"]],
      ["clinics", ["adm-clinics", "clinic-row", "clinic-edit", "clinic-new", "plan-features", "plan-setting-row", "freq-open"]],
      ["billing", ["adm-billing", "plan-card", "plan-feature", "billing-inactive", "payment-row"]],
      ["analytics", ["adm-analytics", "analytics-days", "an-suppression"]],
      ["audit", ["adm-audit", "audit-action", "audit-outcome", "audit-apply", "audit-download", "audit-row"]],
    ] as const) {
      await openTab(page, tab);
      await openForm(page, tab);
      await seeAll(page, [...ids]);
    }
  });

  test("front desk and billing keep their parts: queue with check in, schedules, doctors, clinic details read only; payments with refunds, reports", async ({ page }) => {
    await pinClock(page); // M9-TZ: the seed moment is known (the demo database follows the page's clock)
    await openWs(page, "admin", "frontdesk", /Front desk/);
    // The seeded visit is late in the evening or after midnight in India for part of every day: open its
    // own day in the queue (the seed's formula, mb.seed_visit_start), not today and not "now + 2 hours".
    await page.getByTestId("queue-day").fill(seededVisitDayOf(page));
    await expect(page.getByTestId("queue-row").first()).toBeVisible();
    await seeAll(page, ["adm-queue", "queue-checkin", "queue-cancel", "queue-status"]);
    await openTab(page, "schedules");
    await seeAll(page, ["adm-schedules", "sched-form", "dayoff-add"]);
    await openTab(page, "doctors");
    await seeAll(page, ["adm-doctors", "doctor-row"]);
    await openTab(page, "clinics");
    await seeAll(page, ["adm-clinics", "clinic-row"]);
    await expect(page.getByTestId("clinic-edit")).toHaveCount(0);
    await page.getByTestId("demo-persona").selectOption("billing");
    await expect(page.getByTestId("ws-user")).toContainText(/Billing/, { timeout: 45_000 });
    await seeAll(page, ["admin-appt-row"]); // M10 Phase 2b (O9): Appointments first (Coming up for billing), the numbers on Home
    await openTab(page, "home");
    await seeAll(page, ["adm-overview"]);
    await openTab(page, "billing");
    await seeAll(page, ["adm-billing", "payment-row", "payment-status", "refund-open"]);
    await openTab(page, "analytics");
    await seeAll(page, ["adm-analytics"]);
  });

  test("platform admin: overview with analytics, doctor verification checks, organisations, emergency access, platform settings with clinic requests, platform team, activity log with chain check", async ({ page }) => {
    await openWs(page, "admin", "padmin1", /Platform admin 1/);
    await seeAll(page, ["adm-overview", "kpi-tenants", "kpi-bg-waiting", "kpi-bg-review", "adm-analytics", "analytics-days"]);
    await openTab(page, "doctors");
    // M10 final gap 5 (I3): on the platform the status filters became Waiting (applied, under review) and Done
    await seeAll(page, ["adm-doctors", "doc-stage-waiting", "doc-stage-done", "doctor-row", "doctor-open"]);
    await page.getByTestId("doctor-open").first().click();
    await seeAll(page, ["doctor-checks"]);
    for (const [tab, ids] of [
      ["organisations", ["adm-orgs", "org-row", "org-status", "org-form", "org-kind", "org-name", "org-slug", "org-create"]],
      ["breakglass", ["adm-breakglass", "bg-form", "bg-steps", "bg-patient"]],
      ["flags", ["adm-flags", "flag-row", "flag-effective", "flag-toggle", "freq-empty"]],
      ["members", ["adm-members", "member-row", "invite-send"]],
      ["audit", ["adm-audit", "audit-row", "audit-download", "audit-chain"]],
    ] as const) {
      await openTab(page, tab);
      await openForm(page, tab);
      await seeAll(page, [...ids]);
    }
    await page.getByTestId("audit-chain").click();
    await seeAll(page, ["audit-chain-result"]);
  });

  test("auditor: overview, doctors and the activity log with the chain check, nothing else", async ({ page }) => {
    await openWs(page, "admin", "auditor", /Auditor/);
    await seeAll(page, ["adm-overview"]);
    await openTab(page, "doctors");
    await seeAll(page, ["adm-doctors"]);
    await openTab(page, "audit");
    await seeAll(page, ["adm-audit", "audit-row", "audit-chain", "audit-download"]);
    for (const id of ["breakglass", "flags", "organisations", "members"]) await expect(page.getByTestId(`ws-nav-${id}`)).toHaveCount(0);
  });
});
