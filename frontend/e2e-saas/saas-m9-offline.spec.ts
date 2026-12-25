// M9 WP-O: safe offline for the SaaS patient workspace (production build dist-demo, mocked /api/v2,
// Chromium desktop + Pixel 7). Owner rules (15 Dec 2026): the app shell opens offline from a versioned
// service worker that never stores /api/; Ask answers from the built-in health library with red-flag
// emergency guidance and the confirmed country's numbers; network actions are disabled (nothing is
// queued); back online everything works again; sign-out clears Cache Storage; no token and no personal
// health information is ever in Cache Storage, IndexedDB, localStorage or sessionStorage.
// Every test has its own browser context (its own service worker and caches) and its own mock state.
import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openTab } from "./nav";
import { openRecords } from "./patient";

const table = JSON.parse(readFileSync(new URL("../../data/emergency.json", import.meta.url), "utf8")) as { countries: Record<string, { numbers: string[] }> };
const IN = table.countries.IN.numbers;
const PID = "20000000-0000-0000-0000-0000000000f1";
const PLATFORM = "00000000-0000-0000-0000-000000000001";
// Synthetic markers: if any of these is found in browser storage, personal data was stored.
const NAME = "Zephyrine Offlinetest";
const DOCTOR = "Dr Quillon Marrow (synthetic)";
const CLINIC = "Synthetic Offline Clinic";
const TOKEN = "tok-offline-SECRET-7f3a";
const CSRF = "csrf-offline-SECRET-91bd";
const MARKERS = [NAME, "Zephyrine", DOCTOR, "Quillon", CLINIC, TOKEN, CSRF, "offline-patient@example.test"];

// The rest of the suite blocks service workers (playwright.saas.config.ts); this spec is about one.
test.use({ serviceWorkers: "allow" });

type State = { offline: boolean; calls: string[] };

async function mock(context: BrowserContext): Promise<State> {
  const st: State = { offline: false, calls: [] };
  await context.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    // The test's own "network is down": the mock answers nothing (as the real API could not be reached).
    if (st.offline) return route.abort("internetdisconnected");
    st.calls.push(`${req.method()} ${path}`);
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/otp/start") return json(200, { challenge_id: "c-off", expires_in: 600 });
    if (path === "/auth/otp/verify") return json(200, { access_token: TOKEN, csrf_token: CSRF, aal: "aal1", mfa: "not_required" });
    if (path === "/auth/logout") return json(200, { ok: true });
    if (req.headers()["authorization"] !== `Bearer ${TOKEN}`) return json(401, { error: "unauthenticated", message: "unauthenticated" });
    if (path === "/me") return json(200, { user_id: "u-off", display_name: NAME, aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] });
    if (path === "/me/notifications") return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: NAME, dob: "1961-02-03" }], active_consents: 1 });
    if (path === "/patient/profiles") return json(200, { items: [{ id: PID, name: NAME, dob: "1961-02-03", sex: "female", language: "en", in_india: true, guardian: false, kind: "self", relationship: "self" }] });
    if (path.startsWith("/consents")) return json(200, { items: [] });
    if (path === `/patients/${PID}/access-history`) return json(200, { items: [] });
    if (path === `/patient/${PID}/home`)
      return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: NAME, in_india: true, reports: 2, medicines: 1, prescriptions: 0, next_appointment: null, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: IN });
    if (path === "/patient/ask") return json(200, { kind: "library", private: false, ai_used: true, answer: "Online answer from the server.", citations: [], language: "en", language_note: null });
    if (path === `/patient/${PID}/appointments`)
      return json(200, {
        items: [
          { id: "ap-off-1", patient_id: PID, doctor_id: "d-off", doctor_name: DOCTOR, organisation: CLINIC, clinic: CLINIC, city: "Hyderabad", starts_at: "2027-01-20T04:30:00Z", ends_at: "2027-01-20T04:45:00Z", mode: "video", status: "confirmed", kind: "first", fee_paise: 50000, booked_by: "me", booked_by_me: true, rebooked_from: null, cancelled_at: null, can_cancel: true, can_rebook: true },
        ],
      });
    if (path.startsWith("/directory/doctors")) return json(200, { items: [], drafts: [], environment: "test", synthetic_only: true });
    return json(404, { error: "not_found", message: "not found" });
  });
  return st;
}

async function goOffline(context: BrowserContext, st: State, off: boolean) {
  st.offline = off;
  await context.setOffline(off);
}

/** Waits until the service worker is active and its app shell is fully in Cache Storage. */
async function shellReady(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          if (!reg?.active) return "no worker";
          const keys = (await caches.keys()).filter((k) => k.startsWith("mb-shell-"));
          if (keys.length !== 1) return `caches ${keys.join(",")}`;
          const src = await (await fetch("/sw.js", { cache: "no-store" })).text();
          const want = (JSON.parse(src.match(/\(self, (\{.*\})\);/s)![1]) as { files: string[] }).files.length;
          const have = (await (await caches.open(keys[0])).keys()).length;
          return have === want ? "ready" : `${have}/${want}`;
        }),
      { message: "app shell precached" },
    )
    .toBe("ready");
}

async function signIn(page: Page) {
  await page.goto("patient.html");
  await page.getByTestId("signin-email").fill("offline-patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill("246810");
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("ws-patient")).toBeVisible();
  await expect(page.getByTestId("ws-nav-ask")).toHaveCount(1);
}

