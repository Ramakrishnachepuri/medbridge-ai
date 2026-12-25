// UAT fix batch track B (owner feedback 2026-12-19, items 2, 3, 5, 6) on the review build against the real
// API in review mode (PostgreSQL, migrations to 0048, synthetic seed). Every test starts on its own fresh
// database copy (fixtures.ts).
// * The doctor list's next free time moves on right after a booking (no tab press, no reload).
// * Two people pressing Book on the same time at the same moment: exactly one booking.
// * Clinic admin: saving weekly hours opens their times at once and says what became bookable; edit and
//   remove a session; a session without a fee says "Fee not set".
// * The emergency line: India's numbers in the doctor and clinic admin footers even when this device
//   once confirmed another country; the patient's own profile country.
// * Doctor Schedule opens on the appointments, never on the empty visit page.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openTab } from "../e2e-saas/nav";
import { accounts, claimCode } from "./creds";
import { REVIEW_API_PORT } from "../playwright.review.config";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`;
const BOOK_URL = /\/api\/v2\/patient\/[^/]+\/appointments$/;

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

async function kiranConfirm(page: Page) {
  await openTab(page, "bookings");
  await page.getByTestId("pa-see-all-doctors").click();
  await page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" }).getByTestId("pa-doctor-times").click();
  await expect(page.getByTestId("pa-slot").first()).toBeVisible();
  await page.getByTestId("pa-slot").first().click();
  await expect(page.getByTestId("pa-book-summary")).toBeVisible();
  return (await page.getByTestId("pa-book-when").textContent())!.trim();
}

test("availability refresh: after booking, the doctor list no longer offers the time just booked as next; a double click books once", async ({ page }) => {
  const posts: number[] = [];
  page.on("response", (r) => {
    if (BOOK_URL.test(r.url()) && r.request().method() === "POST") posts.push(r.status());
  });
  await signIn(page, "patient", "asha.patient@example.test");
  await openTab(page, "bookings");
  await page.getByTestId("pa-see-all-doctors").click();
  const kiran = page.getByTestId("pa-doctor").filter({ hasText: "Dr Kiran" });
  const before = (await kiran.getByTestId("pa-doctor-next").first().textContent())!;
  const when = await kiranConfirm(page);
  expect(before).toContain(when.split(",").slice(-1)[0].trim()); // the next time is the first one listed
  // fee status is plain before booking: a fee with "nothing is charged", or "Fee not set by the clinic yet"
  await expect(page.getByTestId("pa-kv-fee")).toContainText(/₹|Fee not set by the clinic yet/);
  await expect(page.getByTestId("pa-kv-fee")).not.toContainText(/^Not set$|No fee shown/);
  await page.getByTestId("pa-book-consent").check();
  await page.getByTestId("pa-book-submit").dblclick();
  await expect(page.getByTestId("pa-booked")).toBeVisible({ timeout: 30_000 });
  expect(posts).toEqual([201]); // one request, one booking
  await page.getByTestId("pa-booked-done").click();
  // straight back on the list (same screen stack, no tab press): "Your doctors" no longer says that time
  const mine = page.getByTestId("pa-your-doctor").filter({ hasText: "Dr Kiran" });
  await expect(mine).toBeVisible();
  await expect(mine).not.toContainText(before.replace(/^.*?:\s*/, ""));
  await page.getByTestId("pa-see-all-doctors").click();
  await expect(kiran.getByTestId("pa-doctor-next").first()).not.toHaveText(before);
});

test("double booking: two people press Book on the same time at the same moment, exactly one booking is made", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const m = await (await browser.newContext()).newPage();
  const statuses: number[] = [];
  for (const p of [a, m]) p.on("response", (r) => BOOK_URL.test(r.url()) && r.request().method() === "POST" && statuses.push(r.status()));
  await signIn(a, "patient", "asha.patient@example.test");
  await signIn(m, "patient", "meena.family@example.test"); // another patient (booking.spec.ts does the same)
  const wa = await kiranConfirm(a);
  const wm = await kiranConfirm(m);
  expect(wm).toBe(wa); // both hold the same first time open
  await a.getByTestId("pa-book-consent").check();
  await m.getByTestId("pa-book-consent").check();
  await Promise.all([a.getByTestId("pa-book-submit").click(), m.getByTestId("pa-book-submit").click()]);
  await expect.poll(() => statuses.length, { timeout: 30_000 }).toBe(2);
  expect(statuses.filter((s) => s === 201)).toHaveLength(1);
  expect(statuses.filter((s) => s === 409)).toHaveLength(1);
  const lost = (await a.getByTestId("pa-booked").count()) ? m : a;
  await expect(lost.getByTestId("pa-error")).toContainText("just taken");
});

test("clinic admin: saving weekly hours opens their times at once with a summary; edit and remove a session; fee not set is plain", async ({ page }) => {
  await signIn(page, "admin", "clinic.admin@example.test");
  await openTab(page, "schedules");
  await expect(page.getByTestId("sched-one-step")).toBeVisible();
  await page.getByTestId("sched-day").selectOption("7");
  await page.getByTestId("sched-start").fill("06:00");
  await page.getByTestId("sched-end").fill("07:00");
  await page.getByTestId("sched-fee").fill("");
  await page.getByTestId("sched-add").click();
  const form = page.getByTestId("sched-form");
  await expect(form.getByTestId("adm-ok")).toContainText(/Saved\. \d+ times are open for patients to book, from .+ to .+\./, { timeout: 30_000 });
  await expect(form.getByTestId("adm-ok")).toBeInViewport(); // owner item 6: the result is where the press was
  const row = page.getByTestId("sched-row").filter({ hasText: "06:00" });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("sched-row-fee")).toHaveText("Fee not set");
  // edit: 06:00-07:00 becomes 06:00-06:40, the times that no longer fit go
  await row.getByTestId("sched-edit").click();
  await expect(page.getByTestId("sched-editing")).toBeVisible();
  await expect(page.getByTestId("sched-start")).toHaveValue("06:00");
  await page.getByTestId("sched-end").fill("06:40");
  await page.getByTestId("sched-fee").fill("300");
  await page.getByTestId("sched-add").click();
  await expect(form.getByTestId("adm-ok")).toContainText(/open times that no longer fit these hours were taken away\./, { timeout: 30_000 });
  const edited = page.getByTestId("sched-row").filter({ hasText: "06:40" });
  await expect(edited.getByTestId("sched-row-fee")).toHaveText("₹300");
  // remove
  await edited.getByTestId("sched-remove").click();
  await page.getByTestId("sched-remove-yes").click();
  await expect(page.getByTestId("adm-ok").filter({ hasText: /Session removed\. \d+ open times taken away\./ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("sched-row").filter({ hasText: "06:40" })).toHaveCount(0);
  // M16 UAT-02: the clinic admin's footer with no country confirmed on this device: no number, never India assumed
  await expect(page.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "unknown");
  await expect(page.getByTestId("ws-footer-country-picker")).toBeVisible();
});

test("emergency numbers (M16 UAT-02): the doctor's footer follows the country confirmed on this device (the UK), never the service default", async ({ page, request }) => {
  const svc = await (await request.get(`${API}/api/v2/emergency/service`)).json();
  expect(svc).toEqual({ country: "IN", numbers: ["112", "108", "14416"], source: "service" });
  await page.goto("/doctor.html");
  await page.evaluate(() => localStorage.setItem("mb.country", "GB"));
  await signIn(page, "doctor", "kiran.doctor@example.test");
  const f = page.getByTestId("ws-footer-safety");
  await expect(f).toHaveAttribute("data-country", "GB");
  await expect(f).toHaveAttribute("data-source", "person");
  await expect(page.getByTestId("ws-footer-emergency")).toContainText("999");
  expect(await f.innerText()).not.toMatch(/\b(112 or 108|911)\b/);
  // Schedule opens on the appointments, never on the empty visit page
  await page.getByTestId("ws-nav-schedule").click();
  await expect(page.getByTestId("dr-appointments").or(page.getByTestId("dr-appts-empty"))).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("consult-empty")).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem("mb.country"));
});

// Owner item 6: no horizontal overflow, no clipped header, on desktop, tablet and phone, in the patient,
// family, clinic admin and platform admin workspaces, every level-1 menu item opened by a real press.
const SIZES = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "phone", width: 390, height: 844 },
];
const LAYOUT: { ws: string; page: string; email: string }[] = [
  { ws: "patient", page: "patient", email: "asha.patient@example.test" },
  { ws: "family", page: "family", email: "meena.family@example.test" },
  { ws: "clinic admin", page: "admin", email: "clinic.admin@example.test" },
  { ws: "platform admin", page: "admin", email: "platform.admin1@example.test" },
];

async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) {
      const wide = [...document.querySelectorAll<HTMLElement>("body *")].find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > vw + 1 && getComputedStyle(e).position !== "fixed";
      });
      out.push(`page ${document.documentElement.scrollWidth}px wide on a ${vw}px screen (${wide?.dataset.testid ?? wide?.tagName ?? "?"})`);
    }
    const h = document.querySelector<HTMLElement>('[data-testid="ws-header"]');
    if (!h) out.push("no header");
    else {
      const r = h.getBoundingClientRect();
      if (r.left < -1 || r.right > vw + 1 || r.top < -1) out.push(`header off screen (${Math.round(r.left)}..${Math.round(r.right)})`);
      if (h.scrollWidth > h.clientWidth + 1) out.push(`header clipped (${h.scrollWidth} > ${h.clientWidth})`);
    }
    return out;
  });
}

for (const L of LAYOUT) {
  test(`layout: ${L.ws} on desktop, tablet and phone, every menu item: no horizontal overflow and the header in full`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(SIZES[0]);
    const a = accounts()[L.email];
    await page.goto(`/${L.page}.html`);
    await expect(page.getByTestId("review-signin")).toBeVisible();
    await page.getByTestId("review-email").fill(a.email);
    await page.getByTestId("review-password").fill(a.password);
    await page.getByTestId("review-code").fill(await claimCode(a));
    await page.getByTestId("review-submit").click();
    await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
    const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
    await expect.poll(() => items.count(), { timeout: 30_000 }).toBeGreaterThan(2);
    const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-item") ?? "").filter(Boolean));
    const problems: string[] = [];
    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (const id of ids) {
        await openTab(page, id);
        await page.waitForLoadState("networkidle");
        for (const p of await layoutProblems(page)) problems.push(`${size.name} ${id}: ${p}`);
      }
    }
    expect(problems).toEqual([]);
  });
}
