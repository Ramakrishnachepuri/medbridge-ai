// M9 parity (v1.1.1 features restored on the integrated build), demo environment (PGlite with the real
// migrations, seed and row security; a fresh database on every page load, so every test has its own data):
// * the landing page opens (EN/TE/HI, sign-in link, no em dash, no photos, nothing wider than the screen);
// * the language choice is remembered across a reload, the tabs and the other workspaces (#3);
// * the disclaimer and emergency line are in the footer of every page (#4);
// * Ask: suggested questions, one conversation with a follow-up, Clear, the clarifying question, the
//   adults-only line, the confirmed country (#24 #25 #26 #30 #43), and "From your report" with consent,
//   with every request to another host refused and none tried;
// * report explanations are read aloud in English, Telugu and Hindi (#33, faked speech);
// * Home: real trends after two reports, the upload tile, the health tools inside the workspace, and the
//   Next visit (390 px) and doctor Next up (820 px) not cramped.
import { expect, type Page, test } from "@playwright/test";
import { blockOutbound, fakeSpeaker, spoken } from "./fakes";
import { pageOverflow } from "./inView";
import { openTab } from "./nav";
import { openRecords, typeReport } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function patient(page: Page) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("pa-home")).toBeVisible();
}
async function ask(page: Page, text: string) {
  await page.getByTestId("pa-ask-input").fill(text);
  await page.getByTestId("pa-ask-submit").click();
  await expect(page.getByTestId("pa-ask-q").last()).toContainText(text);
  await expect(page.getByTestId("pa-ask-answer")).toBeVisible({ timeout: 30_000 });
}
const noEmDash = async (page: Page) => expect(await page.locator("body").innerText()).not.toContain("\u2014");
const overflow = (page: Page) => pageOverflow(page);