/** Everything the browser keeps for this site, as text: Cache Storage (URLs and bodies), IndexedDB (every record), localStorage, sessionStorage. */
async function storageDump(page: Page) {
  return page.evaluate(async () => {
    (window as unknown as { __idbTest: number }).__idbTest = ((window as unknown as { __idbTest?: number }).__idbTest ?? 0) + 1; // the test's own reads, not the page's
    try {
    const out: { caches: { name: string; url: string; body: string }[]; idb: { db: string; store: string; data: string }[]; local: string; session: string; idbNames: string[] } = { caches: [], idb: [], local: "", session: "", idbNames: [] };
    for (const name of await caches.keys()) {
      const c = await caches.open(name);
      for (const r of await c.keys()) {
        const res = await c.match(r);
        out.caches.push({ name, url: r.url, body: res ? await res.text() : "" });
      }
    }
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    for (const d of dbs) {
      if (!d.name) continue;
      out.idbNames.push(d.name);
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(d.name!);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ko(r.error);
      });
      for (const s of Array.from(db.objectStoreNames)) {
        const all = await new Promise<unknown[]>((ok, ko) => {
          const r = db.transaction(s, "readonly").objectStore(s).getAll();
          r.onsuccess = () => ok(r.result);
          r.onerror = () => ko(r.error);
        });
        out.idb.push({ db: d.name, store: s, data: JSON.stringify(all) });
      }
      db.close();
    }
    out.local = JSON.stringify(Object.fromEntries(Object.entries(localStorage)));
    out.session = JSON.stringify(Object.fromEntries(Object.entries(sessionStorage)));
    return out;
    } finally {
      (window as unknown as { __idbTest: number }).__idbTest--;
    }
  });
}

/** M17 UAT-07: sessionStorage may also hold the per-tab "a workspace was opened in this tab" mark of
 * shell/historyGuard.ts, key mb.ws.visited with exactly the value "1" (never a token, an id or health data;
 * pinned in src/saas/noTokenStorage.test.ts). Every other key is the language or the country, as before. */
function expectSessionKeys(session: Record<string, string>, where: string) {
  for (const [k, v] of Object.entries(session)) {
    if (k === "mb.ws.visited") expect(v, `${where} key mb.ws.visited`).toBe("1");
    else expect(["mb.lang", "mb.country"], `${where} key ${k}`).toContain(k);
  }
}

function expectNoPersonalData(d: Awaited<ReturnType<typeof storageDump>>) {
  for (const c of d.caches) {
    expect(c.name.startsWith("mb-shell-"), `cache ${c.name}`).toBe(true);
    expect(new URL(c.url).pathname, "nothing from the API in Cache Storage").not.toContain("/api/");
    for (const m of MARKERS) expect(c.body.includes(m), `${m} in cached ${c.url}`).toBe(false);
  }
  expect(d.idbNames, `IndexedDB databases ${JSON.stringify(d.idb)}`).toEqual([]);
  for (const k of Object.keys(JSON.parse(d.local) as object)) expect(["mb.lang", "mb.country"], `localStorage key ${k}`).toContain(k);
  expectSessionKeys(JSON.parse(d.session) as Record<string, string>, "sessionStorage");
  const rest = [d.local, d.session, ...d.idb.map((x) => x.data)].join("\n");
  for (const m of MARKERS) expect(rest.includes(m), `${m} in IndexedDB / localStorage / sessionStorage`).toBe(false);
  expect(rest).not.toMatch(/access_token|csrf_token|Bearer /);
}

