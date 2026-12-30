// M14 product-complete (owner 2026-12-24): a crawl of the REAL app (review build against the real API in
// review mode, PostgreSQL, synthetic seed; each test on its own fresh database copy, fixtures.ts). Adapted from
// the archived public demo crawl (saas-m14-demo 37c986c) without any demo part. For the patient, family,
// doctor, clinic admin and platform admin workspaces it presses every navigation item, then the screen's
// non-committing buttons and tabs (opening, viewing, switching; never saving, sending, booking, signing,
// deciding or deleting), and after every step asserts: no console error, no page error, no 5xx answer, the
// workspace header and a non-empty main area (no blank or error screen), and Skip to main content keeps the page.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { openTab } from "../e2e-saas/nav";
import { accounts, claimCode } from "./creds";

const WORKSPACES = [
  { ws: "patient", page: "patient", email: "asha.patient@example.test", lang: "pa-lang" },
  { ws: "family", page: "family", email: "meena.family@example.test", lang: "pa-lang" },
  { ws: "doctor", page: "doctor", email: "kiran.doctor@example.test", lang: "dc-lang" },
  { ws: "clinic admin", page: "admin", email: "clinic.admin@example.test", lang: "adm-lang" },
  { ws: "platform admin", page: "admin", email: "platform.admin1@example.test", lang: "adm-lang" },
] as const;
/** M16 UAT: the first menu item in Telugu and Hindi shows that script (no English fallback screen), then English again. */
const SCRIPT = { te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/, en: /[A-Za-z]/ } as const;

/** Presses that commit something or end the visit; the crawl only opens and views. */
const SKIP = /sign out|log out|close my account|delete|erase|remove|revoke|withdraw|cancel|submit|send|save|book|confirm|sign the|sign and|approve|reject|verify|decline|accept|reset|end |stop|disconnect|connect|upload|download|print|copy|call|share|invite|add |new |create|start|record|mark|pay|request|change|edit|turn|allow|block|import|export|use /i;
const PER_SCREEN = 12;

interface Watch {
  problems: string[];
}

function watch(page: Page): Watch {
  const w: Watch = { problems: [] };
  page.on("console", (m) => {
    if (m.type() === "error") w.problems.push(`console: ${m.text().slice(0, 200)}`);
  });
  page.on("pageerror", (e) => w.problems.push(`page error: ${String(e).slice(0, 200)}`));
  page.on("response", (r) => {
    if (r.status() >= 500) w.problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return w;
}

async function signIn(page: Page, path: string, email: string) {
  const a = accounts()[email];
  await page.goto(`/${path}.html`);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
}

async function expectScreen(page: Page, w: Watch, where: string) {
  await expect(page.locator(".animate-spin"), `${where}: still busy`).toHaveCount(0, { timeout: 30_000 });
  // a summary still on its way is a section marked aria-busy holding a "Loading" row button (ds SummaryRow,
  // pa-next-loading); the screen is settled only once none is left, so the crawl never lists that placeholder
  // as a button to press (saas-acc-units CI #423: the patient Home label list took "Loading." while the next
  // visit row was reading; FLAKE-crawl-81.md)
  await expect(page.getByTestId("shell-main").locator('section[aria-busy="true"]'), `${where}: still loading`).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("ws-header"), `${where}: header`).toBeVisible();
  const main = page.getByTestId("shell-main");
  await expect(main, `${where}: main area`).toBeVisible();
  expect(((await main.innerText()) ?? "").trim().length, `${where}: blank screen`).toBeGreaterThan(20);
  await expect(page.getByText(/something went wrong|page not found/i), `${where}: error screen`).toHaveCount(0);
  expect(w.problems, where).toEqual([]);
}

function clickables(page: Page): Locator {
  return page.getByTestId("shell-main").locator('button:visible, [role="tab"]:visible, summary:visible');
}

async function closeOverlays(page: Page) {
  await page.keyboard.press("Escape");
  for (let i = 0; i < 3; i++) {
    const dialog = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible');
    if ((await dialog.count()) === 0) break;
    const close = dialog.first().getByRole("button", { name: /^(cancel|close|not now|back|no)\b/i }).first();
    if (await close.isVisible().catch(() => false)) await close.click();
    else await page.keyboard.press("Escape");
  }
  for (const p of page.context().pages()) if (p !== page) await p.close();
}

for (const W of WORKSPACES) {
  test(`crawl: ${W.ws}, every menu item and its viewing buttons, no console error, no 5xx, no blank screen`, async ({ page }) => {
    test.setTimeout(240_000);
    const w = watch(page);
    await signIn(page, W.page, W.email);
    // the signed-out start asks for a session first and is answered 401 by design (no refresh cookie yet);
    // from the signed-in workspace on, every console error counts
    await page.waitForLoadState("networkidle");
    w.problems.length = 0;
    const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
    await expect.poll(() => items.count(), { timeout: 30_000 }).toBeGreaterThan(2);
    const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-item") ?? "").filter(Boolean));
    // Skip to main content (keyboard): focus moves to the main area, the page and its address stay
    const before = page.url();
    await page.keyboard.press("Tab");
    const skip = page.locator('a[href="#ws-main"]');
    if (await skip.evaluate((e) => e === document.activeElement).catch(() => false)) {
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("shell-main")).toBeFocused();
      expect(page.url()).toBe(before);
    }
    let pressedTotal = 0;
    for (const id of ids) {
      await openTab(page, id);
      await expectScreen(page, w, `${W.ws} ${id}`);
      const labels = (await clickables(page).evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.textContent || "").trim()))).filter(
        (l) => l && l.length < 60 && !SKIP.test(l) && !/^(english|తెలుగు|हिंदी)$/i.test(l),
      );
      const pressed = new Set<string>();
      for (const label of labels) {
        if (pressed.size >= PER_SCREEN || pressed.has(label)) continue;
        pressed.add(label);
        await openTab(page, id);
        const b = clickables(page).filter({ hasText: label }).first();
        // one look at the screen as it is now: a button that went away since the labels were read is skipped.
        // locator.isDisabled waits for its element with no limit, so a button gone between isVisible and
        // isDisabled held the test until the test timeout (CI #423). clickables() keeps visible elements only;
        // disabled reads as Playwright's isDisabled does (native :disabled or inside aria-disabled="true").
        const usable = await clickables(page)
          .filter({ hasText: label })
          .evaluateAll((els) => els.length > 0 && !els[0].matches(":disabled") && !els[0].closest('[aria-disabled="true"]'));
        if (!usable) continue;
        await b.click({ timeout: 10_000 });
        await page.waitForTimeout(250);
        await expectScreen(page, w, `${W.ws} ${id} "${label}"`);
        await closeOverlays(page);
      }
      pressedTotal += pressed.size;
    }
    for (const lang of ["te", "hi", "en"] as const) {
      await openTab(page, ids[0]);
      await page.getByTestId(W.lang).selectOption(lang);
      await expectScreen(page, w, `${W.ws} ${ids[0]} ${lang}`);
      await expect(page.locator("html"), `${W.ws} ${lang}: page language`).toHaveAttribute("lang", lang);
      expect(await page.getByTestId("shell-main").innerText(), `${W.ws} ${ids[0]} ${lang}: script`).toMatch(SCRIPT[lang]);
    }
    test.info().annotations.push({ type: "crawl", description: `${W.ws}: ${ids.length} menu items, ${pressedTotal} buttons pressed, Home in TE/HI/EN` });
    expect(ids.length).toBeGreaterThan(2);
  });
}
