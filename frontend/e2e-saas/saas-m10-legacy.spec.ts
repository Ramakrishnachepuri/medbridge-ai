// M10-LEGACY (owner, 2026-12-15 12:30): the SaaS on the v1.1.1 origin and the records the first MedBridge
// app (v1.1.1) keeps on the device in IndexedDB "medbridge-personal". Production build dist-demo, mocked
// /api/v2, every project of the suite (Chromium, Pixel 7, Firefox, WebKit, iPhone 13, iPad). M10 test plan
// (m9/OFFLINE-REPORT.md "Legacy v1.1.1 data at M10"):
//  (1) absent, empty shell and populated detected (nothing shown for absent or empty, a notice for populated);
//  (2) the populated database byte for byte unchanged after sign-in, detect, export, import, reload, sign-out;
//  (3) the export is the v1.1.1 backup file of exactly those records;
//  (4) consented import in parts with the network cut mid-way, then Try again, then a later visit: every
//      item added once, the device unchanged;
//  (6) a v1.1.1 tab holding an empty shell open during SaaS sign-out: no hang, nothing lost;
//  (7) "medbridge-demo" never opened and unchanged.
// The page never writes, upgrades or deletes a populated database: every open has no version, every
// transaction is read only, reads touch only profiles, reports and medicines (spy below). Synthetic data only.
import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openTab } from "./nav";

const PID = "20000000-0000-0000-0000-0000000000a7";
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const NAME = "Asha Devicetest (synthetic)";
const TOKEN = "tok-legacy-7c1e";
const CSRF = "csrf-legacy-52aa";
const V1_DB = "medbridge-personal";
const DEMO_DB = "medbridge-demo";

type State = { cut: number[]; calls: number; ids: Map<string, number>; imports: number };

async function mock(context: BrowserContext): Promise<State> {
  const st: State = { cut: [], calls: 0, ids: new Map(), imports: 0 };
  await context.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/otp/start") return json(200, { challenge_id: "c-lg", expires_in: 600 });
    if (path === "/auth/otp/verify") return json(200, { access_token: TOKEN, csrf_token: CSRF, aal: "aal1", mfa: "not_required" });
    if (path === "/auth/logout") return json(200, { ok: true });
    if (req.headers()["authorization"] !== `Bearer ${TOKEN}`) return json(401, { error: "unauthenticated", message: "unauthenticated" });
    if (path === "/me") return json(200, { user_id: "u-lg", display_name: NAME, aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "patient", scope: "tenant" }] });
    if (path === "/me/notifications") return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: NAME, dob: "1961-02-03" }], active_consents: 0 });
    if (path === "/patient/profiles") return json(200, { items: [{ id: PID, name: NAME, dob: "1961-02-03", sex: "female", language: "en", in_india: true, guardian: false, kind: "self", relationship: "self" }] });
    if (path.startsWith("/consents")) return json(200, { items: [] });
    if (path.endsWith("/access-history")) return json(200, { items: [] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: NAME, in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 0, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path === `/patient/${PID}/medicines`) return json(200, { patient_id: PID, relation: "owner", can_edit: true, can_remind: true, items: [] });
    if (path === `/patient/${PID}/appointments`) return json(200, { items: [] });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112"] });
    if (path === `/patient/${PID}/import` && req.method() === "POST") {
      // as pt_import (0027): the same device id is never added twice for this person
      st.calls++;
      if (st.cut.includes(st.calls)) return route.abort("internetdisconnected");
      const body = req.postDataJSON() as { format: string; reports: { legacy_id: string; values: unknown[] }[]; medicines: { legacy_id: string }[] };
      if (body.format !== "v1_backup") return json(400, { error: "refused", message: "refused" });
      let r = 0, m = 0, v = 0, s = 0;
      for (const x of body.reports) {
        if (st.ids.has(x.legacy_id)) s++;
        else {
          st.ids.set(x.legacy_id, 1);
          r++;
          v += x.values.length;
        }
      }
      for (const x of body.medicines) {
        if (st.ids.has(x.legacy_id)) s++;
        else {
          st.ids.set(x.legacy_id, 1);
          m++;
        }
      }
      st.imports++;
      return json(200, { reports: r, values: v, medicines: m, skipped: s });
    }
    return json(404, { error: "not_found", message: "not found" });
  });
  return st;
}

