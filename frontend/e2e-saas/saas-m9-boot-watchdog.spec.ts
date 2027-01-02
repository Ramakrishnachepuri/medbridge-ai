// M9 final (CI #161 attempt 2, run 49644792426): the demo database's startup watchdog. On that run the
// demo database worker (PGlite, iPhone 13 WebKit) loaded its files and then went silent for ever, and the
// page showed "Starting the demo in your browser" with no way forward. The worker now posts progress at
// every step; when none arrives for BOOT_STALL_MS the page says so in English, Telugu or Hindi and offers
// "Start again", which (and only which) starts one new worker.
//
// The stall is forced deterministically: the worker's PGlite extension bundles (citext, pgcrypto) are held
// by a route, so the worker stops right inside PGlite.create, as on CI. The page's clock is moved with
// page.clock.fastForward instead of waiting 30 real seconds. Synthetic data only.
import { type BrowserContext, expect, type Page, type Route, test } from "@playwright/test";
import { BOOT_STALL_MS } from "../src/demo-env/bootWatchdog";
import { BOOT_TEXT, type BootLang } from "../src/demo-env/bootText";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

const BUNDLES = /\/assets\/(citext|pgcrypto)\.tar-[^/]*\.gz$/;
const FILES = /\/assets\/(pglite\.wasm|initdb\.wasm|pglite\.data)-[^/]*\.gz$/;
const STALLED = "demo-boot-stalled";
/** The page's clock runs on by itself between two steps of a test; "under the limit" stays this far under. */
const MARGIN = 10_000;

/** Counts the page's Web Workers (created, terminated) and whether the stall message ever showed. */
async function watch(page: Page) {
  await page.addInitScript((stalledId) => {
    const w = window as unknown as { __wd: { created: number; terminated: number; stalledSeen: boolean } };
    w.__wd = { created: 0, terminated: 0, stalledSeen: false };
    const W = window.Worker;
    window.Worker = class extends W {
      private done = false;
      constructor(u: string | URL, o?: WorkerOptions) {
        super(u, o);
        w.__wd.created++;
        // the newest worker and how many "e2e-busy" replies it sent (busyStep below); kept apart from __wd
        const port = { worker: this as Worker, busyAcks: 0 };
        (window as unknown as { __wdPort: typeof port }).__wdPort = port;
        this.addEventListener("message", (e: MessageEvent) => {
          if ((e.data as { op?: string } | null)?.op === "e2e-busy") port.busyAcks++;
        });
      }
      terminate() {
        if (!this.done) w.__wd.terminated++;
        this.done = true;
        super.terminate();
      }
    } as typeof Worker;
    new MutationObserver(() => {
      if (document.querySelector(`[data-testid="${stalledId}"]`)) w.__wd.stalledSeen = true;
    }).observe(document, { childList: true, subtree: true });
  }, STALLED);
}
type WdPort = { worker: Worker; busyAcks: number };
/**
 * Holds the demo worker in one synchronous step of `ms`, beginning as soon as this returns. Playwright #44998:
 * worker.evaluate into a worker that is still busy (PGlite's synchronous start) crashes the page in Firefox
 * 162, so the page posts the worker's test-only "e2e-busy" message (src/demo-env/pglite.worker.ts) and waits
 * for its reply, sent once the worker is free and has scheduled the step, as the evaluate returned before.
 */
async function busyStep(page: Page, ms: number) {
  const before = await page.evaluate((m) => {
    const p = (window as unknown as { __wdPort: WdPort }).__wdPort;
    p.worker.postMessage({ op: "e2e-busy", ms: m });
    return p.busyAcks;
  }, ms);
  // as long as one silent step may take (the watchdog's own limit), in real time with the page's clock paused
  await expect.poll(() => page.evaluate(() => (window as unknown as { __wdPort: WdPort }).__wdPort.busyAcks), { timeout: BOOT_STALL_MS }).toBe(before + 1);
}
const workers = (page: Page) => page.evaluate(() => (window as unknown as { __wd: { created: number; terminated: number; stalledSeen: boolean } }).__wd);

