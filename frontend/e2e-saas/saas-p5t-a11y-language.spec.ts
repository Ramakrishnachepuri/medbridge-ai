// P5.T accessibility and multilingual pack (11.14, owner approval section 15) for the P5 screens on this branch: Which
// Doctor (P5.2) and the Voice Health Assistant (P5.V), in English, Telugu and Hindi, on every browser project of the
// SaaS suite (desktop Chromium, Firefox, WebKit, iPhone 13, Pixel 7, iPad). Production build (dist-demo) against a
// mocked /api/v2 with synthetic data; the answers are REAL rules engine output (fixtures/p52-which-doctor.json).
// Proves: axe (WCAG 2.0 and 2.1 A and AA rules) finds nothing serious or critical on the Which Doctor question screen,
// its recommendation and its emergency answer, and on the voice screen; the page language (html lang) follows the
// chosen language, so screen readers speak Telugu and Hindi with the right voice; the title and the main buttons are in
// the chosen script; the main actions are at least 44 px; and the whole Which Doctor question can be answered with the
// keyboard alone (the platform's next-control key to the text box, type, to "None of these", Space, to the button, Enter).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, type Route, test } from "@playwright/test";
import { fakeSpeaker } from "./fakes";

const WD = JSON.parse(readFileSync(new URL("./fixtures/p52-which-doctor.json", import.meta.url), "utf8"));
const VA = JSON.parse(readFileSync(new URL("./fixtures/p5v-voice.json", import.meta.url), "utf8"));
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC = WD.rash_en.doctors[0];
type Lang = "en" | "te" | "hi";
const SCRIPT: Record<Lang, RegExp> = { en: /[A-Za-z]/, te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/ };
// the answer each language gets: a recommendation where the fixture has one, the emergency answer for Hindi
const CARD: Record<Lang, string> = { en: "rash_en", te: "rash_te", hi: "chest_tick_hi" };

// the CSP meta tag of the build would refuse the injected axe script; the page's own behaviour is unchanged
test.use({ bypassCSP: true });

async function patient(page: Page, lang: Lang) {
  const S = { missing: [] as string[], card: CARD[lang] };
  await fakeSpeaker(page);
  if (lang !== "en") await page.addInitScript((l) => localStorage.setItem("mb.lang", l), lang);
  const me = { user_id: "u-asha", display_name: "Asha Synthetic", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
  const profile = { id: PID, name: "Asha (synthetic)", dob: "1986-03-14", age: 40, kind: "self", relationship: "self" };
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v2/, "");
    const m = req.method();
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false }, voice_assistant: true, which_doctor: true });
    if (path === "/auth/resume") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me });
    if (path === "/auth/session") return json(200, { csrf_token: "c0" });
    if (path === "/auth/refresh") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" });
    if (path === "/me") return json(200, me);
    if (path === "/emergency/detect") return json(200, { country: "IN" });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112"] });
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: false, version: "pilot-2026-12-27" });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/consents" || path === `/patients/${PID}/access-history`) return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: profile.name, dob: profile.dob }], active_consents: 1 });
    if (path === "/patient/profiles") return json(200, { items: [profile] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: profile.name, in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path.startsWith("/directory/doctors") && !path.includes("/slots")) return json(200, { items: [{ ...DOC, council: "Synthetic Council", registration_number: "SYN-1", label: "synthetic_verified" }], drafts: [], environment: "test", synthetic_only: true });
    if (path === `/patient/${PID}/appointments` && m === "GET") return json(200, { items: [] });
    if (/^\/patient\/[^/]+\/(consents|access-history|grants|family|medicines)$/.test(path)) return json(200, { items: [] });
    if (path === "/patient/which-doctor/options") return json(200, WD.options[url.searchParams.get("language") ?? "en"]);
    if (path === `/patient/${PID}/which-doctor` && m === "POST") return json(200, WD[S.card]);
    const out = path.match(/^\/patient\/[^/]+\/which-doctor\/([^/]+)\/outcome$/);
    if (out) return json(200, { id: out[1], outcome: (req.postDataJSON() as { outcome: string }).outcome });
    if (path === "/patient/voice/options") return json(200, VA.options[url.searchParams.get("language") ?? "en"]);
    S.missing.push(`${m} ${path}`);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return S;
}

