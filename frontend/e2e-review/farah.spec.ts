// M3 review site: the sixth review account, Dr Farah (doctor only), set up through her single-use
// enrolment page (REVIEW_ENROL_FARAH, backend review_farah.py), and strict role separation against
// the solo practice owner Dr Kiran (doctor + clinic admin by design).
// Runs in its own Playwright invocation on a freshly reset database with the enrolment open
// (package.json test:e2e:review: REVIEW_E2E_RESET=1 REVIEW_E2E_FARAH=1). The first browser project to
// run enrols Dr Farah through the real page; every later one finds the page closed (404).
// Rate-limit budget: Dr Farah signs in at most 4 times (4 of 5 per 5 minutes), Dr Kiran twice, and
// the one IP 7 times (enrolment + 6 sign-ins) of 30 per 15 minutes.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { E2E_FARAH_CODE, REVIEW_API_PORT } from "../playwright.review.config";
import { type Account, accounts, claimCode, STATE_DIR } from "./creds";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`;
const FARAH = "farah.doctor@example.test";
const KIRAN = "kiran.doctor@example.test";
const FARAH_FILE = join(STATE_DIR, "farah.json");

type Plan = { who: "farah" | "kiran"; entry: "/" | "/admin.html"; expect: "doctor" | "no_admin" | "admin" | "chooser" };
const PLAN: Record<string, Plan> = {
  chromium: { who: "farah", entry: "/", expect: "doctor" },
  firefox: { who: "farah", entry: "/admin.html", expect: "no_admin" },
  webkit: { who: "farah", entry: "/", expect: "doctor" },
  iphone: { who: "farah", entry: "/admin.html", expect: "no_admin" },
  mobile: { who: "kiran", entry: "/admin.html", expect: "admin" },
  tablet: { who: "kiran", entry: "/", expect: "chooser" },
};

function plan(name: string): Plan {
  const p = PLAN[name];
  if (!p) throw new Error(`no Dr Farah plan for project ${name}`);
  return p;
}

const farah = (): Account => JSON.parse(readFileSync(FARAH_FILE, "utf8")) as Account;

async function fill(page: Page, a: Account) {
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
}

test("Dr Farah is enrolled once through her one-time page (doctor only); afterwards the page is Not found", async ({ page, request }) => {
  if (!existsSync(FARAH_FILE)) {
    await page.goto(`${API}/review/enrol-farah`);
    await expect(page).toHaveTitle("MedBridge review: set up Dr Farah");
    await expect(page.locator("main")).toContainText(FARAH);
    await expect(page.locator("main")).toContainText("doctor only");
    await expect(page.locator('input[name="email"], input[name="role"], select')).toHaveCount(0); // nothing to choose
    const password = `e2e-${randomBytes(18).toString("base64url")}`;
    await page.locator("#c").fill(E2E_FARAH_CODE);
    await page.locator("#p").fill(password);
    await page.locator("#p2").fill(password);
    await page.getByRole("button", { name: "Set up Dr Farah" }).click();
    await expect(page).toHaveTitle("Dr Farah: authenticator set-up");
    await expect(page.locator("svg.qr")).toBeVisible();
    const secret = (await page.locator("code").first().innerText()).trim();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(await page.locator("body").innerText()).not.toContain(password); // the chosen password is never shown back
    writeFileSync(FARAH_FILE, JSON.stringify({ email: FARAH, label: "Doctor only (synthetic)", password, secret }));
  }
  // single use: both paths answer 404, exactly like an unknown address
  const g = await request.get(`${API}/review/enrol-farah`);
  expect(g.status()).toBe(404);
  expect(await g.text()).toBe("Not found");
  const p = await request.post(`${API}/api/v2/review/enrol-farah`, { form: { code: E2E_FARAH_CODE, password: "x".repeat(20), password2: "x".repeat(20) } });
  expect(p.status()).toBe(404);
});

test("regular doctor (Dr Farah) vs solo practice owner (Dr Kiran): workspace and admin access", async ({ page }, info) => {
  const pl = plan(info.project.name);
  const who = pl.who === "farah" ? farah() : accounts()[KIRAN];
  await page.goto(pl.entry);
  await fill(page, who);
  if (pl.expect === "doctor") {
    // one role, so no chooser: straight to the doctor workspace, nothing about admin
    await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("role-chooser")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/doctor.html");
    await expect(page.getByTestId("ws-doctor")).toBeVisible();
    await expect(page.getByTestId("ws-chip")).toHaveText("Doctor");
    await expect(page.getByTestId("ws-nav")).not.toContainText("Members");
    await expect(page.getByTestId("ws-admin")).toHaveCount(0);
    // M7 shell: one authorised workspace (doctor, in two clinics), so no Switch workspace, and none of the
    // clinic admin or platform admin tabs; the nine doctor tabs are the whole navigation
    await expect(page.getByTestId("switch-workspace")).toHaveCount(0);
    await expect(page.getByTestId("role-solo-note")).toHaveCount(0);
    for (const id of ["members", "schedules", "billing", "analytics", "audit", "organisations", "breakglass", "flags"]) await expect(page.getByTestId(`ws-nav-${id}`)).toHaveCount(0);
    expect(await page.locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-item")))).toEqual(["today", "appointments", "patients", "consultations", "scribe", "notes", "prescriptions", "followups", "documents"]);
  } else if (pl.expect === "no_admin") {
    // admin.html for a doctor-only account: a plain "no access" notice and no admin data at all
    await expect(page.getByTestId("ws-no-access")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-no-access")).toContainText("You have no access to the Clinic and platform admin workspace");
    await expect(page.getByTestId("ws-admin")).toHaveCount(0);
    await expect(page.getByTestId("ws-admin-home")).toHaveCount(0);
    await expect(page.getByTestId("ws-nav")).toHaveCount(0);
    const text = await page.locator("body").innerText();
    for (const s of ["Members", "Appointments", "Synthetic reason", "Synthetic City Clinic"]) expect(text).not.toContain(s);
  } else if (pl.expect === "admin") {
    // the solo owner still opens the clinic admin workspace for his own practice (M7: the clinic overview
    // and admin bar replace the pre-M7 "Coming up" panel), and may switch to his doctor workspace
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("adm-bar")).toBeVisible();
    await expect(page.getByTestId("ws-chip")).toHaveText("Clinic admin");
    await expect(page.getByTestId("switch-workspace")).toHaveCount(1);
    await expect(page.getByTestId("ws-no-access")).toHaveCount(0);
  } else {
    // ... and gets a chooser with exactly his two roles
    const chooser = page.getByTestId("role-chooser");
    await expect(chooser).toBeVisible({ timeout: 30_000 });
    await expect(chooser.locator('[data-testid^="choose-"]')).toHaveCount(2);
    await page.getByTestId("choose-clinic_admin").click();
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/admin.html#clinic");
    await expect(page.getByTestId("switch-workspace")).toHaveCount(1); // two authorised workspaces
  }
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
});
