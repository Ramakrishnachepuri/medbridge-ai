import { expect, test, type Page, type Route } from "@playwright/test";
import { tr } from "../src/app/i18n/strings";
import type { Lang } from "../src/lib/types";

const API = "https://api.medbridge.test/api/v1/chat";
const ok = (over: Record<string, unknown> = {}) => ({ answer: "HbA1c shows your average blood sugar over about three months.", sections: { general: "HbA1c shows your average blood sugar over about three months.", from_your_data: null }, citations: [{ title: "Hemoglobin A1C (HbA1c) Test", url: "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/" }], emergency: false, language: "en", mode: "llm", provider: "gemini", ...over });

const HEALTH = "https://api.medbridge.test/api/v1/health";
const healthy = { status: "ok", llm_provider: "gemini", llm_available: true, rag_ready: true, version: "1.0.0", notice: "Educational information only, not medical advice. For adults (18+).", min_age: 18 };

async function setup(page: Page) {
  if (!(page as unknown as { _healthMocked?: boolean })._healthMocked) await page.route(HEALTH, (r: Route) => r.fulfill({ json: healthy }));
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
  await expect(page.getByTestId("ask-note")).toContainText("Groq");
  await expect(page.getByTestId("ask-note")).not.toContainText("Gemini");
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
  // v1.1.1: report values are answered without any AI model, so the dialog must say they go to no AI service
  await expect(page.getByTestId("consent-dialog")).toContainText("They are not sent to any AI service");
  await expect(page.getByTestId("consent-dialog")).not.toContainText("Groq");
  await expect(page.getByTestId("consent-dialog")).not.toContainText("Gemini");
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

test("health: notice, 18+ line and ready state; down state when the server is unavailable", async ({ page }) => {
  await page.route(API, (r: Route) => r.fulfill({ json: ok() }));
  await setup(page);
  await expect(page.getByTestId("adult-line")).toContainText("18+");
  await expect(page.getByTestId("server-ready")).toBeVisible();
  await expect(page.getByTestId("server-notice")).toContainText("Educational information only");
  await page.getByTestId("lang-te").click();
  await expect(page.getByTestId("adult-line")).toContainText("పెద్దవారి");
});

test("health down shows an honest message", async ({ page }) => {
  (page as unknown as { _healthMocked?: boolean })._healthMocked = true;
  await page.route(HEALTH, (r: Route) => r.fulfill({ status: 503, json: { error: "down" } }));
  await setup(page);
  await expect(page.getByTestId("server-down")).toContainText("not available right now");
});

test("multi-turn: only the last 6 messages are sent as history", async ({ page }) => {
  const bodies: { history: { role: string; content: string }[] }[] = [];
  await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok({ answer: `answer ${bodies.length}`, sections: { general: `answer ${bodies.length}`, from_your_data: null } }) }); });
  await setup(page);
  for (const q of ["What is HbA1c?", "What is LDL?", "What is TSH?", "And ferritin?", "And creatinine?"]) {
    await ask(page, q);
    await expect(page.getByTestId("answer")).toHaveCount(bodies.length);
  }
  expect(bodies.map((b) => b.history.length)).toEqual([0, 2, 4, 6, 6]);
  expect(bodies[4].history[0]).toEqual({ role: "user", content: "What is LDL?" });
  expect(bodies[4].history[5]).toEqual({ role: "assistant", content: "answer 4" });
});