type Acc = { opens: { name: string; version: number | null }[]; deletes: string[]; reads: string[]; counts: string[]; writes: string[] };
/** Every IndexedDB access by the page (the test's own seeding and dumps are excluded). */
async function idbSpy(context: BrowserContext) {
  await context.addInitScript(() => {
    type Acc = { opens: { name: string; version: number | null }[]; deletes: string[]; reads: string[]; counts: string[]; writes: string[] };
    const w = window as unknown as { __acc: Acc; __idbTest?: number };
    w.__acc = { opens: [], deletes: [], reads: [], counts: [], writes: [] };
    const mine = () => !w.__idbTest;
    const F = IDBFactory.prototype;
    const open = F.open;
    F.open = function (this: IDBFactory, name: string, version?: number) {
      if (mine()) w.__acc.opens.push({ name, version: version ?? null });
      return version === undefined ? open.call(this, name) : open.call(this, name, version);
    };
    const del = F.deleteDatabase;
    F.deleteDatabase = function (this: IDBFactory, name: string) {
      if (mine()) w.__acc.deletes.push(name);
      return del.call(this, name);
    };
    const tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, s: string | string[], mode?: IDBTransactionMode, o?: IDBTransactionOptions) {
      if (mine() && mode && mode !== "readonly") w.__acc.writes.push(`${this.name}:${mode}`);
      return tx.call(this, s, mode, o);
    };
    for (const P of [IDBObjectStore.prototype, IDBIndex.prototype] as unknown as Record<string, (...a: unknown[]) => unknown>[]) {
      for (const m of ["get", "getAll", "getAllKeys", "getKey", "openCursor", "openKeyCursor", "count"]) {
        const orig = P[m];
        if (typeof orig !== "function") continue;
        P[m] = function (this: IDBObjectStore | IDBIndex, ...a: unknown[]) {
          if (mine()) {
            const os = "objectStore" in this ? this.objectStore : this;
            (m === "count" ? w.__acc.counts : w.__acc.reads).push(`${os.transaction.db.name}/${os.name}.${m}`);
          }
          return orig.apply(this, a);
        };
      }
      for (const m of ["put", "add", "delete", "clear"]) {
        const orig = P[m];
        if (typeof orig !== "function") continue;
        P[m] = function (this: IDBObjectStore, ...a: unknown[]) {
          if (mine()) w.__acc.writes.push(`${this.transaction.db.name}/${this.name}.${m}`);
          return orig.apply(this, a);
        };
      }
    }
  });
}
const access = (page: Page) => page.evaluate(() => (window as unknown as { __acc: Acc }).__acc);

/** The page never wrote, upgraded or deleted anything, and read only the three backup stores of medbridge-personal. */
async function expectReadOnly(page: Page, when: string, opts: { reads: boolean }) {
  const a = await access(page);
  expect(a.opens.filter((o) => o.version !== null || o.name !== V1_DB), `${when}: opens ${JSON.stringify(a.opens)}`).toEqual([]);
  expect(a.deletes, `${when}: deletes`).toEqual([]);
  expect(a.writes, `${when}: writes`).toEqual([]);
  const allowed = ["profiles", "reports", "medicines"].map((s) => `${V1_DB}/${s}.getAll`);
  for (const r of a.reads) expect(allowed, `${when}: read ${r}`).toContain(r);
  if (!opts.reads) expect(a.reads, `${when}: no record read`).toEqual([]);
  for (const c of a.counts) expect(c.startsWith(`${V1_DB}/`), `${when}: counted ${c}`).toBe(true);
}

