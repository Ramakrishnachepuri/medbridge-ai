// Profile switching never mixes medical information between family members (audit of 2026-12-09).
// Checked on what leaves the browser and on what is on screen, with synthetic people only:
// * an answer still in flight when the person is switched is saved to the person who asked, never
//   shown in the other person's conversation, and never sent as the other person's history;
// * report-context consent is per person: consent for one person never sends another person's
//   values, the consent question names the person it is about, and switching closes it;
// * the "Showing for" chip, the thread and the context always name the same person.
import { expect, test, type Page, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
type Ctx = { profile: { age: number | null; sex: string | null }; results: { test: string; value: string }[]; medicines: string[] };
type Body = { question: string; language: string; history: { role: string; content: string }[]; context?: Ctx };
const reply = (b: Body) => ({ answer: `reply to ${b.question}`, sections: { general: `reply to ${b.question}`, from_your_data: null }, citations: [], emergency: false, language: b.language, mode: "llm", provider: "gemini" });

async function person(page: Page, name: string, age: string, first: boolean) {
  if (first) {
    await page.goto("./");
    await page.getByTestId("start-personal").click();
  } else await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill(name);
  await page.getByTestId("f-dob").fill(dobFor(age));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId(first ? "service-grid" : "profile-list")).toBeVisible();
}

async function select(page: Page, name: string) {
  await page.goto("./#/family");
  const card = page.getByTestId("profile-card").filter({ hasText: name });
  await expect(card).toBeVisible();
  if (await card.getByTestId("select-profile").count()) await card.getByTestId("select-profile").click();
  else {
    // already selected: the Family page highlights the card itself (it has no "Showing for" chip)
    await expect(card).toHaveAttribute("aria-current", "true");
    await page.goto("./#/");
  }
  await expect(page.getByTestId("active-person")).toContainText(name);
}

async function report(page: Page, test: string, value: string, unit: string) {
  await page.goto("./#/reports/new?method=manual");
  await page.getByTestId("r-date").fill("2026-05-01");
  const row = page.getByTestId("review-row").first();
  await row.getByTestId("row-name").fill(test);
  await row.getByTestId("row-value").fill(value);
  await row.getByTestId("row-unit").fill(unit);
  await page.getByTestId("save-report").click();
  await expect(page.getByTestId("report-detail")).toBeVisible();
}

async function twoPeople(page: Page) {
  await person(page, "Asha Rani", "61", true);
  await report(page, "HbA1c", "7.1", "%");
  await person(page, "Bala Raju", "67", false);
  await select(page, "Bala Raju");
  await report(page, "LDL Cholesterol", "171", "mg/dL");
  await select(page, "Asha Rani");
}

test("an answer in flight when the person is switched stays with the person who asked", async ({ page }) => {
  const bodies: Body[] = [];
  let release: (() => void) | null = null;
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, async (r: Route) => {
    const b = r.request().postDataJSON() as Body;
    bodies.push(b);
    if (b.question.startsWith("Asha slow")) await new Promise<void>((res) => (release = res));
    return r.fulfill({ json: reply(b) });
  });
  await twoPeople(page);
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await page.getByTestId("ask-input").fill("Asha slow question");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("thinking")).toBeVisible();
  await expect.poll(() => bodies.length).toBe(1);

  // switch to Bala while Asha's answer is still on its way
  await page.getByTestId("ask-person").selectOption({ label: "Bala Raju" });
  await expect(page.getByTestId("thread-for")).toContainText("Bala Raju");
  await expect(page.getByTestId("active-person")).toContainText("Bala Raju");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  release!();
  // give the late answer every chance to land in the wrong place
  await page.waitForTimeout(500);
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await expect(page.getByTestId("conversation")).not.toContainText("Asha slow question");

  // Bala's own question carries no Asha history and no context
  await page.getByTestId("ask-input").fill("Bala question");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[1].question).toBe("Bala question");
  expect(bodies[1].history).toEqual([]);
  expect(bodies[1].context).toBeUndefined();
  expect(JSON.stringify(bodies[1])).not.toContain("Asha");

  // back to Asha: her answer was saved to her thread, exactly once
  await page.getByTestId("ask-person").selectOption({ label: "Asha Rani" });
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("answer-general")).toHaveText("reply to Asha slow question");
  await page.getByTestId("ask-input").fill("Asha next");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(2);
  expect(bodies[2].history.map((h) => h.content)).toEqual(["Asha slow question", "reply to Asha slow question"]);
  expect(JSON.stringify(bodies[2])).not.toContain("Bala");
});

