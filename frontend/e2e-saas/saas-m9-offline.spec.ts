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
    if (path === "/me") return json(200, { user_id: "u-off", display_name: NAME, aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "RSPRS AI platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] });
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
  });
}

function expectNoPersonalData(d: Awaited<ReturnType<typeof storageDump>>) {
  for (const c of d.caches) {
    expect(c.name.startsWith("mb-shell-"), `cache ${c.name}`).toBe(true);
    expect(new URL(c.url).pathname, "nothing from the API in Cache Storage").not.toContain("/api/");
    for (const m of MARKERS) expect(c.body.includes(m), `${m} in cached ${c.url}`).toBe(false);
  }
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
    await expect(page.getByTestId("pa-appt-cancel")).toBeEnabled();
    await page.getByTestId("online-again-close").click();
    await expect(page.getByTestId("online-again")).toHaveCount(0);
    await openTab(page, "ask");
    await page.getByTestId("pa-ask-input").fill("What is HbA1c?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-text")).toHaveText("Online answer from the server.");
    await expect(page.getByTestId("pa-ask-offline")).toHaveCount(0);
  });

  test("the offline banner in Telugu and Hindi (AI-written, marked)", async ({ page, context }) => {
    const st = await mock(context);
    await signIn(page);
    await page.getByTestId("pa-lang").selectOption("te");
    await goOffline(context, st, true);
    await expect(page.getByTestId("offline-banner")).toHaveAttribute("data-lang", "te");
    await expect(page.getByTestId("offline-banner")).toContainText("మీరు ఆఫ్‌లైన్‌లో ఉన్నారు");
    await expect(page.getByTestId("offline-ai-note")).toContainText("AI-written, not reviewed");
    await expect(page.getByTestId("offline-gate-notice")).toContainText("ఇంటర్నెట్");
    await goOffline(context, st, false);
    await expect(page.getByTestId("online-again")).toContainText("మీరు మళ్లీ ఆన్‌లైన్‌లో ఉన్నారు.");
    await page.getByTestId("pa-lang").selectOption("hi");
    await goOffline(context, st, true);
    await expect(page.getByTestId("offline-banner")).toHaveAttribute("data-lang", "hi");
    await expect(page.getByTestId("offline-banner")).toContainText("आप ऑफ़लाइन हैं");
    await expect(page.getByTestId("offline-ai-note")).toContainText("AI-written, not reviewed");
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
