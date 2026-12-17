// M9 UI-2 layout checks (owner mockup 14 Dec 2026, remaining gaps): doctor schedule table (cards on a
// phone) and an uncramped Next up card, the compact tablet menu at 820 px, the clinic chart's week line
// and low-data state, the family layout with the shared summary beside the list, the slim demo bar and
// the landing page. Each test opens the page at 1440, 820 and 390 px and checks that nothing is wider
// than the screen and the key parts are visible. Chromium only (the sizes are set here); every test
// starts its own in-browser demo database (start-demo), so no test shares data with another.
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "phone", width: 390, height: 844 },
] as const;

async function openWs(page: Page, ws: string) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}

async function noSideways(page: Page, where: string) {
  const width = page.viewportSize()!.width;
  const r = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect(r.doc, `${where}: page wider than the screen`).toBeLessThanOrEqual(width);
  expect(r.body, `${where}: page wider than the screen`).toBeLessThanOrEqual(width);
}

/** The side menu as each size should have it: full at 1440, compact icons (that widen) at 820, bottom bar at 390. */
async function menuFor(page: Page, size: (typeof SIZES)[number]) {
  if (size.name === "phone") {
    await expect(page.getByTestId("ws-sidebar")).toHaveCount(0);
    await expect(page.getByTestId("ws-nav")).toBeVisible();
    await expect(page.getByTestId("ws-menu-toggle")).toHaveCount(0);
    return;
  }
  const side = page.getByTestId("ws-sidebar");
  await expect(side).toBeVisible();
  const w = (await side.boundingBox())!.width;
  if (size.name === "desktop") {
    expect(w, "desktop menu width").toBeGreaterThanOrEqual(232);
    await expect(page.getByTestId("ws-menu-toggle")).toHaveCount(0);
    return;
  }
  expect(w, "tablet menu is compact").toBeLessThanOrEqual(80);
  const toggle = page.getByTestId("ws-menu-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toHaveAccessibleName("Show menu names");
  // every tab keeps its full name while compact
  for (const label of await page.getByTestId("ws-nav").locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))) expect(label.trim().length).toBeGreaterThan(0);
  await toggle.press("Enter"); // keyboard works
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await side.boundingBox())!.width, "widened menu").toBeGreaterThanOrEqual(220);
  await noSideways(page, "tablet with the menu widened");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect((await side.boundingBox())!.width).toBeLessThanOrEqual(80);
}

test("doctor: schedule table (cards on a phone), Next up not cramped, menu per screen size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "doctor");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const next = page.getByTestId("dash-patient").filter({ hasText: "Next up" });
    await expect(next).toBeVisible();
    await expect(next.getByRole("button", { name: "Start consultation" })).toBeVisible();
    await expect(next.getByRole("button", { name: "Open chart" })).toBeVisible();
    // the name and time keep at least 14rem (224 px) or the whole row on a phone
    const text = (await page.getByTestId("dr-next-text").boundingBox())!;
    const row = (await page.getByTestId("dr-next-row").boundingBox())!;
    expect(text.width, `${size.name}: Next up text width`).toBeGreaterThanOrEqual(Math.min(220, row.width - 60));
    const table = page.getByTestId("dr-sched-table");
    await expect(table).toBeVisible();
    await expect(table).toHaveAttribute("role", "table");
    const rows = table.getByTestId("dr-sched-row");
    expect(await rows.count()).toBeGreaterThan(0);
    await expect(rows.first()).toContainText("Asha (synthetic)");
    await expect(page.getByTestId("dr-sched-next")).toHaveCount(1);
    const header = table.getByRole("columnheader", { name: "Time" });
    if (size.name === "phone") await expect(header).toBeHidden(); // stacked cards
    else await expect(header).toBeVisible(); // table columns
    await noSideways(page, `doctor ${size.name}`);
    await menuFor(page, size);
  }
  // the schedule's Open chart opens the chart
  await page.setViewportSize(SIZES[0]);
  await page.getByTestId("dr-sched-open").first().click();
  await expect(page.getByTestId("chart-header")).toBeVisible();
  expect(errors).toEqual([]);
});