test("each person has their own conversation: no history leaks between profiles or into the demo", async ({ page }) => {
  const bodies: { question: string; history: { role: string; content: string }[]; context?: unknown }[] = [];
  await page.route(API, (r: Route) => { const b = r.request().postDataJSON(); bodies.push(b); return r.fulfill({ json: ok({ answer: `reply to ${b.question}`, sections: { general: `reply to ${b.question}`, from_your_data: null } }) }); });
  await setup(page); // profile "Sita Rao" with a saved report
  await ask(page, "Sita question one");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await page.getByTestId("use-data").click();
  await page.getByTestId("consent-yes").click();
  await ask(page, "Sita question two");
  await expect(page.getByTestId("answer")).toHaveCount(2);

  // second person
  await page.goto("./#/family/new");
  await page.getByTestId("f-name").fill("Bala Krishna");
  await page.getByTestId("f-age").fill("70");
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("profile-list")).toBeVisible();
  await page.goto("./#/ask");
  await expect(page.getByTestId("thread-for")).toContainText("Bala Krishna");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "Bala question one");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[2].history).toEqual([]);
  expect(bodies[2].context).toBeUndefined(); // consent was given for Sita only

  // back to the first person: their thread returns, and only it is sent
  await page.getByTestId("ask-person").selectOption({ label: "Sita Rao" });
  await expect(page.getByTestId("answer")).toHaveCount(2);
  await ask(page, "Sita question three");
  await expect(page.getByTestId("answer")).toHaveCount(3);
  expect(bodies[3].history.map((h) => h.content)).toEqual(["Sita question one", "reply to Sita question one", "Sita question two", "reply to Sita question two"]);
  expect(JSON.stringify(bodies[3])).not.toContain("Bala");

  // persists after reload, per person
  await page.reload();
  await expect(page.getByTestId("answer")).toHaveCount(3);

  // the demo family has its own, empty threads
  await page.goto("./#/welcome");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/ask");
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "demo question");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[4].history).toEqual([]);

  // names of people never reach the server
  for (const b of bodies) for (const n of ["Sita", "Rao", "Bala", "Krishna", "Arjun"]) expect(JSON.stringify(b).replace(/Sita question \w+|reply to Sita question \w+|Bala question \w+|reply to Bala question \w+/g, "")).not.toContain(n);
});

test("clearing a conversation clears only that person's thread", async ({ page }) => {
  const bodies: { history: unknown[] }[] = [];
  await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok() }); });
  await setup(page);
  await ask(page, "first");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  await page.getByTestId("ask-clear").click();
  await page.reload();
  await expect(page.getByTestId("answer")).toHaveCount(0);
  await ask(page, "second");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[1].history).toEqual([]);
});

test("context sent after consent respects the server's limits (40 results, short fields)", async ({ page }) => {
  const bodies: { context?: { results: unknown[] } }[] = [];
  await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok() }); });
  await page.route(HEALTH, (r: Route) => r.fulfill({ json: healthy }));
  await page.goto("./");
  await page.getByTestId("start-demo").click(); // Arjun has 3 reports x 12 tests = 36; Venkat more
  await page.goto("./#/ask");
  await page.getByTestId("ask-person").selectOption({ label: "Venkat Rao" });
  await page.getByTestId("use-data").click();
  await page.getByTestId("consent-yes").click();
  await ask(page, "is my creatinine ok");
  await expect(page.getByTestId("answer")).toHaveCount(1);
  expect(bodies[0].context!.results.length).toBeLessThanOrEqual(40);
  expect(JSON.stringify(bodies[0])).not.toContain("Venkat");
});

