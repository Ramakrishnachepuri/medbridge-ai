import { expect, test, type Page, type Route } from "@playwright/test";

const API = "https://api.medbridge.test/api/v1/chat";
const ok = (over: Record<string, unknown> = {}) => ({ answer: "HbA1c shows your average blood sugar over about three months.", sections: { general: "HbA1c shows your average blood sugar over about three months.", from_your_data: null }, citations: [{ title: "Hemoglobin A1C (HbA1c) Test", url: "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/" }], emergency: false, language: "en", mode: "llm", provider: "gemini", ...over });

async function setup(page: Page) {
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await page.getByTestId("f-name").fill("Sita Rao");
  await page.getByTestId("f-age").fill("60");
  await page.getByTestId("f-sex").selectOption("female");
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
  await page.goto("./#/reports/new?method=manual");
  await page.getByTestId("r-date").fill("2026-05-01");
  const row = page.getByTestId("review-row").first();
  await row.getByTestId("row-name").fill("HbA1c");
  await row.getByTestId("row-value").fill("6.4");
  await row.getByTestId("row-unit").fill("%");
  await row.getByTestId("row-low").fill("4");
  await row.getByTestId("row-high").fill("5.6");
  await page.getByTestId("save-report").click();
  await expect(page.getByTestId("report-detail")).toBeVisible();
  await page.goto("./#/ask");
}
const ask = async (page: Page, q: string) => {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
};

test("AI answer badge; no medical context is sent without consent", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok() }); });
  await setup(page);
  await expect(page.getByTestId("ask-note")).toContainText("Google Gemini");
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("mode-badge")).toHaveText("AI answer");
  await expect(page.getByTestId("citation")).toHaveAttribute("href", /medlineplus/);
  expect(bodies[0]).toEqual({ question: "What does HbA1c measure?", language: "en", history: [] });
});

test("consent dialog: saying no sends nothing; saying yes sends values without names", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok({ sections: { general: "x", from_your_data: "Your HbA1c of 6.4 % is above the report's range." } }) }); });
  await setup(page);
  await page.getByTestId("use-data").click();
  await expect(page.getByTestId("consent-dialog")).toContainText("Groq");
  await page.getByTestId("consent-no").click();
  await expect(page.getByTestId("use-data")).not.toBeChecked();
  await page.getByTestId("use-data").click();
  await page.getByTestId("consent-yes").click();
  await expect(page.getByTestId("use-data")).toBeChecked();
  await ask(page, "is my hba1c ok");
  await expect(page.getByTestId("answer-yours")).toContainText("6.4");
  const ctx = (bodies[0] as { context: { profile: unknown; results: unknown[]; medicines: unknown[] } }).context;
  expect(ctx.profile).toEqual({ age: 60, sex: "female" });
  expect(ctx.results).toEqual([{ test: "HbA1c", value: "6.4", unit: "%", range: "4 - 5.6", date: "2026-05-01" }]);
  expect(JSON.stringify(bodies[0])).not.toContain("Sita");
  // history is sent on the next question
  await ask(page, "and what about sugar?");
  await expect(page.getByTestId("answer")).toHaveCount(2);
  expect((bodies[1] as { history: unknown[] }).history.length).toBe(2);
});

test("429 falls back to the on-device answer with a translated notice", async ({ page }) => {
  await page.route(API, (r: Route) => r.fulfill({ status: 429, json: { error: "rate_limited", retry_after: 30 } }));
  await setup(page);
  await page.getByTestId("lang-hi").click();
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("mode-badge")).toHaveText("ऑफ़लाइन जवाब");
  await expect(page.getByTestId("answer-notice")).toContainText("30");
  await expect(page.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus/);
});

test("503 shows the server's fallback answer when it sends one, else the local one", async ({ page }) => {
  let n = 0;
  await page.route(API, (r: Route) => (n++ === 0 ? r.fulfill({ status: 503, json: ok({ mode: "fallback", answer: "Server fallback text", sections: { general: "Server fallback text", from_your_data: null } }) }) : r.fulfill({ status: 503, json: { error: "llm_unavailable" } })));
  await setup(page);
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("answer-general").last()).toHaveText("Server fallback text");
  await expect(page.getByTestId("mode-badge").last()).toHaveText("Offline answer");
  await ask(page, "What is ferritin?");
  await expect(page.getByTestId("answer")).toHaveCount(2);
  await expect(page.getByTestId("answer-notice").last()).toContainText("not available right now");
});

test("cold start shows the waking-up message, then the answer", async ({ page }) => {
  await page.route(API, async (r: Route) => { await new Promise((res) => setTimeout(res, 7000)); await r.fulfill({ json: ok() }); });
  await setup(page);
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("waking")).toBeVisible({ timeout: 7000 });
  await expect(page.getByTestId("mode-badge")).toHaveText("AI answer", { timeout: 15000 });
});

test("network failure uses the local answer; emergencies never wait for the server", async ({ page }) => {
  let calls = 0;
  await page.route(API, (r: Route) => { calls++; return r.abort(); });
  await setup(page);
  await ask(page, "What does HbA1c measure?");
  await expect(page.getByTestId("answer-notice")).toContainText("Could not reach the AI server");
  const before = calls;
  await ask(page, "I am having chest pain right now");
  await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "emergency");
  expect(calls).toBe(before);
});

test("server emergency and refusal modes get their badges", async ({ page }) => {
  let n = 0;
  await page.route(API, (r: Route) => r.fulfill({ json: n++ === 0 ? ok({ mode: "emergency", emergency: true, emergency_message: "Call 108 now." }) : ok({ mode: "refusal", answer: "I cannot advise on doses.", sections: { general: "I cannot advise on doses.", from_your_data: null }, citations: [] }) }));
  await setup(page);
  await ask(page, "nanna ki chest lo noppi");
  await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "emergency");
  await expect(page.getByTestId("emergency")).toContainText("Call 108 now.");
  await ask(page, "how many tablets should I take");
  await expect(page.getByTestId("mode-badge").last()).toHaveText("Outside what I can help with");
});