test.describe("M9 parity: v1.1.1 features on the integrated build", () => {
  test("the landing page opens with its sections, sign-in link and remembered language", async ({ page }) => {
    await page.goto("./welcome.html");
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page).toHaveTitle(/MedBridge/);
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
    // WS2 (2026-12-31): Get started in the hero, how it works, one section per audience with its button, and trust
    for (const id of ["landing-hero-start", "landing-how", "landing-patients", "landing-doctors", "landing-clinics", "landing-safety", "landing-footer-safety"]) await expect(page.getByTestId(id)).toBeAttached();
    await expect(page.getByTestId("landing-signin")).toHaveAttribute("href", /.+/);
    // WS2 (owner brief 15:41 CST): real product screens and two licensed photos, all from this site
    for (const src of await page.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).getAttribute("src")))) expect(src).toMatch(/^\/home\//);
    await noEmDash(page);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-te").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-ai-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await page.reload();
    await expect(page.getByTestId("landing-lang")).toHaveAttribute("data-value", "te"); // WS2 17:33 CST: language listbox
    await expect(page.locator("html")).toHaveAttribute("lang", "te");
  });

  test("the language choice is remembered on every tab and in the other workspaces", async ({ page }) => {
    await patient(page);
    await expect(page.getByTestId("pa-lang")).toHaveValue("en");
    const keys = () => page.evaluate(() => Object.keys(localStorage).sort());
    const before = await keys();
    await page.getByTestId("pa-lang").selectOption("te");
    await expect(page.getByTestId("ws-nav-records")).toHaveAttribute("aria-label", /నా ఆరోగ్య రికార్డులు/);
    // the choice adds one key, and it holds only the language code (a reload keeps it: saas-m9-parity-http)
    expect((await keys()).filter((k) => !before.includes(k))).toEqual(["mb.lang"]);
    expect(await page.evaluate(() => localStorage.getItem("mb.lang"))).toBe("te");
    await expect(page.getByTestId("pa-lang-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await expect(page.getByTestId("pa-quick-book")).toHaveText("అపాయింట్‌మెంట్ బుక్ చేయండి"); // M10 O1 Home tile, P5.3 module label
    await openTab(page, "records");
    await expect(page.getByTestId("pa-lang")).toHaveValue("te");
    await page.getByTestId("demo-ws-family").click();
    await expect(page.getByTestId("ws-family")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("pa-lang")).toHaveValue("te");
    await page.getByTestId("pa-lang").selectOption("hi");
    await page.getByTestId("demo-ws-patient").click();
    await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("pa-lang")).toHaveValue("hi");
    await expect(page.getByTestId("pa-quick-book")).toHaveText("अपॉइंटमेंट बुक करें"); // P5.3 module label
  });

  test("the disclaimer and the emergency line are in the footer of every patient and family page", async ({ page }) => {
    await patient(page);
    for (const tab of ["home", "bookings", "records", "ask", "sharing", "privacy"]) {
      await openTab(page, tab);
      if (tab === "ask") {
        // UX review (owner section 13): the Ask page shows the disclaimer, the emergency line and the country picker
        // once, next to the question box; the page footer with the same three is not drawn under it again
        const line = page.getByTestId("pa-ask-emergency-line");
        await expect(line).toHaveAttribute("data-country", "IN");
        await expect(line).toHaveText("MedBridge explains health information and does not replace a doctor. In an emergency, call 112 or 108 straight away."); // WS2 N1.4: the one safety line
        await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0);
        await expect(page.getByTestId("ws-footer-country-picker")).toHaveCount(0);
        await expect(page.getByTestId("country-picker")).toHaveCount(1);
        await expect(page.getByText("MedBridge explains health information and does not replace a doctor.")).toHaveCount(1);
        continue;
      }
      const f = page.getByTestId("ws-footer-safety");
      await expect(f).toHaveAttribute("data-country", "IN"); // Asha's profile: in India
      await expect(f).toContainText("MedBridge explains health information and does not replace a doctor."); // WS2 N1.4
      await expect(page.getByTestId("ws-footer-emergency")).toContainText("112");
      await expect(page.getByTestId("ws-footer-emergency")).toHaveText("In an emergency, call 112 or 108 straight away."); // data/emergency.json, IN
    }
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText("MedBridge स्वास्थ्य जानकारी समझाता है, डॉक्टर की जगह नहीं लेता।");
    await page.getByTestId("demo-ws-family").click();
    await expect(page.getByTestId("ws-family")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-footer-safety")).toBeVisible();
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText("MedBridge स्वास्थ्य जानकारी समझाता है, डॉक्टर की जगह नहीं लेता।"); // family keeps it
    // M16 UAT-02 (owner, 2026-12-24; replaces the UAT 2026-12-19 service-country line): a doctor's line follows
    // the country the person confirmed on this device, never India by default and never the language
    await page.evaluate(() => localStorage.setItem("mb.country", "GB"));
    await page.getByTestId("demo-ws-doctor").click();
    await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "GB");
    // UX review: the doctor's footer is the emergency line alone, without the patients' "educational only" line
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveCount(0);
    // the workspace language is still Hindi (chosen above): the words follow the language, the numbers the country
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("999");
    expect(await page.getByTestId("ws-footer-safety").innerText()).not.toMatch(/\b(911|108)\b/);
    await page.evaluate(() => localStorage.removeItem("mb.country"));
  });

  test("Ask: suggestions, a follow-up in one conversation, Clear, the clarifying question and the adults-only line; nothing leaves the machine", async ({ page }) => {
    const tried = await blockOutbound(page);
    await patient(page);
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-adult")).toContainText("For adults (18+)");
    await expect(page.getByTestId("pa-ask-suggestion")).toHaveCount(4);
    await page.getByTestId("pa-ask-suggestion").first().click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library", { timeout: 30_000 });
    await page.getByTestId("pa-ask-clear").click();
    await expect(page.getByTestId("pa-ask-turn")).toHaveCount(0);
    await expect(page.getByTestId("pa-ask-suggestion")).toHaveCount(4);
    await ask(page, "What is diabetes?");
    await ask(page, "What are its symptoms?");
    await expect(page.getByTestId("pa-ask-turn")).toHaveCount(2);
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-followup", "true");
    await expect(page.getByTestId("pa-ask-citations").getByRole("link")).toHaveAttribute("href", "https://medlineplus.gov/diabetes.html");
    await expect(page.getByTestId("pa-ask-text")).toContainText("symptoms of diabetes");
    // the conversation stays while the person visits another tab
    await openTab(page, "home");
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-turn")).toHaveCount(2);
    await ask(page, "xyzzy plugh");
    await expect(page.getByTestId("pa-ask-clarify")).toContainText("Could you tell me a little more?");
    await page.getByTestId("pa-ask-clear").click();
    await expect(page.getByTestId("pa-ask-turn")).toHaveCount(0);
    await noEmDash(page);
    expect(tried).toEqual([]);
  });

  test("Ask: the person confirms the country; the United Kingdom's numbers on the line and in an emergency answer", async ({ page }) => {
    await patient(page);
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "IN");
    await page.getByTestId("country-select").selectOption("GB");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "GB");
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText("999");
    // UX review: the Ask page draws its own line and picker only (no page footer under it); the footer on
    // every other page follows the same confirmed country
    await expect(page.getByTestId("ws-footer-emergency")).toHaveCount(0);
    await openTab(page, "home");
    await expect(page.getByTestId("ws-footer-safety")).toHaveAttribute("data-country", "GB");
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("999");
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "GB");
    await ask(page, "I have severe chest pain right now");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "emergency");
    await expect(page.getByTestId("pa-ask-text")).toContainText("999");
    await expect(page.getByTestId("pa-ask-call").getByRole("link")).toHaveText(["999", "112"]);
    await page.getByTestId("country-select").selectOption("other");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "unknown");
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText("local emergency services");
    expect(await page.evaluate(() => localStorage.getItem("mb.country"))).toBe("other"); // a reload keeps it: saas-m9-parity-http
  });

  test("Ask: From your report only after consent, built on the device; the question goes alone", async ({ page }) => {
    const tried = await blockOutbound(page);
    await patient(page);
    await openTab(page, "ask");
    await page.getByTestId("pa-ask-use-data").click(); // asks first: the box stays unticked until Yes
    await expect(page.getByTestId("pa-ask-consent")).toBeVisible();
    await expect(page.getByTestId("pa-ask-use-data")).not.toBeChecked();
    await page.getByTestId("pa-ask-consent-no").click();
    await expect(page.getByTestId("pa-ask-use-data")).not.toBeChecked();
    await page.getByTestId("pa-ask-use-data").click();
    await page.getByTestId("pa-ask-consent-yes").click();
    await expect(page.getByTestId("pa-ask-use-data")).toBeChecked();
    await expect(page.getByTestId("pa-ask-data-on")).toBeVisible();
    await expect(page.getByTestId("pa-ask-use-data")).toHaveAttribute("data-reports", "loaded");
    await ask(page, "What does HbA1c measure?");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
    await expect(page.getByTestId("pa-ask-yours")).toContainText("From your report");
    await expect(page.getByTestId("pa-ask-yours")).toContainText("7.2");
    await page.getByTestId("pa-ask-use-data").uncheck();
    await ask(page, "What does HbA1c measure?");
    await expect(page.getByTestId("pa-ask-yours")).toHaveCount(0);
    expect(tried).toEqual([]);
  });

  test("report explanations are read aloud in English, Telugu and Hindi", async ({ page }) => {
    await fakeSpeaker(page);
    await patient(page);
    await openRecords(page, "reports"); // M10 O5: Records > Reports
    let n = 0;
    for (const [lang, rec, script] of [["en", "en-IN", /What it measures/], ["te", "te-IN", /[\u0c00-\u0c7f]/], ["hi", "hi-IN", /[\u0900-\u097f]/]] as const) {
      await page.getByTestId("pa-lang").selectOption(lang);
      // WS3 N8.1: every explanation is shown without a click; the first one is read aloud
      await expect(page.getByTestId("pa-value-explain")).toHaveCount(0);
      await expect(page.getByTestId("pa-explain").first()).toBeVisible();
      await page.getByTestId("pa-explain-speak").first().click();
      await expect(page.getByTestId("pa-explain-speak").first()).toHaveAttribute("aria-pressed", "true");
      const s = await spoken(page);
      expect(s.spoken).toHaveLength(++n);
      expect(s.spoken[n - 1].lang).toBe(rec);
      expect(s.spoken[n - 1].text).toMatch(script);
      await page.getByTestId("pa-explain-speak").first().click(); // Stop
      await expect(page.getByTestId("pa-explain-speak").first()).toHaveAttribute("aria-pressed", "false");
    }
  });

  // M10 O1, P5.3: Home is the served modules and three short rows; the trends moved to Records > Results over time
  test("Results over time after a second report; the Upload tile opens the upload screen; Recent reports on Home", async ({ page }) => {
    await patient(page);
    await expect(page.getByTestId("pa-quick-report")).toHaveText("Upload Medical Report"); // P5.3 module label
    await page.getByTestId("pa-quick-report").click();
    await expect(page.getByTestId("ws-nav-records")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("rep-upload")).toBeVisible();
    await openRecords(page, "trend");
    await expect(page.getByTestId("pa-trend")).toHaveCount(1);
    await typeReport(page, { date: "2026-12-01", lab: "", name: "HbA1c", value: "6.8", unit: "%", low: "4", high: "5.6" });
    await expect(page.getByTestId("pa-reports-ok")).toBeVisible();
    await openRecords(page, "trend");
    await expect(page.getByTestId("pa-trend")).toContainText("HbA1c");
    await expect(page.getByTestId("pa-trend").locator("svg")).toBeVisible();
    await openTab(page, "home");
    await expect(page.getByTestId("pa-recent-row")).toContainText("1 Dec 2026");
  });

  test("Next visit at 390 px and the doctor's Next up at 820 px keep their text readable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await patient(page);
    // M10 O1: the next visit is one short row that opens the visit; its words keep the row's width.
    // CI #180 (iPad): Home is drawn before the visits answer, so the row is measured once it is there.
    // CI #182 (Pixel 7): until then the same row is a "Loading" line (a div); the visit replaces it with a
    // button, so measuring the first one found could read an element already gone (boundingBox null). The
    // row is measured once it shows the visit itself (its India time).
    await expect(page.getByTestId("pa-next-row")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pa-next-row")).toContainText(/India time/, { timeout: 30_000 });
    const row = await page.getByTestId("pa-next-row").boundingBox();
    expect(row!.width).toBeGreaterThanOrEqual(340);
    expect(await page.getByTestId("pa-next-row").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.getByTestId("demo-ws-doctor").click();
    await expect(page.getByTestId("dr-today")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("dr-next-text")).toBeVisible({ timeout: 30_000 });
    const dt = await page.getByTestId("dr-next-text").boundingBox();
    const start = await page.getByTestId("dr-next-start").boundingBox();
    expect(dt!.width).toBeGreaterThanOrEqual(220);
    expect(start!.y).toBeGreaterThanOrEqual(dt!.y + dt!.height - 1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});