test("outage messages are the same friendly, translated text in every language and browser", async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install();
  let scenario: "429" | "503" | "offline" | "hold" = "429";
  const held: Route[] = [];
  await page.route(API, (r: Route) => {
    if (scenario === "429") return r.fulfill({ status: 429, json: { error: "rate_limited", retry_after: 30 } });
    if (scenario === "503") return r.fulfill({ status: 503, json: { error: "llm_unavailable" } });
    if (scenario === "offline") return r.abort("internetdisconnected");
    held.push(r); // never answers: the app's own 75 second limit decides
  });
  await setup(page);
  const notices = page.getByTestId("answer-notice");
  let n = 0;
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    scenario = "429";
    await ask(page, "What does HbA1c measure?");
    await expect(notices.nth(n++)).toHaveText(tr("notice_rate", lang, { s: 30 }));
    scenario = "503";
    await ask(page, "What does HbA1c measure?");
    await expect(notices.nth(n++)).toHaveText(tr("notice_unavailable", lang));
    scenario = "offline";
    await ask(page, "What does HbA1c measure?");
    await expect(notices.nth(n++)).toHaveText(tr("notice_offline", lang));
    scenario = "hold";
    await ask(page, "What does HbA1c measure?");
    await page.clock.runFor(6_000);
    await expect(page.getByTestId("waking")).toHaveText(tr("waking", lang));
    await page.clock.runFor(70_000);
    await expect(notices.nth(n++)).toHaveText(tr("notice_timeout", lang));
    await expect(page.getByTestId("answer")).toHaveCount(n);
    // every outage answer is still a real answer from the device, labelled as such
    await expect(page.getByTestId("mode-badge").last()).toHaveText(tr("badge_fallback", lang));
  }
  // switching language later re-translates earlier notices (they are stored as codes, not text)
  await page.getByTestId("lang-en").click();
  await expect(notices.nth(3 * 4 - 1)).toHaveText(tr("notice_timeout", "en"));
  await expect(notices.nth(4)).toHaveText(tr("notice_rate", "en", { s: 30 }));
});

test("server down at start: the same translated message in all three languages", async ({ page }) => {
  (page as unknown as { _healthMocked?: boolean })._healthMocked = true;
  await page.route(HEALTH, (r: Route) => r.fulfill({ status: 503, json: { error: "down" } }));
  await setup(page);
  for (const lang of ["en", "te", "hi"] as Lang[]) {
    await page.getByTestId(`lang-${lang}`).click();
    await expect(page.getByTestId("server-down")).toHaveText(tr("ask_server_down", lang));
  }
});

test.describe("country hint (v1.1.1)", () => {
  test.use({ timezoneId: "Asia/Kolkata" });

  test("the country is sent only after the person confirms it, and emergencies stay on the device", async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route(API, (r: Route) => { bodies.push(r.request().postDataJSON()); return r.fulfill({ json: ok() }); });
    await setup(page);
    await expect(page.getByTestId("country-suggest")).toHaveAttribute("data-suggested", "IN");
    await ask(page, "What does HbA1c measure?");
    await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "llm");
    expect(bodies[0]).not.toHaveProperty("country"); // a suggestion is never sent
    await page.getByTestId("country-confirm").click();
    await ask(page, "What is LDL?");
    await expect(page.getByTestId("answer")).toHaveCount(2);
    expect(bodies[1]).toMatchObject({ country: "IN" });
    await page.getByTestId("country-select").selectOption("other");
    await ask(page, "What is HDL?");
    await expect(page.getByTestId("answer")).toHaveCount(3);
    expect(bodies[2]).not.toHaveProperty("country");
    await ask(page, "I have severe chest pain and cannot breathe");
    await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "emergency");
    await expect(page.getByTestId("answer").last().getByTestId("emergency")).not.toHaveText(/[0-9]/);
    expect(bodies).toHaveLength(3); // the emergency never went to the server
  });

  test("no AI model on the server: the status says answers come from MedlinePlus, not that the server is down", async ({ page }) => {
    (page as unknown as { _healthMocked?: boolean })._healthMocked = true;
    await page.route(HEALTH, (r: Route) => r.fulfill({ json: { ...healthy, llm_provider: "none", llm_available: false } }));
    await setup(page);
    await expect(page.getByTestId("server-basic")).toContainText("MedlinePlus");
    await expect(page.getByTestId("server-down")).toHaveCount(0);
  });
});

// v1.1.1 (MB_PRIVATE_NO_LLM): questions about the person's own health are answered on the server without
// any AI model. The Ask note says so in every language, and the server's note under such an answer is shown.
const PRIVATE_NOTE = {
  en: "Because this question is about your own health, it is answered without any AI model. This answer is taken from trusted MedlinePlus pages.",
  te: "ఈ ప్రశ్న మీ సొంత ఆరోగ్యం గురించి కాబట్టి, ఏ AI మోడల్ లేకుండానే సమాధానం ఇస్తాం. ఈ సమాధానం విశ్వసనీయ MedlinePlus పేజీల నుండి తీసుకున్నది.",
  hi: "यह सवाल आपकी अपनी सेहत के बारे में है, इसलिए इसका जवाब बिना किसी AI मॉडल के दिया जाता है। यह जवाब भरोसेमंद MedlinePlus पेजों से लिया गया है।",
} as const;
const NO_AI = { en: "without any AI model", te: "ఏ AI మోడల్ లేకుండా", hi: "बिना किसी AI मॉडल" } as const;

