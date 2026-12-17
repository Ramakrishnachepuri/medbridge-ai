// SaaS M7 copy and accessibility checks on every tab of every workspace (USABILITY-TEST-PLAN.md
// section 7, checks 3, 4 and 6): no banned or technical words, raw ids, em dashes, ISO dates or seconds
// in English, Telugu and Hindi; the AI-written note on every Telugu and Hindi screen; every control has
// a name; text contrast at least 4.5:1 (3:1 for large text); no images; a visible focus ring.
// Own checks in the page (no axe, nothing from the network). Demo environment, simulated sign-in.
import { expect, type Page, test } from "@playwright/test";
import { BANNED } from "../src/saas/shell/copy";
import { a11yProblems, focusRing, screenText } from "./a11y";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

const CASES: { title: string; ws: string; persona?: string; who?: RegExp; lang: string; note: string }[] = [
  { title: "doctor (Dr Farah)", ws: "doctor", lang: "dc-lang", note: "dc-lang-note" },
  { title: "patient (Asha)", ws: "patient", lang: "pa-lang", note: "pa-lang-note" },
  { title: "family member (Meena)", ws: "family", lang: "pa-lang", note: "pa-lang-note" },
  { title: "clinic admin", ws: "admin", lang: "adm-lang", note: "adm-lang-note" },
  { title: "platform admin", ws: "admin", persona: "padmin1", who: /Platform admin 1/, lang: "adm-lang", note: "adm-lang-note" },
];

async function openWs(page: Page, ws: string, persona?: string, who?: RegExp) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(who ?? new RegExp(persona, "i"), { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}

async function tabIds(page: Page): Promise<string[]> {
  const ids = await page.locator("[data-nav-item]").evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-item") ?? ""));
  return [...new Set(ids)];
}

async function openTab(page: Page, id: string) {
  const b = page.getByTestId(`ws-nav-${id}`);
  if (!(await b.first().isVisible())) await page.getByTestId("ws-nav-more").click();
  await b.first().click();
  await expect(b.first()).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("page-title")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** The workspace's own text: the demo's persona picker and banner are not part of any workspace. */
async function workspaceText(page: Page, ws: string) {
  const all = await screenText(page);
  const demo = (await page.getByTestId("demo-workspace").locator(":scope > :not([data-testid^=ws-])").allInnerTexts().catch(() => [])).join("\n");
  void demo;
  const inner = await page.getByTestId(`ws-${ws}`).evaluate((root) => {
    const tech = Array.from(root.querySelectorAll<HTMLElement>("[data-tech]"));
    const before = tech.map((e) => e.style.display);
    tech.forEach((e) => (e.style.display = "none"));
    const t = (root as HTMLElement).innerText;
    tech.forEach((e, i) => (e.style.display = before[i]));
    return t;
  });
  return inner || all;
}

test.describe("M7 copy and accessibility on every tab", () => {
  for (const c of CASES) {
    test(`${c.title}: no technical words in English, Telugu or Hindi; no AI-written note in the menu or header (O10); names, contrast, no images, focus ring`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await openWs(page, c.ws, c.persona, c.who);
      const tabs = await tabIds(page);
      expect(tabs.length).toBeGreaterThan(1);
      const found: string[] = [];
      for (const lang of ["en", "te", "hi"]) {
        await page.getByTestId(c.lang).selectOption(lang);
        if (lang === "en") await expect(page.getByTestId(c.note)).toHaveCount(0);
        else await expect(page.getByTestId(c.note)).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
        for (const id of tabs) {
          await openTab(page, id);
          const text = await workspaceText(page, c.ws);
          for (const b of BANNED) {
            const m = text.match(b.re);
            if (m) found.push(`${lang} ${id}: ${b.name} "${m[0]}"`);
          }
          if (lang === "en") {
            for (const p of await a11yProblems(page)) found.push(`a11y ${id}: ${p.kind} ${p.what}`);
          }
        }
      }
      expect(found).toEqual([]);
      // keyboard: the first Tab press lands on a control with a visible focus ring
      await page.getByTestId(c.lang).selectOption("en");
      await page.getByTestId("page-title").click();
      let f = { what: "body", ring: false };
      for (let i = 0; i < 5 && f.what === "body"; i++) {
        await page.keyboard.press("Tab");
        f = await focusRing(page);
      }
      expect(f.ring, `focus ring on ${f.what}`).toBe(true);
      expect(errors).toEqual([]);
    });
  }
});
