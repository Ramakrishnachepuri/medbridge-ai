// M9 (booking "Failed to fetch" RCA): booking, cancelling and rebooking on the review build against the
// real API in review mode, with the web site and the API on DIFFERENT origins (web 127.0.0.1:4180, API
// 127.0.0.1:8766), exactly like medbridge-review-web -> medbridge-review-api on Render. The browser
// therefore sends a CORS preflight before every POST that carries Idempotency-Key, X-MB-Tenant or
// Authorization; c6c460a's API refused the Idempotency-Key preflight, so Chrome showed "Failed to fetch".
// The M5 booking specs run on the demo environment (in-browser database, no HTTP at all), and the other
// review specs only sign in, which is why CI never sent that preflight before.
// M9 test isolation: every test starts on its own fresh copy of the database (fixtures.ts restores the
// snapshot global-setup.ts took after enrolment), so a booking, a cancelled visit or a used-up sign-in
// budget from one test (or one that failed half-way) never reaches the next. The last two tests prove it.
// The sign-in limit is unchanged (5 per 5 minutes per account).
import type { Page, Request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openTab } from "../e2e-saas/nav";
import { expectInView } from "../e2e-saas/inView";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accounts, claimCode, STATE_DIR, wrongCode } from "./creds";
import { REVIEW_API_PORT, REVIEW_WEB_PORT, SEED_NOW } from "../playwright.review.config";
import { seededVisitDay } from "../e2e-saas/clock";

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

const BOOK_URL = /\/api\/v2\/patient\/[^/]+\/appointments$/;

/** Runs the action (a press on Book) and returns the id of the booking the server made for it (201). */
async function bookedId(page: Page, action: () => Promise<unknown>): Promise<string> {
  const res = page.waitForResponse((r) => BOOK_URL.test(r.url()) && r.request().method() === "POST" && r.status() === 201);
  await action();
  return ((await (await res).json()) as { id: string }).id;
}

/** One visit in the patient's list (the Upcoming or Past side that is open), by its own id. */
function apptRow(page: Page, id: string) {
  return page.getByTestId("pa-visits").locator(`[data-testid="pa-appt"][data-appt-id="${id}"]`);
}

/** Waits until the open side of the Visits list has loaded: the "My visits" section is visible while it
 * still loads, and CI 49478627722 read Meena's list in that moment (GET /appointments answered 40 ms after
 * the read) and saw no visit at all. A loaded list shows either its rows or its empty line. */
async function visitsLoaded(page: Page) {
  const visits = page.getByTestId("pa-visits");
  await expect(visits.getByTestId("pa-appt").first().or(visits.getByTestId("pa-visits-empty"))).toBeVisible();
}

/** Ids of the patient's live Dr Kiran visits as the list shows them. M10 Phase 2b (p-visits): the list
 * opens on Upcoming, which holds exactly the live visits (booked or confirmed, not over); cancelled and
 * finished ones are under Past. Every row's status is read too, so a cancelled row shown there would fail. */
async function liveKiranIds(page: Page): Promise<string[]> {
  await expect(page.getByTestId("pa-visits-upcoming")).toHaveAttribute("aria-pressed", "true");
  await visitsLoaded(page);
  const rows = page.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" });
  const statuses = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-status") ?? ""));
  for (const st of statuses) expect(st).not.toMatch(/^(cancelled|completed$|no_show$)|^$/);
  return rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-appt-id") ?? ""));
}

/** Visits > See all doctors (p-book-1-doctor): the tab is pressed, so the list opens fresh from the server. */
async function openDoctors(page: Page) {
  await openTab(page, "bookings");
  await page.getByTestId("pa-see-all-doctors").click();
  await expect(page.getByTestId("pa-directory")).toBeVisible();
}

