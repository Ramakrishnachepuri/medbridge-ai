// P5.5 connected history against the HTTP client (the production patient bundle, dist-demo, with a mocked
// /api/v2 per test). Records > Results over time shows "Your health story" only while GET /auth/options says
// connected_history (SAAS_FLAG_CONNECTED_HISTORY, off in production): one timeline newest first with dates
// in plain words, how clearly read results changed, where each medicine came from, what is not shared, and
// every button at least 44 px tall. Read only: the screen sends no change. Synthetic data only.
import { expect, type Page, type Route, test } from "@playwright/test";
import { CODE, mockApi } from "./mockApi";
import { openRecords } from "./patient";

const PID = "20000000-0000-0000-0000-000000000001";

const HISTORY = {
  patient_id: PID,
  relation: "owner",
  shared: { reports: true, prescriptions: true, medicines: true, visits: true },
  events: [
    { kind: "visit", id: "v2", date: "2027-01-20", title: "Dr Farah (synthetic)", source: "visit", mode: "video", status: "confirmed", upcoming: true },
    { kind: "report", id: "r2", date: "2026-04-15", title: "Synthetic Lab", source: "device_confirmed", values: 3, outside_range: 1, unclear: 1 },
    { kind: "prescription", id: "p1", date: "2026-03-01", title: "Dr Rao (synthetic)", source: "doctor_signed", items: 2 },
    { kind: "medicine", id: "m1", date: "2026-03-01", title: "Metformin-SYN 500 mg", source: "doctor_confirmed" },
    { kind: "report", id: "r1", date: "2026-01-02", title: "Synthetic Lab", source: "self", values: 2, outside_range: 0, unclear: 0 },
  ],
  trends: [
    {
      test_id: "hba1c",
      name: "HbA1c",
      unit: "%",
      direction: "higher",
      points: [
        { date: "2026-01-02", value: 6.1, value_text: "6.1", flag: "normal", report_id: "r1", corrected: false },
        { date: "2026-04-15", value: 7.4, value_text: "7.4", flag: "high", report_id: "r2", corrected: false },
      ],
      latest: { date: "2026-04-15", value: 7.4, value_text: "7.4", flag: "high", report_id: "r2", corrected: false },
    },
  ],
  medicines: [
    { id: "m1", name: "Metformin-SYN 500 mg", schedule: "1-0-1 after food", source: "doctor_confirmed", start_on: "2026-03-01", end_on: null },
    { id: "m2", name: "Vitamin-SYN D3", schedule: "once a week", source: "photo", start_on: null, end_on: null },
  ],
  undated_medicines: 1,
};

async function open(page: Page, opts: { on: boolean; history?: unknown; fail?: boolean }) {
  const seen: string[] = [];
  await mockApi(page);
  // registered after mockApi, so these answer first
  // signed in only: the sign-in screen keeps the answer it always had from the mock (the flag is read after sign-in)
  await page.route("**/api/v2/auth/options", (route: Route) =>
    route.request().headers()["authorization"] ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ connected_history: opts.on }) }) : route.fallback(),
  );
  await page.route("**/api/v2/patient/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    seen.push(`${req.method()} ${path}`);
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/patient/profiles") return json(200, { items: [{ id: PID, name: "Asha (synthetic)", dob: "1958-03-14", sex: "female", language: "en", in_india: true, guardian: false }] });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112", "108", "14416"] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 2, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path === `/patient/${PID}/history`) return opts.fail ? json(503, { error: "unavailable", message: "Service unavailable" }) : json(200, opts.history ?? HISTORY);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await page.getByTestId("signin-email").fill("asha.patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await openRecords(page, "trend");
  return seen;
}

