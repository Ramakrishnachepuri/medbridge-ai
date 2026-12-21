// M10 docfix (owner UAT 2026-12-18 14:48 CST, review build 46b04e2): on the live review site Dr Kiran > Notes >
// Signed and Prescriptions > Prescriptions by patient showed "Something went wrong. Please try again." The live
// review database holds rows from several builds; one stored value that could not be opened failed the whole
// patient record (HTTP 500). This spec seeds rows shaped like those (scripts/review-e2e-db.py legacy-shapes: a
// signed note replaced by a signed v2, a plaintext note body, a value sealed with another key, a plaintext
// prescription diagnosis, a signed prescription without items) into this test's own database copy, then walks
// every doctor workflow as Dr Kiran against the real API in review mode: Today, Visits, My patients (chart),
// Notes (signed, amend), the visit (sign the amendment, prescribe, sign, PDF), Prescriptions by
// patient (PDF), Check a printed prescription, Medical reference and the account area (Profile).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { openTab } from "../e2e-saas/nav";

const KIRAN = "kiran.doctor@example.test";
const GENERIC = "Something went wrong";

function legacyShapes() {
  const r = spawnSync(process.env.PYTHON ?? "python", [join(import.meta.dirname, "..", "..", "scripts", "review-e2e-db.py"), "legacy-shapes"], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`review-e2e-db.py legacy-shapes failed (${r.status}): ${r.stderr || r.error}`);
}

async function signIn(page: Page) {
  const a = accounts()[KIRAN];
  await page.goto("/doctor.html");
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
}

/** Confirm it is you, when the server asks (a signature needs a fresh code). */
async function stepUpIfAsked(page: Page, done: ReturnType<Page["getByTestId"]>) {
  const dlg = page.getByTestId("stepup-dialog");
  await expect(dlg.or(done).first()).toBeVisible({ timeout: 30_000 });
  if (await dlg.isVisible()) {
    await page.getByTestId("stepup-code").fill(await claimCode(accounts()[KIRAN]));
    await page.getByTestId("stepup-submit").click();
  }
  await expect(done).toBeVisible({ timeout: 30_000 });
}

async function openRavi(page: Page, prefix: "notes-patient" | "rx-patient") {
  const row = page.getByTestId(`${prefix}-row`).filter({ hasText: "Ravi" });
  await row.getByTestId(`${prefix}-open`).click();
  return row;
}

// Two independent tests, each on its own database copy (fixtures.ts) with the legacy shapes seeded, so each
// stays inside the suite's 90 s test timeout.
let errors: string[] = [];
let failed: string[] = [];