test.describe("M9 WP-O offline", () => {
  test("the app shell opens offline: banner, sign-in paused, offline Ask with red-flag guidance", async ({ page, context }) => {
    const st = await mock(context);
    await page.goto("patient.html");
    await expect(page.getByTestId("signin")).toBeVisible();
    await shellReady(page);
    await expect(page.getByTestId("offline-banner")).toHaveCount(0);
    await expect(page.getByTestId("offline-ask")).toHaveCount(0);

    await goOffline(context, st, true);
    await page.reload(); // served by the service worker: the network is off
    await expect(page.getByTestId("signin")).toBeVisible();
    await expect(page.getByTestId("offline-banner")).toBeVisible();
    await expect(page.getByTestId("offline-banner")).toContainText("You are offline");
    await expect(page.getByTestId("signin-offline-gate-notice")).toContainText("Signing in needs the internet");
    await expect(page.getByTestId("signin-send")).toBeDisabled();
    await expect(page.getByTestId("signin-email")).toBeDisabled();

    // a general question from the built-in library
    await page.getByTestId("offline-ask-input").fill("What is HbA1c?");
    await page.getByTestId("offline-ask-submit").click();
    const a = page.getByTestId("offline-ask-answer");
    await expect(a).toHaveAttribute("data-kind", "library");
    await expect(page.getByTestId("offline-ask-chip")).toHaveText("Offline answer from the built-in health library");
    await expect(page.getByTestId("offline-ask-citations")).toContainText("MedlinePlus");
    // red flag, nobody signed in and no country confirmed on this device: no phone number at all
    await page.getByTestId("offline-ask-input").fill("my mother has chest pain right now");
    await page.getByTestId("offline-ask-submit").click();
    await expect(a).toHaveAttribute("data-kind", "emergency");
    const noCountry = await page.getByTestId("offline-ask-text").innerText();
    for (const n of IN) expect(noCountry).not.toContain(n);
    // a country confirmed on this device (saas-m9-parity's mb.country) names its numbers
    await page.evaluate(() => localStorage.setItem("mb.country", "IN"));
    await page.reload();
    await page.getByTestId("offline-ask-input").fill("my mother has chest pain right now");
    await page.getByTestId("offline-ask-submit").click();
    await expect(page.getByTestId("offline-ask-answer")).toHaveAttribute("data-kind", "emergency");
    for (const n of IN) await expect(page.getByTestId("offline-ask-text")).toContainText(n);
    expect(st.calls.filter((c) => c.includes("/patient/ask"))).toEqual([]);

    await goOffline(context, st, false);
    await expect(page.getByTestId("offline-banner")).toHaveCount(0);
    await expect(page.getByTestId("online-again")).toContainText("You are back online.");
    await expect(page.getByTestId("signin-send")).toBeEnabled();
    await expect(page.getByTestId("offline-ask")).toHaveCount(0);
  });

  test("signed in: offline Ask in the workspace, network actions disabled, back online recovers", async ({ page, context }) => {
    const st = await mock(context);
    await signIn(page);
    await shellReady(page);
    await openTab(page, "ask");
    await expect.poll(() => st.calls.includes("GET /patient/emergency")).toBe(true);
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute("data-country", "IN");

    await goOffline(context, st, true);
    await expect(page.getByTestId("offline-banner")).toBeVisible();
    // Ask stays usable offline and answers from the built-in library
    await expect(page.getByTestId("offline-gate")).toHaveAttribute("data-offline", "0");
    await page.getByTestId("pa-ask-input").fill("What is HbA1c?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-offline", "1");
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
    await expect(page.getByTestId("pa-ask-offline")).toHaveText("Offline answer from the built-in health library");
    await page.getByTestId("pa-ask-input").fill("he collapsed and is not breathing");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "emergency");
    for (const n of IN) await expect(page.getByTestId("pa-ask-text")).toContainText(n);
    await page.getByTestId("pa-ask-input").fill("can I stop my metformin");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "refusal");
    expect(st.calls.filter((c) => c.includes("/patient/ask"))).toEqual([]);

    // Bookings needs the network: every control is disabled, with a notice; nothing is sent
    await openTab(page, "bookings");
    await expect(page.getByTestId("offline-gate")).toHaveAttribute("data-offline", "1");
    await expect(page.getByTestId("offline-gate-notice")).toContainText("This part needs the internet");
    const controls = page.getByTestId("offline-gate").locator("button, input, select, textarea");
    expect(await controls.count()).toBeGreaterThan(0);
    for (const b of await controls.all()) await expect(b).toBeDisabled();
    const before = st.calls.length;

    await goOffline(context, st, false);
    await expect(page.getByTestId("online-again")).toBeVisible();
    await expect(page.getByTestId("offline-gate")).toHaveAttribute("data-offline", "0");
    await expect(page.getByTestId("offline-gate-notice")).toHaveCount(0);
    // drawn again with fresh data from the API, and its buttons work
    await expect.poll(() => st.calls.slice(before).includes(`GET /patient/${PID}/appointments`)).toBe(true);
    await expect(page.getByTestId("pa-appt-open").first()).toBeEnabled(); // M10: the visit opens its page with Cancel
    await page.getByTestId("pa-appt-open").first().click();
    await expect(page.getByTestId("pa-appt-cancel")).toBeEnabled();
    await page.getByTestId("online-again-close").click();
    await expect(page.getByTestId("online-again")).toHaveCount(0);
    await openTab(page, "ask");
    await page.getByTestId("pa-ask-input").fill("What is HbA1c?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-text")).toHaveText("Online answer from the server.");
    await expect(page.getByTestId("pa-ask-offline")).toHaveCount(0);
  });

  test("the offline banner in Telugu and Hindi, with no AI-written notice (O10)", async ({ page, context }) => {
    const st = await mock(context);
    await signIn(page);
    await page.getByTestId("pa-lang").selectOption("te");
    await goOffline(context, st, true);
    await expect(page.getByTestId("offline-banner")).toHaveAttribute("data-lang", "te");
    await expect(page.getByTestId("offline-banner")).toContainText("మీరు ఆఫ్‌లైన్‌లో ఉన్నారు");
    await expect(page.getByTestId("offline-ai-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await expect(page.getByTestId("offline-region")).not.toContainText(/AI-written|AI సహాయంతో|AI की मदद/);
    await expect(page.getByTestId("offline-gate-notice")).toContainText("ఇంటర్నెట్");
    await goOffline(context, st, false);
    await expect(page.getByTestId("online-again")).toContainText("మీరు మళ్లీ ఆన్‌లైన్‌లో ఉన్నారు.");
    await page.getByTestId("pa-lang").selectOption("hi");
    await goOffline(context, st, true);
    await expect(page.getByTestId("offline-banner")).toHaveAttribute("data-lang", "hi");
    await expect(page.getByTestId("offline-banner")).toContainText("आप ऑफ़लाइन हैं");
    await expect(page.getByTestId("offline-ai-note")).toHaveCount(0); // M10 O10: no AI-written notice in ordinary navigation
    await expect(page.getByTestId("offline-region")).not.toContainText(/AI-written|AI సహాయంతో|AI की मदद/);
    const text = await page.getByTestId("offline-region").innerText();
    expect(text).not.toContain("\u2014");
  });

  test("sign-out (offline and online) clears Cache Storage; no token or health data in any browser storage", async ({ page, context }) => {
    const st = await mock(context);
    await signIn(page);
    await shellReady(page);
    await openTab(page, "bookings");
    await expect(page.getByTestId("pa-appt")).toContainText(DOCTOR);
    await openTab(page, "ask");
    await page.getByTestId("pa-ask-input").fill("What is HbA1c?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toBeVisible();
    // while signed in: nothing personal and no token stored anywhere
    let d = await storageDump(page);
    expect(d.caches.length).toBeGreaterThan(0);
    expectNoPersonalData(d);

    // sign out while offline: works on this device, and Cache Storage is emptied
    await goOffline(context, st, true);
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
    d = await storageDump(page);
    expect(d.caches).toEqual([]);
    expectNoPersonalData(d);
    await page.getByTestId("offline-ask-input").fill("chest pain right now");
    await page.getByTestId("offline-ask-submit").click();
    // the country the server told the signed-in person is gone with the sign-out (memory only)
    const t = await page.getByTestId("offline-ask-text").innerText();
    for (const n of IN) expect(t).not.toContain(n);

    // online again: sign in and out; the worker puts back only the static shell
    await goOffline(context, st, false);
    await page.getByTestId("signin-email").fill("offline-patient@example.test");
    await page.getByTestId("signin-send").click();
    await page.getByTestId("signin-code").fill("246810");
    await page.getByTestId("signin-verify").click();
    await expect(page.getByTestId("ws-patient")).toBeVisible();
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
    expect(st.calls.filter((c) => c === "POST /auth/logout").length).toBe(1);
    await shellReady(page);
    d = await storageDump(page);
    expect(d.caches.length).toBeGreaterThan(0);
    expectNoPersonalData(d);
  });
});

// ---------------------------------------------------------------------------------------------------
// M9 WP-O, owner addition (15 Dec 11:07): offline mode never caches sensitive health information, also
// after switching workspace (patient -> family, doctor -> clinic admin, one person with all four) and
// after sign-out, offline and back online. Each person signs in, opens health records, reports and
// medicines (the synthetic markers below are on screen, so the data really reached the page with the
// worker active), then every browser store is read: Cache Storage must hold only the static app shell
// (exactly the files /sw.js lists, nothing from the API), localStorage and sessionStorage only the
// non-sensitive mb.lang / mb.country keys, and IndexedDB nothing at all.
// ---------------------------------------------------------------------------------------------------
const T_SOLO = "00000000-0000-0000-0000-0000000000f2";
const FPID = "20000000-0000-0000-0000-0000000000f3"; // the family member's person
const LAB = "Synthetic Offline Lab";
const MED = "Offlinomycin 250 mg (synthetic)";
const PERSON = "Ottoline Offlinekin";
const VALUE = "Offlineglobin";
const RX_REG = "SYN-OFF-REG-4471";
const PHI_MARKERS = [...MARKERS, LAB, MED, "Offlinomycin", PERSON, "Ottoline", VALUE, RX_REG];
const ALLOWED_KEYS = ["mb.lang", "mb.country"];

type RolePersona = { email: string; mfa: boolean; workspaces: string[]; roles: { tenant: string; kind: string; name: string; role: string }[] };
const PERSONA = {
  family: { email: "offline-family@example.test", mfa: false, workspaces: ["patient", "family"], roles: [{ tenant: PLATFORM, kind: "platform", name: "MedBridge platform", role: "patient" }, { tenant: PLATFORM, kind: "platform", name: "MedBridge platform", role: "family_member" }] },
  solo: { email: "offline-solo@example.test", mfa: true, workspaces: ["doctor", "admin"], roles: [{ tenant: T_SOLO, kind: "independent_doctor", name: CLINIC, role: "doctor" }, { tenant: T_SOLO, kind: "independent_doctor", name: CLINIC, role: "tenant_admin" }] },
  multi: {
    email: "offline-multi@example.test",
    mfa: true,
    workspaces: ["patient", "family", "doctor", "admin"],
    roles: [
      { tenant: PLATFORM, kind: "platform", name: "MedBridge platform", role: "patient" },
      { tenant: PLATFORM, kind: "platform", name: "MedBridge platform", role: "family_member" },
      { tenant: T_SOLO, kind: "independent_doctor", name: CLINIC, role: "doctor" },
      { tenant: T_SOLO, kind: "independent_doctor", name: CLINIC, role: "tenant_admin" },
    ],
  },
} satisfies Record<string, RolePersona>;

/** A stand-in API for one person with several roles; every answer that carries health data carries the markers. */
async function mockRoles(context: BrowserContext, p: RolePersona): Promise<State> {
  const st: State = { offline: false, calls: [] };
  let aal = "aal1";
  const report = { id: "rep-off-1", report_date: "2026-11-02", lab_name: LAB, source: "manual", label: "patient_entered", values: [{ id: "v1", name: VALUE, value: 9.4, value_text: "9.4", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "typed" }] };
  const records = (pid: string, relation: "owner" | "family") => ({ patient_id: pid, relation, my_scopes: relation === "owner" ? null : ["view_summary", "view_reports"], reports: [report], medicines: [{ id: "med-off-1", name_as_written: MED, schedule_text: "twice a day", source: "self", start_on: "2026-11-01", end_on: null }], prescriptions: [{ id: "rx-off-1", status: "signed", signed_at: "Mon 2026-11-02 4:30 AM CST (UTC-06:00)", doctor_name: DOCTOR, registration: RX_REG, items: 1 }] });
  const medList = (pid: string, relation: "owner" | "family") => ({ patient_id: pid, relation, can_edit: relation === "owner", can_remind: relation === "owner", items: [{ id: "med-off-1", name: MED, strength: "250 mg", instructions: "twice a day", times: ["08:00", "20:00"], start_on: "2026-11-01", end_on: "", notes: "", source: "self", provenance: "typed", can_edit: relation === "owner", reminder_on: false, created_at: "Sun 2026-11-01 12:00 AM CST (UTC-06:00)" }] });
  const appt = { id: "ap-off-1", starts_at: "Tue 2027-01-19 10:30 PM CST (UTC-06:00)", ends_at: "Tue 2027-01-19 10:45 PM CST (UTC-06:00)", mode: "video", status: "confirmed", doctor_name: DOCTOR, clinic: CLINIC };
  await context.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v2/, "");
    if (st.offline) return route.abort("internetdisconnected");
    st.calls.push(`${req.method()} ${path}`);
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/otp/start") return json(200, { challenge_id: "c-off", expires_in: 600 });
    if (path === "/auth/otp/verify") return json(200, { access_token: TOKEN, csrf_token: CSRF, aal: "aal1", mfa: p.mfa ? "verify_required" : "not_required" });
    if (path === "/auth/logout") return json(200, { ok: true });
    if (req.headers()["authorization"] !== `Bearer ${TOKEN}`) return json(401, { error: "unauthenticated", message: "unauthenticated" });
    if (path === "/auth/mfa/verify") return (aal = "aal2"), json(200, { access_token: TOKEN, csrf_token: CSRF, aal: "aal2", mfa: "done" });
    if (path === "/me")
      return json(200, { user_id: "u-off", display_name: NAME, aal, mfa_required: p.mfa, mfa_satisfied: !p.mfa || aal === "aal2", workspaces: p.workspaces, memberships: p.roles.map((r) => ({ tenant_id: r.tenant, tenant_name: r.name, tenant_kind: r.kind, role: r.role, scope: "tenant" })) });
    if (p.mfa && aal !== "aal2") return json(403, { error: "mfa_required", message: "Please finish two-step sign-in first." });
    if (path === "/me/notifications") return json(200, { items: [] });
    const roles = p.roles.map((r) => r.role);
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles, profiles: [{ id: PID, name: NAME, dob: "1961-02-03" }], active_consents: 1 });
    if (path === "/workspaces/family") return json(200, { workspace: "family", tenant_id: PLATFORM, roles, people: [{ id: "fl-off-1", patient_id: FPID, relationship: "mother", scopes: ["view_summary", "view_reports"], status: "active", is_nri: true }] });
    if (path === "/workspaces/doctor") return json(200, { workspace: "doctor", tenant_id: T_SOLO, roles, patients: [{ patient_id: PID, scopes: ["demographics", "reports", "medicines"], valid_until: "Sat 2027-01-30 12:30 PM CST (UTC-06:00)", source: "appointment" }] });
    if (path === "/workspaces/admin") return json(200, { workspace: "admin", tenant_id: T_SOLO, roles, appointments: [{ id: "ap-off-1", doctor_name: DOCTOR, mode: "video", status: "confirmed", kind: "first", starts_at: appt.starts_at }], member_count: 1 });
    if (path === "/patient/profiles") return json(200, { items: [{ id: PID, name: NAME, dob: "1961-02-03", sex: "female", language: "en", in_india: true, guardian: false, kind: "self", relationship: "self" }] });
    if (path === "/family/people") return json(200, { items: [{ id: "fl-off-1", patient_id: FPID, relationship: "mother", scopes: ["view_summary", "view_reports"], status: "active", is_nri: true, invited_at: "Tue 2026-12-01 12:00 AM CST (UTC-06:00)", show_name: true, name: PERSON, next_appointment: appt }] });
    if (path.startsWith("/consents")) return json(200, { items: [] });
    if (path.endsWith("/access-history")) return json(200, { items: [] });
    if (path === `/patient/${PID}/home` || path === `/patient/${FPID}/home`) {
      const own = path.includes(PID);
      return json(200, { patient_id: own ? PID : FPID, relation: own ? "owner" : "family", my_scopes: own ? null : ["view_summary", "view_reports"], show_name: true, name: own ? NAME : PERSON, in_india: true, reports: 1, medicines: 1, prescriptions: 1, next_appointment: appt, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    }
    if (path === `/patient/${PID}/records`) return json(200, records(PID, "owner"));
    if (path === `/patient/${FPID}/records`) return json(200, records(FPID, "family"));
    if (path === `/patient/${PID}/medicines`) return json(200, medList(PID, "owner"));
    if (path === `/patient/${FPID}/medicines`) return json(200, medList(FPID, "family"));
    if (path === `/patient/${PID}/appointments` || path === `/patient/${FPID}/appointments`) return json(200, { items: [] });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: IN });
    // the doctor's read of a shared patient's reports and medicines (WorkspaceView AreaButton)
    if (path === `/patients/${PID}/reports`) return json(200, { items: [report] });
    if (path === `/patients/${PID}/medicines`) return json(200, { items: [{ id: "med-off-1", name: MED, instructions: "twice a day" }] });
    if (path === "/admin/overview")
      return json(200, { tenant: { id: T_SOLO, name: CLINIC, kind: "independent_doctor", status: "active", is_synthetic: true, parent_name: null }, roles, platform: false, members: 1, open_invites: 0, clinics: 1, doctors: { verified: 1 }, appointments_today: 1, checked_in_today: 0, break_glass_waiting: null, break_glass_to_review: null, tenants: null });
    if (path === "/admin/queue") return json(200, { day: url.searchParams.get("day") ?? "2027-01-20", items: [{ id: "ap-off-1", starts_at: appt.starts_at, ends_at: appt.ends_at, doctor_name: DOCTOR, mode: "video", kind: "first", status: "confirmed", token: null, checked_in_at: null, can_check_in: true, can_no_show: false, can_cancel: true }] });
    return json(404, { error: "not_found", message: "not found" });
  });
  return st;
}

