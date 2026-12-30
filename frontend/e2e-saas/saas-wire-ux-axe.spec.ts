// wire-ux 11.14: axe-core (WCAG 2.0 and 2.1 A and AA rules) on every menu item and every page of a menu group of all
// five workspaces (patient, family, doctor, clinic admin, platform admin), each in English, Telugu and Hindi, on desktop
// Chromium and Pixel 7. Demo environment build (dist-demoenv: PGlite, real migrations and RLS), synthetic data only.
// The language is chosen first with the workspace's own language picker, so every page is checked in that language,
// and the page language (html lang) must follow it. Each page is opened with a real press, the way a person opens it,
// and checked once it has settled. Any axe violation, whatever its impact, fails the test; no rule is turned off.
// Builds on P5.T (saas-p5t-a11y-language.spec.ts: the same axe run, now in ./axe) and M10 Phase 4
// (saas-m10-p4-a11y.spec.ts: the same walk through the menu and its groups, with ./nav openTab for the menu items).
import { expect, type Page, test } from "@playwright/test";
import { axeViolations } from "./axe";
import { pinClock } from "./clock";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO, bypassCSP: true });

type Lang = "en" | "te" | "hi";
type Ws = { name: string; id: "patient" | "family" | "doctor" | "admin"; persona?: string; who?: RegExp; lang: string };
const WORKSPACES: Ws[] = [
  { name: "patient", id: "patient", lang: "pa-lang" },
  { name: "family", id: "family", lang: "pa-lang" },
  { name: "doctor", id: "doctor", lang: "dc-lang" },
  { name: "clinic admin", id: "admin", lang: "adm-lang" },
  { name: "platform admin", id: "admin", persona: "padmin1", who: /Platform admin 1/i, lang: "adm-lang" },
];

async function start(page: Page, ws: Ws, lang: Lang) {
  await pinClock(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws.id}`);
  await expect(page.getByTestId("ws-nav")).toBeVisible({ timeout: 45_000 });
  if (ws.persona) {
    await page.getByTestId("demo-persona").selectOption(ws.persona);
    await expect(page.getByTestId("ws-user")).toContainText(ws.who!, { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
  if (lang !== "en") await page.getByTestId(ws.lang).selectOption(lang);
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(lang);
}

async function menuItems(page: Page): Promise<{ id: string; kids: string[] }[]> {
  const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
  await expect.poll(() => items.count(), { timeout: 45_000 }).toBeGreaterThan(2);
  const raw = await items.evaluateAll((els) => els.map((e) => [e.getAttribute("data-nav-item") ?? "", e.getAttribute("data-nav-children") ?? ""] as const));
  return raw.map(([id, kids]) => ({ id, kids: kids.split(/\s+/).filter(Boolean) }));
}

/** The More sheet holds the items a phone's bar has no room for; a person closes it before reading the page. */
async function closeMore(page: Page) {
  const more = page.getByTestId("ws-nav-more");
  if ((await more.count()) && (await more.getAttribute("aria-expanded")) === "true") await more.click();
}

/** A group page through its switch button or its row on the group's first page, or the group's first page itself (the
 * patient Profile group opens on its Account page); false when it opens only from inside a page. */
async function pressPage(page: Page, group: string, id: string): Promise<boolean> {
  await openTab(page, group);
  await settled(page);
  if (await page.locator(`[data-open-tab="${id}"]`).first().isVisible()) return true;
  const sw = page.getByTestId(`ws-nav-${id}`);
  const row = page.locator(`[data-nav-open="${id}"]`).locator("button").first();
  if (await sw.isVisible()) {
    await sw.click();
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

async function settled(page: Page) {
  let last = -1;
  await expect.poll(async () => {
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    const same = h === last;
    last = h;
    return same;
  }, { intervals: [300, 300, 400, 500], timeout: 15_000 }).toBe(true);
}

test.describe("wire-ux 11.14 axe: every menu and group page of the five workspaces in English, Telugu and Hindi", () => {
  for (const ws of WORKSPACES) {
    for (const lang of ["en", "te", "hi"] as const) {
      test(`${ws.name} in ${lang}: no axe violation on any menu or group page`, async ({ page }) => {
        test.setTimeout(180_000);
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await start(page, ws, lang);
        const found: string[] = [];
        const checked: string[] = [];
        const notReached: string[] = [];
        const check = async (where: string) => {
          await closeMore(page);
          await settled(page);
          expect(await page.evaluate(() => document.documentElement.lang), where).toBe(lang);
          for (const v of await axeViolations(page)) found.push(`${where}: ${v.impact} ${v.id} ${v.targets.join(" ")}`);
          checked.push(where);
        };
        for (const { id, kids } of await menuItems(page)) {
          await openTab(page, id);
          await check(id);
          for (const k of kids) {
            if (k === id) continue;
            if (await pressPage(page, id, k)) await check(`${id}>${k}`);
            else notReached.push(`${id}>${k}`);
          }
        }
        test.info().annotations.push({ type: "pages checked", description: checked.join(" ") });
        expect(notReached, "every page of every menu group is reached").toEqual([]);
        expect(checked.length).toBeGreaterThan(3);
        expect(found).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }
});