// ---------------------------------------------------------------- a device as v1.1.1 leaves it (schema v2)
const P1 = "Legacina Devicekeep (synthetic)";
const P2 = "Devicio Oldappson (synthetic)";
type Seed = { profiles: unknown[]; reports: unknown[]; medicines: unknown[]; meta: unknown[]; threads: unknown[] };
function v1Seed(): Seed {
  const prof = (id: string, name: string, at: string) => ({ id, name, age: null, dob: "1948-05-06", relationship: "self", language: "en", sex: "female", conditions: "", notes: "", createdAt: at, updatedAt: at });
  const rep = (i: number, pid: string) => ({ id: `r-lg-${i}`, profileId: pid, date: `2026-${String(1 + i).padStart(2, "0")}-0${1 + (i % 8)}`, lab: "Synthetic Device Lab", patientName: "", source: "manual", fileName: "", createdAt: "2026-10-01T09:00:00.000Z", results: [{ id: `v-${i}`, profileId: pid, reportId: `r-lg-${i}`, testId: null, name: "Legacyglobin", value: 6 + i / 10, valueText: String(6 + i / 10), comparator: null, unit: "%", refLow: 4, refHigh: 5.6, refText: null, unreadable: false, flag: "high" }] });
  const med = (i: number, pid: string) => ({ id: `m-lg-${i}`, profileId: pid, name: `Devicemycin ${i} (synthetic)`, strength: "100 mg", schedule: { times: ["09:00"], instructions: "after food", startDate: "2026-10-01", endDate: "" }, notes: "", source: "manual", createdAt: "2026-10-01T10:00:00.000Z" });
  return {
    profiles: [prof("p-lg-1", P1, "2026-10-01T10:00:00.000Z"), prof("p-lg-2", P2, "2026-10-02T10:00:00.000Z")],
    reports: [1, 2, 3, 4, 5, 6].map((i) => rep(i, "p-lg-1")).concat([rep(7, "p-lg-2")]),
    medicines: [med(1, "p-lg-1"), med(2, "p-lg-1")],
    meta: [{ key: "seenWelcome", value: true }],
    threads: [{ profileId: "p-lg-1", turns: [{ q: "what is hba1c", reply: "synthetic", notice: null, at: "2026-10-02T10:00:00.000Z" }], updatedAt: "2026-10-02T10:00:00.000Z" }],
  };
}
async function seed(page: Page, name: string, rows: Seed | null) {
  await page.evaluate(
    async ([name, rows]) => {
      const w = window as unknown as { __idbTest: number };
      w.__idbTest = (w.__idbTest ?? 0) + 1;
      const req = indexedDB.open(name, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore("profiles", { keyPath: "id" });
        d.createObjectStore("reports", { keyPath: "id" }).createIndex("byProfile", "profileId");
        d.createObjectStore("medicines", { keyPath: "id" }).createIndex("byProfile", "profileId");
        d.createObjectStore("meta", { keyPath: "key" });
        d.createObjectStore("threads", { keyPath: "profileId" });
      };
      const d = await new Promise<IDBDatabase>((ok, ko) => ((req.onsuccess = () => ok(req.result)), (req.onerror = () => ko(req.error))));
      if (rows) {
        const tx = d.transaction(["profiles", "reports", "medicines", "meta", "threads"], "readwrite");
        for (const [s, list] of Object.entries(rows)) for (const r of list as unknown[]) tx.objectStore(s).put(r);
        await new Promise((ok) => (tx.oncomplete = ok));
      }
      d.close();
      w.__idbTest--;
    },
    [name, rows] as const,
  );
}
/** Version, stores (key path, indexes) and every record of one database, read by the test. */
async function dump(page: Page, name = V1_DB): Promise<string> {
  return page.evaluate(async (name) => {
    const w = window as unknown as { __idbTest: number };
    w.__idbTest = (w.__idbTest ?? 0) + 1;
    try {
      const d = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(name);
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
  }, name);
}
const dbNames = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());

async function signIn(page: Page) {
  await page.goto("patient.html");
  await page.getByTestId("signin-email").fill("legacy-patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill("246810");
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("ws-patient")).toBeVisible();
}
async function signOut(page: Page) {
  await page.getByTestId("ws-signout").click();
  await expect(page.getByTestId("signin")).toBeVisible();
}
/** Home > the notice > Records on this device. */
async function openDevice(page: Page) {
  await openTab(page, "home");
  await expect(page.getByTestId("lg-home-notice")).toBeVisible();
  await page.getByTestId("lg-home-open").click();
  await expect(page.getByTestId("pa-privacy-device")).toBeVisible();
}
async function download(page: Page): Promise<{ name: string; json: Record<string, unknown> }> {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("lg-download").click()]);
  const file = await d.path();
  await expect(page.getByTestId("lg-ok")).toBeVisible();
  return { name: d.suggestedFilename(), json: JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> };
}
/** No em or en dash, no ISO date, no technical word in what the person reads. */
async function plain(page: Page, testId: string) {
  const t = await page.getByTestId(testId).innerText();
  expect(t).not.toMatch(/[\u2013\u2014]/);
  expect(t).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  expect(t).not.toMatch(/IndexedDB|database|\bJSON\b|v1\.1\.1|legacy/i);
}