test("personal questions: the note says they are answered without AI from trusted sources, in three languages", async ({ page }) => {
  let lang: Lang = "en";
  await page.route(API, (r: Route) => r.fulfill({ json: ok({ mode: "fallback", provider: "medlineplus-retrieval", language: lang, notice: PRIVATE_NOTE[lang as keyof typeof PRIVATE_NOTE] }) }));
  await setup(page);
  const qs = { en: "I have diabetes, what should I eat?", te: "నాకు షుగర్ ఉంది, ఏమి తినాలి?", hi: "मुझे बीपी है, क्या करूँ?" } as const;
  let n = 0;
  for (const l of ["en", "te", "hi"] as const) {
    lang = l;
    await page.getByTestId(`lang-${l}`).click();
    await expect(page.getByTestId("ask-note")).toContainText(tr("ask_remote_note", l));
    await expect(page.getByTestId("ask-note")).toContainText(NO_AI[l]);
    await ask(page, qs[l]);
    n += 1;
    await expect(page.getByTestId("answer")).toHaveCount(n);
    await expect(page.getByTestId("server-answer-note").last()).toHaveText(PRIVATE_NOTE[l]);
    await expect(page.getByTestId("mode-badge").last()).not.toHaveText(tr("badge_llm", l));
  }
});

// v1.1.1: when the server cannot answer (offline, asleep, 429) the on-device answer gives the same
// fixed NHS-based pregnancy guidance as the server, never "not in the saved pages", and the emergency
// line only has a number once the person has chosen their country.
test.describe("pregnancy on the device", () => {
  test.use({ timezoneId: "UTC", locale: "en" });
  test("offline and 429: fixed pregnancy guidance with NHS sources; number only for a chosen country", async ({ page }) => {
    let n = 0;
    await page.route(API, (r: Route) => (n++ === 0 ? r.abort() : r.fulfill({ status: 429, json: { error: "rate_limited", retry_after: 30 } })));
    await setup(page);
    await ask(page, "I am pregnant and have a fever, what should I do?");
    let a = page.getByTestId("answer").last();
    await expect(page.getByTestId("answer-notice").last()).toContainText("Could not reach the AI server");
    await expect(a.getByTestId("answer-general")).toContainText("contact your doctor or midwife promptly");
    await expect(a.getByTestId("answer-general")).toContainText("contact your local emergency services now");
    await expect(a.getByTestId("answer-general")).not.toHaveText(/[0-9]/);
    await expect(a.getByTestId("answer-general")).not.toContainText("saved pages");
    await expect(a.getByTestId("citation")).toHaveCount(2);
    await expect(a.getByTestId("citation").first()).toHaveAttribute("href", "https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/");
    await expect(a.getByTestId("citation").last()).toHaveAttribute("href", "https://www.nhs.uk/symptoms/fever-in-adults/");
    await page.getByTestId("country-select").selectOption("IN");
    await page.getByTestId("lang-hi").click();
    await ask(page, "गर्भावस्था में योग कर सकते हैं?");
    await expect(page.getByTestId("answer")).toHaveCount(2);
    a = page.getByTestId("answer").last();
    await expect(page.getByTestId("answer-notice").last()).toContainText("30");
    await expect(a.getByTestId("answer-general")).toContainText("मिडवाइफ़");
    await expect(a.getByTestId("answer-general")).toContainText("112");
    await expect(a.getByTestId("citation")).toHaveAttribute("href", /^https:\/\/www\.nhs\.uk\/pregnancy\//);
    expect(n).toBe(2);
  });
});
