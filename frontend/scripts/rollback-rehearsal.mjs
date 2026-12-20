// M10 rollback rehearsal, local, synthetic data only (docs: m10/prod/ROLLBACK-REHEARSAL.md).
// One site (scripts/rollback/one_site_server.py) whose build is switched by a symlink, a local API on
// PostgreSQL 16 in dev mode, and one persistent browser profile per browser (closed and reopened between
// phases, as a person closes the browser between deploys):
//   A  v1.1.1 live: the person's own records are on the device (v1.1.1 schema, its own app shows them)
//   B  deploy the new SaaS build over it: the root is the landing page and /records/ shows the same records (D1,
//      2026-12-20); sign in, the device records are offered, backup file saved,
//      consented import (cut mid-way, then Try again), sign out; the device database is byte for byte the same
//   C  roll back to v1.1.1 (with the retiring /sw.js): v1.1.1 opens the same data, same counts, the SaaS
//      service worker and its shell cache are gone
//   D  roll forward again: the SaaS offers the same records, a new import adds nothing twice
// Usage: node scripts/rollback-rehearsal.mjs <chromium|firefox> ; env BASE, ROOT, V111, SAAS, ROLLBACK, API, OUT
import { chromium, firefox } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const which = process.argv[2] ?? "chromium";
const { BASE, ROOT, V111, SAAS, ROLLBACK, API, OUT } = process.env;
const EMAIL = "asha@example.test";
let PID = "";
const log = [];
const step = (s, ok, detail = "") => {
  log.push({ step: s, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${which} ${s}${detail ? `: ${detail}` : ""}`);
  if (!ok) throw new Error(`${s}: ${detail}`);
};
const deploy = (dir) => {
  try {
    unlinkSync(ROOT);
  } catch {
    /* first deploy */
  }
  symlinkSync(dir, ROOT);
};

const SEED = {
  profiles: [
    { id: "p-rh-1", name: "Rehearsa Devicekeep (synthetic)", age: null, dob: "1950-03-04", relationship: "self", language: "en", sex: "female", conditions: "", notes: "", createdAt: "2026-09-01T10:00:00.000Z", updatedAt: "2026-09-01T10:00:00.000Z" },
    { id: "p-rh-2", name: "Rollo Devicekin (synthetic)", age: 9, dob: null, relationship: "son", language: "te", sex: "male", conditions: "", notes: "", createdAt: "2026-09-02T10:00:00.000Z", updatedAt: "2026-09-02T10:00:00.000Z" },
  ],
  reports: Array.from({ length: 6 }, (_, i) => ({ id: `r-rh-${i}`, profileId: "p-rh-1", date: `2026-0${i + 2}-1${i}`, lab: "Rehearsal Device Lab", patientName: "", source: "manual", fileName: "", createdAt: "2026-09-01T10:00:00.000Z", results: [{ id: `v-rh-${i}`, profileId: "p-rh-1", reportId: `r-rh-${i}`, testId: null, name: "Rehearsoglobin", value: 6 + i / 10, valueText: String(6 + i / 10), comparator: null, unit: "%", refLow: 4, refHigh: 5.6, refText: null, unreadable: false, flag: "high" }] })),
  medicines: [{ id: "m-rh-1", profileId: "p-rh-1", name: "Rehearsamycin (synthetic)", strength: "50 mg", schedule: { times: ["08:00"], instructions: "after food", startDate: "2026-09-01", endDate: "" }, notes: "", source: "manual", createdAt: "2026-09-01T10:00:00.000Z" }],
};

const dump = (page) =>
  page.evaluate(async () => {
    const d = await new Promise((ok, ko) => {
      const r = indexedDB.open("medbridge-personal");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
    const out = [d.version];
    for (const s of Array.from(d.objectStoreNames)) {
      const os = d.transaction(s, "readonly").objectStore(s);
      out.push([s, os.keyPath, Array.from(os.indexNames), await new Promise((ok) => (os.getAll().onsuccess = (e) => ok(e.target.result)))]);
    }
    d.close();
    return JSON.stringify(out);
  });

async function api(path, init = {}, token) {
  const r = await fetch(API + path, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });
  return [r.status, await r.json().catch(() => null)];
}
async function mailboxCode() {
  const [, m] = await api(`/api/v2/dev/mailbox?email=${encodeURIComponent(EMAIL)}`);
  return m.code;
}
let checkToken = "";
/** The account's own view, through the API (one sign-in for the whole run: the sign-in limits stay as they are). */
async function accountReports() {
  if (!checkToken) {
    const [, s] = await api("/api/v2/auth/otp/start", { method: "POST", body: JSON.stringify({ email: EMAIL }) });
    const [, v] = await api("/api/v2/auth/otp/verify", { method: "POST", body: JSON.stringify({ challenge_id: s.challenge_id, code: await mailboxCode(), device_label: "rehearsal check" }) });
    checkToken = v.access_token;
  }
  const v = { access_token: checkToken };
  const [, profs] = await api("/api/v2/patient/profiles", {}, v.access_token);
  PID = (profs?.items ?? []).find((p) => p.kind === "self")?.id ?? "";
  if (!PID) return 0;
  const [, rec] = await api(`/api/v2/patient/${PID}/records`, {}, v.access_token);
  return (rec?.reports ?? []).filter((r) => r.lab_name === "Rehearsal Device Lab").length;
}

async function signIn(page) {
  await page.goto(`${BASE}/patient.html`);
  await page.getByTestId("signin-email").fill(EMAIL);
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").waitFor();
  await page.waitForTimeout(300);
  await page.getByTestId("signin-code").fill(await mailboxCode());
  await page.getByTestId("signin-verify").click();
  await page.getByTestId("ws-patient").waitFor({ timeout: 30_000 });
  // a new synthetic account starts with no profile: the person makes their own first (as on review)
  await page.getByTestId("prof-first").or(page.getByTestId("lg-home-notice")).first().waitFor({ timeout: 15_000 });
  if (await page.getByTestId("prof-first").isVisible()) {
    await page.getByTestId("prof-name").fill("Asha Rehearsal (synthetic)");
    await page.getByTestId("prof-dob").fill("1961-02-03");
    await page.getByTestId("prof-save").click();
    await page.getByTestId("prof-first").waitFor({ state: "detached", timeout: 15_000 });
  }
}

const profileDir = mkdtempSync(join(tmpdir(), `mb-rehearsal-${which}-`));
const launch = () => (which === "firefox" ? firefox : chromium).launchPersistentContext(profileDir, { headless: true, acceptDownloads: true });
let ctx;
let page;
try {
  // ---------------------------------------------------------------- A: v1.1.1 live
  deploy(V111);
  ctx = await launch();
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${BASE}/`);
  await page.getByTestId("start-personal").click(); // the person uses their own records (v1.1.1 creates medbridge-personal v2)
  await page.waitForFunction(async () => (await indexedDB.databases()).some((d) => d.name === "medbridge-personal" && d.version === 2), null, { timeout: 15_000 });
  await page.evaluate(async (rows) => {
    const d = await new Promise((ok) => {
      const r = indexedDB.open("medbridge-personal");
      r.onsuccess = () => ok(r.result);
    });
    const tx = d.transaction(["profiles", "reports", "medicines", "meta", "threads"], "readwrite");
    for (const [s, list] of Object.entries(rows)) for (const x of list) tx.objectStore(s).put(x);
    tx.objectStore("threads").put({ profileId: "p-rh-1", turns: [{ q: "what is hba1c", reply: "synthetic", notice: null, at: "2026-09-03T10:00:00.000Z" }], updatedAt: "2026-09-03T10:00:00.000Z" });
    await new Promise((ok) => (tx.oncomplete = ok));
    d.close();
  }, SEED);
  await page.goto(`${BASE}/#/data`);
  await page.reload();
  const summaryA = (await page.getByTestId("data-summary").innerText()).trim();
  step("A v1.1.1 shows the device records", /people 2, reports 6, medicines 1/.test(summaryA), summaryA);
  await page.goto(`${BASE}/#/family`);
  const namesA = await page.getByTestId("profile-card").allInnerTexts();
  step("A v1.1.1 lists both people", namesA.some((t) => t.includes("Rehearsa Devicekeep")) && namesA.some((t) => t.includes("Rollo Devicekin")));
  const d0 = await dump(page);
  await ctx.close();

  // ---------------------------------------------------------------- B: deploy the SaaS over it
  deploy(SAAS);
  ctx = await launch();
  page = ctx.pages()[0] ?? (await ctx.newPage());
  const before = await accountReports();
  // D1 (owner, 2026-12-20): the root is now the MedBridge landing page; v1.1.1 opens the same records at /records/
  await page.goto(`${BASE}/`);
  await page.getByTestId("landing").waitFor({ timeout: 15_000 });
  step("B the root is the MedBridge landing page, no v1.1.1 form", (await page.getByTestId("start-personal").count()) === 0 && (await page.getByTestId("data-page").count()) === 0);
  await page.goto(`${BASE}/records/#/data`);
  await page.getByTestId("data-summary").waitFor({ timeout: 15_000 });
  const summaryB = (await page.getByTestId("data-summary").innerText()).trim();
  step("B /records/ is v1.1.1 with the same device records", summaryB === summaryA, summaryB);
  step("B device database unchanged by opening /records/", (await dump(page)) === d0);
  await signIn(page);
  await page.getByTestId("lg-home-notice").waitFor({ timeout: 15_000 });
  step("B SaaS detects the v1.1.1 records and says so", true);
  await page.getByTestId("lg-home-open").click();
  const found = await page.getByTestId("lg-found").innerText();
  step("B counts", found.includes("2 people, 6 reports and 1 medicines"), found);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("lg-download").click()]);
  const file = JSON.parse(readFileSync(await dl.path(), "utf8"));
  step("B backup file is the v1.1.1 format with the device records", file.app === "medbridge-ai" && file.format === 1 && file.profiles.length === 2 && file.reports.length === 6 && file.medicines.length === 1, dl.suggestedFilename());
  writeFileSync(join(OUT, `backup-${which}.json`), JSON.stringify(file, null, 1));
  await page.getByTestId("lg-choose").click();
  await page.getByTestId("lg-consent").check();
  let calls = 0;
  await page.route("**/api/v2/patient/*/import", (r) => (++calls === 2 ? r.abort("internetdisconnected") : r.continue()));
  await page.getByTestId("lg-add").click();
  await page.getByTestId("lg-stopped").waitFor();
  step("B import cut on the second part", (await page.getByTestId("lg-stopped").innerText()).includes("after 5 of 7"));
  step("B device unchanged after the cut", (await dump(page)) === d0);
  await page.getByTestId("lg-retry").click();
  await page.getByTestId("lg-ok").waitFor();
  const okB = await page.getByTestId("lg-ok").innerText();
  step("B Try again adds the rest", okB.includes("Added 6 reports and 1 medicines") && okB.includes("0 were already"), okB);
  step("B the account holds each device report once", (await accountReports()) - before === 6, `${before} before`);
  await page.getByTestId("ws-signout").click();
  await page.getByTestId("signin").waitFor();
  const d1 = await dump(page);
  step("B device database byte for byte the same after the SaaS", d1 === d0);
  const sw = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  const shell = await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("mb-shell-")).length);
  step("B the SaaS app-shell worker is installed (what a rollback must retire)", sw === 1, `registrations ${sw}, shell caches ${shell}`);
  await ctx.close();

  // ---------------------------------------------------------------- C: roll back to v1.1.1
  deploy(ROLLBACK);
  ctx = await launch();
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${BASE}/#/data`);
  await page.waitForTimeout(1500); // the retiring worker activates, unregisters and reloads the page
  await page.goto(`${BASE}/#/data`);
  await page.getByTestId("data-summary").waitFor({ timeout: 15_000 });
  const summaryC = (await page.getByTestId("data-summary").innerText()).trim();
  step("C v1.1.1 opens the same data", summaryC === summaryA, summaryC);
  await page.goto(`${BASE}/#/family`);
  const namesC = await page.getByTestId("profile-card").allInnerTexts();
  step("C same people", JSON.stringify(namesC) === JSON.stringify(namesA));
  step("C device database byte for byte the same (DB_VERSION 2)", (await dump(page)) === d0);
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).length === 0, null, { timeout: 15_000 });
  // Finding 2026-12-18 (ROLLBACK-REHEARSAL.md 4.2): the shell files are deleted, but Chromium can be left with an
  // EMPTY cache of that name (a request the SaaS worker took during the switch re-opens it). Nothing can be
  // served from it (no worker, no entries); the check is that no SaaS file is cached any more.
  const count = () => page.evaluate(async () => {
    let n = 0;
    for (const k of await caches.keys()) if (k.startsWith("mb-shell-")) n += (await (await caches.open(k)).keys()).length;
    return n;
  });
  let files = await count();
  for (let i = 0; i < 20 && files > 0; i++) {
    await page.waitForTimeout(1000);
    files = await count();
  }
  const names = await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("mb-shell-")));
  step("C SaaS worker retired and no SaaS shell file cached", files === 0, `shell cache names ${JSON.stringify(names)}, files ${files}`);
  // D1: a bookmark to /records/ forwards to the v1.1.1 root after the rollback (scripts/rollback/records-redirect.html)
  await page.goto(`${BASE}/records/`);
  await page.waitForURL(`${BASE}/`, { timeout: 15_000 });
  await page.goto(`${BASE}/#/data`);
  await page.getByTestId("data-summary").waitFor({ timeout: 15_000 });
  step("C /records/ forwards to the v1.1.1 root, same data", (await page.getByTestId("data-summary").innerText()).trim() === summaryA);
  // v1.1.1 restore of the SaaS-made backup file on this device works (Load a backup file)
  await page.goto(`${BASE}/#/data`);
  await page.getByTestId("import-file").setInputFiles(join(OUT, `backup-${which}.json`));
  await page.waitForTimeout(800);
  await page.reload();
  const summaryC2 = (await page.getByTestId("data-summary").innerText()).trim();
  step("C v1.1.1 restores the SaaS-made backup file (same id replaces: nothing doubled)", summaryC2 === summaryA, summaryC2);
  const d2 = await dump(page);
  await ctx.close();

  // ---------------------------------------------------------------- D: roll forward again
  deploy(SAAS);
  ctx = await launch();
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await signIn(page);
  await page.getByTestId("lg-home-notice").waitFor({ timeout: 15_000 });
  await page.getByTestId("lg-home-open").click();
  await Promise.all([page.waitForEvent("download"), page.getByTestId("lg-download").click()]);
  await page.getByTestId("lg-choose").click();
  await page.getByTestId("lg-consent").check();
  await page.getByTestId("lg-add").click();
  await page.getByTestId("lg-ok").waitFor();
  const okD = await page.getByTestId("lg-ok").innerText();
  step("D roll forward: nothing added twice", okD.includes("Added 0 reports and 0 medicines") && okD.includes("7 were already"), okD);
  step("D the account still holds each device report once", (await accountReports()) - before === 6);
  step("D device unchanged by the roll forward", (await dump(page)) === d2);
  await ctx.close();
  ctx = null;
} catch (e) {
  // evidence for the attempt log: what the page showed when a step failed (synthetic data only)
  if (page) {
    await page.screenshot({ path: join(OUT, `fail-${which}.png`), fullPage: true }).catch(() => undefined);
    writeFileSync(join(OUT, `fail-${which}.txt`), `${page.url()}\n${await page.locator("body").innerText().catch(() => "")}`);
  }
  log.push({ step: "error", ok: false, detail: String(e).slice(0, 400) });
  process.exitCode = 1;
} finally {
  if (ctx) await ctx.close().catch(() => undefined);
  writeFileSync(join(OUT, `rehearsal-${which}.json`), JSON.stringify(log, null, 1));
  rmSync(profileDir, { recursive: true, force: true });
}
