// M10 final, GAPS track (m10/final/GAPS-REPORT.md): the legacy-shapes audit of the five workspaces, end to end.
// Each test loads scripts/review-e2e-db.py legacy-shapes-all into its own database copy (fixtures.ts): the
// docfix doctor-record shapes plus older patient, visit and emergency rows (Ravi's name and notes stored as
// plain text, Asha's notes sealed with another key, an older plain-text video link, a finished and a refunded
// older visit, an emergency session from before refusals existed). Then one person per workspace signs in
// against the real API in review mode and opens every main screen of the menu. No screen may show the
// generic "Something went wrong" text, no API call may answer 5xx and the page may throw nothing. The last
// test edits Asha's profile, whose notes could not be opened: the notice shows, the save is held until she
// chooses to replace them, then it saves. Synthetic data only.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { openTab } from "../e2e-saas/nav";
import { RT } from "../src/saas/patient/restoreText";

const GENERIC = "Something went wrong";

function legacyShapesAll() {
  const r = spawnSync(process.env.PYTHON ?? "python", [join(import.meta.dirname, "..", "..", "scripts", "review-e2e-db.py"), "legacy-shapes-all"], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`review-e2e-db.py legacy-shapes-all failed (${r.status}): ${r.stderr || r.error}`);
}

async function signIn(page: Page, ws: "patient" | "family" | "doctor" | "admin", email: string) {
  const a = accounts()[email];
  await page.goto(`/${ws}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
}

/** Every level-1 menu item and every tab a group names, as the ids openTab takes. CI #212: the menu
 * element is drawn before the workspace's first reads answer and gets its items with them (the review
 * API, 1.7 s runs read it empty), so the menu is read once those reads have answered and it has items. */
async function menuIds(page: Page): Promise<string[]> {
  const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
  await page.waitForLoadState("networkidle");
  await expect(items.first()).toBeAttached();
  const ids = await items
    .evaluateAll((els) =>
      els.flatMap((e) => {
        const kids = (e.getAttribute("data-nav-children") ?? "").split(/\s+/).filter(Boolean);
        const own = (e.getAttribute("data-testid") ?? "").replace(/^ws-nav-/, "");
        return kids.length ? kids : own && own !== "more" ? [own] : [];
      }),
    );
  return [...new Set(ids)];
}

let errors: string[] = [];
let failed: string[] = [];

test.beforeEach(async ({ page }) => {
  legacyShapesAll();
  errors = [];
  failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => {
    if (r.url().includes("/api/v2/") && r.status() >= 500) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
});

test.afterEach(() => {
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

/**
 * openTab, but the doctor's visit page (Consultations, a page of the Schedule group) draws its own steps in
 * place of the group's switch (WorkspaceView hideSubNav, approved d-visit-1 to 5), so once it is pressed its
 * switch button is gone and the Schedule group stays the open item (CI #212; as the phone audit's pressPage).
 * Opened from the menu with no visit picked, it shows its empty state.
 */
async function openPage(page: Page, id: string) {
  if (id !== "consultations") return openTab(page, id);
  const group = page.getByTestId("ws-nav").locator('[data-nav-children~="consultations"]');
  if (!(await group.isVisible())) await page.getByTestId("ws-nav-more").click();
  await group.click();
  const sw = page.getByTestId("ws-nav-consultations");
  await sw.click();
  await expect(sw).toHaveCount(0);
  await expect(group).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("consult-empty")).toBeVisible();
}

async function walk(page: Page, ws: "patient" | "family" | "doctor" | "admin", email: string, atLeast: number) {
  await signIn(page, ws, email);
  const ids = await menuIds(page);
  expect(ids.length, `menu of ${email}`).toBeGreaterThanOrEqual(atLeast);
  for (const id of ids) {
    await openPage(page, id);
    // let the screen's reads answer before judging it
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main"), `${email} > ${id}`).not.toContainText(GENERIC);
  }
  return ids;
}

const WORKSPACES = [
  { name: "patient (Asha)", ws: "patient", email: "asha.patient@example.test", atLeast: 4 },
  { name: "family (Meena, looks after Ravi's family)", ws: "family", email: "meena.family@example.test", atLeast: 3 },
  { name: "doctor (Dr Kiran, Ravi's doctor)", ws: "doctor", email: "kiran.doctor@example.test", atLeast: 4 },
  { name: "clinic admin", ws: "admin", email: "clinic.admin@example.test", atLeast: 3 },
  { name: "platform admin", ws: "admin", email: "platform.admin1@example.test", atLeast: 3 },
] as const;

for (const w of WORKSPACES) {
  test(`legacy audit: ${w.name} opens every main screen on older-shaped rows without the generic error`, async ({ page }) => {
    await walk(page, w.ws, w.email, w.atLeast);
  });
}

test("legacy audit: Dr Kiran opens Ravi's chart (plain-text name stored by an older build) without the generic error", async ({ page }) => {
  await signIn(page, "doctor", "kiran.doctor@example.test");
  await openTab(page, "patients");
  const rows = page.getByTestId("pt-row");
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  // Ravi's stored name could not be opened, so his row has no name; every row still opens its chart
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    await openTab(page, "patients");
    await page.getByTestId("pt-row").nth(i).click({ timeout: 30_000 });
    await expect(page.getByTestId("chart-header")).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main")).not.toContainText(GENERIC);
  }
});

test("legacy audit: Asha's profile notes could not be opened; the save waits for her choice, then saves", async ({ page }) => {
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "account");
  await page.getByTestId("prof-edit").first().click();
  const notice = page.getByTestId("prof-unreadable");
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("prof-unreadable-notes")).toHaveText(RT.prof_unreadable_notes.en);
  await expect(page.getByTestId("prof-unreadable-name")).toHaveCount(0); // her name opens
  await expect(page.getByTestId("prof-name")).not.toHaveValue("");
  // saving without the choice changes nothing and says what to do
  let puts = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && /\/api\/v2\/patient\/[^/]+\/profile$/.test(r.url())) puts++;
  });
  await page.getByTestId("prof-notes").fill("Typed again by Asha (synthetic)");
  await page.getByTestId("prof-save").click();
  await expect(page.getByTestId("prof-form")).toContainText(RT.prof_replace_needed.en);
  expect(puts).toBe(0);
  // she chooses to replace them: the save goes through and the notes read back
  await page.getByTestId("prof-replace-unreadable").check();
  await page.getByTestId("prof-save").click();
  await expect(page.getByTestId("pa-ok")).toContainText(RT.prof_saved.en, { timeout: 30_000 });
  expect(puts).toBe(1);
  await page.getByTestId("prof-edit").first().click();
  await expect(page.getByTestId("prof-notes")).toHaveValue("Typed again by Asha (synthetic)");
  await expect(page.getByTestId("prof-unreadable")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(GENERIC);
});
