// Pilot UAT (owner, production b7e06a5, 2026-12-28 00:15 to 00:19 CST): a brand new patient on the first-profile
// screen. UAT-11: the menu buttons did nothing while the first profile was not saved (the form is the only screen
// until then); a press now says why, in English, Telugu and Hindi, and Sign out stays usable. UAT-12: the Age box
// grew taller when a date of birth was picked (the two boxes share a grid row and the Age label stretched to the
// height of the date label with its "age from date of birth" line); both boxes now keep the same size and line up,
// empty and filled, on every project (desktop Chromium, Firefox, WebKit, Pixel 7, iPhone 13, iPad). UAT-14: the pilot
// notice screen (shown before any workspace) had no way out but agreeing; Sign out is now offered there too.
// UAT-15: the same for the page without a workspace header (an applicant's application page, or no access).
// Production build (dist-demo) against a mocked /api/v2: one synthetic @example.test patient with no profile yet.
import { expect, type Page, type Route, test } from "@playwright/test";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const NEW_ID = "20000000-0000-0000-0000-0000000000a1";

async function newPatient(page: Page, lang?: "te" | "hi", opt: { notice?: boolean } = {}) {
  const S = { notice: opt.notice ?? false, profiles: [] as { id: string; name: string; dob: string | null; age: number | null; kind: string; relationship: string }[], loggedOut: false, missing: [] as string[] };
  if (lang) await page.addInitScript((l) => localStorage.setItem("mb.lang", l), lang);
  const me = { user_id: "u-new", display_name: "Kiran Synthetic", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false } });
    if (path === "/auth/resume") return S.loggedOut ? json(401, { error: "no_session", message: "Please sign in." }) : json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me });
    if (path === "/auth/session") return S.loggedOut ? json(401, { error: "no_session", message: "x" }) : json(200, { csrf_token: "c0" });
    if (path === "/auth/refresh") return S.loggedOut ? json(401, { error: "invalid_refresh", message: "x" }) : json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" });
    if (path === "/auth/logout") return (S.loggedOut = true), json(200, { ok: true });
    if (path === "/me") return json(200, me);
    if (path === "/emergency/detect") return json(200, { country: null });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112"] });
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: S.notice, version: "pilot-2026-12-27" });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: S.profiles.map((p) => ({ id: p.id, name: p.name, dob: p.dob })), active_consents: 0 });
    if (path === "/patient/profiles" && req.method() === "GET") return json(200, { items: S.profiles });
    if (path === "/patient/profiles" && req.method() === "POST") {
      const b = req.postDataJSON() as { name: string; dob: string | null; age: number | null };
      S.profiles.push({ id: NEW_ID, name: b.name, dob: b.dob || null, age: b.age ?? null, kind: "self", relationship: "self" });
      return json(201, { id: NEW_ID });
    }
    if (/^\/patient\/[^/]+\/(consents|access-history|appointments|grants|family)$/.test(path)) return json(200, { items: [] });
    S.missing.push(path);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  if (!S.notice) await expect(page.getByTestId("prof-first")).toBeVisible({ timeout: 30_000 });
  return S;
}

/** The menu buttons a person can press on this screen size (the phone bar, else the side menu). */
async function menuButtons(page: Page) {
  const nav = page.getByTestId("ws-nav");
  const ids = await nav.locator("[data-nav-item]").evaluateAll((bs) => bs.filter((b) => (b as HTMLElement).offsetParent !== null).map((b) => b.getAttribute("data-nav-item")!));
  return [...new Set(ids)];
}

test.describe("UAT-11: the first-profile screen explains why the menu waits", () => {
  test("every menu press shows the reason, the form stays, nothing else opens; Sign out works", async ({ page }) => {
    const S = await newPatient(page);
    await expect(page.getByTestId("prof-first-gate")).toHaveCount(0);
    const ids = await menuButtons(page);
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) {
      await page.getByTestId("ws-nav").locator(`[data-nav-item="${id}"]`).first().click();
      const note = page.getByTestId("prof-first-gate");
      await expect(note, id).toBeVisible();
      await expect(note).toHaveAttribute("role", "alert");
      await expect(note).toHaveText("Please save your profile first. Then you can open the other parts of MedBridge.");
      await expect(note).toBeInViewport();
      await expect(page.getByTestId("prof-first")).toBeVisible();
      await expect(page.getByTestId("pa-home")).toHaveCount(0);
    }
    expect(await page.locator("body").innerText()).not.toMatch(/[\u2013\u2014]/);
    expect(S.missing).toEqual([]);
    await page.getByTestId("ws-signout").click();
    await expect.poll(() => S.loggedOut).toBe(true);
  });

  for (const [lang, words] of [
    ["te", "ముందుగా మీ ప్రొఫైల్ సేవ్ చేయండి. తర్వాత MedBridge లోని ఇతర భాగాలు తెరవగలరు."],
    ["hi", "पहले अपनी प्रोफ़ाइल सेव करें। उसके बाद आप MedBridge के दूसरे हिस्से खोल सकते हैं।"],
  ] as const) {
    test(`the reason in ${lang === "te" ? "Telugu" : "Hindi"}`, async ({ page }) => {
      await newPatient(page, lang);
      const [first] = await menuButtons(page);
      await page.getByTestId("ws-nav").locator(`[data-nav-item="${first}"]`).first().click();
      await expect(page.getByTestId("prof-first-gate")).toHaveText(words);
    });
  }

  test("after the profile is saved the menu opens its screens and the reason is gone", async ({ page }) => {
    await newPatient(page);
    const [first] = await menuButtons(page);
    await page.getByTestId("ws-nav").locator(`[data-nav-item="${first}"]`).first().click();
    await expect(page.getByTestId("prof-first-gate")).toBeVisible();
    await page.getByTestId("prof-name").fill("Kiran Synthetic");
    await page.getByTestId("prof-dob").fill("1990-05-17");
    await page.getByTestId("prof-save").click();
    await expect(page.getByTestId("prof-first")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("prof-first-gate")).toHaveCount(0);
  });
});