test.beforeEach(async ({ page }) => {
  legacyShapes();
  errors = [];
  failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => {
    if (r.url().includes("/api/v2/") && r.status() >= 500) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await signIn(page);
});

test.afterEach(() => {
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test("docfix 1: Today, Visits, My patients and Notes > Signed open on live-shaped records (versions, unreadable older rows)", async ({ page }) => {
  // Today and Visits
  await expect(page.getByTestId("dr-today")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dr-error")).toHaveCount(0);
  await openTab(page, "appointments");
  await expect(page.getByTestId("dr-appointments")).toBeVisible();

  // My patients: Ravi's chart opens with its visit history
  await openTab(page, "patients");
  // the row is itself the button that opens the chart
  await page.getByTestId("pt-row").filter({ hasText: "Ravi" }).click({ timeout: 30_000 });
  await expect(page.getByTestId("chart-header")).toContainText("Ravi", { timeout: 30_000 });
  await expect(page.getByTestId("chart-history")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main")).not.toContainText(GENERIC);

  // Notes > Signed: the review seed's signed note plus the four legacy rows (v1 replaced by v2, two unreadable
  // older notes marked, no Amend on them)
  await openTab(page, "notes");
  await page.getByTestId("notes-filter-signed").click({ timeout: 30_000 });
  const notes = await openRavi(page, "notes-patient");
  await expect(notes.getByTestId("notes-signed-row")).toHaveCount(5, { timeout: 30_000 });
  await expect(notes.getByTestId("notes-signed-unreadable")).toHaveCount(2);
  const replaced = notes.locator('[data-testid="notes-signed-row"][data-status="amended"]');
  await expect(replaced).toContainText("Replaced by a newer version");
  await expect(replaced.getByTestId("notes-amend")).toHaveCount(0);
  await expect(notes.locator('[data-testid="notes-signed-row"][data-unreadable="1"]').getByTestId("notes-amend")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(GENERIC);

  // Medical reference
  await page.getByTestId("dc-nav-assistant").click();
  await expect(page.getByTestId("medref-panel")).toBeVisible();
  await page.getByTestId("ask-input").fill("What is fever?");
  await page.getByTestId("ask-submit").click();
  await expect(page.getByTestId("ask-answer")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("medref-close").click();
  await expect(page.getByTestId("medref-panel")).toHaveCount(0);

  // Profile (the doctor's account area: name, signed-in devices)
  await expect(page.getByTestId("ws-user")).toContainText("Kiran");
  await page.getByTestId("ws-devices").click();
  await expect(page.getByTestId("ws-devices-dialog")).toBeVisible();
  await page.getByTestId("ws-devices-cancel").click({ timeout: 30_000 });
  await expect(page.getByTestId("ws-devices-dialog")).toHaveCount(0);
});

test("docfix 2: amend the signed v2 and sign it, prescribe in the same visit, sign, PDF, Prescriptions by patient, Check a printed prescription", async ({ page }) => {
  await openTab(page, "notes");
  await page.getByTestId("notes-filter-signed").click();
  const notes = await openRavi(page, "notes-patient");
  await expect(notes.getByTestId("notes-signed-row")).toHaveCount(5, { timeout: 30_000 });

  // Amend the signed v2: the visit opens at its note step on a v3 draft with the signed text; sign it
  const v2 = notes.locator('[data-testid="notes-signed-row"][data-status="signed"]:not([data-unreadable])').filter({ hasText: "version 2" });
  await expect(v2).toHaveCount(1);
  await v2.getByTestId("notes-amend").click();
  await expect(page.getByTestId("consult-step-label")).toContainText("Step 3 of 5", { timeout: 30_000 });
  await expect(page.getByTestId("note-amend-draft")).toContainText("amendment to signed version 2");
  await expect(page.getByTestId("soap-plan")).toHaveValue(/losartan/);
  await page.getByTestId("soap-plan").fill("Continue losartan 50 mg once a day. Review in 4 weeks. (synthetic)");
  await page.getByTestId("note-approve").click();
  await stepUpIfAsked(page, page.getByTestId("note-signed"));

  // Prescribe in the same visit, sign, issue the demo PDF
  await page.getByTestId("consult-next").click();
  await page.getByTestId("rx-new").click();
  await page.getByTestId("rx-diagnosis").fill("Raised blood pressure (synthetic)");
  await page.getByTestId("rx-diagnosis-save").click();
  const med = page.getByTestId("rx-med");
  const value = await med.locator("option").filter({ hasText: /^paracetamol/ }).first().getAttribute("value");
  await med.selectOption(value!);
  await page.getByTestId("rx-add").click();
  await expect(page.getByTestId("rx-item")).toHaveCount(1, { timeout: 30_000 });
  // CI #206: wait for the checks result before acting on it, as a doctor reads it before approving. The
  // "I have reviewed these checks" box is drawn in the same render as the checks list, so once the result is
  // shown it is either there (tick it) or not needed. (isVisible() does not wait, so it cannot be the wait.)
  await page.getByTestId("rx-run-checks").click();
  await expect(page.getByTestId("rx-check").or(page.getByTestId("rx-checks-clear")).first()).toBeVisible();
  const ack = page.getByTestId("rx-ack");
  if ((await page.getByTestId("rx-check").count()) > 0) await ack.check();
  else await expect(ack).toHaveCount(0);
  // CI #243 (Firefox): the check code line (GET /verification) used to arrive one round trip after the signed
  // block, above Issue demo PDF, and moved the button while the press was going down (no download). With the
  // code answered a second late, the signed block must still show its code the moment it is drawn, so the
  // button is already where it stays.
  await page.route("**/api/v2/prescriptions/*/verification", async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  await page.getByTestId("rx-approve").click();
  await stepUpIfAsked(page, page.getByTestId("rx-signed"));
  expect(await page.getByTestId("rx-signed").getByTestId("rx-check-code").count()).toBe(1);
  const qr = await page.getByTestId("rx-qr-text").innerText();
  const issued = page.waitForEvent("download");
  await page.getByTestId("rx-issue").click();
  expect((await issued).suggestedFilename()).toMatch(/^MedBridge-demo-prescription-/);

  // Prescriptions by patient: the new one with its PDF, the two unreadable older ones listed without a PDF
  await openTab(page, "prescriptions");
  const rx = await openRavi(page, "rx-patient");
  await expect(rx.getByTestId("rx-list-row")).toHaveCount(3, { timeout: 30_000 });
  await expect(rx.getByTestId("rx-list-unreadable")).toHaveCount(2);
  await expect(rx.getByTestId("rx-list-pdf")).toHaveCount(1);
  const again = page.waitForEvent("download");
  await rx.getByTestId("rx-list-pdf").click();
  expect((await again).suggestedFilename()).toMatch(/^MedBridge-demo-prescription-/);
  await expect(page.locator("main")).not.toContainText(GENERIC);
  // Check a printed prescription
  await page.getByTestId("verify-input").fill(qr);
  await page.getByTestId("verify-submit").click();
  await expect(page.getByTestId("verify-result")).toContainText("Matches a signed demo prescription", { timeout: 30_000 });

  // Notes > Signed again: v2 is now replaced by the signed v3
  await openTab(page, "notes");
  await page.getByTestId("notes-filter-signed").click();
  const after = await openRavi(page, "notes-patient");
  await expect(after.getByTestId("notes-signed-row")).toHaveCount(6, { timeout: 30_000 });
  await expect(after.locator('[data-testid="notes-signed-row"][data-status="amended"]')).toHaveCount(2);
});

test("docfix 3: a host 502 page on the record (API waking up or dropped the request) shows plain words, not the generic text", async ({ page }) => {
  // Simulates only the host's answer for this one call: the free review API sleeps after 15 idle minutes and
  // a dropped request makes the host answer 502 with its own HTML page (no MedBridge JSON).
  await page.route("**/api/v2/doctor/patients/*/record", (r) => r.fulfill({ status: 502, contentType: "text/html", body: "<!doctype html><html><body>Bad Gateway</body></html>" }));
  failed = []; // the simulated 502 is expected here
  await openTab(page, "notes");
  await page.getByTestId("notes-filter-signed").click();
  const notes = await openRavi(page, "notes-patient");
  await expect(notes.getByTestId("notes-patient-error")).toContainText("MedBridge is starting up or busy right now. Please wait a minute and try again.", { timeout: 30_000 });
  await expect(page.locator("main")).not.toContainText(GENERIC);
  await page.unroute("**/api/v2/doctor/patients/*/record");
  failed = [];
});
