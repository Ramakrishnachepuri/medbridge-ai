// P5.3 patient dashboard (requirements 8.1, 8.2, 8.4, 8.5, 8.6, 4.5, 11.14). Production build (dist-demo) against a
// mocked /api/v2 with synthetic data; Which Doctor answers are REAL rules engine output (fixtures/p52-which-doctor.json).
// Proves: with Which Doctor and Voice off the Home shows exactly the four always modules in the owner's order and no
// Ask or My family tile, with no 404 and no request for a module that is not built; with both on they take their
// places 3 and 4 among the shown modules (owner order 5 and 6); with every switch on (which_doctor, voice_assistant,
// medicine_reads with records_library, messaging in the workspace features, credits) all ten modules show in the
// owner's order, in English, Telugu and Hindi, with no What It Means module (wire-ux 8.1); every tile and the text size
// steps (WS3: A-, A, A+ replace the Larger text switch) are at least 44 px; the text size is kept on this device,
// survives a reload, applies on other screens and goes back to Default; nothing overflows at 320 px wide at Large; Telugu and Hindi module labels carry no English;
// axe finds nothing serious or critical on Home (normal and large text); the booking confirmation, a saved report and the Which
// Doctor answer end with next steps and are read aloud with a device voice, the emergency guidance first.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, type Route, test } from "@playwright/test";
import { fakeSpeaker, type Spoken } from "./fakes";
import { pageOverflow } from "./inView";
import { sharedPatientRoute } from "./mockApi";

