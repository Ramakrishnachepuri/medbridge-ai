import { expect, test, type Page, type Route } from "@playwright/test";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";

// fix-latency-style: the loading stages (server starting vs writing the answer), the single notice
// under the chat box, the Privacy page's AI section, and safe rendering of headings and bullets.
const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
const healthy = { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1.0.0", notice: "Educational information only, not medical advice. For adults (18+).", min_age: 18 };
const ok = (general: string) => ({ answer: general, sections: { general, from_your_data: null }, citations: [{ title: "Hemoglobin A1C (HbA1c) Test", url: "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/" }], emergency: false, language: "en", mode: "llm", provider: "gemini:gemini-3.5-flash-lite" });
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

async function openAsk(page: Page, healthDelayMs = 0) {
  if (healthDelayMs >= 0)
    await page.route(HEALTH, async (r: Route) => {
      if (healthDelayMs) await wait(healthDelayMs);
      await r.fulfill({ json: healthy });
    });
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
}
const ask = async (page: Page, q: string) => {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
};

test("while the free server starts, the stage says so; once it is up, it says the answer is being written", async ({ page }) => {
  let healthAt = 0;
  // the chat answer comes 1.5 s after the health check, so the "writing" stage is on screen in between
  await page.route(API, async (r: Route) => {
    while (!healthAt) await wait(50);
    await wait(Math.max(0, healthAt + 1500 - Date.now()));
    await r.fulfill({ json: ok("HbA1c shows your average blood sugar. [1]") });
  });
  await page.route(HEALTH, async (r: Route) => {
    await wait(3000); // health check still waiting: the server is asleep
    healthAt = Date.now();
    await r.fulfill({ json: healthy });
  });
  await openAsk(page, -1);
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("warming")).toHaveText(tr("ask_stage_warming", "en"));
  await expect(page.getByTestId("warming")).toHaveAttribute("role", "status");
  await expect(page.getByTestId("thinking")).toHaveText(tr("thinking", "en"), { timeout: 8000 });
  await expect(page.getByTestId("mode-badge")).toHaveText("AI answer", { timeout: 10000 });
});

test("a ready server shows 'writing your answer' at once, in English, Telugu and Hindi", async ({ page }) => {
  await page.route(API, async (r: Route) => {
    await wait(1500);
    await r.fulfill({ json: ok("HbA1c shows your average blood sugar. [1]") });
  });
  await openAsk(page);
  await expect(page.getByTestId("server-ready")).toBeVisible();
  let n = 0;
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    await ask(page, "What does HbA1c measure?");
    await expect(page.getByTestId("thinking")).toHaveText(tr("thinking", lang));
    await expect(page.getByTestId("warming")).toHaveCount(0);
    await expect(page.getByTestId("answer")).toHaveCount(++n, { timeout: 8000 });
  }
  // the answer carries its timing for diagnostics (no visible text)
  await expect(page.getByTestId("answer").first()).toHaveAttribute("data-total-ms", /^\d+$/);
});

test("one short notice under the chat box, in English, Telugu and Hindi, with a link to Privacy", async ({ page }) => {
  await openAsk(page);
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    const form = page.getByTestId("ask-form");
    await expect(form.getByRole("note")).toHaveCount(1);
    const note = form.getByTestId("ask-note");
    await expect(note).toContainText(tr("ask_notice_edu", lang));
    await expect(note).toContainText(tr("ask_adult", lang, { age: 18 }));
    await expect(note).toContainText(tr("ask_remote_note", lang));
    await expect(note.getByTestId("adult-line")).toHaveCount(1);
    await expect(form.getByTestId("adult-line")).toHaveCount(1); // not repeated elsewhere
    // essentials: not medical advice, emergency numbers, made-up data only, where questions go
    for (const s of ["18+", "synthetic", "Groq"]) await expect(note).toContainText(s);
    await expect(note).not.toContainText("Gemini");
    // no country chosen yet: emergency advice without any number (v1.1.1)
    await expect(note.getByTestId("ask-note-emergency")).not.toHaveText(/[0-9\u0966-\u096F\u0C66-\u0C6F]/);
    await expect(note.getByTestId("ask-note-emergency")).not.toBeEmpty();
    // one status line about the server
    await expect(form.locator('[data-testid^="server-"][role="status"]')).toHaveCount(1);
  }
  await page.getByTestId("lang-en").click();
  // once the person picks India, the notice gives India's numbers
  if (await page.getByTestId("country-choose").isVisible()) await page.getByTestId("country-choose").click();
  await page.getByTestId("country-select").selectOption("IN");
  for (const s of ["112", "108"]) await expect(page.getByTestId("ask-note")).toContainText(s);
  await expect(page.getByTestId("ask-note")).not.toContainText("911");
  await page.getByTestId("ask-privacy-link").click();
  await expect(page.getByTestId("privacy-page")).toBeVisible();
});

test("the Privacy page explains where questions go, personal questions without AI and the fallback, in three languages", async ({ page }) => {
  await openAsk(page);
  await page.goto("./#/privacy");
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    const ai = page.getByTestId("privacy-ai");
    await expect(ai).toContainText(tr("privacy_ai_h", lang));
    await expect(ai).toContainText(tr("privacy_ai_general", lang));
    await expect(ai).toContainText(tr("privacy_ai_private", lang));
    await expect(ai).toContainText(tr("privacy_ai_fallback", lang));
  }
  await page.getByTestId("lang-en").click();
  for (const s of ["Groq", "30 days", "Zero Data Retention", "MedlinePlus", "no AI model is used"]) await expect(page.getByTestId("privacy-ai")).toContainText(s);
  await expect(page.getByTestId("privacy-ai")).not.toContainText("Gemini");
  // v1.1.1: personal questions never go to Groq, and the page must not say they may
  await expect(page.getByTestId("privacy-ai")).toContainText("about your own health");
  await expect(page.getByTestId("privacy-ai")).not.toContainText("may still be answered by Groq");
});

test("headings and bullets render as structure, and markup in an answer stays text", async ({ page }) => {
  const general = "HbA1c — a blood test that shows your average blood sugar over about three months. [1]\n\n### Why it is done\n- To check for diabetes. [1]\n- To see how well diabetes is controlled. [1]\n- <img src=x onerror=\"window.__pwned=1\"> stays text. [1]";
  await page.route(API, (r: Route) => r.fulfill({ json: ok(general) }));
  await openAsk(page);
  await ask(page, "What does HbA1c measure?");
  const g = page.getByTestId("answer-general");
  await expect(g.getByTestId("answer-heading")).toHaveText("Why it is done");
  await expect(g.getByTestId("answer-list").locator("li")).toHaveCount(3);
  await expect(g).not.toContainText("###");
  await expect(g).toContainText("<img src=x");
  await expect(g.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(g).toContainText("HbA1c — a blood test");
});