/** Holds every request matching `re` while `hold.on`; release() lets all of them through. */
async function holdRequests(context: BrowserContext, re: RegExp) {
  const held: Route[] = [];
  const hold = { on: true, held };
  await context.route(re, (r) => (hold.on ? void held.push(r) : r.continue()));
  const release = async () => {
    hold.on = false;
    // a request of a terminated worker is gone already; continuing it fails, which is expected
    for (const r of held.splice(0)) await r.continue().catch(() => {});
  };
  return { hold, release };
}

const phase = (page: Page) => page.getByTestId("demo-workspace").getAttribute("data-demo-boot");

async function seedPrefs(page: Page, lang: BootLang, country: string) {
  await page.goto("./");
  await page.evaluate(([l, c]) => (localStorage.setItem("mb.lang", l), localStorage.setItem("mb.country", c)), [lang, country]);
}
const storage = (page: Page) => page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]))));

/** A populated synthetic v1.1.1 "medbridge-personal" (db.ts schema v2) on this origin. */
async function seedV1(page: Page) {
  await page.evaluate(async () => {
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
    const tx = d.transaction(["profiles", "reports"], "readwrite");
    tx.objectStore("profiles").put({ id: "p-wd-1", name: "Watchdog Keepsake", dob: "1950-01-02", sex: "female", relation: "self" });
    tx.objectStore("reports").put({ id: "r-wd-1", profileId: "p-wd-1", date: "2026-11-01", lab: "Synthetic Lab", results: [{ name: "Keepglobin", value: 6.1, unit: "%" }] });
    await new Promise((ok) => (tx.oncomplete = ok));
    d.close();
  });
}
async function v1Dump(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((ok, ko) => {
      const r = indexedDB.open("medbridge-personal");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
    const out: unknown[] = [d.version];
    for (const s of Array.from(d.objectStoreNames).sort()) {
      const os = d.transaction(s, "readonly").objectStore(s);
      out.push([s, await new Promise((ok) => (os.getAll().onsuccess = (e) => ok((e.target as IDBRequest).result)))]);
    }
    d.close();
    return JSON.stringify(out);
  });
}

async function expectStallText(page: Page, lang: BootLang) {
  const box = page.getByTestId(STALLED);
  await expect(box).toHaveAttribute("lang", lang);
  await expect(page.getByTestId("demo-boot-stalled-title")).toHaveText(BOOT_TEXT.title[lang]);
  await expect(page.getByTestId("demo-boot-stalled-body")).toHaveText(BOOT_TEXT.body[lang]);
  await expect(page.getByTestId("demo-boot-start-again")).toHaveText(BOOT_TEXT.again[lang]);
  await expect(page.getByTestId(`demo-boot-lang-${lang}`)).toHaveAttribute("aria-pressed", "true");
  if (lang === "en") await expect(page.getByTestId("demo-boot-ai-note")).toHaveCount(0);
  else await expect(page.getByTestId("demo-boot-ai-note")).toHaveText(BOOT_TEXT.aiNote[lang]);
}

/** Opens a workspace with the extension bundles held and the page's clock installed; returns at the stall point. */
async function openHeld(page: Page, context: BrowserContext, ws = "patient") {
  const bundles = await holdRequests(context, BUNDLES);
  await page.clock.install();
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByText("Starting the demo in your browser")).toBeVisible();
  // the worker has loaded its files, compiled them and entered PGlite.create (both extensions set up);
  // its bundle requests are held, so from here on it is silent
  await expect.poll(() => bundles.hold.held.length, { timeout: 45_000 }).toBe(2);
  await expect.poll(() => phase(page)).toBe("extensions:2/2");
  return bundles;
}

