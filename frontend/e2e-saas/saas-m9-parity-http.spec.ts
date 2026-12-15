// M9 parity #29 and #24 against the HTTP client (the production patient bundle, dist-demo, with a mocked
// /api/v2 per test: each test has its own state). Ask MedBridge says the service may be waking up while a
// question waits, gives a safe offline answer made on the device when MedBridge cannot be reached (red
// flag words: the emergency guidance; anything else: try again later), and the request carries only the
// question, the language, the confirmed country and earlier questions, never a saved value.
import { expect, type Page, type Route, test } from "@playwright/test";
import { CODE, mockApi } from "./mockApi";
import { openTab } from "./nav";

const PID = "20000000-0000-0000-0000-000000000001";
type Mode = "ok" | "slow" | "network" | "down" | "busy";

async function signIn(page: Page) {
  await page.goto("./patient.html");
  await page.getByTestId("signin-email").fill("asha.patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
}

async function patientWorkspace(page: Page, state: { mode: Mode; asks: unknown[] }) {
  await mockApi(page);
  // registered after mockApi, so these answer first: the patient API of the M5+ workspace
  await page.route("**/api/v2/patient/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/patient/profiles") return json(200, { items: [{ id: PID, name: "Asha (synthetic)", dob: "1958-03-14", sex: "female", language: "te", in_india: true, guardian: false }] });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112", "108", "14416"] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 2, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path === "/patient/ask") {
      state.asks.push(req.postDataJSON());
      if (state.mode === "network") return route.abort("failed");
      if (state.mode === "down") return json(503, { error: "unavailable", message: "Service unavailable" });
      if (state.mode === "busy") return json(429, { error: "rate_limited", message: "Too many requests" });
      if (state.mode === "slow") await new Promise((r) => setTimeout(r, 6000));
      return json(200, { kind: "library", private: false, ai_used: true, answer: "Fever is a body temperature that is higher than normal. [1]", citations: [{ n: 1, title: "Fever", section: "Summary", url: "https://medlineplus.gov/fever.html" }], language: "en", language_note: null, followup: false });
    }
    return json(404, { error: "not_found", message: "not found" });
  });
  await signIn(page);
  await openTab(page, "ask");
  await expect(page.getByTestId("pa-ask-input")).toBeVisible();
}
async function ask(page: Page, text: string) {
  await page.getByTestId("pa-ask-input").fill(text);
  await page.getByTestId("pa-ask-submit").click();
}

test.describe("M9 parity: Ask never stuck (#29), against the HTTP client", () => {
  test("a slow service: the waking notice while the question waits, then the answer", async ({ page }) => {
    const state = { mode: "slow" as Mode, asks: [] as unknown[] };
    await patientWorkspace(page, state);
    await ask(page, "What is fever?");
    await expect(page.getByTestId("pa-ask-thinking")).toBeVisible();
    await expect(page.getByTestId("pa-ask-waking")).toContainText("If MedBridge was asleep", { timeout: 10_000 });
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library", { timeout: 15_000 });
    await expect(page.getByTestId("pa-ask-waking")).toHaveCount(0);
  });

  test("no connection: a safe offline answer made on the device; red flags get the emergency guidance", async ({ page }) => {
    const state = { mode: "network" as Mode, asks: [] as unknown[] };
    await patientWorkspace(page, state);
    await ask(page, "What is fever?");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-offline", "network");
    await expect(page.getByTestId("pa-ask-offline")).toHaveText("Offline answer, made on this device");
    await expect(page.getByTestId("pa-ask-text")).toContainText("try again later");
    await ask(page, "I have severe chest pain right now");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "emergency");
    await expect(page.getByTestId("pa-ask-text")).toContainText("108");
    await expect(page.getByTestId("pa-ask-call").getByRole("link").first()).toHaveAttribute("href", "tel:112");
    await page.getByTestId("pa-lang").selectOption("hi");
    await ask(page, "मुझे सीने में तेज़ दर्द हो रहा है");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-offline", "network");
    await expect(page.getByTestId("pa-ask-offline")).toHaveText("ऑफ़लाइन जवाब, इसी डिवाइस पर बना");
  });

  test("service down (503) or busy (429): the offline answer too, never a blank screen", async ({ page }) => {
    const state = { mode: "down" as Mode, asks: [] as unknown[] };
    await patientWorkspace(page, state);
    await ask(page, "What is fever?");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-offline", "down");
    state.mode = "busy";
    await ask(page, "What is a migraine?");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-offline", "busy");
    await expect(page.getByTestId("pa-ask-offline-note")).toContainText("busy");
    state.mode = "ok";
    await ask(page, "What is fever?");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
    await expect(page.getByTestId("pa-ask-answer")).not.toHaveAttribute("data-offline", /.+/);
  });

  test("the request carries only the question, language, confirmed country and earlier general questions", async ({ page }) => {
    const state = { mode: "ok" as Mode, asks: [] as unknown[] };
    await patientWorkspace(page, state);
    await page.getByTestId("country-select").selectOption("US");
    await ask(page, "What is fever?");
    await expect(page.getByTestId("pa-ask-answer")).toBeVisible();
    await ask(page, "What causes it?");
    await expect(page.getByTestId("pa-ask-turn")).toHaveCount(2);
    await expect.poll(() => state.asks.length).toBe(2);
    expect(state.asks).toEqual([
      { question: "What is fever?", language: "en", country: "US" },
      { question: "What causes it?", language: "en", country: "US", history: ["What is fever?"] },
    ]);
  });

  test("the language and the confirmed country are remembered after a reload and a new sign-in (#3, #26)", async ({ page }) => {
    const state = { mode: "ok" as Mode, asks: [] as unknown[] };
    await patientWorkspace(page, state);
    await page.getByTestId("pa-lang").selectOption("te");
    await page.getByTestId("country-select").selectOption("GB");
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText("999");
    await page.reload();
    await signIn(page); // the review session is in memory only (DEC-7, saas-m9-session): sign in again
    await expect(page.getByTestId("pa-lang")).toHaveValue("te");
    await expect(page.getByTestId("pa-home-change").or(page.getByTestId("pa-home-book"))).toHaveText(/[\u0c00-\u0c7f]/);
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("999");
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "GB");
    await ask(page, "I have severe chest pain right now");
    await expect.poll(() => state.asks.length).toBe(1);
    expect(state.asks[0]).toEqual({ question: "I have severe chest pain right now", language: "te", country: "GB" });
  });
});
