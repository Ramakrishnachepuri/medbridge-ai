// Saving a new person selects them. Right after that, on a fresh load (a refresh, reopening the app,
// or Safari loading the same address again) and while the save is still being written, only the new
// person's conversation and values may be shown or sent. Before the fix the remembered selection was
// one step behind, so a fresh load right after adding Bala came back as Asha (CI 48354142814, iPhone).
import { expect, test, type Page, type Route } from "@playwright/test";
import { dobFor, expectSelectedOnFamily } from "../e2e-v2/helpers";

const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
type Ctx = { profile: { age: number | null; sex: string | null }; results: { test: string; value: string }[]; medicines: string[] };
type Body = { question: string; language: string; history: { role: string; content: string }[]; context?: Ctx };
const reply = (b: Body) => ({ answer: `reply to ${b.question}`, sections: { general: `reply to ${b.question}`, from_your_data: null }, citations: [], emergency: false, language: b.language, mode: "llm", provider: "gemini" });

async function mock(page: Page): Promise<Body[]> {
  const bodies: Body[] = [];
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, (r: Route) => {
    const b = r.request().postDataJSON() as Body;
    bodies.push(b);
    return r.fulfill({ json: reply(b) });
  });
  return bodies;
}

async function report(page: Page, name: string, value: string, unit: string) {
  await page.goto("./#/reports/new?method=manual");
  await page.getByTestId("r-date").fill("2026-05-01");
  const row = page.getByTestId("review-row").first();
  await row.getByTestId("row-name").fill(name);
  await row.getByTestId("row-value").fill(value);
  await row.getByTestId("row-unit").fill(unit);
  await page.getByTestId("save-report").click();
  await expect(page.getByTestId("report-detail")).toBeVisible();
}

/** Asha with a report, consent and one question in her conversation. */
async function asha(page: Page, bodies: Body[]) {
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await page.getByTestId("f-name").fill("Asha Rani");
  await page.getByTestId("f-dob").fill(dobFor("61"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
  await report(page, "HbA1c", "7.1", "%");
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await page.getByTestId("use-data").click();
  await page.getByTestId("consent-yes").click();
  await page.getByTestId("ask-input").fill("Asha sugar question");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[0].context!.results.map((r) => r.test)).toEqual(["HbA1c"]);
}

async function fillBala(page: Page) {
  await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill("Bala Raju");
  await page.getByTestId("f-dob").fill(dobFor("67"));
}

/** On Ask as Bala: nothing of Asha on screen, and Bala's question carries none of Asha's turns or values. */
async function balaOnlyOnAsk(page: Page, bodies: Body[], question: string) {
  await page.goto("./#/ask");
  await expect(page.getByTestId("active-person")).toContainText("Bala Raju");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("thread-for")).toContainText("Bala Raju");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await expect(page.getByTestId("conversation")).not.toContainText("Asha");
  await expect(page.getByTestId("conversation")).not.toContainText("HbA1c");
  await expect(page.getByTestId("use-data").locator("xpath=ancestor::label[1]")).toContainText("Bala Raju");
  const n = bodies.length;
  await page.getByTestId("ask-input").fill(question);
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  const b = bodies[n];
  expect(b.question).toBe(question);
  expect(b.history).toEqual([]);
  expect(b.context).toBeUndefined();
  expect(JSON.stringify(b)).not.toMatch(/Asha|HbA1c|7\.1|sugar/);
}

for (const how of ["refresh", "same address again"] as const) {
  test(`${how} right after adding a person: only the new person's chat and values are shown or sent`, async ({ page }) => {
    const bodies = await mock(page);
    await asha(page, bodies);
    await fillBala(page);
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
    // the Family page shows the selected person by the highlighted card (no "Showing for" chip there)
    await expectSelectedOnFamily(page, "Bala Raju");
    if (how === "refresh") await page.reload();
    else await page.evaluate(() => location.reload());
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await expectSelectedOnFamily(page, "Bala Raju");
    await balaOnlyOnAsk(page, bodies, "Bala first question");
    // Bala's values only, after his own consent
    await report(page, "LDL Cholesterol", "171", "mg/dL");
    await page.goto("./#/ask");
    await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
    await page.getByTestId("use-data").click();
    await expect(page.getByTestId("consent-dialog")).toContainText("Bala Raju");
    await page.getByTestId("consent-yes").click();
    await page.getByTestId("ask-input").fill("Bala ldl question");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("answer")).toHaveCount(2);
    const last = bodies[bodies.length - 1];
    expect(last.context!.results.map((r) => r.test)).toEqual(["LDL Cholesterol"]);
    expect(last.history.map((h) => h.content)).toEqual(["Bala first question", "reply to Bala first question"]);
    expect(JSON.stringify(last)).not.toMatch(/Asha|HbA1c|7\.1|sugar/);
    for (const b of bodies) expect(JSON.stringify(b)).not.toMatch(/Rani|Raju/);
  });
}

test("going to Ask while the new person is still being saved, then refreshing, stays on the new person", async ({ page }) => {
  const bodies = await mock(page);
  await asha(page, bodies);
  await fillBala(page);
  await page.getByTestId("save-profile").click();
  // no wait for the save: straight to Ask (a deep link, which the tap blocker cannot stop)
  await page.goto("./#/ask");
  await balaOnlyOnAsk(page, bodies, "Bala quick question");
  await page.reload();
  await expect(page.getByTestId("active-person")).toContainText("Bala Raju");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("conversation")).not.toContainText("Asha");
  // Asha's own conversation is untouched
  await page.getByTestId("ask-person").selectOption({ label: "Asha Rani" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("conversation")).toContainText("Asha sugar question");
  await expect(page.getByTestId("conversation")).not.toContainText("Bala");
});