/**
 * The two extension bundles arrive one by one, each just inside the limit of page time, twice (limit -
 * 10 s) in all, which is over the limit: the message must never show and one worker starts the demo.
 *
 * CI #171 a2: once both extensions are set up, PGlite runs its synchronous start (module start and initdb,
 * one block of WebAssembly) before it reads the bundles, and the worker can run no JavaScript until that
 * block ends: 15.3 s measured locally with two busy loops, more than 5 s on CI. Bytes released during the
 * block are counted when it ends. So (1) the page's clock is paused once the bundles are held: from then
 * on only fastForward moves it, and the real seconds the worker spends in that block are not page time;
 * (2) the test waits for the page to see each bundle for as long as one silent step may take, the
 * watchdog's own limit (BOOT_STALL_MS), in real time with the page's clock standing still. The page's
 * time between two bundles stays limit - 10 s, as before.
 * `busyMs` holds the worker in one synchronous step of that length right as the first bundle is released.
 */
async function bundlesOneByOne(page: Page, context: BrowserContext, busyMs: number) {
  await watch(page);
  const bundles = await holdRequests(context, BUNDLES);
  await page.clock.install();
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect.poll(() => bundles.hold.held.length, { timeout: 45_000 }).toBe(2);
  await expect.poll(() => phase(page)).toBe("extensions:2/2");
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  bundles.hold.on = false;
  for (let i = 1; i <= 2; i++) {
    await page.clock.fastForward(BOOT_STALL_MS - MARGIN);
    await expect(page.getByTestId(STALLED)).toHaveCount(0);
    if (busyMs && i === 1) {
      // one synchronous step of busyMs in the worker: it begins as soon as busyStep has returned,
      // before the bundle below is released
      await busyStep(page, busyMs);
    }
    await bundles.hold.held.shift()!.continue();
    // the page has seen this bundle arrive before its clock moves on
    if (i < 2) await expect.poll(() => phase(page), { timeout: BOOT_STALL_MS }).toBe(`bundles:${i}/2`);
  }
  await page.clock.resume();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
  expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
}