test.describe("UAT-12: Date of birth and Age boxes keep one size, empty and filled", () => {
  test("same height and width, tops lined up on wide screens, and nothing moves when a date is picked", async ({ page }) => {
    await newPatient(page);
    const dob = page.getByTestId("prof-dob");
    const age = page.getByTestId("prof-age");
    const box = async () => ({ dob: (await dob.boundingBox())!, age: (await age.boundingBox())! });
    const before = await box();
    await dob.fill("1990-05-17");
    await expect(age).toHaveAttribute("data-from-dob", "true");
    await expect(page.getByTestId("prof-age-from-dob")).toBeVisible();
    const after = await box();
    const r = (n: number) => Math.round(n * 2) / 2; // half-pixel rounding (sub-pixel layout)
    for (const [name, b] of [["empty", before], ["filled", after]] as const) {
      expect(r(b.dob.height), `${name}: DOB and Age heights`).toBe(r(b.age.height));
      expect(r(b.dob.width), `${name}: DOB and Age widths`).toBe(r(b.age.width));
      if (Math.abs(b.dob.y - b.age.y) > 1) expect(b.age.y, `${name}: Age below DOB on a narrow screen`).toBeGreaterThan(b.dob.y + b.dob.height);
      else expect(r(b.dob.y), `${name}: tops lined up`).toBe(r(b.age.y));
    }
    expect(r(after.age.height), "Age height unchanged by a date of birth").toBe(r(before.age.height));
    expect(r(after.age.width), "Age width unchanged").toBe(r(before.age.width));
    expect(r(after.dob.height), "DOB height unchanged").toBe(r(before.dob.height));
    expect(r(after.dob.width), "DOB width unchanged").toBe(r(before.dob.width));
    // a wide screen keeps the two boxes side by side and their tops lined up, before and after
    if (Math.abs(before.dob.y - before.age.y) <= 1) expect(r(after.dob.y)).toBe(r(after.age.y));
    // no sideways scrolling on any screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath("dob-age-filled.png"), fullPage: false });
  });
});

test.describe("UAT-14: the pilot notice offers Sign out", () => {
  test("someone who does not agree signs out from the notice; nothing of the workspace opens", async ({ page }) => {
    const S = await newPatient(page, undefined, { notice: true });
    await expect(page.getByTestId("pilot-notice")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pilot-signout")).toHaveText("Sign out");
    await page.getByTestId("pilot-signout").click();
    await expect.poll(() => S.loggedOut).toBe(true);
    await expect(page.getByTestId("pilot-notice")).toHaveCount(0);
    await expect(page.getByTestId("prof-first")).toHaveCount(0);
    await expect(page.getByTestId("ws-header")).toHaveCount(0);
  });
});

test.describe("UAT-15: a page with no workspace (application page, no access) offers Sign out", () => {
  test("a patient account on the doctor page sees no access and can sign out there", async ({ page }) => {
    const S = await newPatient(page);
    await page.goto("./doctor.html");
    await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
    await expect(page.getByTestId("ws-no-access-signout")).toHaveText("Sign out");
    await page.getByTestId("ws-no-access-signout").click();
    await expect.poll(() => S.loggedOut).toBe(true);
    await expect(page.getByTestId("ws-no-access")).toHaveCount(0);
  });
});

test.describe("UAT-16: clinic admin Add hours keeps readable times and one box height per row", () => {
  test("From and To show the whole time and boxes of one row line up (demo environment)", async ({ page }) => {
    const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
    await page.goto(DEMO);
    await page.getByTestId("start-demo").click();
    await page.goto(`${DEMO}#/w/admin`);
    await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
    const nav = page.getByTestId("ws-nav-schedules");
    if (!(await nav.isVisible())) await page.getByTestId("ws-nav-more").click();
    await nav.click();
    const form = page.getByTestId("sched-form");
    await expect(form).toBeVisible({ timeout: 30_000 });
    for (const id of ["sched-start", "sched-end"]) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.width, `${id} wide enough for 12:00 PM`).toBeGreaterThanOrEqual(120);
    }
    const boxes = await form.locator("input, select").evaluateAll((es) => es.map((e) => e.getBoundingClientRect()).map((r) => ({ top: r.top, h: r.height })));
    for (const a of boxes)
      for (const b of boxes)
        if (Math.abs(a.top - b.top) < a.h / 2) {
          expect(Math.round(a.h), "same height in one row").toBe(Math.round(b.h));
          expect(Math.round(a.top), "same top in one row").toBe(Math.round(b.top));
        }
  });
});
