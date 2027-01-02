// M10 final (UI track), on the demo environment (PGlite with the real migrations and seed, synthetic data only):
// 1. the Terms of Use and the Privacy Notice: from the landing footer, the patient and family Profile, in EN/TE/HI;
// 2. the restyled About this medicine (p-med-info) and Prescription photo (p-rx-photo) screens;
// 3. every menu page and group page of the five workspaces, plus the landing and the two legal pages: axe-core
//    (WCAG 2.0/2.1 A and AA rules) finds nothing serious or critical, no text under 14 px (charts excepted), no
//    text cut off with an ellipsis, and the brand is "MedBridge" alone ("MedBridge AI" and "Powered by RSPRS AI"
//    nowhere a person can see or hear: text, names of controls, titles, placeholders, the page title).
// The sign-in screens' links are checked on the patient page of the production build (mocked API) in the last test.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { pinClock } from "./clock";
import { expectInView } from "./inView";
import { openTab } from "./nav";
import { openRecords } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
const PROD = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 4178)}/`;
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const RX = path.join(path.dirname(fileURLToPath(import.meta.url)), "../e2e-v2/fixtures/rx");
// the CSP meta tag of the builds would refuse the injected axe script; the pages' own behaviour is unchanged
test.use({ baseURL: DEMO, bypassCSP: true });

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

/** axe-core on the whole document: the serious and critical findings of the WCAG 2.0 and 2.1 A and AA rules. */
async function axeSerious(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  const found = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(" ")}`);
  });
  return found;
}

/** What a person can see or hear on the page: visible text, names and titles of visible elements, the page title. */
async function brandProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // on one line: "Ask MedBridge" above a small grey technical name ("ai.ask.personal") is not the old brand
    const bad = /MedBridge[ \u00a0]+AI\b|Powered[ \u00a0]+by[ \u00a0]+RSPRS/i;
    const out: string[] = [];
    if (bad.test(document.title)) out.push(`title: ${document.title}`);
    if (bad.test(document.body.innerText)) out.push(`text: ${(document.body.innerText.match(new RegExp(`.{0,30}(${bad.source}).{0,30}`, "i")) ?? [""])[0]}`);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[aria-label],[title],[alt],[placeholder]"))) {
      if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
      for (const a of ["aria-label", "title", "alt", "placeholder"]) {
        const v = el.getAttribute(a);
        if (v && bad.test(v)) out.push(`${a}: ${v}`);
      }
    }
    return out;
  });
}

/** Text under 14 px (SVG chart labels excepted: D-L1 floor 12) and text cut off with an ellipsis. */
async function sizeAndCutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out = new Set<string>();
    const label = (e: Element) => (e.closest("[data-testid]")?.getAttribute("data-testid") ?? e.tagName.toLowerCase());
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent?.trim() || el.closest("svg, option, [aria-hidden=true], .sr-only")) continue;
      if (typeof el.checkVisibility === "function" && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const s = getComputedStyle(el);
      if (parseFloat(s.fontSize) < 13.95) out.add(`small ${s.fontSize} ${label(el)}: "${n.textContent.trim().slice(0, 30)}"`);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const s = getComputedStyle(el);
      if (s.textOverflow !== "ellipsis" || s.overflow === "visible") continue;
      if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
      if (el.scrollWidth > el.clientWidth + 1 && el.innerText.trim()) out.add(`cut ${label(el)}: "${el.innerText.trim().slice(0, 30)}"`);
    }
    // the phone's bottom bar: every label fits its slot at 14 px (nothing runs into the next item)
    for (const sp of Array.from(document.querySelectorAll<HTMLElement>("[data-testid=ws-nav] > div > button > span"))) {
      const slot = sp.parentElement!.getBoundingClientRect();
      const r = sp.getBoundingClientRect();
      if (r.width > 0 && (r.left < slot.left - 1 || r.right > slot.right + 1)) out.add(`cut bottom bar: "${sp.innerText.trim()}" ${Math.round(r.width)} px in a ${Math.round(slot.width)} px slot`);
    }
    return [...out];
  });
}

async function wholePage(page: Page, where: string, found: string[]) {
  await settled(page);
  for (const p of await axeSerious(page)) found.push(`${where}: axe ${p}`);
  for (const p of await brandProblems(page)) found.push(`${where}: brand ${p}`);
  for (const p of await sizeAndCutProblems(page)) found.push(`${where}: ${p}`);
}