test.describe("M10-LEGACY: v1.1.1 records on this device", () => {
  test("absent and empty shell: nothing offered, nothing created, nothing read", async ({ page, context }) => {
    await mock(context);
    await idbSpy(context);
    await signIn(page);
    await openTab(page, "home");
    await expect(page.getByTestId("pa-home").or(page.getByTestId("ws-patient")).first()).toBeVisible();
    await page.waitForTimeout(300); // detection is one short count; give it the time to (not) draw
    await expect(page.getByTestId("lg-home-notice")).toHaveCount(0);
    await openTab(page, "privacy");
    await expect(page.getByTestId("pa-privacy-row-import")).toBeVisible();
    await expect(page.getByTestId("pa-privacy-row-device")).toHaveCount(0);
    expect(await dbNames(page), "absent: nothing created").toEqual([]);
    await expectReadOnly(page, "absent", { reads: false });
    expect((await access(page)).opens, "absent: never opened").toEqual([]);
    await signOut(page);
    // the empty shell an older build or an unused v1.1.1 app leaves
    await seed(page, V1_DB, null);
    await signIn(page);
    await openTab(page, "home");
    await page.waitForTimeout(300);
    await expect(page.getByTestId("lg-home-notice")).toHaveCount(0);
    await openTab(page, "privacy");
    await expect(page.getByTestId("pa-privacy-row-device")).toHaveCount(0);
    await expectReadOnly(page, "empty shell", { reads: false });
  });

  test("populated: notice, export first, consented import cut mid-way then resumed, a later visit adds nothing twice, device and demo byte for byte", async ({ page, context }) => {
    test.setTimeout(120_000);
    const st = await mock(context);
    await idbSpy(context);
    await page.goto("patient.html");
    const rows = v1Seed();
    await seed(page, V1_DB, rows);
    await seed(page, DEMO_DB, { ...v1Seed(), meta: [{ key: "demoSeeded", value: true }] });
    const legacy = await dump(page);
    const demo = await dump(page, DEMO_DB);
    await page.reload();
    expect((await access(page)).opens, "page load before sign-in: no IndexedDB access").toEqual([]);

    // (1) detected on sign-in, with counts only
    await signIn(page);
    await openDevice(page);
    await expectReadOnly(page, "after detect", { reads: false });
    await expect(page.getByTestId("lg-found")).toContainText("2 people, 7 reports and 2 medicines");
    await plain(page, "lg-device");
    await expect(page.getByTestId("lg-choose")).toBeDisabled(); // export first
    await expect(page.getByTestId("lg-save-first")).toBeVisible();

    // (3) the v1.1.1 backup file of exactly those records
    const f = await download(page);
    expect(f.name).toMatch(/^medbridge-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(Object.keys(f.json)).toEqual(["app", "format", "exportedAt", "profiles", "reports", "medicines"]);
    expect([f.json.app, f.json.format]).toEqual(["medbridge-ai", 1]);
    expect(JSON.stringify([f.json.profiles, f.json.reports, f.json.medicines])).toBe(JSON.stringify([rows.profiles, rows.reports, rows.medicines]));
    expect(await dump(page)).toBe(legacy);

    // (4) consent, then the network is cut on the second part
    await page.getByTestId("lg-choose").click();
    await expect(page.getByTestId("lg-confirm")).toBeVisible();
    await expect(page.getByTestId("lg-person")).toHaveValue("0");
    await expect(page.getByTestId("lg-report")).toHaveCount(6);
    await expect(page.getByTestId("lg-med")).toHaveCount(2);
    await plain(page, "lg-confirm");
    await expect(page.getByTestId("lg-add")).toBeDisabled(); // nothing is added without the person's agreement
    await page.getByTestId("lg-consent").check();
    st.cut = [2];
    await page.getByTestId("lg-add").click();
    await expect(page.getByTestId("lg-stopped")).toContainText("after 5 of 8");
    expect(st.ids.size).toBe(5);
    expect(await dump(page)).toBe(legacy);
    await page.getByTestId("lg-retry").click();
    await expect(page.getByTestId("lg-ok")).toContainText(`Added 6 reports and 2 medicines to ${NAME}. 0 were already in the account.`);
    expect([...st.ids.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6].map((i) => `v1:r-lg-${i}`).concat(["v1:m-lg-1", "v1:m-lg-2"]).sort());
    expect(await dump(page)).toBe(legacy);

    // the second person of the device, into the same account person (the person chooses)
    await page.getByTestId("lg-choose").click();
    await page.getByTestId("lg-person").selectOption("1");
    await expect(page.getByTestId("lg-report")).toHaveCount(1);
    await expect(page.getByTestId("lg-add")).toBeDisabled(); // a new choice needs a new agreement
    await page.getByTestId("lg-consent").check();
    await page.getByTestId("lg-add").click();
    await expect(page.getByTestId("lg-ok")).toContainText("Added 1 reports and 0 medicines");
    await expectReadOnly(page, "after export and import", { reads: true });

    // interrupted by closing the page: a later visit offers it again and nothing is added twice
    await page.reload();
    await signIn(page);
    await openDevice(page);
    await download(page);
    await page.getByTestId("lg-choose").click();
    await page.getByTestId("lg-consent").check();
    await page.getByTestId("lg-add").click();
    await expect(page.getByTestId("lg-ok")).toContainText("Added 0 reports and 0 medicines");
    await expect(page.getByTestId("lg-ok")).toContainText("8 were already in the account");
    expect(st.ids.size).toBe(9);
    expect([...st.ids.values()].every((n) => n === 1)).toBe(true);

    // (2) sign-out keeps it (populated: never removed), and so does the next page load
    await signOut(page);
    expect(await dump(page)).toBe(legacy);
    await page.reload();
    expect(await dbNames(page)).toEqual([DEMO_DB, V1_DB].sort());
    expect(await dump(page)).toBe(legacy);
    // (7) the sample family database: never opened, unchanged
    expect(await dump(page, DEMO_DB)).toBe(demo);
  });

  test("a v1.1.1 tab holding an empty shell open during SaaS sign-out: no hang, nothing lost", async ({ page, context }) => {
    await mock(context);
    await page.goto("patient.html");
    await seed(page, V1_DB, null);
    // the v1.1.1 tab: opens the database at its version and keeps the connection (v1 db.ts closes only for a newer version)
    const v1tab = await context.newPage();
    await v1tab.goto("patient.html");
    await v1tab.evaluate(async () => {
      const w = window as unknown as { __held: IDBDatabase };
      w.__held = await new Promise<IDBDatabase>((ok) => {
        const r = indexedDB.open("medbridge-personal", 2);
        r.onsuccess = () => ok(r.result);
      });
    });
    await signIn(page);
    const t0 = Date.now();
    await signOut(page); // the empty-shell clean-up waits on the open tab; the sign-out does not
    expect(Date.now() - t0).toBeLessThan(15_000);
    expect(await v1tab.evaluate(() => (window as unknown as { __held: IDBDatabase }).__held.objectStoreNames.length)).toBe(5);
    await v1tab.evaluate(() => (window as unknown as { __held: IDBDatabase }).__held.close());
    // once the v1.1.1 tab lets go, only the provably empty shell goes; a sign-in then works as before
    await expect.poll(() => dbNames(page)).toEqual([]);
    await signIn(page);
    await signOut(page);
    expect(await dbNames(page)).toEqual([]);
    await v1tab.close();
  });

  // Owner decision D1 (replaced 2026-12-20): v1.1.1 is no longer the site root. The device screen links to it at its
  // unlisted page /records/ (same origin), where its own app opens the same records; the SaaS still finds them.
  test("D1: the device screen opens the first app at /records/, which shows the same records; the SaaS still finds them", async ({ page, context }) => {
    await mock(context);
    await page.goto("patient.html");
    await seed(page, V1_DB, v1Seed());
    await page.evaluate(() => localStorage.setItem("mb.mode", "personal"));
    const legacy = await dump(page);
    await signIn(page);
    await openDevice(page);
    await expect(page.getByTestId("lg-found")).toContainText("2 people, 7 reports and 2 medicines");
    const open = page.getByTestId("lg-open-v1");
    await expect(open).toHaveText("Open the first MedBridge app");
    await expect(open).toHaveAttribute("href", "/records/");
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await plain(page, "lg-open-v1-step");
    await open.click();
    await expect(page).toHaveURL(/\/records\/(#.*)?$/);
    // the v1.1.1 app has opened on its home with these records (as the person sees it after the click)
    await expect(page.getByRole("link", { name: /Showing for: / })).toBeVisible();
    // then its backup page. A hash-only goto is a same-document change, and one made while the v1.1.1 app is still
    // starting (its router reads the hash once, then listens) can be missed on a slower engine (CI #227, WebKit
    // iPad); a reload loads #/data from the start, as the rootlanding spec does
    await page.goto("records/#/data");
    await page.reload();
    await expect(page.getByTestId("data-summary")).toContainText("people 2, reports 7, medicines 2");
    await expect(page.getByTestId("clear-all")).toBeVisible();
    await page.goto("records/#/family");
    const names = await page.getByTestId("profile-card").allInnerTexts();
    expect(names.some((t) => t.includes(P1)) && names.some((t) => t.includes(P2)), names.join(" | ")).toBe(true);
    // back in the SaaS: the same records are still found, with the same counts
    await page.goto("patient.html");
    await signIn(page);
    await openDevice(page);
    await expect(page.getByTestId("lg-found")).toContainText("2 people, 7 reports and 2 medicines");
    expect(JSON.parse(await dump(page))[0]).toBe(JSON.parse(legacy)[0]); // still database version 2: no upgrade
  });
});
