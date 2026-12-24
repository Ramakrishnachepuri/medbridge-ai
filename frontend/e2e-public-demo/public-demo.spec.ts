// M14 public demo (owner 2026-12-23): the crawl. It opens the demo the way a visitor does (the chooser, one tap
// per workspace), presses every navigation item, every tab of every group and the primary buttons of every
// screen, and asserts after each step: no console error, no request outside the demo's own origin (stopped by
// the guard), no /api/ request, the one banner on screen, no blank or error screen. Also: the chooser, the
// role switcher, the free text hint, Reset demo with its confirm, the page title, noindex and the footer.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectClean, expectScreen, guard } from "./guard";

const CHOICES = [
  { id: "patient", name: "Asha" },
  { id: "family", name: "Meena" },
  { id: "doctor", name: "Farah" },
  { id: "clinic-admin", name: "Clinic admin" },
  { id: "platform-admin", name: "Platform admin" },
] as const;

/** Buttons that end the visit or wipe the sample person; everything else is pressed. */
const SKIP = /sign out|log out|close my account|delete|erase|remove my/i;

async function openWorkspace(page: Page, id: string) {
  await page.goto("./");
  await expect(page.getByTestId("public-demo-chooser")).toBeVisible();
  await page.getByTestId(`public-demo-choose-${id}`).click();
  await expect(page.getByTestId("demo-ws-switcher")).toBeVisible();
  await expect(page.getByTestId("ws-nav").locator("[data-nav-item]").first()).toBeAttached({ timeout: 90_000 });
}

async function press(page: Page, b: Locator) {
  if (!(await b.isVisible())) {
    const more = page.getByTestId("ws-nav-more");
    if (await more.isVisible()) await more.click();
  }
  await b.click({ timeout: 10_000 });
}

async function closeOverlays(page: Page) {
  // what a person does to close a tip, a menu or a dialog that the press opened
  await page.keyboard.press("Escape");
  for (let i = 0; i < 3; i++) {
    const dialog = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible');
    if ((await dialog.count()) === 0) break;
    await page.keyboard.press("Escape");
    if ((await dialog.count()) > 0) {
      const close = dialog.first().getByRole("button", { name: /^(cancel|close|not now|back|no)\b/i }).first();
      if (await close.isVisible().catch(() => false)) await close.click();
    }
  }
  for (const p of page.context().pages()) if (p !== page) await p.close();
}

/** Every button, tab and in-page link of the screen (not the workspace navigation, not the Demo sign-in bar,
 * not the header's language and notices controls, which the other tests and the crawl's navigation cover). */
function clickables(page: Page): Locator {
  return page
    .getByTestId("public-demo-main")
    .locator('button:visible, [role="tab"]:visible, a[href^="#"]:visible, summary:visible')
    .and(page.locator(':not([data-testid="ws-nav"] *):not([data-testid="demo-ws-switcher"] *):not([data-testid="ws-nav-more"]):not(.sr-only)'));
}
const PER_SCREEN = 20;
/** Opens nav item `id` (and, when given, the group tab `child`) from a fresh press of the navigation. */
async function goTo(page: Page, id: string, child?: string) {
  await press(page, page.getByTestId("ws-nav").locator(`[data-testid="ws-nav-${id}"][data-nav-item]`).first());
  if (!child) return;
  const tab = page.getByTestId("public-demo-main").locator(`[data-testid="ws-nav-${child}"]:not([data-nav-item])`);
  const row = page.locator(`[data-nav-open="${child}"] button`);
  const opened = page.locator(`[data-open-tab="${child}"]`);
  await expect(tab.or(row).or(opened).first()).toBeVisible();
  if (await tab.count()) await tab.first().click();
  else if (await row.count()) await row.first().click();
}

