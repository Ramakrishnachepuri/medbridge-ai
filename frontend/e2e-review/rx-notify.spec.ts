// M10 batch, track RX: Dr Kiran signs a prescription for Asha against the real API in review mode; Asha sees it in
// Records at once, opens, downloads and prints the PDF, and the QR code's public check page says it is valid with
// the date, the doctor and the clinic, never a medicine or the patient. The doctor sees what Asha was told.
//   REVIEW_E2E_RX=1: email is off, the doctor's chip says "Email off".
//   REVIEW_E2E_RX_EMAIL=1 (with REVIEW_E2E_SAME_ORIGIN=1): Asha turns on prescription email in Privacy > Consents,
//   the API sends it through the local fake Resend (scripts/fake-resend.mjs), the email is neutral and its link
//   opens that prescription after sign-in; a Svix-signed "delivered" webhook moves the doctor's chip to
//   "Email delivered". Each test runs on its own fresh database copy (fixtures.ts), with Asha booked with Dr Kiran
//   (scripts/review-e2e-db.py rx-asha).
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { E2E_WEBHOOK_SECRET, FAKE_RESEND_PORT, REVIEW_API_PORT, REVIEW_WEB_ORIGIN, RX_E2E, RX_EMAIL } from "../playwright.review.config";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { openTab } from "../e2e-saas/nav";

const KIRAN = "kiran.doctor@example.test";
const ASHA = "asha.patient@example.test";
const MEDICINE = /paracetamol/i;
if (!RX_E2E) throw new Error("rx-notify.spec.ts runs with REVIEW_E2E_RX=1 or REVIEW_E2E_RX_EMAIL=1 (the API flags it needs)");

function rxAsha() {
  const r = spawnSync(process.env.PYTHON ?? "python", [join(import.meta.dirname, "..", "..", "scripts", "review-e2e-db.py"), "rx-asha"], { encoding: "utf8", env: process.env });
  if (r.status !== 0) throw new Error(`review-e2e-db.py rx-asha failed (${r.status}): ${r.stderr || r.error}`);
}

