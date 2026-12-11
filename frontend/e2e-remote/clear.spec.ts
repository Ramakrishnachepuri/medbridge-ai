// "Clear conversation" must remove one person's conversation everywhere: the screen, the app's
// memory, IndexedDB and every later request to the server. Synthetic people only.
import { expect, test, type Page, type Route } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

const API = "https://api.medbridge.test/api/v1/chat";
const HEALTH = "https://api.medbridge.test/api/v1/health";
type Body = { question: string; history: { role: string; content: string }[] };
const reply = (q: string) => ({ answer: `reply to ${q}`, sections: { general: `reply to ${q}`, from_your_data: null }, citations: [], emergency: false, language: "en", mode: "llm", provider: "gemini" });

async function threads(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("medbridge-personal");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const d = req.result;
          const tx = d.transaction(["threads", "profiles"], "readonly");
          const th = tx.objectStore("threads").getAll();
          const pr = tx.objectStore("profiles").getAll();
          tx.oncomplete = () => {
            const names = new Map((pr.result as { id: string; name: string }[]).map((p) => [p.id, p.name]));
            const out: Record<string, string[]> = {};
            for (const t of th.result as { profileId: string; turns: { q: string }[] }[]) out[names.get(t.profileId) ?? t.profileId] = t.turns.map((x) => x.q);
            d.close();
            resolve(out);
          };
        };
      }),
  );
}

/** Two people, Uma (asked first) and Hari, each with one question already answered. */
async function twoPeople(page: Page, bodies: Body[], hold?: { on: boolean; routes: Route[] }) {
  await page.route(HEALTH, (r) => r.fulfill({ json: { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1", min_age: 18 } }));
  await page.route(API, (r) => {
    const b = r.request().postDataJSON() as Body;
    bodies.push(b);
    if (hold?.on) return void hold.routes.push(r);
    return r.fulfill({ json: reply(b.question) });
  });
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await page.getByTestId("f-name").fill("Uma Shankar");
  await page.getByTestId("f-dob").fill(dobFor("66"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("home-actions")).toBeVisible();
  await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill("Hari Prasad");
  await page.getByTestId("f-dob").fill(dobFor("70"));
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("profile-list")).toBeVisible();
  await page.goto("./#/ask");
  await expect(page.getByTestId("thread-for")).toContainText("Hari Prasad");
  await ask(page, "hari one", 1);
  await page.getByTestId("ask-person").selectOption({ label: "Uma Shankar" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await ask(page, "uma one", 1);
  await ask(page, "uma two", 2);
}

async function ask(page: Page, q: string, answers: number) {
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(answers);
}

test("after clear and a page refresh the conversation stays empty and the next request has no history", async ({ page }) => {
  const bodies: Body[] = [];
  await twoPeople(page, bodies);
  expect(bodies.at(-1)!.history.map((h) => h.content)).toEqual(["uma one", "reply to uma one"]);
  await page.getByTestId("ask-clear").click();
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await expect(page.getByTestId("conversation")).not.toContainText("uma one");
  expect((await threads(page))["Uma Shankar"]).toEqual([]);
  await page.reload();
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  expect((await threads(page))["Uma Shankar"]).toEqual([]);
  await ask(page, "uma after clear", 1);
  expect(bodies.at(-1)!.question).toBe("uma after clear");
  expect(bodies.at(-1)!.history).toEqual([]);
});

test("after clear, switching to another person and back does not bring it back; the other person's conversation is untouched", async ({ page }) => {
  const bodies: Body[] = [];
  await twoPeople(page, bodies);
  await page.getByTestId("ask-clear").click();
  await expect(page.getByTestId("answer")).toHaveCount(0);

  await page.getByTestId("ask-person").selectOption({ label: "Hari Prasad" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("conversation")).toContainText("hari one");
  expect((await threads(page))["Hari Prasad"]).toEqual(["hari one"]);
  await ask(page, "hari two", 2);
  expect(bodies.at(-1)!.history.map((h) => h.content)).toEqual(["hari one", "reply to hari one"]);

  await page.getByTestId("ask-person").selectOption({ label: "Uma Shankar" });
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "uma fresh", 1);
  expect(bodies.at(-1)!.history).toEqual([]);
  // also through the Family page and a full navigation
  await page.goto("./#/family");
  await page.getByTestId("profile-card").filter({ hasText: "Hari Prasad" }).getByTestId("select-profile").click();
  await page.goto("./#/family");
  await page.getByTestId("profile-card").filter({ hasText: "Uma Shankar" }).getByTestId("select-profile").click();
  await page.goto("./#/ask");
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await expect(page.getByTestId("conversation")).not.toContainText("uma one");
  expect(await threads(page)).toEqual({ "Uma Shankar": ["uma fresh"], "Hari Prasad": ["hari one", "hari two"] });
});

test("clearing while an answer is still on its way does not bring the old conversation back", async ({ page }) => {
  const bodies: Body[] = [];
  const hold = { on: false, routes: [] as Route[] };
  await twoPeople(page, bodies, hold);
  hold.on = true;
  await page.getByTestId("ask-input").fill("uma pending");
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("thinking")).toBeVisible();
  await expect.poll(() => hold.routes.length).toBe(1);
  await page.getByTestId("ask-clear").click();
  await expect(page.getByTestId("answer")).toHaveCount(0);
  expect((await threads(page))["Uma Shankar"]).toEqual([]);
  // the server answers now
  const late = hold.routes.shift()!;
  await late.fulfill({ json: reply("uma pending") });
  hold.on = false;
  await page.waitForTimeout(500); // give the late answer every chance to be (wrongly) saved or shown
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await expect(page.getByTestId("conversation")).not.toContainText("uma");
  expect((await threads(page))["Uma Shankar"]).toEqual([]);
  await page.reload();
  await expect(page.getByTestId("conversation")).toHaveAttribute("data-loaded", "true");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "uma next", 1);
  expect(bodies.at(-1)!.history).toEqual([]);
  expect((await threads(page))["Hari Prasad"]).toEqual(["hari one"]);
});
