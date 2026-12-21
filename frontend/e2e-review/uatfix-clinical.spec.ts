// UAT fix 2026-12-19, track A (owner items 1, 4, and the doctor parts of 2 and 6): Dr Kiran walks the whole
// five-step visit against the real API in review mode (PostgreSQL, synthetic seed), pressing every create
// button twice. Each press shows at once that it is working, each result line is shown, the database holds
// exactly one row of each (note, follow-up, prescription, item), the SOAP draft is there after a reload,
// "Confirm it is you" opens before any signature is tried, a follow-up is removed before signing, and no
// generic error or server error appears. A second test checks the visit's layout at desktop, tablet and phone
// widths (no sideways scrolling, headers not cut). Only one call is slowed (route delay) so the in-flight
// state can be seen; nothing is mocked.
import { spawnSync } from "node:child_process";
import type { Page, Request } from "@playwright/test";
import { expect, reviewSessions, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { openTab } from "../e2e-saas/nav";

const KIRAN = "kiran.doctor@example.test";
const GENERIC = "Something went wrong";

/** Rows in this test's own database copy (the API's SAAS_DATABASE_URL), for one visit. Read with the e2e
 * harness's service login (REVIEW_E2E_ADMIN_URL) on that database: the tables FORCE row level security, so the
 * API's own non-superuser owner (CI: review_owner) sees no row without a tenant context and every count read 0
 * (CI run 50600626451, #218). Integration 2026-12-20. */
function counts(eid: string): Record<string, number> {
  const py = `import os,sys,json,psycopg
from psycopg.conninfo import conninfo_to_dict
e=sys.argv[1]
with psycopg.connect(os.environ.get("REVIEW_E2E_ADMIN_URL") or os.environ["SAAS_DATABASE_URL"], dbname=conninfo_to_dict(os.environ["SAAS_DATABASE_URL"])["dbname"]) as c:
  q=lambda s: c.execute(s,(e,)).fetchone()[0]
  print(json.dumps({"notes":q("SELECT count(*) FROM mb.clinical_notes WHERE encounter_id=%s"),"follow_ups":q("SELECT count(*) FROM mb.care_plan_items WHERE encounter_id=%s AND kind='follow_up'"),"prescriptions":q("SELECT count(*) FROM mb.prescriptions WHERE encounter_id=%s"),"items":q("SELECT count(*) FROM mb.prescription_items i JOIN mb.prescriptions r ON r.id=i.prescription_id WHERE r.encounter_id=%s"),"closed":q("SELECT count(*) FROM mb.encounters WHERE id=%s AND status='closed'")}))`;
  const r = spawnSync(process.env.PYTHON ?? "python", ["-c", py, eid], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`count query failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as Record<string, number>;
}

function soapOf(eid: string): string {
  const py = `import os,sys,psycopg
from psycopg.conninfo import conninfo_to_dict
with psycopg.connect(os.environ.get("REVIEW_E2E_ADMIN_URL") or os.environ["SAAS_DATABASE_URL"], dbname=conninfo_to_dict(os.environ["SAAS_DATABASE_URL"])["dbname"]) as c:
  print(c.execute("SELECT status::text FROM mb.clinical_notes WHERE encounter_id=%s ORDER BY created_at DESC LIMIT 1",(sys.argv[1],)).fetchone()[0])`;
  const r = spawnSync(process.env.PYTHON ?? "python", ["-c", py, eid], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`note query failed: ${r.stderr}`);
  return r.stdout.trim();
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

/** Hold one kind of call for a moment, so the second press lands while the first is in flight. */
async function slow(page: Page, glob: string, method: string, ms = 1200) {
  await page.route(glob, async (r) => {
    if (r.request().method() === method) await new Promise((res) => setTimeout(res, ms));
    await r.fallback();
  });
}

async function noSideways(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where}: page scrolls sideways by ${over}px`).toBeLessThanOrEqual(0);
}

async function openVisit(page: Page): Promise<string> {
  await openTab(page, "patients");
  await page.getByTestId("pt-row").filter({ hasText: "Ravi" }).click({ timeout: 30_000 });
  await expect(page.getByTestId("chart-header")).toContainText("Ravi", { timeout: 30_000 });
  const opened = page.waitForResponse((r) => r.url().endsWith("/api/v2/encounters") && r.request().method() === "POST");
  await page.getByTestId("start-consult").click();
  const eid = ((await (await opened).json()) as { id: string }).id;
  await expect(page.getByTestId("consult-header")).toBeVisible({ timeout: 30_000 });
  return eid;
}

let errors: string[] = [];
let failed: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => {
    if (r.url().includes("/api/v2/") && r.status() >= 500) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
  await expect(page.locator("main")).not.toContainText(GENERIC);
});

