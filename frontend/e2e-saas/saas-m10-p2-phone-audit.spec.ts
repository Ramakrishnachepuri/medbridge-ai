// M10 Phase 2b phone audit (owner, 2026-12-17, after CI #182): every menu item and every page of a menu group
// in the five workspaces (patient, family, doctor, clinic admin, platform admin), opened the way a person opens
// it (a real press on the bottom bar or the More sheet, so a press that something else catches fails here),
// then, once the page has settled: the page is no wider than the screen (and which element is wider, if one
// is), and scrolled to its end, the last thing on it is readable above the phone's fixed bottom bar. Desktop
// Chromium checks the short iPhone 13 screen (390x664) and the approved phone (390x844); every other project
// checks its own screen (Pixel 7, iPhone 13, Firefox, WebKit, iPad). Demo environment, synthetic data only.
import { expect, type Page, test } from "@playwright/test";
import { pinClock } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

type Ws = { name: string; hash: string; persona?: string; who?: RegExp };
const WORKSPACES: Ws[] = [
  { name: "patient", hash: "#/w/patient" },
  { name: "family", hash: "#/w/family" },
  { name: "doctor", hash: "#/w/doctor" },
  { name: "clinic admin", hash: "#/w/admin" },
  { name: "platform admin", hash: "#/w/admin", persona: "padmin1", who: /Platform admin 1/i },
];

async function start(page: Page, ws: Ws) {
  await pinClock(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./${ws.hash}`);
  await expect(page.getByTestId("ws-nav")).toBeVisible({ timeout: 45_000 });
  if (ws.persona) {
    await page.getByTestId("demo-persona").selectOption(ws.persona);
    await expect(page.getByTestId("ws-user")).toContainText(ws.who!, { timeout: 45_000 });
  }
}

/** The level-1 menu items and the pages each group names (data-nav-children). */
async function menuItems(page: Page): Promise<{ id: string; kids: string[] }[]> {
  const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
  await expect.poll(() => items.count(), { timeout: 45_000 }).toBeGreaterThan(2);
  const raw = await items.evaluateAll((els) => els.map((e) => [e.getAttribute("data-nav-item") ?? "", e.getAttribute("data-nav-children") ?? ""] as const));
  return raw.map(([id, kids]) => ({ id, kids: kids.split(/\s+/).filter(Boolean) }));
}

/** A real press on a menu item: on the bar, or in the More sheet after pressing More. Then it is the open one. */
async function pressItem(page: Page, id: string) {
  const b = page.getByTestId("ws-nav").locator(`[data-nav-item="${id}"]`);
  if (!(await b.isVisible())) await page.getByTestId("ws-nav-more").click();
  await b.click();
  await expect(b).toHaveAttribute("aria-current", "page");
}

/**
 * A page of a group, the way the page offers it: its button in the group's switch, or its row on the group's
 * first page (patient Profile). Some group pages open only from inside another page (the doctor's visit steps
 * open from a visit); those are reported as such and checked by their own specs.
 */
async function pressPage(page: Page, group: string, id: string): Promise<boolean> {
  await pressItem(page, group);
  const sw = page.getByTestId(`ws-nav-${id}`);
  const row = page.locator(`[data-nav-open="${id}"]`).locator("button").first();
  await settled(page);
  if (await sw.isVisible()) {
    await sw.click();
    // the doctor's visit steps (Consultations) draw their own steps instead of the switch; the group stays open
    await expect(sw.or(page.getByTestId("ws-nav").locator(`[data-nav-item="${group}"][aria-current="page"]`)).first()).toBeVisible();
    if (await sw.count()) await expect(sw).toHaveAttribute("aria-current", "page");
    return true;
  }
  if (await row.isVisible()) {
    await row.click();
    await expect(page.locator(`[data-open-tab="${id}"]`).first()).toBeVisible();
    return true;
  }
  return false;
}

/** The page has stopped changing height (its lists have answered). */
async function settled(page: Page) {
  let last = -1;
  await expect.poll(async () => {
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    const same = h === last;
    last = h;
    return same;
  }, { intervals: [300, 300, 400, 500], timeout: 15_000 }).toBe(true);
}

/** Sideways overflow of the page, with the widest elements that stick out to the right (for the message). */
function sideways() {
  // a phone browser widens its layout to fit a page that is too wide (innerWidth 395 on a 390 px iPhone 13), so
  // the page is measured against the screen itself, not against the widened layout
  const w = Math.min(window.innerWidth, window.screen.width); // as pageOverflow in inView.ts
  const over = document.documentElement.scrollWidth - w;
  const out: string[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= w + 1 || getComputedStyle(el).position === "fixed") continue;
    // a part that scrolls sideways on purpose (a strip of days) or clips its content keeps the page's width
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible") clipped = true;
    if (!clipped) out.push(`${el.tagName.toLowerCase()}[${el.dataset.testid ?? el.className.toString().slice(0, 40)}] right=${Math.round(r.right)}`);
    if (out.length >= 4) break;
  }
  return { over, out };
}

/** Scrolled to the very end: the bottom of the last thing drawn in the page, and where the bottom bar starts. */
function endOfPage() {
  window.scrollTo(0, document.documentElement.scrollHeight);
  const nav = document.querySelector("[data-testid=ws-nav]");
  const bar = nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().top : window.innerHeight;
  const main = document.getElementById("ws-main")!;
  let bottom = 0;
  let what = "";
  for (const el of Array.from(main.querySelectorAll<HTMLElement>("*"))) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (r.height === 0 || s.visibility === "hidden" || s.position === "fixed" || el.closest(".sr-only, [role=dialog]")) continue;
    if (r.bottom > bottom) {
      bottom = r.bottom;
      what = el.dataset.testid ?? el.tagName.toLowerCase();
    }
  }
  return { bottom: Math.round(bottom), bar: Math.round(bar), what };
}

function audit(viewport?: { width: number; height: number }) {
  if (viewport) test.use({ viewport });
  for (const ws of WORKSPACES) {
    test(`${ws.name}: every menu page opens from the menu, fits the screen and ends above the bottom bar`, async ({ page }) => {
      test.setTimeout(150_000);
      await start(page, ws);
      const check = async (where: string) => {
        await settled(page);
        const s = await page.evaluate(sideways);
        expect(s.over, `${ws.name} ${where}: page no wider than the screen (${s.out.join(", ")})`).toBeLessThanOrEqual(0);
        expect(s.out, `${ws.name} ${where}: nothing sticks out to the right`).toEqual([]);
        const e = await page.evaluate(endOfPage);
        expect(e.bottom, `${ws.name} ${where}: the last part (${e.what}) ends above the bottom bar (${e.bar})`).toBeLessThanOrEqual(e.bar);
        await page.evaluate(() => window.scrollTo(0, 0));
      };
      const inPage: string[] = [];
      for (const { id, kids } of await menuItems(page)) {
        await pressItem(page, id);
        await check(id);
        for (const k of kids) {
          if (await pressPage(page, id, k)) await check(`${id} > ${k}`);
          else inPage.push(k);
        }
      }
      test.info().annotations.push({ type: "opened from inside a page", description: inPage.join(" ") || "none" });
    });
  }
}

test.describe("short phone 390x664", { tag: "@m10-sizes" }, () => audit({ width: 390, height: 664 }));
test.describe("phone 390x844", { tag: "@m10-sizes" }, () => audit({ width: 390, height: 844 }));
test.describe("this project's own screen", { tag: "@m10-native" }, () => audit());
