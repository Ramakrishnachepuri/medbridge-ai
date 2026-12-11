import { expect, test, type Page, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";

// The person never sees an empty answer: a server reply with a blank answer (200, or a 503 carrying a
// blank fallback) is treated as "AI not available", and the app answers from its saved MedlinePlus
// pages with the translated notice, in English, Telugu and Hindi.
const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
const healthy = { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1.0.0", notice: "Educational information only, not medical advice. For adults (18+).", min_age: 18 };
const blank = (answer: string, mode = "llm") => ({ answer, sections: { general: answer, from_your_data: null }, citations: [], emergency: false, language: "en", mode, provider: "gemini" });
const SCRIPT: Record<Lang, RegExp> = { en: /[A-Za-z]/, te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/ };

async function start(page: Page) {
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: healthy }));
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await page.getByTestId("f-name").fill("Test Person");
  await page.getByTestId("f-dob").fill(dobFor("45"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
  await page.goto("./#/ask");
}

test("blank or empty server answers show a real, translated answer in every language", async ({ page }) => {
  const replies = [
    { status: 200, json: blank("") },
    { status: 200, json: blank("   \n ") },
    { status: 503, json: blank("", "fallback") },
    { status: 503, json: { error: "llm_unavailable" } },
  ];
  let i = 0;
  await page.route(API, (r: Route) => r.fulfill(replies[i++ % replies.length]));
  await start(page);
  let n = 0;
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    for (let k = 0; k < replies.length; k++) {
      await page.getByTestId("ask-input").fill("What does HbA1c measure?");
      await page.getByTestId("ask-send").click();
      const a = page.getByTestId("answer").nth(n++);
      await expect(a.getByTestId("answer-notice")).toHaveText(tr("notice_unavailable", lang));
      await expect(a.getByTestId("mode-badge")).toHaveText(tr("badge_fallback", lang));
      const text = (await a.getByTestId("answer-general").innerText()).trim();
      expect(text.length).toBeGreaterThan(20);
      expect(text).toMatch(SCRIPT[lang]);
      await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
    }
  }
  expect(i).toBe(12);
});