test.describe("M9 final: demo startup watchdog (CI #161 a2)", () => {
  // CI #166 a2: a rerun deletes the earlier attempt's trace, so a failure there could not be placed in a
  // start step. Each test now records the page's start steps with their times, and a failed test prints
  // them into the job log, which a rerun keeps. Recording only; nothing here changes what a test checks.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __steps: string[] };
      w.__steps = [];
      let last: string | null = null;
      const note = () => {
        const v = document.querySelector('[data-testid="demo-workspace"]')?.getAttribute("data-demo-boot") ?? null;
        if (v !== null && v !== last) w.__steps.push(`${Math.round(performance.now())}ms ${(last = v)}`);
      };
      new MutationObserver(note).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-demo-boot"] });
    });
  });
  test.afterEach(async ({ page }, info) => {
    if (info.status === info.expectedStatus || page.isClosed()) return;
    const steps = await page.evaluate(() => (window as unknown as { __steps?: string[] }).__steps ?? []).catch((e: unknown) => [`(steps not readable: ${String(e)})`]);
    console.log(`[${info.project.name}] ${info.title}: start steps of this page (page time):\n  ${steps.join("\n  ") || "(none)"}`);
  });
  test("a stalled start shows the message in English, Telugu and Hindi; Start again starts one new worker and keeps data, language and persona", async ({ page, context }) => {
    await watch(page);
    await seedPrefs(page, "en", "IN");
    await seedV1(page);
    const v1Before = await v1Dump(page);
    const bundles = await openHeld(page, context);
    await page.getByTestId("demo-persona").selectOption("ravi"); // the person's choice made while starting
    const before = await storage(page);

    // under the limit: still starting, no message (the page's clock also runs on by itself while the test
    // works, so "under" keeps a 10 s margin instead of 1 ms)
    await page.clock.fastForward(BOOT_STALL_MS - MARGIN);
    await expect(page.getByText("Starting the demo in your browser")).toBeVisible();
    await expect(page.getByTestId(STALLED)).toHaveCount(0);
    // the limit: the stalled worker is terminated and the message replaces the spinner
    await page.clock.fastForward(MARGIN);
    await expect(page.getByTestId(STALLED)).toBeVisible();
    await expect(page.getByText("Starting the demo in your browser")).toHaveCount(0);
    expect(await phase(page)).toBe("stalled");
    await expectStallText(page, "en");
    expect(await workers(page)).toMatchObject({ created: 1, terminated: 1 });

    for (const lang of ["te", "hi", "en", "hi"] as BootLang[]) {
      await page.getByTestId(`demo-boot-lang-${lang}`).click();
      await expectStallText(page, lang);
    }
    // nothing restarts by itself, however long the page waits
    await page.clock.fastForward(5 * BOOT_STALL_MS);
    expect(await workers(page)).toMatchObject({ created: 1, terminated: 1 });
    await expect(page.getByTestId(STALLED)).toBeVisible();
    // the message and its language buttons changed no stored choice and no health record
    expect(await storage(page)).toBe(before);
    expect(await v1Dump(page)).toBe(v1Before);

    // a double click starts exactly one new worker
    await page.getByTestId("demo-boot-start-again").dblclick();
    await expect(page.getByTestId(STALLED)).toHaveCount(0);
    await expect.poll(() => bundles.hold.held.length, { timeout: 45_000 }).toBe(4);
    expect(await workers(page)).toMatchObject({ created: 2, terminated: 1 });
    await bundles.release();

    await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("pa-home")).toBeVisible();
    expect(await phase(page)).toBe("ready");
    await expect(page.getByTestId("demo-persona")).toHaveValue("ravi");
    await expect(page.locator("html")).toHaveAttribute("lang", "en"); // mb.lang (en) drives the workspace, as before
    expect(await workers(page)).toMatchObject({ created: 2, terminated: 1 });
    expect(await storage(page)).toBe(before);
    expect(await v1Dump(page)).toBe(v1Before);
    expect(v1Before).toContain("Watchdog Keepsake");
  });

  test("the message starts in the language this device chose (Telugu), and Start again opens that workspace in Telugu", async ({ page, context }) => {
    await watch(page);
    await seedPrefs(page, "te", "IN");
    const bundles = await openHeld(page, context);
    await page.clock.fastForward(BOOT_STALL_MS);
    await expectStallText(page, "te");
    const before = await storage(page);
    await page.getByTestId("demo-boot-start-again").click();
    await bundles.release();
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("ws-patient")).toHaveAttribute("lang", "te");
    expect(await storage(page)).toBe(before);
    expect(await workers(page)).toMatchObject({ created: 2, terminated: 1 });
  });

  test("switching workspace during and after a restart: one worker, one start, each workspace opens", async ({ page, context }) => {
    await watch(page);
    const bundles = await openHeld(page, context, "doctor");
    await page.clock.fastForward(BOOT_STALL_MS);
    await expect(page.getByTestId(STALLED)).toBeVisible();
    // another workspace while stalled: the same message (the stalled start is not restarted by a remount)
    await page.getByTestId("demo-ws-family").click();
    await expect(page.getByTestId(STALLED)).toBeVisible();
    expect(await workers(page)).toMatchObject({ created: 1, terminated: 1 });
    await page.getByTestId("demo-boot-start-again").click();
    await expect.poll(() => bundles.hold.held.length, { timeout: 45_000 }).toBe(4);
    // and during the restart: the new page joins the start that is running
    await page.getByTestId("demo-ws-doctor").click();
    await page.getByTestId("demo-ws-admin").click();
    await page.getByTestId("demo-ws-patient").click();
    expect(await workers(page)).toMatchObject({ created: 2, terminated: 1 });
    await bundles.release();
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    // after the restart, every workspace opens on the same database
    for (const [w, shell] of [["doctor", "ws-doctor"], ["family", "ws-family"], ["admin", "ws-admin"], ["patient", "ws-patient"]] as const) {
      await page.getByTestId(`demo-ws-${w}`).click();
      await expect(page.getByTestId(shell)).toBeVisible();
    }
    expect(await workers(page)).toMatchObject({ created: 2, terminated: 1, stalledSeen: true });
  });

  test("first visit: a normal start shows no message and uses one worker", async ({ page }) => {
    await watch(page);
    await page.goto("./");
    expect(await storage(page)).toBe("{}");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/w/patient");
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    expect(await phase(page)).toBe("ready");
    expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
  });

  test("slow connection: files that arrive one by one, each just inside the limit, never show the message", async ({ page, context }) => {
    await watch(page);
    const files = await holdRequests(context, FILES);
    await page.clock.install();
    await page.goto("./");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/w/patient");
    await expect.poll(() => files.hold.held.length, { timeout: 45_000 }).toBe(3);
    await expect.poll(() => phase(page)).toBe("started");
    files.hold.on = false;
    // three times (limit - 10 s) of the page's time in all, well over the limit, but never a silence that long
    for (let i = 1; i <= 3; i++) {
      await page.clock.fastForward(BOOT_STALL_MS - MARGIN);
      await expect(page.getByTestId(STALLED)).toHaveCount(0);
      await files.hold.held.shift()!.continue();
      // the next file is still held, so the page has seen this one finish (after the last one the start runs on)
      if (i < 3) await expect.poll(() => phase(page)).toBe(`files:${i}/3`);
    }
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
  });

  test("slow connection, real time: every database file delayed by 3 s, no message", async ({ page, context }) => {
    await watch(page);
    await context.route(/\/assets\/[^/]*\.gz$/, async (r) => {
      await new Promise((ok) => setTimeout(ok, 3000));
      await r.continue();
    });
    await page.goto("./");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/w/patient");
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
  });

  test("slow connection: the two extension bundles PGlite downloads arrive one by one, each just inside the limit, never show the message", async ({ page, context }) => {
    // CI #166 a2 follow-up: PGlite fetches these two bundles itself, inside PGlite.create; before, their
    // bytes were no progress, so a slow download there showed the message on a start that was working.
    await bundlesOneByOne(page, context, 0);
  });

  test("a bundle that arrives while the worker is inside one long synchronous step is counted when the step ends, never the message", async ({ page, context }) => {
    // CI #171 a2 (run 49832634548, desktop WebKit): the first bundle was fully received 1.27 s after it was
    // released, but the worker was still inside PGlite's synchronous start (module start and initdb, one
    // block of WebAssembly that runs before PGlite reads the bundles), so its bytes were counted only when
    // that block ended, after the 5 s the test waited. Here the worker is held busy for 8 s right as the
    // first bundle is released, so this case runs on every machine, not only on a slow one.
    await bundlesOneByOne(page, context, 8_000);
  });

  test("refresh while starting and after: each page load starts once, no message", async ({ page }) => {
    await watch(page);
    await page.goto("./");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/w/patient");
    // any start step before ready (BootStep in src/demo-env/db.ts, including "bundles", added in 70baf3b)
    await expect.poll(() => phase(page)).toMatch(/^(started|files|compiled|extensions|bundles|created|migrations|seed)/);
    await page.reload();
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
    await page.reload();
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    expect(await workers(page)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
  });

  test("returning visit: a second page in the same browser keeps the chosen language and starts normally", async ({ page, context }) => {
    await seedPrefs(page, "hi", "IN");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/w/patient");
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    const before = await storage(page);
    await page.close();
    const again = await context.newPage();
    await watch(again);
    await again.goto("./#/w/patient");
    await expect(again.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
    await expect(again.getByTestId("ws-patient")).toHaveAttribute("lang", "hi");
    expect(await storage(again)).toBe(before);
    expect(await workers(again)).toEqual({ created: 1, terminated: 0, stalledSeen: false });
  });
});