async function signInAs(page: Page, p: RolePersona, pageName: "patient.html" | "doctor.html") {
  await page.goto(pageName);
  await page.getByTestId("signin-email").fill(p.email);
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill("246810");
  await page.getByTestId("signin-verify").click();
  if (p.mfa) {
    await page.getByTestId("mfa-code").fill("135790");
    await page.getByTestId("mfa-verify").click();
  }
  // the workspace shell of that page (ws-patient / ws-doctor), not #root, which carries data-workspace too
  await expect(page.getByTestId(`ws-${pageName.replace(".html", "")}`)).toBeVisible();
}

/** The static files the worker of this build precaches (read from /sw.js while online). */
async function shellFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const src = await (await fetch("/sw.js", { cache: "no-store" })).text();
    return (JSON.parse(src.match(/\(self, (\{.*\})\);/s)![1]) as { files: string[] }).files;
  });
}

/** Only the static app shell in Cache Storage (exactly /sw.js's files, no API response, no marker), only
 * mb.lang / mb.country in localStorage and sessionStorage, nothing at all in IndexedDB. */
async function expectShellOnly(page: Page, files: string[], when: string, opts: { emptied?: boolean; legacy?: string } = {}) {
  const d = await storageDump(page);
  const names = [...new Set(d.caches.map((c) => c.name))];
  const cacheNames = await page.evaluate(() => caches.keys());
  if (opts.emptied) expect(cacheNames, `${when}: Cache Storage emptied`).toEqual([]);
  else {
    expect(cacheNames.length, `${when}: one app-shell cache`).toBe(1);
    expect(cacheNames[0], `${when}: cache name`).toMatch(/^mb-shell-[0-9a-f]+$/);
    expect(names).toEqual(cacheNames);
    // exactly the build's static file list: nothing added at run time
    expect(d.caches.map((c) => new URL(c.url).pathname).sort(), `${when}: cached files`).toEqual([...files].sort());
  }
  for (const c of d.caches) {
    const u = new URL(c.url);
    expect(u.pathname.includes("/api/") || u.search !== "", `${when}: API response or query URL cached: ${c.url}`).toBe(false);
    expect(c.body.trimStart().startsWith("{") && c.body.includes('"patient_id"'), `${when}: JSON health data cached at ${c.url}`).toBe(false);
    for (const m of PHI_MARKERS) expect(c.body.includes(m), `${when}: "${m}" in cached ${c.url}`).toBe(false);
  }
  const local = JSON.parse(d.local) as Record<string, string>;
  const session = JSON.parse(d.session) as Record<string, string>;
  for (const k of Object.keys(local)) expect(ALLOWED_KEYS, `${when}: localStorage key ${k}`).toContain(k);
  expectSessionKeys(session, `${when}: sessionStorage`);
  // IndexedDB: nothing at all (the dump of every database and store is in the message, as evidence);
  // with a pre-seeded v1.1.1 database, exactly that one, byte for byte as it was seeded
  expect(d.idbNames, `${when}: IndexedDB databases ${JSON.stringify(d.idb)}`).toEqual(opts.legacy ? [V1_DB] : []);
  if (opts.legacy) expect(await v1Dump(page), `${when}: the v1.1.1 database is unchanged`).toBe(opts.legacy);
  // the page itself never created, upgraded, deleted or read a database (open with a version, a
  // deletion, or any record read; see idbSpy)
  const acc = await idbAccess(page);
  expect(acc.opens.filter((o) => o.version !== null || o.name !== V1_DB), `${when}: page opened ${JSON.stringify(acc.opens)}`).toEqual([]);
  expect(acc.deletes, `${when}: page deleted a database`).toEqual([]);
  expect(acc.reads, `${when}: page read records`).toEqual([]);
  const rest = [d.local, d.session, ...d.idb.map((x) => x.data)].join("\n");
  for (const m of PHI_MARKERS) expect(rest.includes(m), `${when}: "${m}" in localStorage / sessionStorage / IndexedDB`).toBe(false);
  expect(rest).not.toMatch(/access_token|csrf_token|Bearer /);
}

