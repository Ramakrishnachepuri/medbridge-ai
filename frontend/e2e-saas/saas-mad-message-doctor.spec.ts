// Message a Doctor against the HTTP client (the production bundles in dist-demo, with a mocked /api/v2 per test: each
// test has its own state). The web app shows messaging only when the workspace home says "messaging" is on, and asks
// no messaging route otherwise (a flag-off 404 would be a console error). The person opens Messages from the Home
// tile, writes to a verified doctor who takes messages (an Idempotency-Key on every send), sees the doctor's answer
// labelled "Doctor reply" and drawn as plain text, and a red-flag message shows the emergency words with "Send to the
// doctor anyway". The doctor sees the inbox on Today with unread counts and the basic profile, replies, and sets
// whether they take messages and their reply time. A family member sees a locked Messages row (and nothing is asked)
// for a person who has not given message_doctors, writes for a person who has, gets no share button (files stay
// with the person), and Book opens the family booking page for that person. Synthetic data only.
import { expect, type Page, type Request, type Route, test } from "@playwright/test";
import { CODE, mockApi, TOTP } from "./mockApi";

const PID = "20000000-0000-0000-0000-000000000001";
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const DOCTOR = "40000000-0000-0000-0000-0000000000d1";
const TID = "70000000-0000-0000-0000-000000000001";
const EMERGENCY = "This may be an emergency. Call 112 or 108 now, or go to the nearest hospital.";

const RAVI = "20000000-0000-0000-0000-000000000002";
// Meena helps two people: Asha allows Message doctors and booking, Ravi allows only seeing reports
const FAMILY = [
  { id: "l1", patient_id: PID, relationship: "mother", scopes: ["view_reports", "book_appointments", "message_doctors"], status: "active", is_nri: false, invited_at: "Mon 2026-11-30 6:00 PM CST (UTC-06:00)", show_name: true, name: "Asha (synthetic)", next_appointment: null },
  { id: "l2", patient_id: RAVI, relationship: "father", scopes: ["view_reports"], status: "active", is_nri: false, invited_at: "Mon 2026-11-30 6:00 PM CST (UTC-06:00)", show_name: true, name: "Ravi (synthetic)", next_appointment: null },
];

type Msg = { id: string; sender_role: "patient" | "doctor"; label: "patient" | "doctor_reply"; text: string; created_at: string; read_at: string | null };
interface State {
  on: boolean;
  msgs: Msg[];
  sends: { body: Record<string, unknown>; key: string; side: string }[];
  settings: Record<string, unknown>[];
  reads: string[];
  asked: string[];
  opened: unknown[];
  accepts: boolean;
  replyDays: number | null;
}
const fresh = (on = true): State => ({ on, msgs: [], sends: [], settings: [], reads: [], asked: [], opened: [], accepts: true, replyDays: 2 });