test("switching away and back while an answer is in flight shows it once, in the right thread", async ({ page }) => {
  let release: (() => void) | null = null;
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, async (r: Route) => {
    const b = r.request().postDataJSON() as Body;
    if (b.question.startsWith("Asha slow")) await new Promise<void>((res) => (release = res));
    return r.fulfill({ json: reply(b) });
  });
  await twoPeople(page);
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await page.getByTestId("ask-input").fill("Asha slow question");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("thinking")).toBeVisible();
  await page.getByTestId("ask-person").selectOption({ label: "Bala Raju" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await page.getByTestId("ask-person").selectOption({ label: "Asha Rani" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect.poll(() => release !== null).toBe(true);
  release!();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("answer-general")).toHaveText("reply to Asha slow question");
  await page.reload();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await page.getByTestId("ask-person").selectOption({ label: "Bala Raju" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(0);
});

test("report-context consent is per person and only that person's values are sent", async ({ page }) => {
  const bodies: Body[] = [];
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, (r: Route) => {
    const b = r.request().postDataJSON() as Body;
    bodies.push(b);
    return r.fulfill({ json: reply(b) });
  });
  await twoPeople(page);
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");

  // Asha consents
  await page.getByTestId("use-data").click();
  await expect(page.getByTestId("consent-dialog")).toContainText("Asha Rani");
  await page.getByTestId("consent-yes").click();
  await expect(page.getByTestId("use-data")).toBeChecked();
  await page.getByTestId("ask-input").fill("is my sugar ok");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[0].context!.results.map((r) => r.test)).toEqual(["HbA1c"]);
  expect(bodies[0].context!.profile.age).toBe(61);

  // switch to Bala: the box is off and his consent is asked separately, naming him
  await page.getByTestId("ask-person").selectOption({ label: "Bala Raju" });
  await expect(page.getByTestId("use-data")).not.toBeChecked();
  await page.getByTestId("ask-input").fill("what is ldl");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[1].context).toBeUndefined();
  await page.getByTestId("use-data").click();
  await expect(page.getByTestId("consent-dialog")).toContainText("Bala Raju");
  await expect(page.getByTestId("consent-dialog")).not.toContainText("Asha");
  await page.getByTestId("consent-yes").click();
  await page.getByTestId("ask-input").fill("is my ldl ok");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(2);
  expect(bodies[2].context!.results.map((r) => r.test)).toEqual(["LDL Cholesterol"]);
  expect(bodies[2].context!.profile.age).toBe(67);
  expect(JSON.stringify(bodies[2])).not.toContain("HbA1c");
  expect(JSON.stringify(bodies[2])).not.toContain("7.1");
  expect(bodies[2].history.map((h) => h.content)).toEqual(["what is ldl", "reply to what is ldl"]);

  // back to Asha: her consent is remembered for this session, but the box starts off again
  await page.getByTestId("ask-person").selectOption({ label: "Asha Rani" });
  await expect(page.getByTestId("use-data")).not.toBeChecked();
  await page.getByTestId("use-data").click();
  await expect(page.getByTestId("consent-dialog")).toHaveCount(1);
  await expect(page.getByTestId("consent-dialog")).not.toBeVisible();
  await page.getByTestId("ask-input").fill("and my sugar again");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(2);
  expect(bodies[3].context!.results.map((r) => r.test)).toEqual(["HbA1c"]);
  expect(JSON.stringify(bodies[3])).not.toContain("LDL");
  for (const b of bodies) expect(JSON.stringify(b)).not.toMatch(/Asha|Bala|Rani|Raju/);
});