// ---------------------------------------------------------------------------------------------------
// IndexedDB access by the page (owner rule 15 Dec 12:30): the SaaS pages never open, create or read a
// database for their own work. The only allowed access is the sign-out / workspace-switch check for a
// stale empty "medbridge-personal" (offline/register.ts dropStaleV1Database): indexedDB.databases(),
// then, only when it is listed, an open WITHOUT a version and count() per store. Recorded here per
// page load (the test's own storage dumps are excluded).
// ---------------------------------------------------------------------------------------------------
const V1_DB = "medbridge-personal";
type IdbAccess = { opens: { name: string; version: number | null }[]; lists: number; deletes: string[]; counts: string[]; reads: string[] };
async function idbSpy(context: BrowserContext) {
  await context.addInitScript(() => {
    const w = window as unknown as { __idbAcc: IdbAccess; __idbTest?: number };
    type IdbAccess = { opens: { name: string; version: number | null }[]; lists: number; deletes: string[]; counts: string[]; reads: string[] };
    w.__idbAcc = { opens: [], lists: 0, deletes: [], counts: [], reads: [] };
    const mine = () => !w.__idbTest;
    const F = IDBFactory.prototype;
    const open = F.open;
    F.open = function (this: IDBFactory, name: string, version?: number) {
      if (mine()) w.__idbAcc.opens.push({ name, version: version ?? null });
      return version === undefined ? open.call(this, name) : open.call(this, name, version);
    };
    const del = F.deleteDatabase;
    F.deleteDatabase = function (this: IDBFactory, name: string) {
      if (mine()) w.__idbAcc.deletes.push(name);
      return del.call(this, name);
    };
    const list = F.databases;
    if (list)
      F.databases = function (this: IDBFactory) {
        if (mine()) w.__idbAcc.lists++;
        return list.call(this);
      };
    for (const P of [IDBObjectStore.prototype, IDBIndex.prototype] as unknown as Record<string, (...a: unknown[]) => unknown>[])
      for (const m of ["get", "getAll", "getAllKeys", "getKey", "openCursor", "openKeyCursor", "count"]) {
        const orig = P[m];
        if (typeof orig !== "function") continue;
        P[m] = function (this: IDBObjectStore | IDBIndex, ...a: unknown[]) {
          if (mine()) {
            const os = "objectStore" in this ? this.objectStore : this;
            (m === "count" ? w.__idbAcc.counts : w.__idbAcc.reads).push(`${os.transaction.db.name}/${os.name}.${m}`);
          }
          return orig.apply(this, a);
        };
      }
  });
}
const idbAccess = (page: Page) => page.evaluate(() => (window as unknown as { __idbAcc: IdbAccess }).__idbAcc);

