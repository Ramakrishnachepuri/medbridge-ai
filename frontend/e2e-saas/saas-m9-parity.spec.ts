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
import { openTab } from "./nav";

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
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("M9 parity: v1.1.1 features on the integrated build", () => {
  test("the landing page opens with its sections, sign-in link and remembered language", async ({ page }) => {
    await page.goto("./welcome.html");
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page).toHaveTitle(/MedBridge/);
    await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
    for (const id of ["landing-audiences", "landing-patients", "landing-doctors", "landing-clinics", "landing-pricing", "landing-about"]) await expect(page.getByTestId(id)).toBeAttached();
    await expect(page.getByTestId("landing-signin")).toHaveAttribute("href", /.+/);
    expect(await page.locator("img").count()).toBe(0);
    await noEmDash(page);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId("landing-lang").selectOption("te");
    await expect(page.getByTestId("landing-ai-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await page.reload();
    await expect(page.getByTestId("landing-lang")).toHaveValue("te");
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
    await expect(page.getByTestId("pa-home-change")).toHaveText("మార్చండి లేదా రద్దు చేయండి");
    await openTab(page, "records");
    await expect(page.getByTestId("pa-lang")).toHaveValue("te");
    await page.getByTestId("demo-ws-family").click();
    await expect(page.getByTestId("ws-family")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("pa-lang")).toHaveValue("te");
    await page.getByTestId("pa-lang").selectOption("hi");
    await page.getByTestId("demo-ws-patient").click();
    await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("pa-lang")).toHaveValue("hi");
    await expect(page.getByTestId("pa-home-change")).toHaveText("बदलें या रद्द करें");
  });

  test("the disclaimer and the emergency line are in the footer of every patient and family page", async ({ page }) => {
    await patient(page);
    for (const tab of ["home", "bookings", "records", "ask", "sharing", "privacy"]) {
      await openTab(page, tab);
      const f = page.getByTestId("ws-footer-safety");
      await expect(f).toHaveAttribute("data-country", "IN"); // Asha's profile: in India
      await expect(f).toContainText("Educational only, not medical advice.");
      await expect(page.getByTestId("ws-footer-emergency")).toContainText("112");
    }
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText("यह केवल जानकारी के लिए है, डॉक्टर की सलाह नहीं।");
    await page.getByTestId("demo-ws-family").click();
    await expect(page.getByTestId("ws-family")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-footer-safety")).toBeVisible();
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
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("999");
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
    await openTab(page, "records");
    let n = 0;
    for (const [lang, rec, script] of [["en", "en-IN", /What it measures/], ["te", "te-IN", /[\u0c00-\u0c7f]/], ["hi", "hi-IN", /[\u0900-\u097f]/]] as const) {
      await page.getByTestId("pa-lang").selectOption(lang);
      const explain = page.getByTestId("pa-value-explain").first();
      if ((await explain.getAttribute("aria-expanded")) !== "true") await explain.click();
      await expect(page.getByTestId("pa-explain")).toBeVisible();
      await page.getByTestId("pa-explain-speak").click();
      await expect(page.getByTestId("pa-explain-speak")).toHaveAttribute("aria-pressed", "true");
      const s = await spoken(page);
      expect(s.spoken).toHaveLength(++n);
      expect(s.spoken[n - 1].lang).toBe(rec);
      expect(s.spoken[n - 1].text).toMatch(script);
      await page.getByTestId("pa-explain-speak").click(); // Stop
      await expect(page.getByTestId("pa-explain-speak")).toHaveAttribute("aria-pressed", "false");
    }
  });

  test("Home: real trends after a second report, the upload tile, the health tools inside the workspace", async ({ page }) => {
    await patient(page);
    await expect(page.getByTestId("pa-quick-report")).toContainText("Upload a PDF or photo, or use the camera");
    await expect(page.getByTestId("pa-trends-empty")).toBeVisible(); // one seeded report
    await expect(page.getByTestId("ws-health-tools")).not.toHaveAttribute("href", /.*/);
    await page.getByTestId("ws-health-tools").click();
    await expect(page.getByTestId("ws-nav-records")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("pa-add-report").locator("summary").click();
    await page.getByTestId("rep-date").fill("2026-12-01");
    await page.getByTestId("rep-name").fill("HbA1c");
    await page.getByTestId("rep-value").fill("6.8");
    await page.getByTestId("rep-unit").fill("%");
    await page.getByTestId("rep-low").fill("4");
    await page.getByTestId("rep-high").fill("5.6");
    await page.getByTestId("rep-save").click();
    await expect(page.getByTestId("pa-ok")).toBeVisible();
    await openTab(page, "home");
    const t = page.getByTestId("pa-home-trend");
    await expect(t).toHaveAttribute("data-points", "2");
    await expect(page.getByTestId("pa-home-trend-name")).toContainText("HbA1c");
    await expect(t.locator("svg")).toBeVisible();
    await page.getByTestId("pa-home-trend-open").click();
    await expect(page.getByTestId("pa-trend")).toBeVisible();
  });

  test("Next visit at 390 px and the doctor's Next up at 820 px keep their text readable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await patient(page);
    const text = await page.getByTestId("pa-next-text").boundingBox();
    const btn = await page.getByTestId("pa-home-change").boundingBox();
    expect(text!.width).toBeGreaterThanOrEqual(200);
    expect(btn!.y).toBeGreaterThanOrEqual(text!.y + text!.height - 1); // the button sits under the text
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.getByTestId("demo-ws-doctor").click();
    await expect(page.getByTestId("dr-today")).toBeVisible({ timeout: 45_000 });
    const dt = await page.getByTestId("dr-next-text").boundingBox();
    const start = await page.getByTestId("dr-next-start").boundingBox();
    expect(dt!.width).toBeGreaterThanOrEqual(220);
    expect(start!.y).toBeGreaterThanOrEqual(dt!.y + dt!.height - 1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});