async function axeSerious(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(" ")}`);
  });
}

async function atLeast44(page: Page, ids: string[]) {
  for (const id of ids) {
    const box = (await page.getByTestId(id).first().boundingBox())!;
    expect(box.height, id).toBeGreaterThanOrEqual(44);
    expect(box.width, id).toBeGreaterThanOrEqual(44);
  }
}

const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang);
const activeId = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName ?? "");

// The platform's own key for "next control": WebKit (desktop Safari, iPhone and iPad with a hardware keyboard) follows the
// Apple convention where Tab moves between text fields only and Option (Alt) + Tab moves through every control, links and
// buttons included; Chromium (desktop and Pixel 7) and Firefox move through every control with Tab.
async function tabTo(page: Page, id: string, nextKey: string, max = 80): Promise<boolean> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(nextKey);
    if ((await activeId(page)) === id) return true;
  }
  return false;
}

test.describe("P5.T accessibility and languages: Which Doctor and Voice", () => {
  for (const lang of ["en", "te", "hi"] as const) {
    test(`${lang}: Which Doctor question, answer and voice screen: axe clean, page language, script, 44 px`, async ({ page }) => {
      const S = await patient(page, lang);
      await page.getByTestId("pa-tile-which-doctor").click();
      await expect(page.getByTestId("wd-screen")).toBeVisible();
      await expect(page.getByTestId("wd-checklist")).toBeVisible();
      expect(await htmlLang(page)).toBe(lang);
      await expect(page.getByTestId("page-title")).toHaveText(SCRIPT[lang]);
      await expect(page.getByTestId("wd-submit")).toHaveText(SCRIPT[lang]);
      await atLeast44(page, ["wd-submit"]);
      expect(await axeSerious(page)).toEqual([]);

      if (lang === "hi") await page.getByTestId("wd-sign-chest").check();
      else {
        await page.getByTestId("wd-text").fill(lang === "te" ? "చర్మం మీద దురద దద్దుర్లు" : "Itchy red rash on my arms for two weeks");
        await page.getByTestId("wd-none").check();
      }
      await page.getByTestId("wd-submit").click();
      await expect(page.getByTestId(lang === "hi" ? "wd-emergency" : "wd-answer")).toBeVisible();
      expect(await axeSerious(page)).toEqual([]);
      await page.getByTestId("wd-close").click();
      await expect(page.getByTestId("pa-home")).toBeVisible();

      await page.getByTestId("pa-tile-voice").click();
      await expect(page.getByTestId("va-input")).toBeVisible();
      expect(await htmlLang(page)).toBe(lang);
      await expect(page.getByTestId("page-title")).toHaveText(SCRIPT[lang]);
      await atLeast44(page, ["va-send"]);
      expect(await axeSerious(page)).toEqual([]);
      expect(S.missing).toEqual([]);
    });
  }

  // Runs on every project, phones and tablets included (a hardware keyboard on an iPad, iPhone or Android phone drives the
  // same focus order), with the platform's next-control key.
  test("the Which Doctor question can be answered with the keyboard alone", async ({ page, browserName }) => {
    const next = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await patient(page, "en");
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("wd-screen")).toBeVisible();
    expect(await tabTo(page, "wd-text", next)).toBe(true);
    await page.keyboard.type("Itchy red rash on my arms for two weeks");
    expect(await tabTo(page, "wd-none", next)).toBe(true);
    await page.keyboard.press("Space");
    await expect(page.getByTestId("wd-none")).toBeChecked();
    expect(await tabTo(page, "wd-submit", next)).toBe(true);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("wd-answer")).toBeVisible();
    await expect(page.getByTestId("wd-specialty")).toHaveText(WD.rash_en.specialty.label);
  });
});