/** A populated synthetic v1.1.1 "medbridge-personal" (db.ts schema v2), as the v1.1.1 app leaves it on a device. */
const V1_PERSON = "Legacina Devicekeep";
async function seedV1(page: Page) {
  await page.evaluate(async (person) => {
    (window as unknown as { __idbTest: number }).__idbTest = 1;
    const req = indexedDB.open("medbridge-personal", 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("profiles", { keyPath: "id" });
      d.createObjectStore("reports", { keyPath: "id" }).createIndex("byProfile", "profileId");
      d.createObjectStore("medicines", { keyPath: "id" }).createIndex("byProfile", "profileId");
      d.createObjectStore("meta", { keyPath: "key" });
      d.createObjectStore("threads", { keyPath: "profileId" });
    };
    const d = await new Promise<IDBDatabase>((ok, ko) => ((req.onsuccess = () => ok(req.result)), (req.onerror = () => ko(req.error))));
    const tx = d.transaction(["profiles", "reports", "medicines", "meta", "threads"], "readwrite");
    tx.objectStore("profiles").put({ id: "p-legacy-1", name: person, dob: "1948-05-06", sex: "female", relation: "self" });
    tx.objectStore("reports").put({ id: "r-legacy-1", profileId: "p-legacy-1", date: "2026-10-01", lab: "Synthetic Device Lab", results: [{ name: "Legacyglobin", value: 6.9, unit: "%" }] });
    tx.objectStore("medicines").put({ id: "m-legacy-1", profileId: "p-legacy-1", name: "Devicemycin 100 mg (synthetic)", times: ["09:00"] });
    tx.objectStore("meta").put({ key: "seenWelcome", value: true });
    tx.objectStore("threads").put({ profileId: "p-legacy-1", turns: [{ q: "what is hba1c", reply: "synthetic", notice: null, at: "2026-10-02" }], updatedAt: "2026-10-02" });
    await new Promise((ok) => (tx.oncomplete = ok));
    d.close();
    (window as unknown as { __idbTest: number }).__idbTest = 0;
  }, V1_PERSON);
}
/** Version, stores (key path, indexes) and every record of the v1.1.1 database, read by the test. */
async function v1Dump(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const w = window as unknown as { __idbTest: number };
    w.__idbTest = (w.__idbTest ?? 0) + 1;
    try {
      const d = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open("medbridge-personal");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => ko(r.error);
      });
      const out: unknown[] = [d.version];
      for (const s of Array.from(d.objectStoreNames)) {
        const os = d.transaction(s, "readonly").objectStore(s);
        const rows = await new Promise((ok) => (os.getAll().onsuccess = (e) => ok((e.target as IDBRequest).result)));
        out.push([s, os.keyPath, Array.from(os.indexNames), rows]);
      }
      d.close();
      return JSON.stringify(out);
    } finally {
      w.__idbTest--;
    }
  });
}

