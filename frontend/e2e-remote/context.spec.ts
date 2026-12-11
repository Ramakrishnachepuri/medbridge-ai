// Conversation context and answer language, checked on what actually leaves the browser.
// Regression tests for the live findings of 2026-12-08 (synthetic people and questions only):
// * a chain of follow-ups sends every earlier turn of this person's conversation, in order;
// * the language sent is the one chosen in the app, whatever language the question is typed in
//   (romanised Hindi with the Hindi screen is sent as "hi", Tenglish with the Telugu screen as "te");
// * after "Delete all my data" no old turn is ever sent again, also after a reload.
import { expect, test, type Page, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
type Body = { question: string; language: string; history: { role: string; content: string }[] };
const reply = (b: Body) => {
  const text = b.language === "hi" ? `उत्तर: ${b.question}` : b.language === "te" ? `సమాధానం: ${b.question}` : `reply to ${b.question}`;
  return { answer: text, sections: { general: text, from_your_data: null }, citations: [], emergency: false, language: b.language, mode: "llm", provider: "gemini" };
};

async function mock(page: Page, bodies: Body[]) {
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, (r: Route) => {
    const b = r.request().postDataJSON() as Body;
    bodies.push(b);
    return r.fulfill({ json: reply(b) });
  });
}

async function person(page: Page, name: string, age: string, first: boolean) {
  if (first) {
    await page.goto("./");
    await page.getByTestId("start-personal").click();
  } else await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill(name);
  await page.getByTestId("f-dob").fill(dobFor(age));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId(first ? "home-actions" : "profile-list")).toBeVisible();
}

async function ask(page: Page, q: string, answers: number) {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(answers);
}

async function threadCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const req = indexedDB.open("medbridge-personal");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const d = req.result;
          const all = d.transaction("threads", "readonly").objectStore("threads").getAll();
          all.onsuccess = () => {
            const n = (all.result as { turns: unknown[] }[]).reduce((s, t) => s + t.turns.length, 0);
            d.close();
            resolve(n);
          };
        };
      }),
  );
}

test("a chain of four follow-ups sends every earlier turn, in order", async ({ page }) => {
  const bodies: Body[] = [];
  await mock(page, bodies);
  await person(page, "Kamala Devi", "64", true);
  await page.goto("./#/ask");
  const chain = ["What is HbA1c?", "what is the normal range?", "how often should it be checked?", "and for my mother?"];
  for (const [i, q] of chain.entries()) await ask(page, q, i + 1);
  expect(bodies.map((b) => b.history.length)).toEqual([0, 2, 4, 6]);
  expect(bodies[3].history).toEqual([
    { role: "user", content: "What is HbA1c?" },
    { role: "assistant", content: "reply to What is HbA1c?" },
    { role: "user", content: "what is the normal range?" },
    { role: "assistant", content: "reply to what is the normal range?" },
    { role: "user", content: "how often should it be checked?" },
    { role: "assistant", content: "reply to how often should it be checked?" },
  ]);
  // the chain survives a reload: the next follow-up still carries the last three turns
  await page.reload();
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await ask(page, "is it fasting?", 5);
  expect(bodies[4].history.map((h) => h.content)).toEqual([
    "what is the normal range?",
    "reply to what is the normal range?",
    "how often should it be checked?",
    "reply to how often should it be checked?",
    "and for my mother?",
    "reply to and for my mother?",
  ]);
});

test("the language sent is the app's language, for English, Telugu and Hindi, romanised questions included", async ({ page }) => {
  const bodies: Body[] = [];
  await mock(page, bodies);
  await person(page, "Kamala Devi", "64", true);
  await page.goto("./#/ask");
  const cases: [string, string][] = [
    ["hi", "HbA1c kya hota hai?"],
    ["hi", "What is HbA1c?"],
    ["te", "HbA1c ante enti?"],
    ["te", "What is HbA1c?"],
    ["en", "HbA1c kya hota hai?"],
    ["en", "HbA1c ante enti?"],
  ];
  for (const [i, [lang, q]] of cases.entries()) {
    await page.getByTestId(`lang-${lang}`).first().click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang === "en" ? "en-IN" : lang);
    await ask(page, q, i + 1);
    expect(bodies[i].language, `${lang}: ${q}`).toBe(lang);
  }
  await expect(page.getByTestId("answer").nth(0)).toContainText("उत्तर");
  await expect(page.getByTestId("answer").nth(2)).toContainText("సమాధానం");
  await expect(page.getByTestId("answer").nth(4)).toContainText("reply to");
});

test("after Delete all my data no old turn is ever sent again, also after a reload", async ({ page }) => {
  const bodies: Body[] = [];
  await mock(page, bodies);
  await person(page, "Kamala Devi", "64", true);
  await person(page, "Ravi Teja", "68", false);
  await page.goto("./#/ask");
  await ask(page, "ravi old question", 1);
  await page.getByTestId("ask-person").selectOption({ label: "Kamala Devi" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await ask(page, "kamala old question", 1);
  expect(await threadCount(page)).toBe(2);

  await page.goto("./#/data");
  await page.getByTestId("clear-all").click();
  await page.getByTestId("confirm-ok").click();
  await expect(page.getByTestId("profile-form")).toBeVisible();
  expect(await threadCount(page)).toBe(0);
  await page.reload();
  await expect(page.getByTestId("profile-form")).toBeVisible();
  expect(await threadCount(page)).toBe(0);

  // a new person (even with an old name) starts with an empty conversation
  await page.getByTestId("f-name").fill("Kamala Devi");
  await page.getByTestId("f-dob").fill(dobFor("64"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "new question", 1);
  const last = bodies.at(-1)!;
  expect(last.question).toBe("new question");
  expect(last.history).toEqual([]);
  expect(JSON.stringify(last)).not.toContain("old question");
  await page.reload();
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await ask(page, "second new question", 2);
  expect(bodies.at(-1)!.history.map((h) => h.content)).toEqual(["new question", "reply to new question"]);
});
