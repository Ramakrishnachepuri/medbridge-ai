// Owner decision D1, replaced 2026-12-20: https://medbridge.rsprsai.com/ shows the MedBridge landing page (the
// redesigned welcome page, burgundy and white, "MedBridge" alone), never the v1.1.1 data-entry app, and has no
// link to it. The v1.1.1 app stays on the same origin at the unlisted page /records/ (noindex), where the device
// records (IndexedDB medbridge-personal) still open with its own backup and "Delete all my data". Sign in only:
// one common sign-in page (M12, owner 2026-12-22), no sign-up on the landing page. The prescription check (/#v=<code>) still opens at the
// root. Production build (dist-demo, npm run build:demo), synthetic data only.
import { expect, type Page, test } from "@playwright/test";
import { pageOverflow } from "./inView";
import { mockApi } from "./mockApi";

const P1 = "Rootina Devicekeep (synthetic)";
const P2 = "Rooto Oldappson (synthetic)";
const CODE = "AbCdEfGhIjKlMnOpQrStUv.0123456789abcdef";
const WORKSPACES: [string, string, RegExp][] = [
  ["patient", "/patient.html", /\/patient\.html$/],
  ["family", "/family.html", /\/family\.html$/],
  ["doctor", "/doctor.html", /\/doctor\.html$/],
  ["clinic-admin", "/admin.html#clinic", /\/admin\.html#clinic$/],
  ["platform-admin", "/admin.html#platform", /\/admin\.html#platform$/],
];

/** A device as the v1.1.1 app leaves it (database version 2, its five stores), plus its two settings. */
async function seedV1(page: Page) {
  await page.evaluate(
    async ([p1, p2]) => {
      const at = "Thu 2026-10-01 5:00 AM CDT (UTC-05:00)";
      const prof = (id: string, name: string) => ({ id, name, age: null, dob: "1950-03-04", relationship: "self", language: "en", sex: "female", conditions: "", notes: "", createdAt: at, updatedAt: at });
      const rep = (i: number, pid: string) => ({ id: `r-rl-${i}`, profileId: pid, date: `2026-0${i}-02`, lab: "Synthetic Root Lab", patientName: "", source: "manual", fileName: "", createdAt: at, results: [{ id: `v-rl-${i}`, profileId: pid, reportId: `r-rl-${i}`, testId: null, name: "Rootoglobin", value: 6 + i / 10, valueText: String(6 + i / 10), comparator: null, unit: "%", refLow: 4, refHigh: 5.6, refText: null, unreadable: false, flag: "high" }] });
      const med = { id: "m-rl-1", profileId: "p-rl-1", name: "Rootomycin (synthetic)", strength: "100 mg", schedule: { times: ["09:00"], instructions: "after food", startDate: "2026-10-01", endDate: "" }, notes: "", source: "manual", createdAt: at };
      const rows: Record<string, unknown[]> = { profiles: [prof("p-rl-1", p1), prof("p-rl-2", p2)], reports: [rep(1, "p-rl-1"), rep(2, "p-rl-1"), rep(3, "p-rl-2")], medicines: [med], meta: [{ key: "seenWelcome", value: true }], threads: [] };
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
      const tx = d.transaction(Object.keys(rows), "readwrite");
      for (const [s, list] of Object.entries(rows)) for (const r of list) tx.objectStore(s).put(r);
      await new Promise((ok) => (tx.oncomplete = ok));
      d.close();
      localStorage.setItem("mb.mode", "personal");
      localStorage.setItem("mb.active.personal", "p-rl-1");
    },
    [P1, P2] as const,
  );
}

/** The landing page and nothing of the v1.1.1 app: no data-entry form, no v1.1.1 screen, no link to /records/. */
async function expectLandingOnly(page: Page) {
  await expect(page.getByTestId("landing")).toBeVisible();
  await expect(page.getByTestId("landing-title")).toHaveText("Your health, connected for life");
  await expect(page.getByTestId("landing-brand").first()).toHaveText(/^\s*MedBridge\s*$/);
  for (const id of ["start-personal", "start-demo", "service-grid", "nav-home", "logo", "hero", "prof-first", "data-page"]) await expect(page.getByTestId(id), id).toHaveCount(0);
  await expect(page.locator("form")).toHaveCount(0);
  await expect(page.locator("input, textarea")).toHaveCount(0);
  await expect(page.locator("select")).toHaveCount(0); // WS2 17:33 CST: the language choice is a listbox button now
  await expect(page.locator('[aria-haspopup="listbox"]')).toHaveCount(1); // the language choice only
  const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(hrefs.filter((h) => /records/i.test(h)), "no link to the v1.1.1 page").toEqual([]);
  expect(await page.content()).not.toMatch(/records\//i);
  await expect(page.locator("body")).not.toContainText(/MedBridge AI|RSPRS|Powered by|earlier MedBridge app|device records/);
}

test.describe("D1 (2026-12-20): the site root is the MedBridge landing page; v1.1.1 at /records/", () => {
  test("/ shows the landing page: white bar with the burgundy Get started, MedBridge alone, noindex, no v1.1.1 form and no link to it", async ({ page }) => {
    await page.goto("./");
    await expectLandingOnly(page);
    await expect(page).toHaveTitle("MedBridge: Your health, connected for life");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    // WS2 (owner D2 2026-12-31, premium redesign): a white header bar; burgundy #800020 is the main button (Get started)
    const bar = await page.locator("header").first().evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(bar).toMatch(/^(rgba?\(255, 255, 255|oklab\(0\.99\d* 0\.0000\d+ 0\.0000\d+)/); // white (Tailwind 4 writes white/95 in oklab)
    expect(await page.getByTestId("landing-hero-start").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(128, 0, 32)");
    // an old v1.1.1 bookmark (/#/reports, /#/data) also opens the landing page, never the app
    for (const h of ["#/reports", "#/data", "#/welcome"]) {
      await page.goto(`./${h}`);
      await page.reload();
      await expectLandingOnly(page);
    }
  });

  // P2 (owner 2026-12-28 section 2, decision 6, mockup 01): one Sign in (header), one Get started (the role chooser),
  // three journeys, and a status line read from the server instead of the fixed "invitation only" line. This mock API
  // has no options (404), so the line says new accounts are closed. Stricter than M12: exactly one Sign in link.
  test("one Sign in (header), Get started and three journeys, the status line from the server, no fixed 'invitation only'", async ({ page }) => {
    await mockApi(page);
    await page.goto("./");
    await expect(page.getByTestId("landing-get-started")).toHaveCount(0);
    await expect(page.getByTestId("landing-hero-start")).toHaveAttribute("href", "/signin.html?start");
    await expect(page.getByTestId("landing-status")).toHaveAttribute("data-state", "closed");
    await expect(page.getByTestId("landing-status")).toHaveText("New accounts are closed right now. If you already have an account, please sign in.");
    await expect(page.getByTestId("landing-invite-only")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/by invitation only/i);
    await expect(page.locator("a, button").filter({ hasText: /^Sign in$/ })).toHaveCount(1);
    await expect(page.getByTestId("landing-hero-signin")).toHaveCount(0);
    await expect(page.getByTestId("landing-journey-patient-cta")).toHaveAttribute("href", "/signin.html?start=patient");
    await expect(page.getByTestId("landing-journey-doctor-cta")).toHaveAttribute("href", "#work-with-us"); // no onboarding offered by this API
    await expect(page.getByTestId("landing-journey-clinic-cta")).toHaveAttribute("href", "#partner-with-us");
    await expect(page.getByTestId("landing-signin")).toHaveAttribute("href", "/signin.html");
    await expect(page.getByTestId("landing-signin-list")).toHaveCount(0);
    await page.getByTestId("landing-signin").click();
    await expect(page).toHaveURL(/\/signin\.html$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // the five workspace pages still open their own sign-in directly (bookmarks keep working)
    for (const [, href, url] of WORKSPACES) {
      await page.goto(`.${href}`);
      await expect(page).toHaveURL(url);
      await expect(page.getByTestId("signin-email")).toBeVisible();
    }
    await page.goto("./");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-te").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-hero-start")).toHaveText("ప్రారంభించండి");
    await expect(page.getByTestId("landing-journey-doctor-cta")).toHaveText("డాక్టర్‌గా దరఖాస్తు చేయండి");
    await page.getByTestId("landing-lang").click(); await page.getByTestId("landing-lang-option-hi").click(); // WS2 17:33 CST: language listbox
    await expect(page.getByTestId("landing-journey-clinic-cta")).toHaveText("अपना क्लिनिक पंजीकृत करें");
    await expect(page.getByTestId("landing-status")).toHaveText("अभी नए खाते बंद हैं। अगर आपका खाता पहले से है, तो कृपया साइन इन करें।");
  });

  test("/records/ is the v1.1.1 app, noindex, and opens the device records with its own backup and Delete all my data", async ({ page }) => {
    await page.goto("./welcome.html"); // a page of the same origin that never opens the device database
    await seedV1(page);
    await page.goto("./records/");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow, noarchive");
    await expect(page).toHaveTitle("MedBridge");
    await page.goto("./records/#/data");
    await page.reload();
    await expect(page.getByTestId("data-summary")).toContainText("people 2, reports 3, medicines 1");
    await expect(page.getByTestId("export")).toBeVisible();
    await expect(page.getByTestId("import")).toBeVisible();
    await expect(page.getByTestId("clear-all")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Powered by|RSPRS/); // M12 (owner 2026-12-22)
    await page.goto("./records/#/family");
    const names = await page.getByTestId("profile-card").allInnerTexts();
    expect(names.some((t) => t.includes(P1)) && names.some((t) => t.includes(P2)), names.join(" | ")).toBe(true);
    // the same origin as the root: the landing page sees the same database (it never opens it)
    await page.goto("./");
    await expectLandingOnly(page);
    expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => `${d.name}:${d.version}`))).toContain("medbridge-personal:2");
    const [backup] = await Promise.all([page.waitForEvent("download"), (async () => {
      await page.goto("./records/#/data");
      await page.getByTestId("export").click();
    })()]);
    expect(backup.suggestedFilename()).toMatch(/^medbridge-backup-\d{4}-\d{2}-\d{2}\.json$/);
  });

  test("the prescription check address (/#v=<code>) still opens the public check at the root", async ({ page }) => {
    const asked: string[] = [];
    await page.route("**/api/v2/verify/rx/**", (r) => {
      asked.push(r.request().url());
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: "valid", signed_on: "2026-12-18", doctor: { name: "Dr Kiran (synthetic)", council: "SYNTH", registration: "SYN-D1" }, clinic: "Demo Clinic (synthetic)" }) });
    });
    await page.goto(`./#v=${CODE}`);
    await expect(page.getByTestId("rx-verify-page")).toBeVisible();
    await expect(page.getByTestId("rx-verify-result")).toHaveAttribute("data-result", "valid");
    await expect(page.getByTestId("landing")).toHaveCount(0);
    await expect(page).toHaveTitle("MedBridge: Check a prescription");
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain(`/api/v2/verify/rx/${encodeURIComponent(CODE)}`);
  });

  for (const size of [{ name: "desktop", width: 1440, height: 900 }, { name: "tablet", width: 820, height: 1180 }, { name: "phone", width: 390, height: 844 }]) {
    test(`layout at ${size.name} ${size.width}x${size.height}: no sideways scroll, Sign in, Get started and the three journeys reachable`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("./");
      await expect(page.getByTestId("landing-title")).toBeInViewport();
      await expect(page.getByTestId("landing-signin")).toBeInViewport();
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await expect(page.getByTestId("landing-hero-start")).toBeInViewport(); // P2: Get started above the fold
      for (const id of ["landing-hero-start", "landing-journey-patient-cta", "landing-journey-doctor-cta", "landing-journey-clinic-cta", "landing-signin"]) {
        await page.getByTestId(id).scrollIntoViewIfNeeded();
        const b = (await page.getByTestId(id).boundingBox())!;
        expect(b.x, id).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, id).toBeLessThanOrEqual(size.width);
        expect(b.height, id).toBeGreaterThanOrEqual(44);
      }
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    });
  }
});