/** p-visit-detail > Cancel visit > Cancel visit (p-visit-cancel), from the Upcoming list. */
async function cancelVisit(page: Page, id: string) {
  await apptRow(page, id).getByTestId("pa-appt-open").click();
  await expect(page.getByTestId("pa-appt-cancel")).toHaveCount(1);
  await page.getByTestId("pa-appt-cancel").click();
  await page.getByTestId("pa-cancel-yes").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Visit cancelled" }).first()).toBeVisible();
  await expectInView(page.getByTestId("pa-ok").filter({ hasText: "Visit cancelled" })); // M10 FUNC-14
  await expect(apptRow(page, id)).toHaveCount(0); // no longer under Upcoming
}

/** Under Past, the visit shows "Cancelled by you", and its own screen offers no Cancel any more. */
async function expectCancelledByYou(page: Page, id: string) {
  await page.getByTestId("pa-visits-past").click();
  await visitsLoaded(page);
  await expect(apptRow(page, id).getByTestId("pa-appt-status")).toHaveText("Cancelled by you");
  await apptRow(page, id).getByTestId("pa-appt-open").click();
  await expect(page.getByTestId("pa-visit")).toBeVisible();
  await expect(page.getByTestId("pa-appt-cancel")).toHaveCount(0);
  await openTab(page, "bookings"); // back to the list, on Upcoming
}

async function noRawErrors(page: Page) {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/Failed to fetch|NetworkError|Load failed|TypeError/);
  expect(text).not.toContain("\u2014");
}