async function signIn(page: Page, email: string, path: string) {
  const a = accounts()[email];
  await page.goto(path);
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

async function doctorSigns(page: Page) {
  await openTab(page, "patients");
  await page.getByTestId("pt-row").filter({ hasText: "Asha" }).click({ timeout: 30_000 });
  await expect(page.getByTestId("chart-header")).toContainText("Asha", { timeout: 30_000 });
  await page.getByTestId("start-consult").click();
  await expect(page.getByTestId("consult-header")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("consult-steps-4").click();
  await page.getByTestId("rx-new").click();
  await page.getByTestId("rx-diagnosis").fill("Fever (synthetic)");
  await page.getByTestId("rx-diagnosis-save").click();
  const med = page.getByTestId("rx-med");
  const value = await med.locator("option").filter({ hasText: /^paracetamol/ }).first().getAttribute("value");
  await med.selectOption(value!);
  await page.getByTestId("rx-add").click();
  await expect(page.getByTestId("rx-item")).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId("rx-run-checks").click();
  await expect(page.getByTestId("rx-check").or(page.getByTestId("rx-checks-clear")).first()).toBeVisible();
  if ((await page.getByTestId("rx-check").count()) > 0) await page.getByTestId("rx-ack").check();
  await page.getByTestId("rx-approve").click();
  await stepUpIfAsked(page, page.getByTestId("rx-signed"));
  await expect(page.getByTestId("rx-notify")).toBeVisible({ timeout: 30_000 });
}

/** The doctor's chip, pressing "Check again" until the status is the one expected (the email goes after the reply). */
async function chipSays(page: Page, status: string, words: string) {
  const chip = page.getByTestId("rx-signed").getByTestId("rx-notify-email");
  await expect
    .poll(
      async () => {
        await page.getByTestId("rx-signed").getByTestId("rx-notify-refresh").click();
        await page.waitForTimeout(300);
        return chip.getAttribute("data-status");
      },
      { timeout: 30_000 },
    )
    .toBe(status);
  await expect(chip).toHaveText(words);
}

async function patientSeesItAndThePdf(ctx: BrowserContext, page: Page): Promise<string> {
  const rx = page.getByTestId("signed-rx");
  await expect(rx).toHaveCount(1, { timeout: 30_000 });
  await expect(rx).toContainText(MEDICINE);
  // Download: a PDF whose QR code and printed code carry only the opaque, server-signed check code
  const dl = page.waitForEvent("download");
  await rx.getByTestId("rx-download").click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^MedBridge-demo-prescription-[0-9a-f]{8}\.pdf$/);
  const pdf = readFileSync((await file.path())!, "latin1");
  expect(pdf.startsWith("%PDF-1.4")).toBe(true);
  expect(pdf).toContain("DEMO ONLY - NOT A VALID PRESCRIPTION");
  const code = /\(([A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16})\) Tj/.exec(pdf)?.[1];
  expect(code, "check code printed on the PDF").toBeTruthy();
  // View: the PDF opens in a new tab (a local blob, nothing uploaded)
  // (a noopener tab does not report its address in a headless browser without a PDF viewer, so the page records
  // the address it asks the browser to open)
  await page.evaluate(() => {
    const w = window as unknown as { __rxOpened: string[] };
    const open = window.open.bind(window);
    w.__rxOpened = [];
    window.open = (u?: string | URL, ...rest: [string?, string?]) => (w.__rxOpened.push(String(u)), open(u, ...rest));
  });
  const opened = ctx.waitForEvent("page");
  await rx.getByTestId("rx-view").click();
  const tab = await opened;
  expect(await page.evaluate(() => (window as unknown as { __rxOpened: string[] }).__rxOpened)).toEqual([expect.stringMatching(/^blob:/)]);
  await tab.close();
  // Print: the browser's own print of that PDF (a hidden frame holding the local PDF)
  await rx.getByTestId("rx-print").click();
  await expect(page.getByTestId("rx-print-frame")).toHaveAttribute("src", /^blob:/);
  await expect(page.getByTestId("rx-docs-error")).toHaveCount(0);
  return code!;
}

async function publicCheck(ctx: BrowserContext, code: string) {
  const v = await ctx.newPage();
  await v.goto(`/#v=${code}`);
  const res = v.getByTestId("rx-verify-result");
  await expect(res).toHaveAttribute("data-result", "valid", { timeout: 30_000 });
  await expect(v.getByTestId("rx-verify-doctor")).toContainText("Kiran");
  await expect(v.getByTestId("rx-verify-date")).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  await expect(v.getByTestId("rx-verify-clinic")).not.toBeEmpty();
  const all = await v.locator("main").innerText();
  expect(all).not.toMatch(MEDICINE);
  expect(all).not.toContain("Asha");
  await expect(v.getByTestId("review-common-signin")).toHaveCount(0); // no sign-in on the public check
  await v.getByTestId("rx-verify-lang-te").click();
  await expect(res).toContainText("సంతకం");
  // an altered code is not valid
  await v.goto(`/#v=${code.slice(0, 23)}${code[23] === "A" ? "B" : "A"}${code.slice(24)}`);
  await v.reload();
  await expect(v.getByTestId("rx-verify-result")).toHaveAttribute("data-result", "invalid", { timeout: 30_000 });
  await v.close();
}

/** The doctor's PDF comes from the same generator: the same check code printed and in the QR (no old payload). */
async function doctorPdfMatches(dr: Page, code: string) {
  const signed = dr.getByTestId("rx-signed");
  await expect(signed.getByTestId("rx-check-code")).toHaveText(code, { timeout: 30_000 });
  const dl = dr.waitForEvent("download");
  await signed.getByTestId("rx-issue").click();
  const pdf = readFileSync((await (await dl).path())!, "latin1");
  expect(pdf).toContain(`(${code}) Tj`);
  expect(pdf).not.toContain("SHA-256 of the signed content"); // not the old demo PDF
  await expect(dr.getByTestId("rx-issued")).toBeVisible({ timeout: 30_000 });
}

let errors: string[] = [];
let failed: string[] = [];
const watch = (p: Page) => {
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("response", (r) => {
    if (r.url().includes("/api/v2/") && r.status() >= 500) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
};

test.beforeEach(() => {
  rxAsha();
  errors = [];
  failed = [];
});

test.afterEach(() => {
  expect(failed).toEqual([]);
  expect(errors).toEqual([]);
});

test(RX_EMAIL ? "rx 2: email on with the fake provider: neutral email, secure link, delivered" : "rx 1: doctor signs, patient sees the record, the PDF and the public check, the doctor sees Email off", async ({ page, browser }) => {
  // Asha on this project's browser and screen size; Dr Kiran beside her in a desktop window of the same browser
  const pat = page;
  watch(pat);
  const ctx = pat.context();
  const drCtx = await browser.newContext({ baseURL: `${REVIEW_WEB_ORIGIN}/`, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  const dr = await drCtx.newPage();
  watch(dr);
  await signIn(dr, KIRAN, "/doctor.html");
  await signIn(pat, ASHA, "/patient.html");

  if (RX_EMAIL) {
    await openTab(pat, "privacy");
    await pat.getByTestId("pa-privacy-row-consents").click();
    const set = pat.getByTestId("rx-email-setting");
    await expect(set).toBeVisible({ timeout: 30_000 });
    await expect(pat.getByTestId("rx-email-state")).toHaveText("Emails are off");
    await pat.getByTestId("rx-email-on").click();
    await expect(set).toHaveAttribute("data-on", "1", { timeout: 30_000 });
    await expect(pat.getByTestId("rx-email-state")).toHaveText("Emails are on");
  }

  await doctorSigns(dr);
  if (!RX_EMAIL) await chipSays(dr, "email_off", "Email off");
  else await chipSays(dr, "sent", "Email sent");
  await expect(dr.getByTestId("rx-signed").getByTestId("rx-notify-inapp")).toHaveText("Told in MedBridge");

  let rxLink = "";
  if (RX_EMAIL) {
    const mails = (await (await fetch(`http://127.0.0.1:${FAKE_RESEND_PORT}/messages`)).json()) as { id: string; to: string[]; subject: string; text: string; headers: Record<string, string> }[];
    const mail = mails.filter((m) => m.to.includes(ASHA)).at(-1)!;
    expect(mail.subject).toBe("Your MedBridge update");
    expect(mail.text).not.toMatch(MEDICINE);
    expect(mail.text.toLowerCase()).not.toContain("prescription");
    expect(mail.text).not.toContain("Kiran");
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    rxLink = /(https:\/\/\S+\/patient\.html#rx=[A-Za-z0-9_-]{43})/.exec(mail.text)?.[1] ?? "";
    expect(rxLink.startsWith(`${REVIEW_WEB_ORIGIN}/patient.html#rx=`)).toBe(true);
    // Resend says delivered (Svix-signed webhook, the throwaway e2e secret)
    const body = JSON.stringify({ type: "email.delivered", created_at: new Date().toISOString(), data: { email_id: mail.id, to: [ASHA] } });
    const id = `msg_e2e_${Date.now()}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", Buffer.from(E2E_WEBHOOK_SECRET.slice("whsec_".length), "base64")).update(`${id}.${ts}.${body}`).digest("base64");
    const hook = await fetch(`http://127.0.0.1:${REVIEW_API_PORT}/api/v2/webhooks/resend`, { method: "POST", headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, body });
    expect(hook.status).toBe(200);
    const bad = await fetch(`http://127.0.0.1:${REVIEW_API_PORT}/api/v2/webhooks/resend`, { method: "POST", headers: { "content-type": "application/json", "svix-id": id + "x", "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, body });
    expect(bad.status).toBe(401);
    await chipSays(dr, "delivered", "Email delivered");
  }

  // Asha: the signed prescription is in Records at once (no extra step), with its PDF
  if (RX_EMAIL) {
    // the email link, opened as an email client does (a fresh page load, not a hash change inside the open app):
    // the same signed-in browser opens that prescription
    await pat.goto("about:blank");
    await pat.goto(rxLink);
    await expect(pat.getByTestId("rx-opened")).toBeVisible({ timeout: 45_000 });
    expect(new URL(pat.url()).hash).toBe(""); // the token leaves the address bar at once
  } else {
    await openTab(pat, "records");
    await pat.getByTestId("rec-tab-care").click();
  }
  const code = await patientSeesItAndThePdf(ctx, pat);
  await publicCheck(ctx, code);
  await doctorPdfMatches(dr, code);
  await drCtx.close();
});

async function checkSays(ctx: BrowserContext, code: string, result: "valid" | "withdrawn" | "replaced") {
  const v = await ctx.newPage();
  await v.goto(`/#v=${code}`);
  await expect(v.getByTestId("rx-verify-result")).toHaveAttribute("data-result", result, { timeout: 30_000 });
  await v.close();
}

async function patientRecords(pat: Page) {
  await pat.reload();
  await expect(pat.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
  await openTab(pat, "records");
  await pat.getByTestId("rec-tab-care").click();
}

// M10 final (0043): the doctor replaces the signed prescription with a newer version, then withdraws that one.
// Each needs a fresh code; Asha sees "Replaced by a newer version" and "Withdrawn by the doctor" with the reason;
// the QR check of each says replaced and withdrawn. Defined only in the email-off pass (the email pass runs rx 2 alone).
if (!RX_EMAIL) test("rx 3: replace with a newer version, then withdraw it with a reason", async ({ page, browser }) => {
  const pat = page;
  watch(pat);
  const ctx = pat.context();
  const drCtx = await browser.newContext({ baseURL: `${REVIEW_WEB_ORIGIN}/`, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  const dr = await drCtx.newPage();
  watch(dr);
  await signIn(dr, KIRAN, "/doctor.html");
  await signIn(pat, ASHA, "/patient.html");
  await doctorSigns(dr);
  const signed = dr.getByTestId("rx-signed");
  const oldCode = (await signed.getByTestId("rx-check-code").textContent({ timeout: 30_000 }))!.trim();
  expect(oldCode).toMatch(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}$/);

  // replace: a newer draft with the same medicine; the signed one stays valid until the new one is signed
  await signed.getByTestId("rx-replace").click();
  await stepUpIfAsked(dr, dr.getByTestId("rx-replace-draft"));
  await expect(dr.getByTestId("rx-item")).toHaveCount(1);
  await expect(dr.getByTestId("rx-item")).toContainText(MEDICINE);
  await checkSays(ctx, oldCode, "valid");
  await dr.getByTestId("rx-item-review").click();
  await expect(dr.getByTestId("rx-item-review")).toHaveCount(0, { timeout: 30_000 });
  await dr.getByTestId("rx-run-checks").click();
  await expect(dr.getByTestId("rx-check").or(dr.getByTestId("rx-checks-clear")).first()).toBeVisible();
  if ((await dr.getByTestId("rx-check").count()) > 0) await dr.getByTestId("rx-ack").check();
  await dr.getByTestId("rx-approve").click();
  await stepUpIfAsked(dr, dr.getByTestId("rx-signed"));
  const newCode = (await dr.getByTestId("rx-signed").getByTestId("rx-check-code").textContent({ timeout: 30_000 }))!.trim();
  expect(newCode).not.toBe(oldCode);
  await checkSays(ctx, oldCode, "replaced");
  await checkSays(ctx, newCode, "valid");
  await patientRecords(pat);
  await expect(pat.getByTestId("signed-rx")).toHaveCount(2, { timeout: 30_000 });
  await expect(pat.getByTestId("rx-state")).toHaveCount(1);
  await expect(pat.getByTestId("rx-state")).toHaveText("Replaced by a newer version");

  // withdraw the newer one: a reason from the list is needed first
  await dr.getByTestId("rx-withdraw").click();
  const form = dr.getByTestId("rx-withdraw-form");
  await expect(form).toBeVisible();
  for (const r of await form.locator("label").all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await dr.getByTestId("rx-withdraw-confirm").click();
  await expect(dr.getByTestId("rx-reason-err")).toHaveText("Please choose a reason.");
  await dr.getByTestId("rx-reason-wrong_medicine_or_dose").check();
  await dr.getByTestId("rx-withdraw-confirm").click();
  await stepUpIfAsked(dr, dr.getByTestId("rx-ended"));
  await expect(dr.getByTestId("rx-ended")).toContainText("Withdrawn by the doctor");
  await expect(dr.getByTestId("rx-withdraw-reason")).toHaveText("Reason: Wrong medicine or dose");
  await checkSays(ctx, newCode, "withdrawn");
  await patientRecords(pat);
  await expect(pat.getByTestId("rx-state")).toHaveCount(2, { timeout: 30_000 });
  await expect(pat.getByTestId("rx-state").filter({ hasText: "Withdrawn by the doctor" })).toContainText("Reason: Wrong medicine or dose");
  await drCtx.close();
});
