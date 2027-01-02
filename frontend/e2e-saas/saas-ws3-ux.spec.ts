// WS3 UX and accessibility (owner production UAT 2026-12-31; PLAN.md WS3, decisions D6 and D7) on the demo environment
// build (PGlite with the real migrations and the synthetic seed), desktop Chromium and Pixel 7:
// * N5.1, N5.2: the text size A-, A, A+ in Profile and settings of all five workspaces, kept on this device across a
//   reload; at Large on a 320 px wide screen nothing scrolls sideways and no button is cut, in English, Telugu and
//   Hindi; every step and the Profile and settings button are at least 44 px; axe finds nothing.
// * N4.1: no My roles button in the header; My roles is in Profile and settings (and the Profile page row opens it).
// * N8.1, N8.2: the report screen shows every value's existing explanation without a click, and a summary block.
// * N15.2: the doctor search with no match offers Show all doctors; a place with no open times offers another doctor.
// * N16.2: the Platform Admin row panel says what each action does.
// Screenshots are taken when WS3_SHOTS is set (local review only), into each test's own output folder. Synthetic people only.
import { expect, type Locator, type Page, test, type TestInfo } from "@playwright/test";
import { axeViolations } from "./axe";
import { pinClock } from "./clock";
import { pageOverflow } from "./inView";
import { openTab } from "./nav";
import { openDoctors, openRecords } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO, bypassCSP: true });
const SHOTS = process.env.WS3_SHOTS;
/** The My roles heading in Profile and settings (rolesText.ts rolesButton). */
const MY_ROLES = { en: "My roles", te: "నా పాత్రలు", hi: "मेरी भूमिकाएँ" } as const;

type Lang = "en" | "te" | "hi";
type Ws = { name: string; id: "patient" | "family" | "doctor" | "admin"; persona?: string; who?: RegExp; lang: string; ready: string };
const WORKSPACES: Ws[] = [
  { name: "patient", id: "patient", lang: "pa-lang", ready: "pa-home" },
  { name: "family", id: "family", lang: "pa-lang", ready: "page-title" },
  { name: "doctor", id: "doctor", lang: "dc-lang", ready: "page-title" },
  { name: "clinic-admin", id: "admin", lang: "adm-lang", ready: "page-title" },
  { name: "platform-admin", id: "admin", persona: "padmin1", who: /Platform admin 1/i, lang: "adm-lang", ready: "page-title" },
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
  await expect(page.getByTestId(ws.ready).first()).toBeVisible({ timeout: 45_000 });
}
async function setLang(page: Page, ws: Ws, lang: Lang) {
  await page.getByTestId(ws.lang).selectOption(lang);
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(lang);
}
const at44 = async (l: Locator, what: string) => {
  const b = (await l.boundingBox())!;
  expect(b.height, `${what} height`).toBeGreaterThanOrEqual(44);
  expect(b.width, `${what} width`).toBeGreaterThanOrEqual(44);
};
async function openProfile(page: Page) {
  await page.getByTestId("ws-profile-button").click();
  await expect(page.getByTestId("ws-profile-menu")).toBeVisible();
}
async function closeSheet(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("ws-profile-menu")).toHaveCount(0);
}
/** Buttons of the page cut sideways (their words wider than the button). */
const cutButtons = (page: Page) =>
  page.locator("[data-workspace] button:visible").evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.getAttribute("data-testid") ?? b.textContent?.slice(0, 30)));
// Each test writes only under its own output folder (e2eIsolation); page.screenshot makes the folder itself.
async function shot(page: Page, info: TestInfo, name: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: info.outputPath(`${info.project.name === "mobile" ? "mobile" : "desktop"}-${name}.png`), fullPage: false });
}

