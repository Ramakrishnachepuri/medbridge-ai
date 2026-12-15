// M9 (booking "Failed to fetch" RCA): booking, cancelling and rebooking on the review build against the
// real API in review mode, with the web site and the API on DIFFERENT origins (web 127.0.0.1:4180, API
// 127.0.0.1:8766), exactly like medbridge-review-web -> medbridge-review-api on Render. The browser
// therefore sends a CORS preflight before every POST that carries Idempotency-Key, X-MB-Tenant or
// Authorization; c6c460a's API refused the Idempotency-Key preflight, so Chrome showed "Failed to fetch".
// The M5 booking specs run on the demo environment (in-browser database, no HTTP at all), and the other
// review specs only sign in, which is why CI never sent that preflight before.
// Run on its own freshly reset database (package.json test:e2e:review, 4th invocation).
import { expect, type Page, type Request, test } from "@playwright/test";
import { openTab } from "../e2e-saas/nav";
import { accounts, claimCode } from "./creds";
import { REVIEW_API_PORT, REVIEW_WEB_PORT } from "../playwright.review.config";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`;

async function signIn(page: Page, ws: "patient" | "admin", email: string) {
  const a = accounts()[email];
  await page.goto(`/${ws}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
}

/** Records every API call the page makes and its outcome; a CORS refusal shows up as a failed request. */
function watch(page: Page) {
  const failed: string[] = [];
  const posts: { url: string; status: number; idem: boolean }[] = [];
  page.on("requestfailed", (r: Request) => {
    if (r.url().startsWith(API)) failed.push(`${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}`);
  });
  page.on("response", async (res) => {
    const r = res.request();
    if (r.url().startsWith(API) && r.method() === "POST") posts.push({ url: r.url(), status: res.status(), idem: Boolean(await r.headerValue("idempotency-key")) });
  });
  return { failed, posts };
}

async function noRawErrors(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/Failed to fetch|NetworkError|Load failed|TypeError/);
  expect(text).not.toContain("\u2014");
}

test("cross-origin: patient books Dr Kiran with consent, sees it, cancels; clinic cancels a Dr Farah visit; patient rebooks", async ({ browser }, info) => {
  expect(new URL(info.project.use.baseURL ?? `http://127.0.0.1:${REVIEW_WEB_PORT}/`).origin).not.toBe(API); // really cross-origin
  const errors: string[] = [];

  // 1. Patient: book Dr Kiran, consent checked first, then cancel
  const pctx = await browser.newContext();
  const page = await pctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const w = watch(page);
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "bookings");
  const kiranCancelled = page.getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).getByTestId("pa-appt-status").filter({ hasText: "Cancelled by you" });
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  const cancelledBefore = await kiranCancelled.count();
  await page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" }).first().getByTestId("pa-doctor-times").click();
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-reason").fill("Synthetic: cross-origin booking check");
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText("accept the online consultation notice");
  await page.getByTestId("pa-book-consent").check();
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Kiran" }).first()).toBeVisible();
  const kiran = page.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).filter({ has: page.getByTestId("pa-appt-cancel") });
  await expect(kiran).toHaveCount(1);
  await kiran.getByTestId("pa-appt-cancel").click();
  await page.getByTestId("pa-cancel-yes").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Visit cancelled" }).first()).toBeVisible();
  await expect(kiranCancelled).toHaveCount(cancelledBefore + 1); // each browser project adds one on the shared database

  // 2. Patient: book Dr Farah at Synthetic City Clinic (the clinic's queue is checked next)
  await page.getByTestId("pa-doctor").filter({ hasText: "Synthetic City Clinic" }).first().getByTestId("pa-doctor-times").click();
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-reason").fill("Synthetic: clinic queue check");
  await page.getByTestId("pa-book-consent").check();
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Farah" }).first()).toBeVisible();
  await noRawErrors(page);
  const booked = w.posts.filter((p) => /\/api\/v2\/patient\/[^/]+\/appointments$/.test(p.url));
  expect(booked.length).toBeGreaterThanOrEqual(2);
  expect(booked.every((p) => p.idem)).toBe(true); // the header that needed the CORS rule
  expect(w.failed).toEqual([]);
  await pctx.close();

  // 3. Clinic admin: the visit is in the clinic's queue; the clinic cancels it
  const actx = await browser.newContext();
  const admin = await actx.newPage();
  admin.on("pageerror", (e) => errors.push(String(e)));
  const wa = watch(admin);
  await signIn(admin, "admin", "clinic.admin@example.test");
  await openTab(admin, "appointments");
  const row = admin.getByTestId("queue-row").filter({ hasText: "Dr Farah" }).filter({ has: admin.getByTestId("queue-cancel") });
  if ((await row.count()) === 0) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + 2 * 3600_000));
    await admin.getByTestId("queue-day").fill(day);
  }
  await expect(row.first()).toBeVisible();
  await row.first().getByTestId("queue-cancel").click();
  await admin.getByTestId("queue-cancel-yes").click();
  await expect(admin.getByTestId("adm-ok")).toContainText("Cancelled");
  await noRawErrors(admin);
  expect(wa.failed).toEqual([]);
  await actx.close();

  // 4. Patient: the clinic-cancelled visit can be rebooked once (rebook also sends Idempotency-Key)
  const p2ctx = await browser.newContext();
  const p2 = await p2ctx.newPage();
  p2.on("pageerror", (e) => errors.push(String(e)));
  const w2 = watch(p2);
  await signIn(p2, "patient", "asha.patient@example.test");
  await openTab(p2, "bookings");
  const cancelled = p2.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" }).filter({ has: p2.getByTestId("pa-appt-rebook") });
  await expect(cancelled).toHaveCount(1);
  await cancelled.getByTestId("pa-appt-rebook").click();
  await expect(p2.getByTestId("pa-picker")).toContainText("Pick a new time with Dr Farah");
  await p2.getByTestId("pa-slot").nth(1).click();
  await p2.getByTestId("pa-book-consent").check();
  await p2.getByTestId("pa-book-submit").click();
  await expect(p2.getByTestId("pa-ok").filter({ hasText: "Rebooked: Dr Farah" }).first()).toBeVisible();
  await expect(p2.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" }).getByTestId("pa-appt-rebook")).toHaveCount(0);
  await noRawErrors(p2);
  const rebooked = w2.posts.filter((p) => p.url.endsWith("/rebook"));
  expect(rebooked.length).toBe(1);
  expect(rebooked[0].idem && rebooked[0].status < 300).toBe(true);
  expect(w2.failed).toEqual([]);
  await p2ctx.close();
  expect(errors).toEqual([]);
});