const json = (route: Route, status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const pathOf = (req: Request) => new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");

function thread(state: State, side: "patient" | "doctor") {
  const unread = state.msgs.filter((m) => !m.read_at && (side === "patient" ? m.sender_role === "doctor" : m.sender_role === "patient")).length;
  return {
    id: TID, patient_id: PID, doctor_id: DOCTOR, doctor_name: "Dr Kiran (synthetic)", specialties: ["Internal Medicine"], organisation: "Synthetic Solo Practice", reply_days: state.replyDays,
    accepts_messages: state.accepts, status: "open", blocked_by: null, reported: false, last_message_at: state.msgs.at(-1)?.created_at ?? null, unread, price_cents: 0, started_as: "patient",
    created_at: "Mon 2026-12-28 10:00 PM CST (UTC-06:00)", side,
    ...(side === "doctor" ? { person: { patient_id: PID, name: "Asha (synthetic)", age: 68, sex: "female", language: "en" } } : {}),
  };
}
function full(state: State, side: "patient" | "doctor") {
  const mine = (m: Msg) => (side === "patient" ? m.sender_role === "patient" : m.sender_role === "doctor");
  return {
    ...thread(state, side),
    messages: state.msgs.map((m) => ({ ...m, mine: mine(m), document_ids: null })),
    documents: [],
    ...(side === "patient" ? { visits: [], can_book: true, can_share: false } : {}),
  };
}

/** mockApi, then the messaging routes (registered after it, so they answer first). */
async function messagingApi(page: Page, state: State) {
  await mockApi(page);
  page.on("request", (r) => /\/api\/v2\/(threads|messaging|doctor\/messaging-settings)/.test(r.url()) && state.asked.push(`${r.method()} ${pathOf(r)}`));
  const features = state.on ? { features: ["messaging"] } : {};
  await page.route("**/api/v2/workspaces/*", (route: Route) => {
    const ws = pathOf(route.request()).split("/").pop();
    if (ws === "patient") return json(route, 200, { workspace: ws, tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: "Asha (synthetic)", dob: "1958-03-14" }], active_consents: 2, ...features });
    if (ws === "doctor") return json(route, 200, { workspace: ws, tenant_id: CLINIC, roles: ["doctor"], patients: [], ...features });
    if (ws === "family") return json(route, 200, { workspace: ws, tenant_id: PLATFORM, roles: ["family_member", "patient"], people: FAMILY.map((p) => ({ id: p.id, patient_id: p.patient_id, relationship: p.relationship, scopes: p.scopes, status: "active", is_nri: false })), ...features });
    return route.fallback();
  });
  await page.route("**/api/v2/patient/**", (route: Route) => {
    const path = pathOf(route.request());
    if (path === "/patient/profiles") return json(route, 200, { items: [{ id: PID, name: "Asha (synthetic)", dob: "1958-03-14", sex: "female", language: "en", in_india: true, guardian: false }] });
    if (path === "/patient/emergency") return json(route, 200, { country: "IN", numbers: ["112", "108", "14416"] });
    if (path === `/patient/${PID}/home`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 2, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    return json(route, 404, { error: "not_found", message: "not found" });
  });
  await page.route("**/api/v2/doctor/**", (route: Route) => {
    const req = route.request();
    const path = pathOf(req);
    if (path === "/doctor/dashboard") return json(route, 200, { todays_appointments: 0, consultations_7d: 0, pending_notes: [], scribe_active: 0, follow_ups_due: 0, follow_ups: [], today: [] });
    if (path.startsWith("/doctor/patients")) return json(route, 200, { items: [] });
    if (path === "/doctor/messaging-settings" && req.method() === "PATCH") {
      const b = req.postDataJSON() as { accepts_messages?: boolean; reply_days?: number; clear_reply_days?: boolean };
      state.settings.push(b);
      if (typeof b.accepts_messages === "boolean") state.accepts = b.accepts_messages;
      if (b.reply_days) state.replyDays = b.reply_days;
      if (b.clear_reply_days) state.replyDays = null;
      return json(route, 200, { doctor_id: DOCTOR, accepts_messages: state.accepts, reply_days: state.replyDays, verified: true });
    }
    return json(route, 404, { error: "not_found", message: "not found" });
  });
  await page.route("**/api/v2/family/**", (route: Route) => json(route, 200, { items: FAMILY }));
  await page.route("**/api/v2/directory/**", (route: Route) => {
    state.asked.push(`directory ${pathOf(route.request())}`);
    return json(route, 200, { items: [{ id: DOCTOR, display_name: "Dr Kiran (synthetic)", specialties: ["Internal Medicine"], languages: ["en"], council: "TSMC", registration_number: "SYN-1", organisation: "Synthetic Solo Practice", cities: ["Hyderabad"], synthetic: true, label: "synthetic_verified", next_slot: null, modes: ["video"] }], drafts: [], environment: "test", synthetic_only: true });
  });
  await page.route("**/api/v2/messaging/doctors*", (route: Route) =>
    json(route, 200, { items: [{ id: DOCTOR, display_name: "Dr Kiran (synthetic)", specialties: ["Internal Medicine"], languages: ["en", "te"], organisation: "Synthetic Solo Practice", reply_days: state.replyDays, label: "synthetic_verified", cities: ["Hyderabad"] }], free: true, price_cents: 0 }),
  );
  await page.route(/\/api\/v2\/threads(\/.*)?(\?.*)?$/, (route: Route) => {
    const req = route.request();
    const path = pathOf(req);
    // mockApi's tokens: a1 after the email code (the person), a2 after two-step sign-in (the doctor)
    const side: "patient" | "doctor" = (req.headers()["authorization"] ?? "").endsWith("a2") ? "doctor" : "patient";
    if (path === "/threads" && req.method() === "POST") {
      state.opened.push(req.postDataJSON());
      return json(route, 201, { ...thread(state, "patient"), existing: false });
    }
    if (path === "/threads") {
      const items = state.msgs.length ? [thread(state, side)] : [];
      const base = { items, unread: items.reduce((a, t) => a + t.unread, 0) };
      return json(route, 200, side === "doctor" ? { ...base, settings: { doctor_id: DOCTOR, accepts_messages: state.accepts, reply_days: state.replyDays, verified: true } } : base);
    }
    if (path === `/threads/${TID}`) return json(route, 200, full(state, side));
    if (path === `/threads/${TID}/read`) {
      state.reads.push(side);
      let n = 0;
      for (const m of state.msgs) {
        if (m.read_at || m.sender_role === side) continue;
        m.read_at = "Tue 2026-12-29 2:00 AM CST (UTC-06:00)";
        n++;
      }
      return json(route, 200, { ok: true, read: n });
    }
    if (path === `/threads/${TID}/messages` && req.method() === "POST") {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.sends.push({ body, key: req.headers()["idempotency-key"] ?? "", side });
      if (side === "patient" && !body.emergency_ack && /chest pain/i.test(String(body.text))) return json(route, 409, { error: "emergency_check", message: EMERGENCY, numbers: ["112", "108"], country: "IN", can_send: true });
      const m: Msg = { id: `m${state.msgs.length + 1}`, sender_role: side, label: side === "doctor" ? "doctor_reply" : "patient", text: String(body.text), created_at: `Tue 2026-12-29 ${state.msgs.length + 1}:00 AM CST (UTC-06:00)`, read_at: null };
      state.msgs.push(m);
      return json(route, 201, { ...m, mine: true, document_ids: null, email_queued: false });
    }
    return json(route, 404, { error: "not_found", message: "not found" });
  });
}