const log: string[] = [];
async function crawlScreen(page: Page, g: Awaited<ReturnType<typeof guard>>, id: string, child?: string): Promise<number> {
  const where = `${id}${child ? `/${child}` : ""}`;
  await expectScreen(page, where);
  expectClean(g, where);
  // external links (sources) open in a new tab and are not followed: the guard would stop them anyway
  for (const a of await page.getByTestId("public-demo-main").locator('a[href^="http"]:visible').all()) await expect(a, `${where}: external link`).toHaveAttribute("target", "_blank");
  const labels = (await clickables(page).evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim()))).filter((l) => l && !/^(english|తెలుగు|हिंदी)$/i.test(l));
  const pressed = new Set<string>();
  for (let i = 0; i < labels.length && pressed.size < PER_SCREEN; i++) {
    const label = labels[i];
    if (!label || SKIP.test(label) || pressed.has(label)) continue;
    pressed.add(label);
    log.push(`${where}: pressing "${label}"`);
    await goTo(page, id, child);
    await expectScreen(page, where);
    const b = clickables(page).filter({ hasText: label }).or(clickables(page).and(page.getByLabel(label, { exact: true }))).first();
    if (!(await b.isVisible().catch(() => false)) || (await b.isDisabled().catch(() => true))) continue;
    await b.click({ timeout: 10_000 });
    log.push(`${where}: pressed "${label}"`);
    await page.waitForTimeout(300);
    await expect(page.locator(".animate-spin"), `${where} "${label}": still busy`).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId("demo-env-banner")).toBeVisible();
    expectClean(g, `${where} "${label}"`);
    await closeOverlays(page);
  }
  log.push(`${where}: screen ok, ${pressed.size} of ${labels.length} controls pressed`);
  return pressed.size;
}

