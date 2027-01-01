// M10 Phase 4 accessibility: the redesigned screens, not only the level-1 tabs saas-m7-copy-a11y covers.
// Every menu item AND every page of a menu group (patient Profile rows, family and doctor groups, clinic Team
// and Settings, platform Settings with the Activity log) of the five workspaces, opened with a real press, plus
// the landing page: every visible control has an accessible name, every visible text meets WCAG AA contrast
// against its background, and no photo or image is drawn (O6, initials only). The same check (e2e-saas/a11y.ts)
// in English, then the Home of each workspace again in Telugu and Hindi. Desktop Chromium at 1440x900 and
// 390x844 (tag @m10-sizes). Demo environment, synthetic data only.
import { expect, type Page, test } from "@playwright/test";
import { a11yProblems } from "./a11y";
import { pinClock } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

type Ws = { name: string; id: "patient" | "family" | "doctor" | "admin"; persona?: string; who?: RegExp; lang: string };
const WORKSPACES: Ws[] = [
  { name: "patient", id: "patient", lang: "pa-lang" },
  { name: "family", id: "family", lang: "pa-lang" },
  { name: "doctor", id: "doctor", lang: "dc-lang" },
  { name: "clinic admin", id: "admin", lang: "adm-lang" },
  { name: "platform admin", id: "admin", persona: "padmin1", who: /Platform admin 1/i, lang: "adm-lang" },
];

async function start(page: Page, ws: Ws) {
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
}

async function menuItems(page: Page): Promise<{ id: string; kids: string[] }[]> {
  const items = page.getByTestId("ws-nav").locator("[data-nav-item]");
  await expect.poll(() => items.count(), { timeout: 45_000 }).toBeGreaterThan(2);
  const raw = await items.evaluateAll((els) => els.map((e) => [e.getAttribute("data-nav-item") ?? "", e.getAttribute("data-nav-children") ?? ""] as const));
  return raw.map(([id, kids]) => ({ id, kids: kids.split(/\s+/).filter(Boolean) }));
}

async function pressItem(page: Page, id: string) {
  const b = page.getByTestId("ws-nav").locator(`[data-nav-item="${id}"]`);
  if (!(await b.isVisible())) await page.getByTestId("ws-nav-more").click();
  await b.click();
  await expect(b).toHaveAttribute("aria-current", "page");
}

/** A group page through its switch button or its row on the group's first page; false when it opens only from inside a page. */
async function pressPage(page: Page, group: string, id: string): Promise<boolean> {
  await pressItem(page, group);
  await settled(page);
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

/** Every part of the page is checked, not only the first screen: scrolled through, the check runs at each screenful. */
async function problemsOnWholePage(page: Page): Promise<string[]> {
  const out = new Set<string>();
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  const vh = page.viewportSize()?.height ?? 900;
  for (let y = 0; y < h; y += vh) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    for (const p of await a11yProblems(page)) out.add(`${p.kind} ${p.what}`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  return [...out];
}

function suite(viewport: { width: number; height: number }) {
  test.use({ viewport });
  for (const ws of WORKSPACES) {
    test(`${ws.name}: every menu page and group page has named controls, AA contrast and no images; Home in Telugu and Hindi too`, async ({ page }) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await start(page, ws);
      const found: string[] = [];
      const check = async (where: string) => {
        await settled(page);
        for (const p of await problemsOnWholePage(page)) found.push(`${where}: ${p}`);
      };
      const checked: string[] = [];
      for (const { id, kids } of await menuItems(page)) {
        await pressItem(page, id);
        await check(id);
        checked.push(id);
        for (const k of kids) {
          if (await pressPage(page, id, k)) {
            await check(`${id} > ${k}`);
            checked.push(`${id}>${k}`);
          }
        }
      }
      const first = (await menuItems(page))[0].id;
      for (const lang of ["te", "hi"]) {
        await page.getByTestId(ws.lang).selectOption(lang);
        await pressItem(page, first);
        await check(`${lang} ${first}`);
      }
      await page.getByTestId(ws.lang).selectOption("en");
      test.info().annotations.push({ type: "pages checked", description: checked.join(" ") });
      expect(checked.length).toBeGreaterThan(3);
      expect(found).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test("landing: named controls, AA contrast, only self-hosted pictures with alt text (WS2), in English, Telugu and Hindi", async ({ page }) => {
    await page.goto("./welcome.html");
    await expect(page.getByTestId("landing-title")).toBeVisible({ timeout: 30_000 });
    const found: string[] = [];
    for (const lang of ["en", "te", "hi"]) {
      await page.getByTestId("landing-lang").click(); await page.getByTestId(`landing-lang-option-${lang}`).click(); // WS2 17:33 CST: language listbox
      // WS2 (owner 2026-12-31 15:41 and 17:33 CST) supersedes O6 on the public home page only: licensed photographs
      // and real product screens are allowed there, each self-hosted under /home/ with a real alt text (checked below);
      // every other finding still counts, and the workspaces above keep the no-image rule
      for (const p of await problemsOnWholePage(page)) if (!/^image /.test(p)) found.push(`${lang}: ${p}`);
      const imgs = await page.locator("img").evaluateAll((els) => els.map((e) => ({ src: (e as HTMLImageElement).getAttribute("src") ?? "", alt: (e as HTMLImageElement).alt })));
      for (const i of imgs) {
        if (!/^\/home\/[a-z0-9-]+\.webp$/.test(i.src)) found.push(`${lang}: image not from /home/: ${i.src}`);
        if (i.alt.trim().length < 10) found.push(`${lang}: image without a real alt text: ${i.src}`);
      }
    }
    expect(found).toEqual([]);
  });
}

test.describe("desktop 1440x900", { tag: "@m10-sizes" }, () => suite({ width: 1440, height: 900 }));
test.describe("phone 390x844", { tag: "@m10-sizes" }, () => suite({ width: 390, height: 844 }));