test("clinic admin: Visits this week says its real totals and labels a quiet week; layout per screen size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "admin");
  await openTab(page, "home"); // M10 Phase 2b (O9): the clinic opens on Appointments; the week's visits are on Home
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const total = page.getByTestId("adm-week-total");
    await expect(total).toBeVisible({ timeout: 30_000 });
    const line = (await total.innerText()).trim();
    expect(line).toMatch(/^(No visits booked this week yet\.|\d+ visits? this week: \d+ in clinic, \d+ by video\.)/);
    const n = Number(line.match(/^(\d+)/)?.[1] ?? 0);
    if (n === 0) {
      await expect(page.getByTestId("adm-week-empty")).toBeVisible();
      await expect(page.getByTestId("adm-week-bars")).toHaveCount(0);
    } else {
      const bars = page.getByTestId("adm-week-bars");
      await expect(bars).toBeVisible();
      await expect(bars.locator("[data-today=true]")).toHaveCount(1);
    }
    await expect(page.getByTestId("adm-activity")).toBeVisible();
    // two stat cards per row on a phone (was one)
    const cards = page.locator('[data-testid^="kpi-"]');
    const a = (await cards.nth(0).boundingBox())!;
    const b = (await cards.nth(1).boundingBox())!;
    expect(Math.abs(a.y - b.y), `${size.name}: first two stat cards side by side`).toBeLessThan(4);
    await noSideways(page, `clinic ${size.name}`);
    await menuFor(page, size);
  }
  expect(errors).toEqual([]);
});

test("family: shared summary beside the list on desktop and tablet, under it on a phone; care plan one tap away", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "family");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const row = page.getByTestId("family-row").first();
    const summary = page.getByTestId("fam-summary");
    await expect(row).toBeVisible();
    await expect(summary).toBeVisible();
    await expect(page.getByTestId("fam-summary-since")).toContainText("Sharing with you since");
    const r = (await row.boundingBox())!;
    const s = (await summary.boundingBox())!;
    if (size.name === "phone") expect(s.y, "summary under the list").toBeGreaterThan(r.y + r.height - 1);
    else expect(s.x, `${size.name}: summary beside the list`).toBeGreaterThan(r.x + r.width - 1);
    await noSideways(page, `family ${size.name}`);
    await menuFor(page, size);
  }
  // Care Journeys stay inside the person (DEC-5 #6): the summary opens the care plan in place, no new tab
  await page.setViewportSize(SIZES[0]);
  const navCount = await page.getByTestId("ws-nav").locator("[data-nav-item]").count();
  await page.getByTestId("fam-summary-care").getByRole("button").click();
  await expect(page.getByTestId("family-row").first().getByRole("button", { name: "Close" })).toBeVisible();
  expect(await page.getByTestId("ws-nav").locator("[data-nav-item]").count()).toBe(navCount);
  expect(errors).toEqual([]);
});

test("demo bar is one slim bar on desktop and still says the data is made up; landing fits every size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "patient");
  const bar = page.getByTestId("demo-ws-switcher");
  await expect(page.getByTestId("demo-db-note")).toHaveText("Demo: made-up people only. Closing this tab clears everything.");
  expect((await bar.boundingBox())!.height, "demo bar height at 1440").toBeLessThanOrEqual(56);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(page.getByTestId("demo-db-note")).toBeVisible();
    await expect(page.getByTestId("demo-persona")).toBeVisible();
    await noSideways(page, `demo bar ${size.name}`);
  }
  await page.goto("./welcome.html");
  await expect(page.getByTestId("landing")).toBeVisible();
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
    await expect(page.getByTestId("landing-hero-note")).toBeVisible();
    await expect(page.getByTestId("landing-audiences")).toBeVisible();
    await expect(page.getByTestId("landing-pricing")).toContainText("Coming soon");
    await expect(page.getByTestId("landing-signin")).toBeVisible();
    // M10 BRAND-01 (owner 2026-12-16): the landing page carries no "Powered by" or "built by RSPRS AI" line
    await expect(page.getByText(/RSPRS/)).toHaveCount(0);
    if (size.name === "desktop") await expect(page.getByTestId("landing-nav")).toBeVisible();
    else await expect(page.getByTestId("landing-menu")).toBeVisible();
    // the heading stays inside the screen and the page has no images (drawn shapes only)
    const t = (await page.getByTestId("landing-title").boundingBox())!;
    expect(t.x + t.width).toBeLessThanOrEqual(size.width);
    await expect(page.locator("img")).toHaveCount(0);
    expect(await page.evaluate(() => document.body.innerText.includes("\u2014"))).toBe(false);
    await noSideways(page, `landing ${size.name}`);
  }
  expect(errors).toEqual([]);
});