async function signInPatient(page: Page) {
  await page.goto("./patient.html");
  await page.getByTestId("signin-email").fill("asha.patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
}
async function signInDoctor(page: Page) {
  await page.goto("./doctor.html");
  await page.getByTestId("signin-email").fill("farah.doctor@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await page.getByTestId("mfa-code").fill(TOTP);
  await page.getByTestId("mfa-verify").click();
  await expect(page.getByTestId("ws-chip")).toHaveText("Doctor", { timeout: 30_000 });
}

test.describe("Message a Doctor, against the HTTP client", () => {
  test("messaging off: no Messages tile and no messaging request, for the person and the doctor", async ({ page }) => {
    const state = fresh(false);
    await messagingApi(page, state);
    await signInPatient(page);
    // saas-int: the P5.3 module registry (MaD was written against the six-tile Home): the four always modules in the owner's order
    await expect.poll(() => page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.map((x) => x.getAttribute("data-testid")))).toEqual(["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"]);
    await expect(page.getByTestId("pa-tile-messages")).toHaveCount(0);
    await signInDoctor(page);
    await expect(page.getByTestId("msg-doctor")).toHaveCount(0);
    expect(state.asked).toEqual([]);
  });

  test("the person writes to a doctor from the Home tile; the reply is labelled and drawn as plain text", async ({ page }) => {
    const state = fresh();
    await messagingApi(page, state);
    await signInPatient(page);
    await page.getByTestId("pa-tile-messages").click();
    await expect(page.getByTestId("msg-patient")).toBeVisible();
    await expect(page.getByTestId("msg-no-threads")).toBeVisible();
    await expect(page.getByTestId("msg-not-emergency")).toHaveCount(1);
    await expect(page.getByTestId("msg-free")).toBeVisible();
    await expect(page.getByTestId("msg-doctor")).toHaveCount(1);
    await expect(page.getByTestId("msg-reply-days")).toContainText("2");
    await page.getByTestId("msg-write").click();
    await expect(page.getByTestId("msg-thread")).toBeVisible();
    expect(state.opened).toEqual([{ patient_id: PID, doctor_id: DOCTOR }]);
    await expect(page.getByTestId("msg-no-messages")).toBeVisible();
    await expect(page.getByTestId("msg-not-ai")).toBeVisible();
    await expect(page.getByTestId("msg-share")).toHaveCount(0); // the library is off in this mock: no sharing offered
    await page.getByTestId("msg-input").fill("Hello doctor, a dry cough for three days (synthetic).");
    await page.getByTestId("msg-send").click();
    await expect(page.getByTestId("msg-sent")).toBeVisible();
    await expect(page.getByTestId("msg-text")).toHaveText(["Hello doctor, a dry cough for three days (synthetic)."]);
    expect(state.sends).toHaveLength(1);
    expect(state.sends[0].body).toEqual({ text: "Hello doctor, a dry cough for three days (synthetic).", document_ids: [], share_days: expect.any(Number), consent: false, emergency_ack: false, language: "en" });
    expect(state.sends[0].key).toMatch(/.{8,}/);
    // the doctor answers (markup stays text); the person opens the conversation again and it is marked read
    state.msgs.push({ id: "m9", sender_role: "doctor", label: "doctor_reply", text: "<b>Drink water</b> and rest.", created_at: "Tue 2026-12-29 3:00 AM CST (UTC-06:00)", read_at: null });
    await page.reload();
    await signInPatient(page);
    await page.getByTestId("pa-tile-messages").click();
    await expect(page.getByTestId("msg-thread-row")).toHaveCount(1);
    await page.getByTestId("msg-thread-row").click();
    await expect(page.getByTestId("msg-text")).toHaveText(["Hello doctor, a dry cough for three days (synthetic).", "<b>Drink water</b> and rest."]);
    await expect(page.getByTestId("msg-sender").nth(1)).toContainText("Doctor reply");
    await expect(page.locator('[data-testid="msg-messages"] b')).toHaveCount(0);
    await expect.poll(() => state.reads).toContain("patient");
  });

  test("a red-flag message shows the emergency words; the person can still send it", async ({ page }) => {
    const state = fresh();
    await messagingApi(page, state);
    await signInPatient(page);
    await page.getByTestId("pa-tile-messages").click();
    await page.getByTestId("msg-write").click();
    await page.getByTestId("msg-input").fill("I have chest pain right now (synthetic).");
    await page.getByTestId("msg-send").click();
    await expect(page.getByTestId("msg-emergency-check")).toBeVisible();
    await expect(page.getByTestId("msg-emergency-text")).toHaveText(EMERGENCY);
    expect(state.msgs).toHaveLength(0);
    await page.getByTestId("msg-send-anyway").click();
    await expect(page.getByTestId("msg-text")).toHaveText(["I have chest pain right now (synthetic)."]);
    expect(state.sends.map((s) => s.body.emergency_ack)).toEqual([false, true]);
    expect(state.sends[0].key).toBe(state.sends[1].key); // the same message: the same Idempotency-Key
  });

  test("the doctor's inbox on Today: unread count, the basic profile, a reply and the messaging setting", async ({ page }) => {
    const state = fresh();
    state.msgs.push({ id: "m1", sender_role: "patient", label: "patient", text: "Hello doctor (synthetic).", created_at: "Tue 2026-12-29 1:00 AM CST (UTC-06:00)", read_at: null });
    await messagingApi(page, state);
    await signInDoctor(page);
    await expect(page.getByTestId("msg-doctor")).toBeVisible();
    await expect(page.getByTestId("msg-inbox-head")).toContainText("1");
    await expect(page.getByTestId("msg-inbox-row")).toHaveCount(1);
    await expect(page.getByTestId("msg-accepts")).toBeVisible();
    await page.getByTestId("msg-inbox-row").click();
    await expect(page.getByTestId("msg-doctor-thread")).toBeVisible();
    await expect(page.getByTestId("msg-person-name")).toHaveText("Asha (synthetic)");
    await expect(page.getByTestId("msg-text")).toHaveText(["Hello doctor (synthetic)."]);
    await expect.poll(() => state.reads).toContain("doctor");
    await page.locator("#msg-reply-input").fill("Please rest and book a visit if it continues.");
    await page.getByTestId("msg-send").click();
    await expect(page.getByTestId("msg-text")).toHaveText(["Hello doctor (synthetic).", "Please rest and book a visit if it continues."]);
    await expect(page.getByTestId("msg-sender").nth(1)).toContainText("Doctor reply");
    expect(state.sends.map((s) => [s.side, s.body.text, s.body.language])).toEqual([["doctor", "Please rest and book a visit if it continues.", "en"]]);
    await page.getByTestId("msg-doctor-back").click();
    await page.getByTestId("msg-accepts").click();
    await page.getByTestId("msg-settings-save").click();
    await expect(page.getByTestId("msg-settings-status")).toBeVisible();
    expect(state.settings.at(-1)).toMatchObject({ accepts_messages: false });
  });
  test("a family member: locked without message_doctors (nothing asked), writes for a person who allows it, no share, Book opens the family booking page", async ({ page }) => {
    const state = fresh();
    await messagingApi(page, state);
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto("./family.html");
    await page.getByTestId("signin-email").fill("meena.family@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill(CODE);
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("fam-open")).toHaveCount(2, { timeout: 30_000 });
    // Ravi has not given message_doctors: a locked row that says why, and no messaging request at all
    await page.getByTestId("fam-open").nth(1).click();
    await expect(page.getByTestId("fam-messages-locked")).toContainText("Ravi (synthetic) has not allowed this");
    await expect(page.getByTestId("fam-view-messages")).toHaveCount(0);
    expect(state.asked).toEqual([]);
    await page.getByTestId("fam-sub-back").click();
    // Asha allows it: her conversations and doctors, writing with her patient id
    await page.getByTestId("fam-open").first().click();
    await expect(page.getByTestId("fam-messages-locked")).toHaveCount(0);
    await page.getByTestId("fam-view-messages").click();
    await expect(page.getByTestId("msg-patient")).toBeVisible();
    await expect(page.getByTestId("msg-not-emergency")).toHaveCount(1);
    await expect.poll(() => urls.some((u) => u.endsWith(`/api/v2/threads?patient_id=${PID}`))).toBe(true);
    expect(urls.filter((u) => /\/api\/v2\/(threads|messaging)/.test(u) && u.includes(RAVI))).toEqual([]);
    await page.getByTestId("msg-write").click();
    await expect(page.getByTestId("msg-thread")).toBeVisible();
    expect(state.opened).toEqual([{ patient_id: PID, doctor_id: DOCTOR }]);
    await expect(page.getByTestId("msg-share")).toHaveCount(0); // files stay with the person (can_share false)
    await page.getByTestId("msg-input").fill("Writing for my mother: a mild fever since yesterday (synthetic).");
    await page.getByTestId("msg-send").click();
    await expect(page.getByTestId("msg-text")).toHaveText(["Writing for my mother: a mild fever since yesterday (synthetic)."]);
    expect(state.sends.map((s) => [s.side, s.body.text])).toEqual([["patient", "Writing for my mother: a mild fever since yesterday (synthetic)."]]);
    expect(state.sends[0].key).toMatch(/.{8,}/);
    // Book a visit from the conversation opens the family booking page for Asha
    await page.getByTestId("msg-book").click();
    await expect(page.getByTestId("fam-view")).toHaveAttribute("data-view", "book");
    await expect(page.locator("#fam-sub-title")).toHaveText("Book a visit for Asha (synthetic)");
  });
});