test.describe("P5.5 connected history", () => {
  test("off: nothing is shown and the history is never asked for", async ({ page }) => {
    const seen = await open(page, { on: false });
    await expect(page.getByTestId("pa-rec-trend")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByTestId("pa-story")).toHaveCount(0);
    expect(seen.filter((s) => s.endsWith("/history"))).toEqual([]);
  });

  test("on: one timeline newest first, results over time, medicines with where they came from", async ({ page }) => {
    const seen = await open(page, { on: true });
    const story = page.getByTestId("pa-story");
    await expect(story).toBeVisible();
    await expect(story).toContainText("Your health story");
    await expect(story.getByTestId("pa-story-not-shared")).toHaveCount(0);
    const events = story.getByTestId("pa-story-event");
    await expect(events).toHaveCount(5);
    await expect(events.nth(0)).toContainText("20 January 2027");
    await expect(events.nth(0)).toContainText("Coming visit");
    await expect(events.nth(1)).toContainText("Synthetic Lab. 3 results saved. 1 outside the usual range. 1 not clear, check the paper");
    await expect(events.nth(1)).toContainText("Read from your photo or file and checked by you");
    await expect(events.nth(2)).toContainText("Signed by Dr Rao (synthetic), 2 medicines");
    await expect(events.nth(4)).toContainText("2 January 2026");
    await expect(story.getByTestId("pa-story-note")).toContainText("It is not a diagnosis");

    await story.getByTestId("pa-story-tab-trends").click();
    await expect(story.getByTestId("pa-story-tab-trends")).toHaveAttribute("aria-pressed", "true");
    const trend = story.getByTestId("pa-story-trend");
    await expect(trend).toHaveCount(1);
    await expect(trend).toContainText("Higher than last time");
    await expect(trend).toContainText("Latest 7.4 % on 15 April 2026, above the usual range");
    await expect(trend).toContainText("2 results, from 2 January 2026 to 15 April 2026");

    await story.getByTestId("pa-story-tab-medicines").click();
    const meds = story.getByTestId("pa-story-medicine");
    await expect(meds).toHaveCount(2);
    await expect(meds.nth(0)).toContainText("Since 1 March 2026");
    await expect(meds.nth(0)).toContainText("From a prescription your doctor signed");
    await expect(meds.nth(1)).toContainText("Start day not saved");
    await expect(meds.nth(1)).toContainText("Read from a photo and checked by you");

    // plain words: no ISO dates and no dash used as punctuation anywhere in the section
    const text = await story.innerText();
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text).not.toMatch(/[\u2013\u2014]|\s-\s/);
    // every button of the section is at least 44 px tall
    for (const b of await story.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // read only: nothing but GET requests for the patient
    expect(seen.filter((s) => !s.startsWith("GET "))).toEqual([]);
  });

  test("an area that is not shared is named, and its tab shows nothing from it", async ({ page }) => {
    await open(page, { on: true, history: { ...HISTORY, relation: "family", shared: { reports: true, prescriptions: false, medicines: false, visits: false }, events: HISTORY.events.filter((e) => e.kind === "report"), medicines: null, undated_medicines: null } });
    const story = page.getByTestId("pa-story");
    await expect(story.getByTestId("pa-story-not-shared")).toHaveText("Not shared with you: signed prescriptions, medicines, visits.");
    await expect(story.getByTestId("pa-story-event")).toHaveCount(2);
    await story.getByTestId("pa-story-tab-medicines").click();
    await expect(story.getByTestId("pa-story-medicine")).toHaveCount(0);
    await expect(story.getByTestId("pa-story-no-medicines")).toHaveCount(0);
  });

  test("a long history shows twelve events, then more on request", async ({ page }) => {
    const many = Array.from({ length: 15 }, (_, i) => ({ kind: "report", id: `r${i}`, date: `2026-0${1 + (i % 9)}-1${i % 10}`, title: "Synthetic Lab", source: "self", values: 1, outside_range: 0, unclear: 0 }));
    await open(page, { on: true, history: { ...HISTORY, events: many } });
    const story = page.getByTestId("pa-story");
    await expect(story.getByTestId("pa-story-event")).toHaveCount(12);
    await story.getByTestId("pa-story-more").click();
    await expect(story.getByTestId("pa-story-event")).toHaveCount(15);
    await expect(story.getByTestId("pa-story-more")).toHaveCount(0);
  });

  test("when the history cannot be loaded the section says so without technical words", async ({ page }) => {
    await open(page, { on: true, fail: true });
    await expect(page.getByTestId("pa-story-failed")).toHaveText("We could not load this now. Please try again later.");
  });
});