/** The page each workspace lives on (shell/workspaces.ts PAGE_OF): its shell is ws-<page>, data-workspace=<w>. */
const PAGE_OF = { patient: "patient", family: "family", doctor: "doctor", clinic_admin: "admin" } as const;
async function switchTo(page: Page, w: keyof typeof PAGE_OF) {
  await page.getByTestId("switch-workspace-button").click();
  await page.getByTestId(`switch-to-${w}`).click();
  await expect(page.getByTestId(`ws-${PAGE_OF[w]}`)).toHaveAttribute("data-workspace", w);
}

/** Patient: health records, reports and medicines on screen. */
async function viewOwnRecords(page: Page) {
  // M10 O5: Reports, My medicines and the signed prescriptions (Notes and care plan) are their own screens
  await openRecords(page, "reports");
  await expect(page.getByTestId("pa-records")).toContainText(LAB);
  await expect(page.getByTestId("pa-records")).toContainText(VALUE);
  await openRecords(page, "medicines");
  await expect(page.getByTestId("pa-records")).toContainText(MED);
  await openRecords(page, "care");
  await expect(page.getByTestId("pa-records")).toContainText(RX_REG);
}

/** Family: the shared person's name and, opened, their records and medicines on screen. */
async function viewFamilyRecords(page: Page) {
  await openTab(page, "people");
  await expect(page.getByTestId("fam-name")).toHaveText(PERSON);
  await page.getByTestId("fam-open").click();
  await page.getByTestId("fam-view-summary").click(); // M10 Phase 2b: the person's page, then their reports
  await expect(page.getByTestId("pa-records")).toContainText(LAB);
  await expect(page.getByTestId("pa-records")).toContainText(MED);
}

/** Doctor: the shared patient's reports and medicines read from the API. */
async function viewDoctorReads(page: Page, st: State) {
  await openTab(page, "patients");
  await expect(page.getByTestId("doctor-patient-row")).toHaveCount(1);
  await page.getByTestId(`open-reports-${PID.slice(-4)}`).click();
  await expect(page.getByTestId(`result-reports-${PID.slice(-4)}`)).toHaveText("1 item");
  await page.getByTestId(`open-medicines-${PID.slice(-4)}`).click();
  await expect(page.getByTestId(`result-medicines-${PID.slice(-4)}`)).toHaveText("1 item");
  expect(st.calls).toContain(`GET /patients/${PID}/reports`);
  expect(st.calls).toContain(`GET /patients/${PID}/medicines`);
}

/** Clinic admin: the front desk queue (the clinic and the visit on screen). */
async function viewClinicQueue(page: Page) {
  await expect(page.getByTestId("queue-row")).toContainText(DOCTOR);
  await expect(page.locator("body")).toContainText(CLINIC);
}

