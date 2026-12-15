// M9 (booking "Failed to fetch" RCA): booking, cancelling and rebooking on the review build against the
// real API in review mode, with the web site and the API on DIFFERENT origins (web 127.0.0.1:4180, API
// 127.0.0.1:8766), exactly like medbridge-review-web -> medbridge-review-api on Render. The browser
// therefore sends a CORS preflight before every POST that carries Idempotency-Key, X-MB-Tenant or
// Authorization; c6c460a's API refused the Idempotency-Key preflight, so Chrome showed "Failed to fetch".
// The M5 booking specs run on the demo environment (in-browser database, no HTTP at all), and the other
// review specs only sign in, which is why CI never sent that preflight before.
// Run on its own freshly reset database, one invocation per browser (package.json test:e2e:review, 4th and
// 5th invocations): Asha signs in four times per browser, and the API allows five sign-ins per account per
// five minutes, so Chromium and Firefox each get their own budget.
import { expect, type Page, type Request, test } from "@playwright/test";
import { openTab } from "../e2e-saas/nav";
import { accounts, claimCode } from "./creds";
import { REVIEW_API_PORT, REVIEW_WEB_PORT } from "../playwright.review.config";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`;

async function signIn(page: Page, ws: "patient" | "admin" | "doctor", email: string) {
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

/** Every booking POST the page sends (the browser's own requests), with its Idempotency-Key. */
function bookingPosts(page: Page) {
  const sent: string[] = [];
  page.on("request", async (r) => {
    if (r.method() === "POST" && r.url().startsWith(API) && /\/api\/v2\/patient\/[^/]+\/appointments$/.test(r.url())) sent.push((await r.headerValue("idempotency-key")) ?? "");
  });
  return sent;
}

async function openKiranTimes(page: Page) {
  await page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" }).first().getByTestId("pa-doctor-times").click();
  await expect(page.getByTestId("pa-slot").first()).toBeVisible();
}

test("cross-origin: no duplicate bookings (lost reply retried with the same key, double click) and Dr Kiran sees the visit in his schedule", async ({ browser }) => {
  const errors: string[] = [];
  // Dr Kiran, signed in once; his Appointments tab is opened again (fresh data) at each check
  const dctx = await browser.newContext();
  const doc = await dctx.newPage();
  doc.on("pageerror", (e) => errors.push(String(e)));
  const wd = watch(doc);
  await signIn(doc, "doctor", "kiran.doctor@example.test");
  await expect(doc.getByTestId("ws-doctor")).toBeVisible({ timeout: 30_000 });
  const ashaInKiransSchedule = async () => {
    await openTab(doc, "today");
    await openTab(doc, "appointments");
    await expect(doc.getByTestId("dr-appointments").or(doc.getByTestId("dr-appts-empty"))).toBeVisible({ timeout: 30_000 });
    return doc.getByTestId("appt-row").filter({ hasText: "Asha" }).count();
  };
  expect(await ashaInKiransSchedule()).toBe(0); // the first test cancelled its own visit

  const pctx = await browser.newContext();
  const page = await pctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const w = watch(page);
  const sent = bookingPosts(page);
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  const active = page.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).filter({ has: page.getByTestId("pa-appt-cancel") });
  await expect(active).toHaveCount(0);

  // 1. The booking reaches the server but the reply is lost on the way back (the connection drops). The
  //    person sees plain words, presses Book again, and the form re-sends the SAME Idempotency-Key: the
  //    server returns the booking it already made instead of making a second one.
  await openKiranTimes(page);
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-consent").check();
  let firstId = "";
  const bookUrl = /\/api\/v2\/patient\/[^/]+\/appointments$/;
  await page.route(bookUrl, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const res = await route.fetch(); // really sent to the API: the booking is made
    if (res.status() === 201) firstId = ((await res.json()) as { id: string }).id;
    await route.abort("connectionreset"); // ... but the browser never gets the answer
  });
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText("We couldn't reach MedBridge");
  await page.unroute(bookUrl);
  expect(firstId).not.toBe("");
  const replay = page.waitForResponse((r) => bookUrl.test(r.url()) && r.request().method() === "POST");
  await page.getByTestId("pa-book-submit").click();
  const again = await replay;
  expect(again.status()).toBeLessThan(300);
  expect(((await again.json()) as { id: string }).id).toBe(firstId); // the same booking, not a new one
  await expect(active).toHaveCount(1);
  expect(sent.length).toBe(2);
  expect(sent[0]).not.toBe("");
  expect(sent[1]).toBe(sent[0]);

  // 2. Double click on Book: exactly one more visit
  await openKiranTimes(page);
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-consent").check();
  const before = sent.length;
  await page.getByTestId("pa-book-submit").dblclick();
  await expect(active).toHaveCount(2);
  const fromDouble = sent.slice(before);
  expect(fromDouble.length).toBeGreaterThanOrEqual(1);
  expect(new Set(fromDouble).size).toBe(1); // a second press, if it got through at all, carried the same key
  // a fresh read from the server: leave Visits and open it again (a reload would sign out by design,
  // the review session lives in memory only, CommonSignIn.tsx)
  await openTab(page, "home");
  await openTab(page, "bookings");
  await expect(active).toHaveCount(2);

  // 3. Dr Kiran sees Asha's visit in his schedule (his next visit with each patient)
  expect(await ashaInKiransSchedule()).toBe(1);

  // 4. Asha cancels both: each shows "Cancelled by you", and Dr Kiran's schedule no longer has her
  const cancelledByYou = page.getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).getByTestId("pa-appt-status").filter({ hasText: "Cancelled by you" });
  const cancelledBefore = await cancelledByYou.count();
  for (const left of [1, 0]) {
    await active.first().getByTestId("pa-appt-cancel").click();
    await page.getByTestId("pa-cancel-yes").click();
    await expect(active).toHaveCount(left);
  }
  await expect(cancelledByYou).toHaveCount(cancelledBefore + 2);
  expect(await ashaInKiransSchedule()).toBe(0);
  await noRawErrors(page);
  await noRawErrors(doc);
  expect(w.failed.length).toBe(1); // only the reply this test dropped on purpose
  expect(w.failed[0]).toContain("/appointments");
  expect(wd.failed).toEqual([]);
  await pctx.close();
  await dctx.close();
  expect(errors).toEqual([]);
});

test("cross-origin: a time someone else has just booked is refused in plain words, with no second visit", async ({ browser }) => {
  const errors: string[] = [];
  // Asha opens Dr Kiran's first open time and fills in the form ...
  const actx = await browser.newContext();
  const asha = await actx.newPage();
  asha.on("pageerror", (e) => errors.push(String(e)));
  const wa = watch(asha);
  await signIn(asha, "patient", "asha.patient@example.test");
  await openTab(asha, "bookings");
  const ashaActive = asha.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).filter({ has: asha.getByTestId("pa-appt-cancel") });
  await expect(asha.getByTestId("pa-visits")).toBeVisible();
  const ashaBefore = await ashaActive.count();
  await openKiranTimes(asha);
  const time = (await asha.getByTestId("pa-slot").first().innerText()).trim();
  await asha.getByTestId("pa-slot").first().click();
  await asha.getByTestId("pa-book-consent").check();

  // ... while Meena (another patient) books that same time first
  const mctx = await browser.newContext();
  const meena = await mctx.newPage();
  meena.on("pageerror", (e) => errors.push(String(e)));
  const wm = watch(meena);
  await signIn(meena, "patient", "meena.family@example.test");
  await openTab(meena, "bookings");
  await openKiranTimes(meena);
  await expect(meena.getByTestId("pa-slot").first()).toHaveText(time);
  await meena.getByTestId("pa-slot").first().click();
  await meena.getByTestId("pa-book-consent").check();
  await meena.getByTestId("pa-book-submit").click();
  const meenaActive = meena.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).filter({ has: meena.getByTestId("pa-appt-cancel") });
  await expect(meenaActive).toHaveCount(1);

  // Asha presses Book: refused in plain words, the form stays open, and she has no new visit
  await asha.getByTestId("pa-book-submit").click();
  await expect(asha.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText(/just taken or is no longer open/i);
  await expect(asha.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText(/pick another time/i);
  await noRawErrors(asha);
  await openTab(asha, "home"); // fresh read from the server (no reload: that signs out by design)
  await openTab(asha, "bookings");
  await expect(asha.getByTestId("pa-visits")).toBeVisible();
  await expect(ashaActive).toHaveCount(ashaBefore);
  expect(wa.failed).toEqual([]);
  await actx.close();

  // Meena cancels, so the next browser project starts from the same place
  await meenaActive.first().getByTestId("pa-appt-cancel").click();
  await meena.getByTestId("pa-cancel-yes").click();
  await expect(meenaActive).toHaveCount(0);
  await noRawErrors(meena);
  expect(wm.failed).toEqual([]);
  await mctx.close();
  expect(errors).toEqual([]);
});