test("uatfix clinical 1: the five steps with double presses keep one record each, show progress and results, and the draft survives a reload", async ({ page }) => {
  test.setTimeout(240_000);
  const eid = await openVisit(page);

  // Step 1: permission and recording consent (double press: one consent)
  await page.getByTestId("scribe-consent-check").click();
  await page.getByTestId("scribe-consent-save").dblclick();
  await expect(page.getByTestId("consult-ok")).toHaveText("The patient's yes is saved.", { timeout: 30_000 });
  await expect(page.getByTestId("scribe-panel")).toBeVisible();
  await noSideways(page, "step 2");

  // Step 2: AI scribe. In review mode (as on the review site) there is no simulation and no real scribe
  // provider, so the API answers 503 ai_unavailable: the visit says so in plain words, nothing is written out,
  // "Stop and draft" stays off, and the doctor goes on to write the note (the live scribe is pending owner).
  const tr = page.waitForResponse((r) => r.url().endsWith("/transcript") && r.request().method() === "POST");
  await page.getByTestId("scribe-transcribe").dblclick();
  expect((await tr).status()).toBe(503);
  await expect(page.getByTestId("consult-error")).toHaveText(/^The AI Medical Scribe is not available on this MedBridge site yet/, { timeout: 30_000 });
  await expect(page.getByTestId("scribe-draft")).toBeDisabled();
  failed = failed.filter((f) => !/^503 \/api\/v2\/encounters\/[^/]+\/transcript$/.test(f)); // the designed answer, checked above
  await page.getByTestId("scribe-off-write").click();
  await page.getByTestId("note-manual").dblclick();
  await expect(page.getByTestId("soap-assessment")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consult-ok")).toHaveText("The note is open. Write it below.");
  expect(counts(eid).notes).toBe(1);
  await noSideways(page, "step 3");

  // Step 3: Save draft shows "Saving the draft" at once, then the saved line; a second press sends nothing
  await page.getByTestId("soap-assessment").fill("Viral fever, improving (synthetic UAT)");
  await slow(page, "**/api/v2/notes/*", "PUT");
  const puts: Request[] = [];
  page.on("request", (r) => r.method() === "PUT" && /\/api\/v2\/notes\//.test(r.url()) && puts.push(r));
  await page.getByTestId("note-save").dblclick();
  await expect(page.getByTestId("note-save")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("note-save")).toContainText("Saving the draft");
  await expect(page.getByTestId("consult-ok")).toContainText(/^Draft saved at \d{1,2}:\d\d( ?[ap]m)?\.$/i, { timeout: 30_000 });
  expect(puts).toHaveLength(1);
  await page.unroute("**/api/v2/notes/*");
  expect(soapOf(eid)).toBe("draft");

  // The draft is there after leaving and reopening the visit (full page reload)
  await page.reload();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
  await openTab(page, "patients");
  await page.getByTestId("pt-row").filter({ hasText: "Ravi" }).click({ timeout: 30_000 });
  await page.getByTestId("chart-continue").first().click({ timeout: 30_000 });
  await page.getByTestId("consult-steps-3").click();
  await expect(page.getByTestId("soap-assessment")).toHaveValue("Viral fever, improving (synthetic UAT)", { timeout: 30_000 });

  // Add to care plan: double press while in flight makes one follow-up; a later identical press says so
  await slow(page, "**/api/v2/encounters/*/care-plan", "POST");
  await page.getByTestId("fu-add").dblclick();
  await expect(page.getByTestId("fu-add")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("consult-ok")).toHaveText("Added to the care plan.", { timeout: 30_000 });
  await page.unroute("**/api/v2/encounters/*/care-plan");
  await expect(page.getByTestId("fu-item")).toHaveCount(1);
  await page.getByTestId("fu-add").click();
  await expect(page.getByTestId("consult-ok")).toHaveText("This follow-up is already on the care plan.", { timeout: 30_000 });
  await expect(page.getByTestId("fu-item")).toHaveCount(1);
  expect(counts(eid).follow_ups).toBe(1);
  // a second, different follow-up, then removed before signing
  await page.getByTestId("fu-title").fill("Blood test review");
  await page.getByTestId("fu-add").click();
  await expect(page.getByTestId("fu-item")).toHaveCount(2, { timeout: 30_000 });
  await page.getByTestId("fu-item").filter({ hasText: "Blood test review" }).getByTestId("fu-remove").click();
  await expect(page.getByTestId("consult-ok")).toHaveText("Removed from the care plan.", { timeout: 30_000 });
  await expect(page.getByTestId("fu-item")).toHaveCount(1);
  await expect(page.getByTestId("fu-remove-note")).toContainText("until you sign the note");
  expect(counts(eid).follow_ups).toBe(1);

  // Sign note with an old code: "Signing the note" at once, then "Confirm it is you" before any signature is
  // tried (no POST .../approve before the dialog), then signed once
  reviewSessions(KIRAN, "stale");
  const approves: string[] = [];
  page.on("request", (r) => r.method() === "POST" && /\/notes\/[^/]+\/approve$/.test(r.url()) && approves.push(r.url()));
  await page.getByTestId("note-approve").dblclick();
  await expect(page.getByTestId("stepup-dialog")).toBeVisible({ timeout: 30_000 });
  expect(approves).toHaveLength(0);
  await page.getByTestId("stepup-code").fill(await claimCode(accounts()[KIRAN]));
  await page.getByTestId("stepup-submit").click();
  await expect(page.getByTestId("note-signed")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consult-ok")).toHaveText("Note signed.");
  expect(approves).toHaveLength(1);
  await expect(page.getByTestId("fu-remove")).toHaveCount(0); // locked once signed

  // Amend: opens a new draft version once (double press), signed again
  await page.getByTestId("note-amend").dblclick();
  await expect(page.getByTestId("note-amend-draft")).toBeVisible({ timeout: 30_000 });
  expect(counts(eid).notes).toBe(2);
  await page.getByTestId("soap-plan").fill("Fluids and rest. Review in 1 week. (synthetic)");
  // CI #236 (Firefox): the signed note showed one record reload before its result line, and the line then
  // arrived and was revealed under the next press (Next was lost, the visit stayed on step 3). With the record
  // reload slowed, the page must never show the signed note without "Note signed.", and Next must not move
  // once the signed note is on screen.
  await page.evaluate(() => {
    const w = window as unknown as { __mbEarly: number };
    w.__mbEarly = 0;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="note-signed"]') && !document.querySelector('[data-testid="consult-ok"]')) w.__mbEarly += 1;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await slow(page, "**/api/v2/doctor/patients/*/record", "GET");
  await page.getByTestId("note-approve").click();
  await expect(page.getByTestId("note-signed")).toBeVisible({ timeout: 30_000 });
  const nextAt = await page.getByTestId("consult-next").boundingBox();
  await expect(page.getByTestId("consult-ok")).toHaveText("Note signed.");
  await page.unroute("**/api/v2/doctor/patients/*/record");
  expect(await page.evaluate(() => (window as unknown as { __mbEarly: number }).__mbEarly)).toBe(0);
  expect(await page.getByTestId("consult-next").boundingBox()).toEqual(nextAt);

  // Step 4: prescription: new (double), diagnosis, item (double), checks, sign (double), PDF, doctor-side check
  await page.getByTestId("consult-next").click();
  await slow(page, "**/api/v2/prescriptions", "POST");
  await page.getByTestId("rx-new").dblclick();
  await expect(page.getByTestId("rx-diagnosis")).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/api/v2/prescriptions");
  await page.getByTestId("rx-diagnosis").fill("Viral fever (synthetic)");
  await page.getByTestId("rx-diagnosis-save").click();
  await expect(page.getByTestId("consult-ok")).toHaveText("Prescription saved.", { timeout: 30_000 });
  const med = page.getByTestId("rx-med");
  const value = await med.locator("option").filter({ hasText: /^paracetamol/ }).first().getAttribute("value");
  await med.selectOption(value!);
  await slow(page, "**/api/v2/prescriptions/*/items", "POST");
  await page.getByTestId("rx-add").dblclick();
  await expect(page.getByTestId("rx-item")).toHaveCount(1, { timeout: 30_000 });
  await page.unroute("**/api/v2/prescriptions/*/items");
  await page.getByTestId("rx-run-checks").click();
  await expect(page.getByTestId("rx-check").or(page.getByTestId("rx-checks-clear")).first()).toBeVisible({ timeout: 30_000 });
  if ((await page.getByTestId("rx-check").count()) > 0) await page.getByTestId("rx-ack").check();
  await page.getByTestId("rx-approve").dblclick();
  await expect(page.getByTestId("rx-signed")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consult-ok")).toHaveText("Prescription signed.");
  const qr = await page.getByTestId("rx-qr-text").innerText();
  const dl = page.waitForEvent("download");
  await page.getByTestId("rx-issue").click();
  expect((await dl).suggestedFilename()).toMatch(/^MedBridge-demo-prescription-/);
  await expect(page.getByTestId("rx-issued")).toBeVisible({ timeout: 30_000 });
  await noSideways(page, "step 4");

  // Step 5: Finish visit (double press: one close, no error)
  await page.getByTestId("consult-next").click();
  await page.getByTestId("close-consult").dblclick();
  await expect(page.getByTestId("consult-finished")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consult-error")).toHaveCount(0);
  expect(counts(eid)).toEqual({ notes: 2, follow_ups: 1, prescriptions: 1, items: 1, closed: 1 });

  // Doctor-side check of the printed code (the public check stays off in this run)
  await page.getByTestId("consult-done").click();
  await openTab(page, "prescriptions");
  await page.getByTestId("verify-input").fill(qr);
  await page.getByTestId("verify-submit").click();
  await expect(page.getByTestId("verify-result")).toContainText("Matches a signed demo prescription", { timeout: 30_000 });
});

test("uatfix clinical 2: the visit has no sideways scrolling or cut headers at desktop, tablet and phone widths", async ({ page }) => {
  test.setTimeout(150_000);
  await openVisit(page);
  for (const [w, h] of [
    [1280, 900],
    [820, 1180],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const n of [1, 2, 3, 4, 5]) {
      await page.getByTestId(`consult-steps-${n}`).click();
      await expect(page.getByTestId("consult-step-label")).toContainText(`Step ${n} of 5`);
      await noSideways(page, `${w}px step ${n}`);
      const box = await page.getByTestId("consult-header").boundingBox();
      expect(box, `${w}px step ${n}: header drawn`).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(w + 0.5);
    }
  }
});