/** Offline (the content stays on screen, read-only), then back online (drawn again from the API). */
async function offlineThenOnline(page: Page, context: BrowserContext, st: State) {
  await goOffline(context, st, true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await goOffline(context, st, false);
  await expect(page.getByTestId("online-again")).toBeVisible();
}

test.describe("M9 WP-O offline: no health data in browser storage across workspace switches and sign-out", () => {
  test("patient -> family: records, reports and medicines viewed; offline and back online; reload; sign-out", async ({ page, context }) => {
    const st = await mockRoles(context, PERSONA.family);
    await idbSpy(context);
    await signInAs(page, PERSONA.family, "patient.html");
    await shellReady(page);
    const files = await shellFiles(page);
    await viewOwnRecords(page);
    await expectShellOnly(page, files, "patient, records viewed");
    // loading the page, signing in and drawing records touched no IndexedDB except the one M10-LEGACY check
    // of this page load (legacy/v1Device.ts: one databases(); here no v1.1.1 database, so nothing opened)
    expect((await idbAccess(page)).lists, "databases() before any switch or sign-out: the M10-LEGACY check only").toBe(1);
    await switchTo(page, "family");
    await viewFamilyRecords(page);
    await expectShellOnly(page, files, "after switching to family");
    await offlineThenOnline(page, context, st);
    // back online the gate draws the workspace again from the API (OfflineGate remount): the people list, then the records
    await viewFamilyRecords(page);
    await expectShellOnly(page, files, "family, offline then back online");
    // refresh: the token was in memory only, so the reloaded page asks to sign in again
    await page.reload();
    await expect(page.getByTestId("signin")).toBeVisible();
    await expectShellOnly(page, files, "after reload (signed out by the reload)");
    expect(await idbAccess(page), "the reloaded page touched no IndexedDB").toEqual({ opens: [], lists: 0, deletes: [], counts: [], reads: [] });
    await signInAs(page, PERSONA.family, "patient.html");
    await switchTo(page, "family");
    await viewFamilyRecords(page);
    await expectShellOnly(page, files, "signed in again after the reload, family");
    await switchTo(page, "patient");
    await viewOwnRecords(page);
    await expectShellOnly(page, files, "after switching back to patient");
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
    await shellReady(page); // sign-out emptied every cache; the worker put back only the static shell
    await expectShellOnly(page, files, "after sign-out");
  });

  test("doctor -> clinic admin (one solo practice owner): patient reports and medicines read; offline sign-out; back online", async ({ page, context }) => {
    const st = await mockRoles(context, PERSONA.solo);
    await idbSpy(context);
    await signInAs(page, PERSONA.solo, "doctor.html");
    await shellReady(page);
    const files = await shellFiles(page);
    await viewDoctorReads(page, st);
    await expectShellOnly(page, files, "doctor, reports and medicines read");
    await switchTo(page, "clinic_admin");
    await viewClinicQueue(page);
    await expectShellOnly(page, files, "after switching to clinic admin");
    await offlineThenOnline(page, context, st);
    await viewClinicQueue(page);
    await expectShellOnly(page, files, "clinic admin, offline then back online");
    await switchTo(page, "doctor");
    await viewDoctorReads(page, st);
    await expectShellOnly(page, files, "after switching back to doctor");
    // sign out while offline: Cache Storage is emptied at once; back online, only the shell returns
    await goOffline(context, st, true);
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
    await expectShellOnly(page, files, "after sign-out while offline", { emptied: true });
    await goOffline(context, st, false);
    await shellReady(page);
    await expectShellOnly(page, files, "after sign-out, back online");
  });

  test("one person with all four workspaces: patient -> doctor -> clinic admin -> family -> patient, then sign-out", async ({ page, context }) => {
    const st = await mockRoles(context, PERSONA.multi);
    await idbSpy(context);
    await signInAs(page, PERSONA.multi, "patient.html");
    await shellReady(page);
    const files = await shellFiles(page);
    await viewOwnRecords(page);
    await expectShellOnly(page, files, "multi: patient");
    await switchTo(page, "doctor");
    await viewDoctorReads(page, st);
    await expectShellOnly(page, files, "multi: doctor");
    await switchTo(page, "clinic_admin");
    await viewClinicQueue(page);
    await expectShellOnly(page, files, "multi: clinic admin");
    await switchTo(page, "family");
    await viewFamilyRecords(page);
    await expectShellOnly(page, files, "multi: family");
    await offlineThenOnline(page, context, st);
    await expectShellOnly(page, files, "multi: family, offline then back online");
    await switchTo(page, "patient");
    await viewOwnRecords(page);
    await expectShellOnly(page, files, "multi: back to patient");
    await page.getByTestId("ws-signout").click();
    await expect(page.getByTestId("signin")).toBeVisible();
    await shellReady(page);
    await expectShellOnly(page, files, "multi: after sign-out");
  });
  test("a populated v1.1.1 medbridge-personal on the same origin is never read, changed or deleted by the SaaS pages", async ({ page, context }) => {
    // M10 runs the SaaS on the v1.1.1 origin: a person's own v1.1.1 records may already be on the device
    const st = await mockRoles(context, PERSONA.multi);
    await idbSpy(context);
    await page.goto("patient.html");
    await expect(page.getByTestId("signin")).toBeVisible();
    await seedV1(page);
    const legacy = await v1Dump(page);
    expect(legacy).toContain(V1_PERSON);
    await page.reload(); // a fresh page load with the v1.1.1 database present
    await expect(page.getByTestId("signin")).toBeVisible();
    await shellReady(page);
    const files = await shellFiles(page);
    expect(await idbAccess(page), "page load with v1.1.1 data: no IndexedDB access").toEqual({ opens: [], lists: 0, deletes: [], counts: [], reads: [] });
    await signInAs(page, PERSONA.multi, "patient.html");
    await viewOwnRecords(page);
    await expectShellOnly(page, files, "legacy: patient", { legacy });
    // M10-LEGACY: the one detection of this page load (one databases(), then counted only: expectShellOnly checks no read)
    expect((await idbAccess(page)).lists, "databases() before any switch or sign-out: the M10-LEGACY check only").toBe(1);
    await switchTo(page, "doctor");
    await viewDoctorReads(page, st);
    await expectShellOnly(page, files, "legacy: doctor", { legacy });
    await switchTo(page, "clinic_admin");
    await viewClinicQueue(page);
    await expectShellOnly(page, files, "legacy: clinic admin", { legacy });
    await switchTo(page, "family");
    await viewFamilyRecords(page);
    await offlineThenOnline(page, context, st);
    await expectShellOnly(page, files, "legacy: family, offline then back online", { legacy });
    // the switch check found it populated: it opened it without a version, counted, and kept it
    const acc = await idbAccess(page);
    expect(acc.lists, "one databases() per switch, plus the one M10-LEGACY check at sign-in").toBe(4);
    expect(acc.opens.every((o) => o.name === V1_DB && o.version === null)).toBe(true);
    expect(acc.counts.every((c) => c.startsWith(`${V1_DB}/`))).toBe(true);
    await page.reload();
    await expect(page.getByTestId("signin")).toBeVisible();
    await expectShellOnly(page, files, "legacy: after reload", { legacy });
    await signInAs(page, PERSONA.multi, "patient.html");
    await switchTo(page, "family");
    await goOffline(context, st, true);
    await page.getByTestId("ws-signout").click(); // sign-out offline: caches emptied, the v1.1.1 data kept
    await expect(page.getByTestId("signin")).toBeVisible();
    await expectShellOnly(page, files, "legacy: after sign-out while offline", { emptied: true, legacy });
    await goOffline(context, st, false);
    await shellReady(page);
    await expectShellOnly(page, files, "legacy: after sign-out, back online", { legacy });
    expect(await v1Dump(page)).toBe(legacy);
  });
});