test("cross-origin: patient books Dr Kiran with consent, sees it, cancels; clinic cancels a Dr Farah visit; patient rebooks", async ({ browser }, info) => {
  expect(new URL(info.project.use.baseURL ?? `http://127.0.0.1:${REVIEW_WEB_PORT}/`).origin).not.toBe(API); // really cross-origin
  const errors: string[] = [];

  // 1. Patient: book Dr Kiran, consent checked first, then cancel. M10 Phase 2b (p-visits, p-book-1 to
  // p-book-5): Visits lists Upcoming (live) and Past (cancelled, finished); See all doctors opens the
  // directory, Book opens the doctor's times (one place: straight to the times), a time opens the
  // confirmation at once (O11), Book visit shows the booked screen; a visit is cancelled from its own screen.
  const pctx = await browser.newContext();
  const page = await pctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const w = watch(page);
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  const kiranCancelled = page.getByTestId("pa-visits").getByTestId("pa-appt").filter({ hasText: "Dr Kiran" }).getByTestId("pa-appt-status").filter({ hasText: "Cancelled by you" });
  await page.getByTestId("pa-visits-past").click();
  await visitsLoaded(page);
  const cancelledBefore = await kiranCancelled.count();
  await openKiranTimes(page);
  await expectInView(page.getByTestId("pa-slot").first()); // M10 FUNC-01: the times on their own screen, in view
  await page.getByTestId("pa-slot").first().click();
  await expectInView(page.getByTestId("pa-book-summary")); // O11: a time opens the confirmation
  // owner acceptance (2026-12-16): optional record sharing starts unticked
  await expect(page.getByTestId("pa-book-share-reports")).not.toBeChecked();
  await expect(page.getByTestId("pa-book-share-medicines")).not.toBeChecked();
  await page.getByTestId("pa-book-reason").fill("Synthetic: cross-origin booking check");
  await expect(page.getByTestId("pa-book-submit")).toBeEnabled(); // filled and pressable; checked on press
  await page.getByTestId("pa-book-submit").click();
  // the online consultation notice must be accepted: the message shows at its box, nothing is sent
  await expect(page.getByTestId("pa-book-consent-error")).toHaveText("Tick this box to book the visit.");
  await expectInView(page.getByTestId("pa-book-consent-error"));
  await expect(page.getByTestId("pa-book-form")).toContainText("I agree to the consultation notice");
  expect(w.posts.filter((p) => BOOK_URL.test(p.url))).toEqual([]);
  await page.getByTestId("pa-book-consent").check();
  const kiranId = await bookedId(page, () => page.getByTestId("pa-book-submit").click());
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Kiran" }).first()).toBeVisible();
  await expectInView(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Kiran" })); // M10 FUNC-02
  await page.getByTestId("pa-booked-done").click();
  // this test's own booking, by its id: one row under Upcoming (live), with its Cancel on its own screen
  await visitsLoaded(page);
  await expect(apptRow(page, kiranId)).toHaveCount(1);
  expect(await liveKiranIds(page)).toContain(kiranId);
  await cancelVisit(page, kiranId);
  await expectCancelledByYou(page, kiranId);
  await page.getByTestId("pa-visits-past").click();
  await visitsLoaded(page);
  await expect(kiranCancelled).toHaveCount(cancelledBefore + 1);

  // 2. Patient: book Dr Farah at Synthetic City Clinic (the clinic's queue is checked next). M10 FUNC-03 /
  // DEF-02: Dr Farah has one card with her places; the City Clinic is chosen on the next screen.
  await openDoctors(page);
  const farah = page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah" });
  await expect(farah).toHaveCount(1);
  await expect(farah).toContainText("2 locations");
  await farah.getByTestId("pa-doctor-times").click();
  const city = page.getByTestId("pa-doctor-place").filter({ hasText: "Synthetic City Clinic" });
  await expectInView(city);
  await city.getByTestId("pa-place-open").click();
  await expect(page.getByTestId("pa-picker")).toContainText("Dr Farah");
  await expectInView(page.getByTestId("pa-slot").first());
  await page.getByTestId("pa-slot").first().click();
  await expect(page.getByTestId("pa-book-summary")).toContainText("Synthetic City Clinic");
  await page.getByTestId("pa-book-reason").fill("Synthetic: clinic queue check");
  await page.getByTestId("pa-book-consent").check();
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Farah" }).first()).toBeVisible();
  await expectInView(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Farah" }));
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
  // M9-TZ: the seeded Dr Farah visit is on the India day of the seed's own moment (MB_SEED_NOW, the one
  // clock the API's seed used), never this test's "now + 2 hours" (CI run 49589711882).
  // M9 WP-O (CI 49594370019, 16:56 UTC): count() could read the queue before it had loaded, a stale list
  // was then acted on while the filled day's list arrived, so the queue is read once it has loaded and,
  // when another day is shown, the spec waits for the visit day's queue response after filling it in.
  await expect(admin.getByTestId("queue-row").first().or(admin.getByTestId("queue-empty"))).toBeVisible();
  const visitDay = seededVisitDay(Date.parse(SEED_NOW));
  if ((await admin.getByTestId("queue-day").inputValue()) !== visitDay) {
    const dayQueue = admin.waitForResponse((r) => r.url().startsWith(API) && r.url().includes(`/admin/queue?day=${visitDay}`) && r.ok());
    await admin.getByTestId("queue-day").fill(visitDay);
    await dayQueue;
  }
  await expect(row.first()).toBeVisible();
  await row.first().getByTestId("queue-cancel").click();
  await admin.getByTestId("queue-why-doctor_unavailable").check(); // M10 final (gap 2): the clinic says why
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
  await p2.getByTestId("pa-visits-past").click(); // M10 p-visits-past: cancelled visits with Rebook
  await visitsLoaded(p2);
  const cancelled = p2.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" }).filter({ has: p2.getByTestId("pa-appt-rebook") });
  await expect(cancelled).toHaveCount(1);
  await cancelled.getByTestId("pa-appt-rebook").click();
  // Dr Farah works at two places: the place is chosen again (the City Clinic, where the visit was)
  await p2.getByTestId("pa-doctor-place").filter({ hasText: "Synthetic City Clinic" }).getByTestId("pa-place-open").click();
  await expect(p2.getByTestId("pa-picker")).toContainText("Dr Farah");
  await expectInView(p2.getByTestId("pa-slot").first()); // M10 FUNC-23: the times on screen at once
  // another time than the first one offered (p-book-3: one day at a time, so the second time may be on
  // the next day of the strip)
  if ((await p2.getByTestId("pa-slot").count()) > 1) await p2.getByTestId("pa-slot").nth(1).click();
  else {
    await p2.locator('[data-testid="pa-day"]:not([disabled])').nth(1).click();
    await p2.getByTestId("pa-slot").first().click();
  }
  await expect(p2.getByTestId("page-title")).toHaveText("Confirm the new time");
  await p2.getByTestId("pa-book-consent").check();
  await p2.getByTestId("pa-book-submit").click();
  await expect(p2.getByTestId("pa-ok").filter({ hasText: "Rebooked: Dr Farah" }).first()).toBeVisible();
  await expectInView(p2.getByTestId("pa-ok").filter({ hasText: "Rebooked: Dr Farah" }));
  await p2.getByTestId("pa-booked-done").click();
  await p2.getByTestId("pa-visits-past").click();
  await visitsLoaded(p2);
  await expect(p2.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" })).toHaveCount(1);
  await expect(p2.getByTestId("pa-appt").filter({ hasText: "Cancelled by the clinic" }).getByTestId("pa-appt-rebook")).toHaveCount(0); // once only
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
    if (r.method() === "POST" && r.url().startsWith(API) && BOOK_URL.test(r.url())) sent.push((await r.headerValue("idempotency-key")) ?? "");
  });
  return sent;
}

/** Visits > See all doctors > Dr Kiran's Book: he works at one place, so his times open straight away
 * (p-book-3), one India day at a time, the first day with open times chosen. */
async function openKiranTimes(page: Page) {
  await openDoctors(page);
  await page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" }).getByTestId("pa-doctor-times").click();
  await expect(page.getByTestId("pa-picker")).toContainText("Dr Kiran");
  await expect(page.getByTestId("pa-slot").first()).toBeVisible();
}

/** The India day the times screen shows (the pressed day of the strip). */
async function shownDay(page: Page): Promise<string> {
  return (await page.locator('[data-testid="pa-day"][aria-pressed="true"]').getAttribute("data-day")) ?? "";
}

/** No open time `time` on India day `day` (the day is gone from the strip, has none left, or lacks it). */
async function expectTimeGone(page: Page, day: string, time: string) {
  await expect(page.getByTestId("pa-days").or(page.getByTestId("pa-no-slots"))).toBeVisible();
  const d = page.locator(`[data-testid="pa-day"][data-day="${day}"]`);
  if ((await d.count()) && (await d.isEnabled())) {
    await d.click();
    await expect(d).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("pa-slot").filter({ hasText: new RegExp(`^\\s*${time.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) })).toHaveCount(0);
  }
}

/** A fresh read from the server: leave Visits and open it again (in this page, without a reload; the
 * Meena test reloads instead, which since M9 DEC-7 keeps the session). */
async function reopenVisits(page: Page) {
  await openTab(page, "home");
  await openTab(page, "bookings");
  await visitsLoaded(page);
}

test("cross-origin: no duplicate bookings (lost reply retried with the same key, double click held in flight) and Dr Kiran sees the visit in his schedule", async ({ browser }) => {
  const errors: string[] = [];
  // Dr Kiran, signed in once. His doctor shell's menu ids are "today" and "appointments" (the same
  // DoctorWorkspace as the demo; CI 49466109357's trace shows both clicks passing). The schedule lists
  // each patient's NEXT live visit, so the row for Asha carries the id of her earliest live visit.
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
    return doc.getByTestId("appt-row").filter({ hasText: "Asha" }).evaluateAll((els) => els.map((e) => e.getAttribute("data-appt-id") ?? ""));
  };

  const pctx = await browser.newContext();
  const page = await pctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  const w = watch(page);
  const sent = bookingPosts(page);
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  const before = await liveKiranIds(page);
  expect(before).toEqual([]); // its own fresh database (fixtures.ts): nothing from an earlier test

  // 1. The booking reaches the server but the reply is lost on the way back (the connection drops). The
  //    person sees plain words, presses Book again, and the form re-sends the SAME Idempotency-Key: the
  //    server returns the booking it already made instead of making a second one.
  await openKiranTimes(page);
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-consent").check();
  let firstId = "";
  await page.route(BOOK_URL, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const res = await route.fetch(); // really sent to the API: the booking is made
    if (res.status() === 201) firstId = ((await res.json()) as { id: string }).id;
    await route.abort("connectionreset"); // ... but the browser never gets the answer
  });
  await page.getByTestId("pa-book-submit").click();
  await expect(page.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText("We couldn't reach MedBridge");
  await page.unroute(BOOK_URL);
  expect(firstId).not.toBe("");
  const replay = page.waitForResponse((r) => BOOK_URL.test(r.url()) && r.request().method() === "POST");
  await page.getByTestId("pa-book-submit").click();
  const again = await replay;
  expect(again.status()).toBe(201);
  expect(((await again.json()) as { id: string; replayed: boolean }).id).toBe(firstId); // the same booking, not a new one
  expect(((await again.json()) as { replayed: boolean }).replayed).toBe(true);
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Kiran" }).first()).toBeVisible();
  await page.getByTestId("pa-booked-done").click();
  await visitsLoaded(page);
  await expect(apptRow(page, firstId)).toHaveCount(1);
  expect((await liveKiranIds(page)).filter((id) => !before.includes(id))).toEqual([firstId]);
  expect(sent.length).toBe(2);
  expect(sent[0]).not.toBe("");
  expect(sent[1]).toBe(sent[0]);

  // 2. Double click on Book while the request is still in flight: the button is disabled (and busy)
  //    until the answer comes, only ONE request is sent, and exactly one more visit exists.
  await openKiranTimes(page);
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-consent").check();
  const sentBefore = sent.length;
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  await page.route(BOOK_URL, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held; // the request waits here, so the button state can be checked mid-flight
    await route.continue();
  });
  const second = page.waitForResponse((r) => BOOK_URL.test(r.url()) && r.request().method() === "POST" && r.status() === 201);
  await page.getByTestId("pa-book-submit").dblclick();
  await expect(page.getByTestId("pa-book-submit")).toBeDisabled();
  await expect(page.getByTestId("pa-book-submit")).toHaveAttribute("aria-busy", "true");
  release();
  const secondId = ((await (await second).json()) as { id: string }).id;
  await page.unroute(BOOK_URL);
  await expect(page.getByTestId("pa-ok").filter({ hasText: "Booked: Dr Kiran" }).first()).toBeVisible();
  expect(sent.length - sentBefore).toBe(1); // the second press never left the browser
  expect(secondId).not.toBe(firstId);
  await page.getByTestId("pa-booked-done").click();
  await visitsLoaded(page);
  await expect(apptRow(page, secondId)).toHaveCount(1);
  expect((await liveKiranIds(page)).filter((id) => !before.includes(id)).sort()).toEqual([firstId, secondId].sort());
  await reopenVisits(page); // also after a fresh read from the server
  const live = await liveKiranIds(page);
  expect(live.filter((id) => !before.includes(id)).sort()).toEqual([firstId, secondId].sort());
  expect(new Set(live).size).toBe(live.length); // no row shown twice

  // 3. Dr Kiran's schedule shows Asha once, with her earliest live visit (M10 p-visits: Upcoming is in
  //    time order, earliest first)
  expect(await ashaInKiransSchedule()).toEqual([live[0]]);

  // 4. Asha cancels her two visits: each shows "Cancelled by you", and Dr Kiran's schedule no longer
  //    shows either of them
  for (const id of [firstId, secondId]) {
    await cancelVisit(page, id);
    await expectCancelledByYou(page, id);
  }
  const left = await liveKiranIds(page);
  expect(left.filter((id) => !before.includes(id))).toEqual([]);
  expect(await ashaInKiransSchedule()).toEqual(left.length ? [left[0]] : []);
  await noRawErrors(page);
  await noRawErrors(doc);
  expect(w.failed.length).toBe(1); // only the reply this test dropped on purpose
  expect(w.failed[0]).toContain("/appointments");
  expect(wd.failed).toEqual([]);
  await pctx.close();
  await dctx.close();
  expect(errors).toEqual([]);
});

test("cross-origin: Meena refreshes mid-booking (one visit, the time is gone); Asha, holding that time open, is refused in plain words", async ({ browser }) => {
  const errors: string[] = [];
  // Asha opens Dr Kiran's first open time and fills in the form ...
  const actx = await browser.newContext();
  const asha = await actx.newPage();
  asha.on("pageerror", (e) => errors.push(String(e)));
  const wa = watch(asha);
  await signIn(asha, "patient", "asha.patient@example.test");
  await openTab(asha, "bookings");
  await expect(asha.getByTestId("pa-visits")).toBeVisible();
  const ashaBefore = await liveKiranIds(asha);
  expect(ashaBefore).toEqual([]); // its own fresh database (fixtures.ts)
  await openKiranTimes(asha);
  const day = await shownDay(asha);
  const time = (await asha.getByTestId("pa-slot").first().innerText()).trim();
  await asha.getByTestId("pa-slot").first().click();
  await asha.getByTestId("pa-book-consent").check();

  // ... while Meena (another patient) books that same time first, and refreshes the page while her
  // request is on its way: the server books it, her page never sees the answer.
  const mctx = await browser.newContext();
  const meena = await mctx.newPage();
  meena.on("pageerror", (e) => errors.push(String(e)));
  await signIn(meena, "patient", "meena.family@example.test");
  await openTab(meena, "bookings");
  await openKiranTimes(meena);
  expect(await shownDay(meena)).toBe(day);
  await expect(meena.getByTestId("pa-slot").first()).toHaveText(time);
  await meena.getByTestId("pa-slot").first().click();
  await meena.getByTestId("pa-book-consent").check();
  let meenaId = "";
  await meena.route(BOOK_URL, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const res = await route.fetch();
    if (res.status() === 201) meenaId = ((await res.json()) as { id: string }).id;
    await route.abort("connectionreset"); // the answer never reaches her page
  });
  await meena.getByTestId("pa-book-submit").click();
  await expect(meena.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText("We couldn't reach MedBridge");
  expect(meenaId).not.toBe("");
  // she refreshes with the form still open (its key is lost with it). M9 DEC-7: the reload keeps her
  // signed in (httpOnly refresh cookie + CSRF bootstrap; nothing in browser storage), so she does not
  // sign in again
  await meena.unroute(BOOK_URL);
  await meena.reload();
  await expect(meena.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await expect(meena.getByTestId("review-signin")).toHaveCount(0);
  await openTab(meena, "bookings");
  await expect(meena.getByTestId("pa-visits")).toBeVisible();
  const meenaLive = await liveKiranIds(meena);
  expect(meenaLive.filter((id) => id === meenaId)).toEqual([meenaId]); // exactly one visit, the one the server made
  expect(new Set(meenaLive).size).toBe(meenaLive.length);
  await openKiranTimes(meena);
  await expectTimeGone(meena, day, time); // that time is no longer offered

  // Asha presses Book: refused in plain words, the form stays open, and she has no new visit
  await asha.getByTestId("pa-book-submit").click();
  await expect(asha.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText(/just taken or is no longer open/i);
  await expect(asha.getByTestId("pa-book-form").getByTestId("pa-error")).toContainText(/pick another time/i);
  await noRawErrors(asha);
  await reopenVisits(asha);
  expect(await liveKiranIds(asha)).toEqual(ashaBefore);
  expect(wa.failed).toEqual([]);
  await actx.close();

  // Meena cancels her visit (the next test starts from its own fresh database either way)
  await openTab(meena, "bookings");
  await visitsLoaded(meena);
  await cancelVisit(meena, meenaId);
  await expectCancelledByYou(meena, meenaId);
  await noRawErrors(meena);
  await mctx.close();
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- test isolation proof (M9)
// The first test plays a test that fails before its clean-up: it books a visit and never cancels it, and
// uses up Asha's whole sign-in budget (5 tries per 5 minutes, refused with 429 after that). The second
// test, next in the same browser project and the same API process, must see none of it: Asha signs in
// at once, has no visit, and that time is offered again.
const LEFT = (project: string) => join(STATE_DIR, `isolation-left-${project}.json`);

// M10 Phase 4 (CI #186, Firefox): Visits had just been pressed again, its list was still loading, and the
// press on See all doctors went down while the visits answered. The new row pushed the button down, the
// pointer came up on the row, and the press was lost (the directory never opened). Here the answer is
// held until the pointer is down on the button, then let through; the press must still open the directory.
const APPTS_URL = /\/api\/v2\/patient\/[^/]+\/appointments$/;
test("cross-origin: a press on See all doctors is not lost when the visits list loads in under it", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "home");
  let letThrough: () => void = () => {};
  const held = new Promise<void>((r) => (letThrough = r));
  await page.route(APPTS_URL, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    await held; // the visits answer only once the press has begun
    await route.fulfill({ response: res });
  });
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits").getByTestId("pa-appt")).toHaveCount(0); // still loading
  const box = (await page.getByTestId("pa-see-all-doctors").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const answered = page.waitForResponse((r) => APPTS_URL.test(r.url()) && r.request().method() === "GET");
  letThrough();
  await answered;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // a drawn frame
  await page.mouse.up();
  await expect(page.getByTestId("pa-directory")).toBeVisible();
  await page.unroute(APPTS_URL);
  await page.getByTestId("pa-back").click(); // and the list the press waited for is there behind it
  await visitsLoaded(page);
  await expect(page.getByTestId("pa-visits").getByTestId("pa-appt")).not.toHaveCount(0);
  await noRawErrors(page);
  await ctx.close();
});

test("isolation 1/2: a test leaves a live booking and an exhausted sign-in budget behind", async ({ browser, request }, info) => {
  rmSync(LEFT(info.project.name), { force: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, "patient", "asha.patient@example.test"); // try 1 of 5
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  expect(await liveKiranIds(page)).toEqual([]); // this test, too, started from the pristine copy
  await openKiranTimes(page);
  const day = await shownDay(page);
  const time = (await page.getByTestId("pa-slot").first().innerText()).trim();
  await page.getByTestId("pa-slot").first().click();
  await page.getByTestId("pa-book-consent").check();
  const id = await bookedId(page, () => page.getByTestId("pa-book-submit").click());
  await page.getByTestId("pa-booked-done").click();
  await visitsLoaded(page);
  await expect(apptRow(page, id)).toHaveCount(1);
  await ctx.close(); // ... and no cancel: the booking stays
  const a = accounts()["asha.patient@example.test"];
  const tries: number[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await request.post(`${API}/api/v2/auth/review/login`, { data: { email: a.email, password: a.password, code: wrongCode(a) } });
    tries.push(r.status());
  }
  expect(tries).toEqual([400, 400, 400, 400, 429]); // tries 2-5 refused as wrong, the 6th over the limit
  writeFileSync(LEFT(info.project.name), JSON.stringify({ id, day, time }));
});

test("isolation 2/2: the next test sees none of it (Asha signs in at once, no visit, the time is open again)", async ({ browser }, info) => {
  expect(existsSync(LEFT(info.project.name))).toBe(true); // isolation 1/2 ran first and left its state
  const left = JSON.parse(readFileSync(LEFT(info.project.name), "utf8")) as { id: string; day: string; time: string };
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, "patient", "asha.patient@example.test"); // would be 429 if the budget had carried over
  await openTab(page, "bookings");
  await expect(page.getByTestId("pa-visits")).toBeVisible();
  expect(await liveKiranIds(page)).toEqual([]);
  await expect(apptRow(page, left.id)).toHaveCount(0);
  await page.getByTestId("pa-visits-past").click(); // nor under Past: the visit never existed here
  await visitsLoaded(page);
  await expect(apptRow(page, left.id)).toHaveCount(0);
  await openKiranTimes(page);
  expect(await shownDay(page)).toBe(left.day);
  await expect(page.getByTestId("pa-slot").first()).toHaveText(left.time); // the time it took is free again
  await noRawErrors(page);
  await ctx.close();
  rmSync(LEFT(info.project.name), { force: true });
});