test.describe("WS3 text size and Profile and settings in every workspace (N5.1, N5.2, N4.1)", () => {
  for (const ws of WORKSPACES) {
    test(`${ws.name}: A-, A, A+ in Profile and settings, kept across a reload, no My roles button in the header; axe clean`, async ({ page }, info) => {
      await start(page, ws);
      await expect(page.getByTestId("ws-roles-button")).toHaveCount(0);
      await expect(page.getByTestId("ws-header").getByTestId("ws-roles")).toHaveCount(0);
      await at44(page.getByTestId("ws-profile-button"), "Profile and settings");
      const title = page.getByTestId("page-title").first();
      const before = await title.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
      await openProfile(page);
      await expect(page.getByTestId("ws-roles")).toBeVisible();
      await expect(page.getByTestId("ws-text-size").getByRole("radio")).toHaveText(["A-", "A", "A+"]);
      for (const s of ["small", "default", "large"]) await at44(page.getByTestId(`ws-text-size-${s}`), `step ${s}`);
      await expect(page.getByTestId("ws-text-size-default")).toHaveAttribute("aria-checked", "true");
      await page.getByTestId("ws-text-size-large").click();
      await expect(page.getByTestId("ws-text-size-large")).toHaveAttribute("aria-checked", "true");
      await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
      expect(await axeViolations(page)).toEqual([]);
      await shot(page, info, `${ws.name}-profile-large-en`);
      await closeSheet(page);
      expect(await title.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(before);
      expect(await page.evaluate(() => localStorage.getItem("mb.textsize"))).toBe("large");
      await page.reload();
      await expect(page.getByTestId("ws-nav")).toBeVisible({ timeout: 45_000 });
      await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
      await openProfile(page);
      await page.getByTestId("ws-text-size-small").click();
      await expect(page.locator("html")).toHaveAttribute("data-text-size", "small");
      await page.getByTestId("ws-text-size-default").click();
      await expect(page.locator("html")).not.toHaveAttribute("data-text-size", /.+/);
      expect(await page.evaluate(() => localStorage.getItem("mb.textsize"))).toBeNull();
    });

    test(`${ws.name}: at Large on a 320 px screen nothing scrolls sideways or is cut, and A-, A, A+ and My roles work in Profile, English, Telugu and Hindi; axe clean`, async ({ page }, info) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addInitScript(() => localStorage.setItem("mb.textsize", "large"));
      await start(page, ws);
      await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
      for (const lang of ["en", "te", "hi"] as const) {
        if (lang !== "en") await setLang(page, ws, lang);
        await expect(page.getByTestId(ws.ready).first()).toBeVisible();
        expect(await pageOverflow(page), `${lang} overflow`).toBeLessThanOrEqual(0);
        expect(await cutButtons(page), `${lang} cut buttons`).toEqual([]);
        expect(await axeViolations(page), lang).toEqual([]);
        await expect(page.getByTestId("ws-roles-button"), `${lang} no header roles button`).toHaveCount(0);
        await openProfile(page);
        expect(await pageOverflow(page), `${lang} sheet overflow`).toBeLessThanOrEqual(0);
        // My roles sits in Profile and settings in this language, and its list loaded without an error
        await expect(page.getByTestId("ws-roles").getByRole("heading")).toHaveText(MY_ROLES[lang]);
        await expect(page.getByTestId("ws-roles-list")).not.toHaveAttribute("data-load", /^(loading|error)$/);
        await expect(page.getByTestId("ws-roles-error")).toHaveCount(0);
        // A-, A, A+ each take effect in this language; Large is left on for the next language
        await expect(page.getByTestId("ws-text-size").getByRole("radio")).toHaveText(["A-", "A", "A+"]);
        for (const s of ["small", "default", "large"]) await at44(page.getByTestId(`ws-text-size-${s}`), `${lang} step ${s}`);
        await page.getByTestId("ws-text-size-small").click();
        await expect(page.getByTestId("ws-text-size-small")).toHaveAttribute("aria-checked", "true");
        await expect(page.locator("html")).toHaveAttribute("data-text-size", "small");
        await page.getByTestId("ws-text-size-default").click();
        await expect(page.getByTestId("ws-text-size-default")).toHaveAttribute("aria-checked", "true");
        await expect(page.locator("html")).not.toHaveAttribute("data-text-size", /.+/);
        await page.getByTestId("ws-text-size-large").click();
        await expect(page.getByTestId("ws-text-size-large")).toHaveAttribute("aria-checked", "true");
        await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
        expect(await pageOverflow(page), `${lang} sheet overflow after A+`).toBeLessThanOrEqual(0);
        await shot(page, info, `${ws.name}-320-large-${lang}-profile`);
        await closeSheet(page);
      }
    });
  }

  test("patient and family Profile pages: the text size and a My roles row that opens Profile and settings", async ({ page }, info) => {
    await start(page, WORKSPACES[0]);
    await openTab(page, "account");
    await expect(page.getByTestId("pa-profile-text-size")).toBeVisible();
    await page.getByTestId("pa-profile-roles").click();
    await expect(page.getByTestId("ws-profile-menu")).toBeVisible();
    await expect(page.getByTestId("ws-role-patient")).toHaveAttribute("data-state", "open");
    await shot(page, info, "patient-profile-roles-en");
    await closeSheet(page);
    // the same My roles row in Telugu and Hindi (local review screenshots)
    for (const lang of ["te", "hi"] as const) {
      await setLang(page, WORKSPACES[0], lang);
      await page.getByTestId("pa-profile-roles").click();
      await expect(page.getByTestId("ws-profile-menu")).toBeVisible();
      expect(await axeViolations(page), lang).toEqual([]);
      await shot(page, info, `patient-profile-roles-${lang}`);
      await closeSheet(page);
    }
    await setLang(page, WORKSPACES[0], "en");
    // the demo is already started in this browser, so the family workspace opens directly
    await page.goto("./#/w/family");
    await expect(page.getByTestId("ws-nav")).toBeVisible({ timeout: 45_000 });
    await openTab(page, "profile");
    await expect(page.getByTestId("fam-text-size")).toBeVisible();
    await page.getByTestId("fam-profile-roles").click();
    await expect(page.getByTestId("ws-profile-menu")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("WS3 report explanations without a click (N8.1, N8.2)", () => {
  test("a report read from a sample file and saved: every readable value explained, the summary block once; EN, TE, HI; axe clean", async ({ page }, info) => {
    await start(page, WORKSPACES[0]);
    await openRecords(page, "upload");
    // the December 2025 sample has values in range as well as outside it, so N8.2 (normal values too) is checked
    await page.getByTestId("rep-sample-sita-2025-12-12.pdf").click();
    await expect(page.getByTestId("rv-save")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok").filter({ hasText: "Report saved" })).toBeVisible();
    const rep = page.locator('[data-testid="pa-report"][data-date="2025-12-12"]');
    await expect(rep).toHaveCount(1);
    for (const lang of ["en", "te", "hi"] as const) {
      if (lang !== "en") await setLang(page, WORKSPACES[0], lang);
      await expect(page.getByTestId("pa-value-explain")).toHaveCount(0);
      const values = rep.getByTestId("pa-value");
      const n = await values.count();
      expect(n).toBeGreaterThan(1);
      let explained = 0;
      for (let i = 0; i < n; i++) {
        const v = values.nth(i);
        const unreadable = (await v.getByTestId("pa-value-result").textContent())?.trim() === "" || (await v.locator("[data-testid=pa-explain]").count()) === 0;
        if (unreadable) continue;
        await expect(v.getByTestId("pa-explain-meaning")).not.toBeEmpty();
        explained++;
      }
      expect(explained, lang).toBeGreaterThan(0);
      await expect(rep.getByTestId("pa-report-overview")).toBeVisible();
      await expect(rep.getByTestId("pa-report-summary")).not.toBeEmpty();
      // rc2 integration (WS2 N1.4 owner decision): exactly one safety notice on the results screen, at its foot
      await expect(page.getByTestId("pa-report-safety")).toHaveCount(1);
      await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0); // rc2: no second safety line in the footer
      await expect(page.getByTestId("pa-emergency-line")).toHaveCount(1);
      await expect(rep.getByTestId("pa-report-overview").getByTestId("pa-emergency-line")).toHaveCount(0);
      expect(await axeViolations(page), lang).toEqual([]);
      await rep.getByTestId("pa-report-overview").scrollIntoViewIfNeeded();
      await shot(page, info, `patient-report-explained-${lang}`);
    }
    // a normal value is explained too (N8.2)
    await setLang(page, WORKSPACES[0], "en");
    const normal = rep.getByTestId("pa-value").filter({ has: page.getByTestId("pa-flag").filter({ hasText: "In range" }) });
    expect(await normal.count(), "the sample report has an in-range value").toBeGreaterThan(0);
    await expect(normal.first().getByTestId("pa-explain-meaning")).toContainText(/within the range printed on your report/i);
  });
});

test.describe("WS3 booking empty states (N15.2) and admin action help (N16.2)", () => {
  test("no doctor matches: Show all doctors clears the search; a place with no open times offers another doctor", async ({ page }, info) => {
    await start(page, WORKSPACES[0]);
    await openDoctors(page);
    await page.getByTestId("dir-search").fill("zzzz no such doctor");
    await expect(page.getByTestId("dir-empty")).toContainText("No doctor matches.");
    await shot(page, info, "booking-no-match-en");
    await page.getByTestId("dir-empty-action").click();
    await expect(page.getByTestId("dir-empty")).toHaveCount(0);
    await expect(page.getByTestId("pa-doctor").first()).toBeVisible();
    await expect(page.getByTestId("dir-search")).toHaveValue("");
    // Dr Farah's Vijayawada place has no open times in the seed (saas-m10-results-in-view)
    await page.getByTestId("pa-doctor").filter({ hasText: "Dr Farah" }).getByTestId("pa-doctor-times").click();
    await expect(page.getByTestId("pa-doctor-place")).toHaveCount(2);
    await page.getByTestId("pa-doctor-place").filter({ hasText: "Vijayawada" }).getByRole("button").first().click();
    await expect(page.getByTestId("pa-no-slots")).toBeVisible();
    await at44(page.getByTestId("pa-no-slots-back"), "Choose another doctor");
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, info, "booking-no-times-en");
    // the same empty state in Telugu and Hindi: its words and its way out stay, axe clean
    for (const lang of ["te", "hi"] as const) {
      await setLang(page, WORKSPACES[0], lang);
      await expect(page.getByTestId("pa-no-slots")).toBeVisible();
      await expect(page.getByTestId("pa-no-slots-back")).not.toBeEmpty();
      await at44(page.getByTestId("pa-no-slots-back"), `Choose another doctor (${lang})`);
      expect(await axeViolations(page), lang).toEqual([]);
      await shot(page, info, `booking-no-times-${lang}`);
    }
    await setLang(page, WORKSPACES[0], "en");
    await page.getByTestId("pa-no-slots-back").click();
    await expect(page.getByTestId("pa-no-slots")).toHaveCount(0);
  });

  test("Platform Admin: the row panel says what each of its actions does, EN, TE, HI; axe clean", async ({ page }, info) => {
    await start(page, WORKSPACES[4]);
    await openTab(page, "accounts");
    const acc = page.getByTestId("p41-accounts");
    await expect(acc.getByTestId("p41-accounts-row").first()).toBeVisible({ timeout: 45_000 });
    const menus = acc.getByTestId("p42-accounts-menu");
    await expect(menus.first()).toBeVisible();
    // the first row with actions (protected and own rows have none)
    let opened = false;
    for (let i = 0; i < (await menus.count()) && !opened; i++) {
      await menus.nth(i).click();
      if (await page.getByTestId("p42-accounts-help").isVisible()) opened = true;
      else await page.getByTestId("p42-accounts-panel-close").click();
    }
    expect(opened).toBe(true);
    await expect(page.getByTestId("p42-accounts-help")).toContainText("What each action does");
    await expect(page.getByTestId("p42-accounts-help-suspend")).toContainText("Nothing is deleted");
    expect(await axeViolations(page)).toEqual([]);
    await shot(page, info, "admin-actions-help-en");
    for (const lang of ["te", "hi"] as const) {
      await setLang(page, WORKSPACES[4], lang);
      await expect(page.getByTestId("p42-accounts-help")).toContainText(lang === "te" ? "ప్రతి చర్య ఏమి చేస్తుంది" : "हर कार्रवाई क्या करती है");
      expect(await axeViolations(page), lang).toEqual([]);
      await shot(page, info, `admin-actions-help-${lang}`);
    }
  });
});