test.describe("M10 final UI", () => {
  test.describe.configure({ timeout: 240_000 });

  for (const ws of WORKSPACES) {
    test(`${ws.name}: axe 0 serious or critical, 14 px text, nothing cut off, MedBridge brand only, on every page; Home in Telugu and Hindi`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await start(page, ws);
      const found: string[] = [];
      const checked: string[] = [];
      for (const { id, kids } of await menuItems(page)) {
        await pressItem(page, id);
        await wholePage(page, id, found);
        checked.push(id);
        for (const k of kids) {
          if (await pressPage(page, id, k)) {
            await wholePage(page, `${id} > ${k}`, found);
            checked.push(`${id}>${k}`);
          }
        }
      }
      const first = (await menuItems(page))[0].id;
      for (const lang of ["te", "hi"]) {
        await page.getByTestId(ws.lang).selectOption(lang);
        await pressItem(page, first);
        await wholePage(page, `${lang} ${first}`, found);
      }
      await page.getByTestId(ws.lang).selectOption("en");
      test.info().annotations.push({ type: "pages checked", description: checked.join(" ") });
      expect(checked.length).toBeGreaterThan(3);
      expect(found).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test("landing footer opens the Terms of Use and the Privacy Notice in English, Telugu and Hindi; axe, sizes and brand on all three pages", async ({ page }) => {
    const found: string[] = [];
    await page.goto("./welcome.html");
    await expect(page.getByTestId("landing-title")).toBeVisible({ timeout: 30_000 });
    await wholePage(page, "landing", found);
    await page.getByTestId("landing-legal-terms").click();
    await expect(page.getByTestId("legal-page")).toHaveAttribute("data-doc", "terms");
    await expect(page).toHaveURL(/welcome\.html#terms$/);
    await expect(page.getByTestId("legal-title")).toHaveText("Terms and Conditions"); // WS2: the six policies
    await expect(page.getByTestId("legal-title")).toBeFocused();
    await expectInView(page.getByTestId("legal-title"));
    await expect(page).toHaveTitle("MedBridge: Terms and Conditions");
    await expect(page.getByTestId("legal-section")).toHaveCount(13);
    await wholePage(page, "terms en", found);
    for (const [lang, title] of [["te", "నిబంధనలు మరియు షరతులు"], ["hi", "नियम और शर्तें"]] as const) {
      await page.getByTestId("legal-lang").selectOption(lang);
      await expect(page.getByTestId("legal-title")).toHaveText(title);
      await wholePage(page, `terms ${lang}`, found);
    }
    await page.getByTestId("legal-lang").selectOption("en");
    // WS2: the policy page's footer carries the six links; the Privacy Policy, marked as a draft under legal review (D4)
    await page.getByTestId("legal-footer-privacy").click();
    await expect(page).toHaveURL(/welcome\.html#privacy$/);
    await expect(page.getByTestId("legal-title")).toHaveText("Privacy Policy");
    await expect(page.getByTestId("legal-section")).toHaveCount(12);
    await expect(page.getByTestId("legal-status")).toHaveText("Draft under legal review");
    await expect(page.getByTestId("legal-page")).not.toContainText(/lawyer|AI-written|HIPAA|DPDP|ABDM|complian/i);
    await wholePage(page, "privacy en", found);
    // Back to home, then straight to an address with the hash (a link from the sign-in page)
    await page.getByTestId("legal-back").click();
    await expect(page.getByTestId("landing-title")).toBeVisible();
    await page.goto("./welcome.html#privacy");
    await expect(page.getByTestId("legal-title")).toHaveText("Privacy Policy");
    for (const id of ["legal-back", "legal-footer-terms", "legal-lang"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box!.height, id).toBeGreaterThanOrEqual(44);
    }
    expect(found).toEqual([]);
  });

  test("patient and family Profile open the Terms and the Privacy Notice as screens with a back arrow", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await start(page, WORKSPACES[0]);
    await openTab(page, "account");
    await expect(page.getByTestId("pa-profile")).toBeVisible();
    await page.getByTestId("pa-profile-terms").click();
    await expect(page.getByTestId("pa-legal-terms")).toBeVisible();
    await expect(page.getByTestId("page-title")).toHaveText("Terms and Conditions");
    await expect(page.getByTestId("page-title")).toBeFocused();
    await expect(page.getByTestId("legal-terms")).toContainText("not an emergency service");
    await page.getByTestId("legal-open-privacy").click();
    await expect(page.getByTestId("page-title")).toHaveText("Privacy Policy");
    await page.getByTestId("pa-back").click();
    await expect(page.getByTestId("pa-profile")).toBeVisible();
    await page.getByTestId("pa-profile-privacy-notice").click();
    await expect(page.getByTestId("pa-legal-privacy")).toContainText("not sent to any AI service");
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("page-title")).toHaveText("गोपनीयता नीति");
    await page.getByTestId("pa-lang").selectOption("en");
    // family
    await page.goto("./#/w/family");
    await expect(page.getByTestId("ws-nav")).toBeVisible({ timeout: 45_000 });
    await openTab(page, "profile");
    await page.getByTestId("fam-profile-terms").click();
    await expect(page.getByTestId("fam-legal-terms")).toBeVisible();
    await expect(page.locator("#fam-legal-title")).toBeFocused();
    await page.getByTestId("legal-open-privacy").click();
    await expect(page.getByTestId("fam-legal-privacy")).toBeVisible();
    await page.getByTestId("fam-legal-back").click();
    await expect(page.getByTestId("fam-profile")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("About this medicine (p-med-info): its own view with the name, the label parts, sources, the safety box; Back returns to the medicine", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await start(page, WORKSPACES[0]);
    await openRecords(page, "medicines");
    const card = page.getByTestId("med-card").first();
    const name = (await card.getByTestId("med-card-name").innerText()).trim();
    await card.getByTestId("med-learn").click();
    const info = page.getByTestId("med-info-screen");
    await expect(info).toBeVisible();
    await expect(page.getByTestId("med-list")).toHaveCount(0); // the list gives way to the medicine
    await expect(page.getByTestId("med-info-title")).toContainText(name);
    await expect(page.getByTestId("med-info-title")).toBeFocused();
    await expectInView(page.getByTestId("med-info-title"));
    await expect(page.getByTestId("med-name-only")).toHaveText("Only the medicine name is looked up, never your name or details.");
    await expect(page.getByTestId("med-info-safety")).toContainText("Ask your doctor before changing or stopping any medicine.");
    // the look-up ends in one of its states (found with sources, not found, or not available), never stuck loading
    await expect(info.locator("[data-testid=med-sources], [data-testid=med-not-found], [data-testid=med-error]").first()).toBeVisible({ timeout: 30_000 });
    if (await page.getByTestId("med-sources").count()) {
      await expect(page.getByTestId("med-sources").locator("a").first()).toHaveAttribute("target", "_blank");
      await expect(info.locator("h3").first()).toBeVisible();
    }
    const found: string[] = [];
    await wholePage(page, "med-info", found);
    await page.getByTestId("med-info-back").click();
    await expect(page.getByTestId("med-list")).toBeVisible();
    await expect(card.getByTestId("med-learn")).toBeFocused();
    expect(found).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("Prescription photo (p-rx-photo): one row to start, Photo taken with Retake, Medicines found, unclear lines unticked with Check, Add N medicines counts the ticks", async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await start(page, WORKSPACES[0]);
    await openRecords(page, "medicines");
    const photo = page.getByTestId("rx-photo");
    await expect(photo).toContainText("Read a prescription photo");
    await expect(photo).toContainText("Read on this phone, not uploaded");
    expect((await photo.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("rx-file").setInputFiles(path.join(RX, "clear.png"));
    await expect(page.getByTestId("rx-review")).toBeVisible({ timeout: 180_000 });
    await expect(page.getByTestId("rx-photo")).toHaveCount(0);
    await expect(page.getByTestId("rx-taken")).toContainText("Photo taken");
    await expect(page.getByTestId("rx-on-device")).toContainText("not uploaded");
    await expect(page.getByTestId("rx-retake")).toBeVisible();
    await expect(page.getByTestId("rx-review").getByRole("heading", { name: "Medicines found" })).toBeVisible();
    const rows = page.getByTestId("rx-candidate");
    const n = await rows.count();
    expect(n).toBeGreaterThan(1);
    // a line that did not read clearly carries "Check" and starts unticked; a clear line starts ticked
    for (let i = 0; i < n; i++) {
      const r = rows.nth(i);
      const unsure = (await r.getAttribute("data-uncertain")) === "true";
      await expect(r.getByTestId("rx-check-chip")).toHaveCount(unsure ? 1 : 0);
      if (unsure) await expect(r.getByTestId("rx-on")).not.toBeChecked();
      else await expect(r.getByTestId("rx-on")).toBeChecked();
    }
    const ticked = async () => rows.evaluateAll((els) => els.filter((e) => (e.querySelector("[data-testid=rx-on]") as HTMLInputElement).checked).length);
    const add = page.getByTestId("rx-add");
    const label = (k: number) => (k === 1 ? "Add 1 medicine" : k > 1 ? `Add ${k} medicines` : "Add ticked medicines");
    await expect(add).toHaveText(label(await ticked()));
    await rows.first().getByTestId("rx-on").uncheck();
    await expect(add).toHaveText(label(await ticked()));
    await rows.first().getByTestId("rx-on").check();
    await expect(add).toHaveText(label(await ticked()));
    // the title of a card follows the corrected name and strength
    await rows.first().getByTestId("rx-strength").fill("500 mg");
    await expect(rows.first().getByTestId("rx-title")).toContainText("500 mg");
    const found: string[] = [];
    await wholePage(page, "rx-review", found);
    // Cancel goes back to the one row
    await page.getByTestId("rx-cancel").click();
    await expect(page.getByTestId("rx-photo")).toBeVisible();
    expect(found).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe("sign-in screens link the Terms and the Privacy Notice", () => {
  test.use({ baseURL: PROD });
  test("patient page sign-in (production build): both links, 44 px, to welcome.html", async ({ page }) => {
    await page.route("**/api/v2/**", (r) => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ detail: { code: "unauthenticated", message: "Sign in." } }) }));
    await page.goto("./patient.html");
    const links = page.getByTestId("signin-legal");
    await expect(links).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("signin-legal-terms")).toHaveAttribute("href", "/welcome.html#terms");
    await expect(page.getByTestId("signin-legal-privacy")).toHaveAttribute("href", "/welcome.html#privacy");
    for (const id of ["signin-legal-terms", "signin-legal-privacy"]) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("signin-legal-terms").click();
    await expect(page.getByTestId("legal-title")).toHaveText("Terms and Conditions"); // WS2: the six policies
  });
});