const WD = JSON.parse(readFileSync(new URL("./fixtures/p52-which-doctor.json", import.meta.url), "utf8"));
const VA = JSON.parse(readFileSync(new URL("./fixtures/p5v-voice.json", import.meta.url), "utf8"));
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC = WD.rash_en.doctors[0];
const SLOT = { id: "60000000-0000-0000-0000-000000000001", starts_at: "2027-01-04T04:30:00Z", ends_at: "2027-01-04T04:50:00Z", mode: "video", clinic: "Synthetic Skin Clinic", city: "Hyderabad", fee_paise: 50000 };
// a synthetic saved report (one value above its printed range, one in range) for the report result screen
const REPORT = { id: "80000000-0000-0000-0000-000000000001", report_date: "2026-11-22", lab_name: "Synthetic Lab", source: "patient", label: "patient_entered", values: [
  { id: "81000000-0000-0000-0000-000000000001", name: "HbA1c", value: 7.1, value_text: "7.1", unit: "%", ref_low: 4, ref_high: 5.6, ref_text: null, unreadable: false, flag: "high", provenance: "typed" },
  { id: "81000000-0000-0000-0000-000000000002", name: "Haemoglobin", value: 13.2, value_text: "13.2", unit: "g/dL", ref_low: 12, ref_high: 15.5, ref_text: null, unreadable: false, flag: "normal", provenance: "typed" },
] };
const FOUR = ["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"];
const SIX = ["pa-quick-report", "pa-tile-records", "pa-tile-which-doctor", "pa-tile-voice", "pa-quick-medicines", "pa-quick-book"];
// P5.4 Home hooks (saas-int): with medicine reads served, Upload Prescription and Scan Medicine are owner places 2 and 3
const READS = ["pa-quick-report", "pa-tile-prescription", "pa-tile-scan", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"];
const FOLDERS = ["medical_reports", "handwritten_prescriptions", "printed_prescriptions", "medicine_photos", "discharge_summaries", "consultation_notes", "referral_letters", "other"];
// modules whose switch is off in a test (all of them are built on saas-int now), and tiles that are never on Home
const LATER = ["pa-tile-prescription", "pa-tile-scan", "pa-tile-messages", "pa-tile-credits", "pa-tile-ask", "pa-quick-share"];
// wire-ux 8.1: every switch on, the owner's order (OWNER-F0-P5-APPROVAL s2), labels as modules.ts
const TEN = ["pa-quick-report", "pa-tile-prescription", "pa-tile-scan", "pa-tile-records", "pa-tile-which-doctor", "pa-tile-voice", "pa-tile-messages", "pa-quick-medicines", "pa-quick-book", "pa-tile-credits"];
const TEN_TEXT = {
  en: ["Upload Medical Report", "Upload Prescription", "Scan Medicine", "My Health Records", "Which Doctor to Consult?", "Voice Health Assistant", "Message a Doctor", "My Medicines and Reminders", "Book Appointment", "My Credits and Subscription"],
  te: ["వైద్య రిపోర్ట్ అప్‌లోడ్", "ప్రిస్క్రిప్షన్ అప్‌లోడ్", "మందును స్కాన్ చేయండి", "నా ఆరోగ్య రికార్డులు", "ఏ డాక్టర్‌ను సంప్రదించాలి?", "వాయిస్ హెల్త్ అసిస్టెంట్", "డాక్టర్‌కు సందేశం", "నా మందులు, రిమైండర్లు", "అపాయింట్‌మెంట్ బుక్ చేయండి", "నా క్రెడిట్లు, సబ్‌స్క్రిప్షన్"],
  hi: ["मेडिकल रिपोर्ट अपलोड करें", "पर्चा अपलोड करें", "दवा स्कैन करें", "मेरे स्वास्थ्य रिकॉर्ड", "किस डॉक्टर को दिखाएँ?", "वॉइस हेल्थ असिस्टेंट", "डॉक्टर को संदेश", "मेरी दवाइयाँ और रिमाइंडर", "अपॉइंटमेंट बुक करें", "मेरे क्रेडिट और सदस्यता"],
} as const;

// the CSP meta tag of the build would refuse the injected axe script; the page's own behaviour is unchanged
test.use({ bypassCSP: true });

type S = { calls: string[]; missing: string[]; n404: string[]; card: string; lists: string[] };

async function patient(page: Page, opt: { wd: boolean; voice: boolean; lang?: "te" | "hi"; reports?: unknown[]; reads?: boolean; library?: boolean; messaging?: boolean; credits?: boolean }) {
  const S: S = { calls: [], missing: [], n404: [], card: "rash_en", lists: [] };
  await fakeSpeaker(page);
  if (opt.lang) await page.addInitScript((l) => localStorage.setItem("mb.lang", l), opt.lang);
  const me = { user_id: "u-asha", display_name: "Asha Synthetic", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
  const profile = { id: PID, name: "Asha (synthetic)", dob: "1986-03-14", age: 40, kind: "self", relationship: "self" };
  page.on("response", (r) => {
    if (r.status() === 404 && r.url().includes("/api/")) S.n404.push(new URL(r.url()).pathname);
  });
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v2/, "");
    const m = req.method();
    S.calls.push(`${m} ${path}`);
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false }, ...(opt.voice ? { voice_assistant: true } : {}), ...(opt.wd ? { which_doctor: true } : {}), ...(opt.reads ? { medicine_reads: true } : {}), ...(opt.library ? { records_library: true } : {}), ...(opt.credits ? { credits: true } : {}) });
    if (path === "/auth/resume") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me });
    if (path === "/auth/session") return json(200, { csrf_token: "c0" });
    if (path === "/auth/refresh") return json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" });
    if (path === "/me") return json(200, me);
    if (path === "/emergency/detect") return json(200, { country: "IN" });
    if (path === "/patient/emergency") return json(200, { country: "IN", numbers: ["112"] });
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: false, version: "pilot-2026-12-27" });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/consents" || path === `/patients/${PID}/access-history`) return json(200, { items: [] });
    if (path === "/workspaces/patient") return json(200, { workspace: "patient", tenant_id: PLATFORM, roles: ["patient"], profiles: [{ id: PID, name: profile.name, dob: profile.dob }], active_consents: 1, ...(opt.messaging ? { features: ["messaging"] } : {}) });
    if (path === "/patient/profiles") return json(200, { items: [profile] });
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: profile.name, in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: opt.reports ?? [], medicines: [], prescriptions: [] });
    if (path.startsWith("/directory/doctors") && !path.includes("/slots")) return json(200, { items: [{ ...DOC, council: "Synthetic Council", registration_number: "SYN-1", label: "synthetic_verified" }], drafts: [], environment: "test", synthetic_only: true });
    if (path.startsWith(`/directory/doctors/${DOC.id}/slots`)) return json(200, { items: [SLOT] });
    if (path === `/patient/${PID}/appointments` && m === "GET") return json(200, { items: [] });
    if (path === `/patient/${PID}/appointments` && m === "POST") return json(201, { id: "70000000-0000-0000-0000-000000000001", patient_id: PID, doctor_id: DOC.id, doctor_name: DOC.display_name, organisation: DOC.organisation, mode: "video", status: "confirmed", kind: "first", starts_at: SLOT.starts_at, ends_at: SLOT.ends_at, clinic: SLOT.clinic, city: SLOT.city });
    if (/^\/patient\/[^/]+\/(consents|access-history|grants|family|medicines)$/.test(path)) return json(200, { items: [] });
    if (path === "/patient/which-doctor/options") return json(200, WD.options[url.searchParams.get("language") ?? "en"]);
    if (path === `/patient/${PID}/which-doctor` && m === "POST") return json(200, WD[S.card]);
    const out = path.match(/^\/patient\/[^/]+\/which-doctor\/([^/]+)\/outcome$/);
    if (out) return json(200, { id: out[1], outcome: (req.postDataJSON() as { outcome: string }).outcome });
    if (path === "/patient/voice/options") return json(200, VA.options[url.searchParams.get("language") ?? "en"]);
    // P5.4 Home hooks (saas-int): the records library, empty, only when the test serves it
    if (opt.library && path === `/patient/${PID}/storage`) return json(200, { used: 0, limit: 26214400, file_limit: 5242880, percent: 0, files: 0, in_bin: 0, held: 0 });
    if (opt.library && path === `/patient/${PID}/folders`) return json(200, { items: FOLDERS.map((k, i) => ({ id: `f-${k}`, kind: "system", system_key: k, name: "", sort: (i + 1) * 10, count: 0 })) });
    if (opt.library && path === `/patient/${PID}/documents` && m === "GET") {
      S.lists.push(url.searchParams.get("folder") ?? "");
      return json(200, { items: [], total: 0, offset: 0, limit: 100 });
    }
    const shared = sharedPatientRoute(m, path);
    if (shared) return json(shared.status, shared.data);
    S.missing.push(`${m} ${path}`);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return S;
}

