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
  // CI #206: the workspace shell chooses the side menu (768 px and wider) or the bottom bar from a media
  // query (useDesktop), whose change event fires at the browser's next rendering step after a resize. Measure
  // the layout this size shows, not the in-between moment when a 390 px window still holds the 232 px menu.
  if ((await page.getByTestId("ws-nav").count()) > 0) await expect(page.getByTestId("ws-sidebar")).toHaveCount(width >= 768 ? 1 : 0);
  const r = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  expect(r.doc, `${where}: page wider than the screen`).toBeLessThanOrEqual(width);
  expect(r.body, `${where}: page wider than the screen`).toBeLessThanOrEqual(width);
}

/** The side menu as each size should have it: full at 1440, full at 820 (narrows to icons), bottom bar at 390. */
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
  // M10 Phase 2b: the approved tablet mockups (820 px) show the full side menu with names; it can be narrowed to icons
  expect(w, "tablet menu shows names").toBeGreaterThanOrEqual(200);
  const toggle = page.getByTestId("ws-menu-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAccessibleName("Hide menu names");
  await noSideways(page, "tablet with the full menu");
  await toggle.press("Enter"); // keyboard works
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect((await side.boundingBox())!.width, "compact menu").toBeLessThanOrEqual(80);
  // every tab keeps its full name while compact
  for (const label of await page.getByTestId("ws-nav").locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))) expect(label.trim().length).toBeGreaterThan(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await side.boundingBox())!.width, "widened menu").toBeGreaterThanOrEqual(200);
}

// M10 Phase 2b (mockup d-today): the M9 schedule table became the redesign's Today: four numbers, Next up,
// Needs you beside it on a desktop (under it on tablet and phone), Later as rows. Same checks of space and menu.
test("doctor: Today numbers, Next up not cramped, Needs you beside it on desktop, menu per screen size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "doctor");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const next = page.getByTestId("dash-patient").filter({ hasText: "Next up" });
    await expect(next).toBeVisible();
    await expect(next.getByRole("button", { name: "Start visit" })).toBeVisible();
    await expect(next.getByRole("button", { name: "Open chart" })).toBeVisible();
    // the name and time keep at least 14rem (224 px) or the whole row on a phone
    const text = (await page.getByTestId("dr-next-text").boundingBox())!;
    const row = (await page.getByTestId("dr-next-row").boundingBox())!;
    expect(text.width, `${size.name}: Next up text width`).toBeGreaterThanOrEqual(Math.min(220, row.width - 60));
    await expect(next).toContainText("Asha (synthetic)");
    const k1 = (await page.getByTestId("kpi-today").boundingBox())!;
    const k2 = (await page.getByTestId("kpi-pending").boundingBox())!;
    const k4 = (await page.getByTestId("kpi-consults").boundingBox())!;
    expect(Math.abs(k2.y - k1.y), `${size.name}: numbers side by side`).toBeLessThan(2);
    if (size.name === "phone") expect(k4.y, "phone: two numbers a row").toBeGreaterThan(k1.y + k1.height - 1);
    else expect(Math.abs(k4.y - k1.y), `${size.name}: four numbers in one row`).toBeLessThan(2);
    const needs = (await page.getByTestId("dr-attention").boundingBox())!;
    if (size.name === "desktop") expect(needs.x, "desktop: Needs you beside Next up").toBeGreaterThan(row.x + row.width - 1);
    else expect(needs.y, `${size.name}: Needs you under Next up`).toBeGreaterThan(row.y + row.height - 1);
    await noSideways(page, `doctor ${size.name}`);
    await menuFor(page, size);
  }
  // Next up's Open chart opens the chart
  await page.setViewportSize(SIZES[0]);
  await page.getByTestId("dr-next-chart").click();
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

// M10 Phase 2b (mockups f-home, f-person): the M9 shared summary beside the list became the person's own page
// (what they share, a row per part, locked rows that say why); the care plan still opens in place, no new menu item.
test("family: people list on every size; a person's page with what they share; care plan one tap away, no new menu item", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize(SIZES[0]);
  await openWs(page, "family");
  for (const size of SIZES) {
    await page.setViewportSize(size);
    const row = page.getByTestId("family-row").first();
    await expect(row).toBeVisible();
    await expect(row.getByTestId("pa-can-see")).toContainText("Shares");
    await noSideways(page, `family ${size.name}`);
    await menuFor(page, size);
  }
  await page.setViewportSize(SIZES[0]);
  const navCount = await page.getByTestId("ws-nav").locator("[data-nav-item]").count();
  await page.getByTestId("fam-open").first().click();
  await expect(page.getByTestId("fam-access")).toContainText("shares:");
  await expect(page.getByTestId("fam-rows")).toBeVisible();
  const care = page.getByTestId("fam-view-care");
  if (await care.count()) {
    await care.click();
    await expect(page.getByTestId("fam-view")).toBeVisible();
    await expect(page.getByTestId("fam-view")).toHaveAttribute("data-view", "care");
  }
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
    await expect(page.getByTestId("landing-points")).toBeVisible(); // WS2: the three short points under the hero buttons
    await expect(page.getByTestId("landing-hero-start")).toBeVisible(); // P2: one Get started in the hero (Work with Us / Partner with Us moved to the journey cards)
    await expect(page.getByTestId("landing-journey-clinic-cta")).toBeAttached();
    await expect(page.getByTestId("landing-pricing")).toHaveCount(0); // M13: the Pricing "Coming soon" card is gone
    await expect(page.getByTestId("landing-safety")).toBeAttached();
    await expect(page.getByTestId("landing-signin")).toBeVisible();
    // M10 BRAND-01 (owner 2026-12-16): the landing page carries no "Powered by" or "built by RSPRS AI" line
    await expect(page.getByText(/RSPRS/)).toHaveCount(0);
    if (size.name === "desktop") await expect(page.getByTestId("landing-nav")).toBeVisible();
    else await expect(page.getByTestId("landing-menu")).toBeVisible();
    // the heading stays inside the screen and the page has no images (drawn shapes only)
    const t = (await page.getByTestId("landing-title").boundingBox())!;
    expect(t.x + t.width).toBeLessThanOrEqual(size.width);
    // WS2 (owner D2 2026-12-31): real product screens and two licensed photos, all served by this site
    for (const src of await page.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).getAttribute("src")))) expect(src).toMatch(/^\/home\//);
    expect(await page.evaluate(() => document.body.innerText.includes("\u2014"))).toBe(false);
    await noSideways(page, `landing ${size.name}`);
  }
  expect(errors).toEqual([]);
});