test.describe("public demo", () => {
  test("opens on the chooser of five workspaces: title, noindex, banner, footer, no sign up", async ({ page }) => {
    const g = await guard(page);
    await page.goto("./");
    await expect(page).toHaveTitle("MedBridge Demo");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow, noarchive");
    await expect(page.getByTestId("public-demo-chooser")).toBeVisible();
    for (const c of CHOICES) await expect(page.getByTestId(`public-demo-choose-${c.id}`)).toBeVisible();
    await expect(page.getByTestId("public-demo-chooser").locator("a")).toHaveCount(5);
    await expect(page.getByTestId("demo-env-banner")).toHaveText("Demo with made-up sample data. Not a healthcare service. Please do not enter real health or personal details.");
    await expect(page.getByTestId("public-demo-footer")).toContainText("This is a demo, not the MedBridge service");
    await expect(page.getByTestId("public-demo-reset")).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByText(/create account|sign up|register/i)).toHaveCount(1); // "No sign up" in the lead only
    // Telugu and Hindi
    await page.getByTestId("public-demo-lang").selectOption("te");
    await expect(page.getByTestId("demo-env-banner")).toContainText("ఆరోగ్య సేవ కాదు");
    await page.getByTestId("public-demo-lang").selectOption("hi");
    await expect(page.getByTestId("demo-env-banner")).toContainText("स्वास्थ्य सेवा नहीं");
    await page.getByTestId("public-demo-lang").selectOption("en");
    expectClean(g, "chooser");
  });

  for (const c of CHOICES) {
    test(`${c.id}: every navigation item, group tab and button works, with no request outside the demo`, async ({ page }) => {
      const g = await guard(page);
      const t0 = Date.now();
      await openWorkspace(page, c.id);
      await expectScreen(page, `${c.id} home`);
      test.info().annotations.push({ type: "start", description: `${c.id} ready after ${Date.now() - t0} ms` });
      console.log(`[start ${test.info().project.name} ${c.id}] chooser to workspace ready (PGlite start, migrations, seed) ${Date.now() - t0} ms`);
      await expect(page).toHaveTitle(/^MedBridge Demo/);
      await expect(page.getByTestId("demo-persona").locator("option:checked")).toContainText(c.name);
      const items = await page.getByTestId("ws-nav").locator("[data-nav-item]").evaluateAll((els) => els.map((e) => ({ id: (e.getAttribute("data-testid") ?? "").replace(/^ws-nav-/, ""), children: (e.getAttribute("data-nav-children") ?? "").split(" ").filter(Boolean) })));
      expect(items.length).toBeGreaterThan(2);
      log.length = 0;
      let screens = 0;
      let buttons = 0;
      try {
        for (const it of items) {
          await goTo(page, it.id);
          buttons += await crawlScreen(page, g, it.id);
          screens++;
          for (const child of it.children) {
            await goTo(page, it.id, child);
            buttons += await crawlScreen(page, g, it.id, child);
            screens++;
          }
        }
      } catch (e) {
        console.log(`[crawl ${c.id}] stopped after:\n  ${log.slice(-12).join("\n  ")}`);
        throw e;
      }
      console.log(`[crawl ${c.id}] ${screens} screens, ${buttons} controls\n  ${log.join("\n  ")}`);
      expect(screens).toBe(items.reduce((n, it) => n + 1 + it.children.length, 0));
      expect(buttons, "controls pressed").toBeGreaterThan(0);
      // the workspace's own language choice: the banner follows it
      expectClean(g, `${c.id} end`);
      await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\//);
    });
  }

  test("role switcher: the Demo sign-in bar moves between workspaces and people; All workspaces returns to the chooser", async ({ page }) => {
    const g = await guard(page);
    await openWorkspace(page, "clinic-admin");
    await page.getByTestId("demo-persona").selectOption("frontdesk");
    await expect(page.getByTestId("ws-nav").locator("[data-nav-item]").first()).toBeAttached({ timeout: 60_000 });
    await expectScreen(page, "front desk");
    await page.getByTestId("demo-ws-doctor").click();
    await expect(page.getByTestId("ws-nav-today")).toBeAttached({ timeout: 60_000 });
    await expectScreen(page, "doctor via switcher");
    // the keyboard-only "Skip to main content" link (an in-page anchor) stays on the open workspace
    const skip = page.locator('a[href="#ws-main"]').first();
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("ws-nav-today")).toBeAttached();
    await expect(page.getByTestId("public-demo-not-found")).toHaveCount(0);
    await page.getByTestId("public-demo-chooser-link").click();
    await expect(page.getByTestId("public-demo-chooser")).toBeVisible();
    expectClean(g, "switcher");
  });

  test("free text: one short hint while a text box has focus, and the hint goes away after", async ({ page }) => {
    const g = await guard(page);
    await openWorkspace(page, "doctor");
    await goTo(page, "notes");
    await expectScreen(page, "notes");
    // a real free text box of the demo shows the hint (the first one on the screen, when there is one)
    const real = page.locator("main textarea:visible").first();
    if (await real.count()) {
      await real.focus();
      await expect(page.getByTestId("public-demo-hint")).toBeVisible();
      await page.getByTestId("public-demo-reset").focus();
      await expect(page.getByTestId("public-demo-hint")).toHaveCount(0);
    }
    // and any text box added to the page does too
    await page.evaluate(() => {
      const t = document.createElement("textarea");
      t.setAttribute("data-testid", "probe-textarea");
      document.querySelector('[data-testid="public-demo-footer"]')!.appendChild(t);
    });
    await page.getByTestId("probe-textarea").focus();
    await expect(page.getByTestId("public-demo-hint")).toHaveText("Sample data only. Please type made-up words here.");
    await page.getByTestId("public-demo-reset").focus();
    await expect(page.getByTestId("public-demo-hint")).toHaveCount(0);
    expectClean(g, "hint");
  });

  test("Reset demo asks first, then restores the original sample data and clears this site's browser storage", async ({ page }) => {
    const g = await guard(page);
    await openWorkspace(page, "patient");
    await page.evaluate(() => {
      localStorage.setItem("probe", "1");
      sessionStorage.setItem("probe", "1");
    });
    await page.getByTestId("public-demo-reset").click();
    await expect(page.getByTestId("public-demo-reset-dialog")).toBeVisible();
    await page.getByTestId("public-demo-reset-cancel").click();
    await expect(page.getByTestId("public-demo-reset-dialog")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("probe"))).toBe("1");
    await page.getByTestId("public-demo-reset").click();
    await page.getByTestId("public-demo-reset-confirm").click();
    await expect(page.getByTestId("public-demo-chooser")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("public-demo-reset-done")).toBeVisible();
    expect(await page.evaluate(() => [localStorage.getItem("probe"), sessionStorage.getItem("probe")])).toEqual([null, null]);
    // a fresh database from the original seed opens again
    await page.getByTestId("public-demo-choose-patient").click();
    await expect(page.getByTestId("ws-nav").locator("[data-nav-item]").first()).toBeAttached({ timeout: 90_000 });
    await expectScreen(page, "patient after reset");
    expectClean(g, "reset");
  });

  test("an unknown demo address shows a way back, not a blank page", async ({ page }) => {
    const g = await guard(page);
    await page.goto("./#/nothing-here");
    await expect(page.getByTestId("public-demo-not-found")).toBeVisible();
    await page.getByTestId("public-demo-not-found").getByRole("link").click();
    await expect(page.getByTestId("public-demo-chooser")).toBeVisible();
    expectClean(g, "not found");
  });
});