const tileIds = (page: Page) => page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-testid")));
const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __speech: Spoken }).__speech.spoken);

async function axeSerious(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(" ")}`);
  });
}

async function sizesAtLeast44(page: Page) {
  for (const id of [...(await tileIds(page)), "pa-text-size-small", "pa-text-size-default", "pa-text-size-large"]) {
    const box = (await page.getByTestId(id!).boundingBox())!;
    expect(box.height, id!).toBeGreaterThanOrEqual(44);
    expect(box.width, id!).toBeGreaterThanOrEqual(44);
  }
}

test.describe("P5.3 patient dashboard", () => {
  test("flags off: the four always modules in the owner's order, no Ask or My family tile, 44 px, no 404, axe clean", async ({ page }) => {
    const S = await patient(page, { wd: false, voice: false });
    await page.waitForLoadState("networkidle");
    await expect.poll(() => tileIds(page)).toEqual(FOUR);
    await expect(page.getByTestId("pa-tiles").getByRole("button")).toHaveText(["Upload Medical Report", "My Health Records", "My Medicines and Reminders", "Book Appointment"]);
    for (const id of [...LATER, "pa-tile-which-doctor", "pa-tile-voice"]) await expect(page.getByTestId(id)).toHaveCount(0);
    // WS3 (D7): A-, A, A+ as one radio group, Default chosen
    await expect(page.getByTestId("pa-text-size").getByRole("radiogroup")).toHaveCount(1);
    await expect(page.getByTestId("pa-text-size").getByRole("radio")).toHaveText(["A-", "A", "A+"]);
    await expect(page.getByTestId("pa-text-size-default")).toHaveAttribute("aria-checked", "true");
    await sizesAtLeast44(page);
    expect(await axeSerious(page)).toEqual([]);
    expect(S.calls.filter((c) => /which-doctor|voice|prescription|scan|messag|credit/.test(c))).toEqual([]);
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("flags on: Which Doctor and Voice take their places in the owner's order; modules whose switch is off stay hidden; each opens its screen", async ({ page }) => {
    const S = await patient(page, { wd: true, voice: true });
    await expect.poll(() => tileIds(page)).toEqual(SIX);
    await expect(page.getByTestId("pa-tile-which-doctor")).toHaveText("Which Doctor to Consult?");
    await expect(page.getByTestId("pa-tile-voice")).toHaveText("Voice Health Assistant");
    for (const id of LATER) await expect(page.getByTestId(id)).toHaveCount(0);
    await sizesAtLeast44(page);
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("wd-screen")).toBeVisible();
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  for (const lang of ["en", "te", "hi"] as const) {
    test(`8.1 every switch on: all ten modules in the owner's order in ${lang}, no What It Means, 44 px, no 404`, async ({ page }) => {
      const S = await patient(page, { wd: true, voice: true, reads: true, library: true, messaging: true, credits: true, ...(lang === "en" ? {} : { lang }) });
      await expect.poll(() => tileIds(page)).toEqual(TEN);
      await expect(page.getByTestId("pa-tiles").getByRole("button")).toHaveText([...TEN_TEXT[lang]]);
      await expect(page.getByTestId("pa-tiles")).not.toContainText("What It Means");
      for (const id of ["pa-tile-ask", "pa-quick-share"]) await expect(page.getByTestId(id)).toHaveCount(0);
      await sizesAtLeast44(page);
      await page.waitForLoadState("networkidle");
      expect(S.missing).toEqual([]);
      expect(S.n404).toEqual([]);
    });
  }

  test("P5.4 hooks: with medicine reads and the records library served, Upload Prescription and Scan Medicine take places 2 and 3 and open the library on their folder", async ({ page }) => {
    const S = await patient(page, { wd: false, voice: false, reads: true, library: true });
    await expect.poll(() => tileIds(page)).toEqual(READS);
    await expect(page.getByTestId("pa-tile-prescription")).toHaveText("Upload Prescription");
    await expect(page.getByTestId("pa-tile-scan")).toHaveText("Scan Medicine");
    await sizesAtLeast44(page);
    await page.getByTestId("pa-tile-prescription").click();
    await expect(page.getByTestId("pa-rec-library")).toBeVisible();
    await expect(page.getByTestId("rec-folder-printed_prescriptions")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("rec-folder-all")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => S.lists[0]).toBe("printed_prescriptions");
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });
  test("P5.4 hooks: Scan Medicine opens the library on the medicine photos folder; with the library off neither tile shows", async ({ page }) => {
    const S = await patient(page, { wd: false, voice: false, reads: true, library: true });
    await expect.poll(() => tileIds(page)).toEqual(READS);
    await page.getByTestId("pa-tile-scan").click();
    await expect(page.getByTestId("pa-rec-library")).toBeVisible();
    await expect(page.getByTestId("rec-folder-medicine_photos")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("rec-take-photo")).toBeVisible();
    await expect.poll(() => S.lists[0]).toBe("medicine_photos");
    expect(S.missing).toEqual([]);
    const T = await patient(page, { wd: false, voice: false, reads: true, library: false });
    await page.waitForLoadState("networkidle");
    await expect.poll(() => tileIds(page)).toEqual(FOUR);
    for (const id of ["pa-tile-prescription", "pa-tile-scan"]) await expect(page.getByTestId(id)).toHaveCount(0);
    expect(T.missing).toEqual([]);
  });
  test("Text size A-, A, A+ (WS3 D7): kept on this device; survives a reload, applies on other screens, back to Default; axe clean", async ({ page }) => {
    await patient(page, { wd: true, voice: true });
    const label = page.getByTestId("pa-quick-book");
    const before = await label.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    await expect(page.getByTestId("pa-text-size-default")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("pa-text-size-large").click();
    await expect(page.getByTestId("pa-text-size-large")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
    expect(await page.evaluate(() => localStorage.getItem("mb.textsize"))).toBe("large");
    expect(await label.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(before);
    await sizesAtLeast44(page);
    expect(await axeSerious(page)).toEqual([]);
    await page.reload();
    await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("pa-text-size-large")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
    await page.getByTestId("pa-quick-book").click();
    await expect(page.getByTestId("pa-directory")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
    await page.getByTestId("ws-nav-home").click();
    await page.getByTestId("pa-text-size-small").click();
    await expect(page.locator("html")).toHaveAttribute("data-text-size", "small");
    expect(await page.evaluate(() => localStorage.getItem("mb.textsize"))).toBe("small");
    expect(await label.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeLessThanOrEqual(before);
    expect(await label.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(14);
    await sizesAtLeast44(page); // Small never shrinks a touch target
    await page.getByTestId("pa-text-size-default").click();
    await expect(page.getByTestId("pa-text-size-default")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("html")).not.toHaveAttribute("data-text-size", /.+/);
    expect(await page.evaluate(() => localStorage.getItem("mb.textsize"))).toBeNull();
  });

  test("320 px wide: nothing overflows and no tile label is cut, with normal and with larger text", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await patient(page, { wd: true, voice: true });
    await expect.poll(() => tileIds(page)).toEqual(SIX);
    for (const large of [false, true]) {
      if (large) await page.getByTestId("pa-text-size-large").click();
      await expect(page.getByTestId("pa-text-size-large")).toHaveAttribute("aria-checked", String(large));
      expect(await pageOverflow(page), `large=${large}`).toBeLessThanOrEqual(0);
      const cut = await page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.getAttribute("data-testid")));
      expect(cut, `large=${large}`).toEqual([]);
    }
  });

  for (const [lang, script, other] of [["te", /[\u0c00-\u0c7f]/, /[\u0900-\u097f]/], ["hi", /[\u0900-\u097f]/, /[\u0c00-\u0c7f]/]] as const) {
    test(`${lang}: every module label and the text size control in ${lang === "te" ? "Telugu" : "Hindi"}, no English`, async ({ page }) => {
      const S = await patient(page, { wd: true, voice: true, lang });
      await expect.poll(() => tileIds(page)).toEqual(SIX);
      const texts = await page.getByTestId("pa-tiles").getByRole("button").allTextContents();
      expect(texts).toHaveLength(6);
      const sizeWords = [await page.locator("#pa-text-size-title").textContent(), await page.locator("#pa-text-size-hint").textContent(), ...(await page.getByTestId("pa-text-size").getByRole("radio").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label"))))];
      expect(sizeWords).toHaveLength(5);
      for (const t of [...texts, ...sizeWords]) {
        expect(t).toMatch(script);
        expect(t).not.toMatch(other);
        expect(t!).not.toMatch(/[A-Za-z]{2,}/);
      }
      expect(await axeSerious(page)).toEqual([]);
      expect(S.n404).toEqual([]);
    });
  }

  test("results: the booking confirmation ends with next steps and is read aloud with a device voice", async ({ page }) => {
    await patient(page, { wd: false, voice: false });
    await page.getByTestId("pa-quick-book").click();
    await page.getByTestId("pa-doctor-times").click();
    await page.getByTestId("pa-slot").first().click();
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-booked")).toBeVisible();
    await expect(page.getByTestId("pa-booked-next").locator("h2")).toHaveText("Next steps");
    await expect(page.getByTestId("pa-booked-next").locator("li")).toHaveCount(3);
    await page.getByTestId("pa-booked-speak").click();
    await expect.poll(() => spoken(page)).toHaveLength(1);
    const [s] = await spoken(page);
    expect(s.lang).toBe("en-IN");
    expect(s.text).toContain(DOC.display_name);
    expect(s.text).toContain("Next steps:");
    expect(s.text.indexOf(DOC.display_name)).toBeLessThan(s.text.indexOf("Next steps:"));
  });

  test("results: a saved report ends with next steps and is read aloud with a device voice, its date and counts first", async ({ page }) => {
    const S = await patient(page, { wd: false, voice: false, reports: [REPORT] });
    await page.getByTestId("pa-tile-records").click();
    await page.getByTestId("rec-tab-reports").click();
    const rep = page.getByTestId("pa-report");
    await expect(rep).toHaveCount(1);
    await expect(rep.getByTestId("pa-report-next").locator("h2")).toHaveText("Next steps");
    await expect(rep.getByTestId("pa-report-next").locator("li")).toHaveText(["Show this report to your doctor at your next visit.", "Ask your doctor about any value outside its range.", "Need a doctor? Book Appointment on Home."]);
    const summary = (await rep.getByTestId("pa-report-summary").textContent())!.trim();
    await rep.getByTestId("pa-report-speak").click();
    await expect.poll(() => spoken(page)).toHaveLength(1);
    const [s] = await spoken(page);
    expect(s.lang).toBe("en-IN");
    expect(s.text).toContain("Synthetic Lab");
    expect(s.text).toContain(summary.replace(/\.$/, ""));
    expect(s.text.indexOf("Synthetic Lab")).toBeLessThan(s.text.indexOf("Next steps:"));
    expect(s.text).toContain("Need a doctor? Book Appointment on Home.");
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("results: the Which Doctor answer is read aloud with the emergency guidance first and the foot line last", async ({ page }) => {
    const S = await patient(page, { wd: true, voice: false });
    S.card = "chest_tick_en";
    await page.getByTestId("pa-tile-which-doctor").click();
    await page.getByTestId("wd-sign-chest").check();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-emergency")).toBeVisible();
    await page.getByTestId("wd-speak").click();
    await expect.poll(() => spoken(page)).toHaveLength(1);
    const [s] = await spoken(page);
    expect(s.lang).toBe("en-IN");
    expect(s.text.indexOf(WD.chest_tick_en.emergency_guidance.text)).toBeGreaterThanOrEqual(0);
    expect(s.text.indexOf(WD.chest_tick_en.emergency_guidance.text)).toBeLessThan(s.text.indexOf(WD.chest_tick_en.specialty.label));
    expect(s.text.endsWith(WD.chest_tick_en.foot_line.trim())).toBe(true);
    expect(S.n404).toEqual([]);
  });

  test("results: in Hindi the Which Doctor answer is read aloud in hi-IN, the emergency guidance first", async ({ page }) => {
    const S = await patient(page, { wd: true, voice: false, lang: "hi" });
    S.card = "chest_tick_hi";
    await page.getByTestId("pa-tile-which-doctor").click();
    await page.getByTestId("wd-sign-chest").check();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-emergency")).toBeVisible();
    await page.getByTestId("wd-speak").click();
    await expect.poll(() => spoken(page)).toHaveLength(1);
    const [s] = await spoken(page);
    expect(s.lang).toBe("hi-IN");
    expect(s.text.indexOf(WD.chest_tick_hi.emergency_guidance.text)).toBeGreaterThanOrEqual(0);
    expect(s.text.indexOf(WD.chest_tick_hi.emergency_guidance.text)).toBeLessThan(s.text.indexOf(WD.chest_tick_hi.specialty.label));
    expect(s.text).toMatch(/[\u0900-\u097f]/);
    expect(S.n404).toEqual([]);
  });
});
