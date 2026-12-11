import { expect, test, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

// The remote build's Content Security Policy must allow the API chosen at build time
// (VITE_API_BASE=https://api.medbridge.test) and nothing else beyond the site and the medicine services.
const BASE = "https://api.medbridge.test";
const reply = { answer: "HbA1c shows your average blood sugar.", sections: { general: "HbA1c shows your average blood sugar.", from_your_data: null }, citations: [{ title: "Hemoglobin A1C (HbA1c) Test", url: "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/" }], emergency: false, language: "en", mode: "llm", provider: "gemini" };
const healthy = { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1.0.0", notice: "Educational information only, not medical advice. For adults (18+).", min_age: 18 };

test("the policy allows the configured API and the chat works with no violations", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.effectiveDirective} blocked ${e.blockedURI}`));
  });
  await page.route(`${BASE}/api/v1/health`, (r: Route) => r.fulfill({ json: healthy }));
  await page.route(`${BASE}/api/v1/chat`, (r: Route) => r.fulfill({ json: reply }));
  await page.goto("./");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toMatch(/connect-src 'self' https:\/\/api\.medbridge\.test https:\/\/rxnav\.nlm\.nih\.gov https:\/\/api\.fda\.gov https:\/\/connect\.medlineplus\.gov;/);
  await page.getByTestId("start-personal").click();
  await page.getByTestId("f-name").fill("Test Person");
  await page.getByTestId("f-dob").fill(dobFor("40"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
  await page.goto("./#/ask");
  await page.getByTestId("ask-input").fill("What does HbA1c measure?");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("mode-badge")).toHaveText("AI answer");
  // a host outside the policy is refused by the browser before any request is made
  const blocked = await page.evaluate(() => fetch("https://evil.example.com/x").then(() => "sent", () => "refused"));
  expect(blocked).toBe("refused");
  const v = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
  // browsers differ in how much of a cross-origin URL they report (full URL or origin only)
  expect(v).toHaveLength(1);
  expect(v[0]).toMatch(/^connect-src blocked https:\/\/evil\.example\.com/);
  expect(errors.filter((e) => !e.includes("evil.example.com"))).toEqual([]);
});
