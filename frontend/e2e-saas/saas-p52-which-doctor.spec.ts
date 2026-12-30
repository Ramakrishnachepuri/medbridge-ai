// P5.2 Which Doctor to Consult? Production build (dist-demo) against a mocked /api/v2; the answers are REAL rules
// engine output (fixtures/p52-which-doctor.json, scripts/p52/make_e2e_fixtures.py) on synthetic text, synthetic doctors.
// Proves: with the flag off (GET /auth/options without which_doctor) there is no tile and no request to a Which Doctor
// route, so no 404 in the console; with it on, the tile opens the screen, the warning-signs checklist must be answered,
// a ticked sign alone is enough and the emergency guidance is drawn first with a call button; a recommendation shows
// why, how soon, next steps, documents, questions and verified doctors; Book hands off to Visits filtered by specialty
// and a finished booking records "booked"; Close records "dismissed"; Telugu and Hindi screens and answers.
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";

const FX = JSON.parse(readFileSync(new URL("./fixtures/p52-which-doctor.json", import.meta.url), "utf8"));
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC = FX.rash_en.doctors[0];
const OTHER = { id: "40000000-0000-0000-0000-0000000000c9", display_name: "Dr Ravi (synthetic)", specialties: ["Cardiology"], languages: ["en"], council: "Synthetic Council", registration_number: "SYN-2", organisation: "Synthetic Heart Clinic", cities: ["Pune"], synthetic: true, label: "synthetic_verified", next_slot: "2027-01-05T05:00:00Z", modes: ["video"], bookable: true };
const SLOT = { id: "60000000-0000-0000-0000-000000000001", starts_at: "2027-01-04T04:30:00Z", ends_at: "2027-01-04T04:50:00Z", mode: "video", clinic: "Synthetic Skin Clinic", city: "Hyderabad", fee_paise: 50000 };

type S = { calls: { method: string; path: string; body: unknown; key?: string }[]; missing: string[]; n404: string[]; card: string };

async function patient(page: Page, opt: { on: boolean; lang?: "te" | "hi" }) {
  const S: S = { calls: [], missing: [], n404: [], card: "rash_en" };
  if (opt.lang) await page.addInitScript((l) => localStorage.setItem("mb.lang", l), opt.lang);
  const me = { user_id: "u-asha", display_name: "Asha Synthetic", aal: "aal2", mfa_required: false, mfa_satisfied: true, workspaces: ["patient"], memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" }] };
  const profile = { id: PID, name: "Asha (synthetic)", dob: "1986-03-14", age: 40, kind: "self", relationship: "self" };
  page.on("response", (r) => {
    if (r.status() === 404 && r.url().includes("/api/")) S.n404.push(new URL(r.url()).pathname);
  });
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const m = req.method();
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    if (path.includes("which-doctor")) S.calls.push({ method: m, path, body: m === "POST" ? req.postDataJSON() : null, key: req.headers()["idempotency-key"] });
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false }, ...(opt.on ? { which_doctor: true } : {}) });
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
    if (path.startsWith("/directory/doctors") && !path.includes("/slots")) return json(200, { items: [{ ...DOC, council: "Synthetic Council", registration_number: "SYN-1", label: "synthetic_verified" }, OTHER], drafts: [], environment: "test", synthetic_only: true });
    if (path.startsWith(`/directory/doctors/${DOC.id}/slots`)) return json(200, { items: [SLOT] });
    if (path === `/patient/${PID}/appointments` && m === "GET") return json(200, { items: [] });
    if (path === `/patient/${PID}/appointments` && m === "POST") return json(201, { id: "70000000-0000-0000-0000-000000000001", patient_id: PID, doctor_id: DOC.id, doctor_name: DOC.display_name, organisation: DOC.organisation, mode: "video", status: "confirmed", kind: "first", starts_at: SLOT.starts_at, ends_at: SLOT.ends_at, clinic: SLOT.clinic, city: SLOT.city });
    if (/^\/patient\/[^/]+\/(consents|access-history|grants|family|medicines)$/.test(path)) return json(200, { items: [] });
    if (path === "/patient/which-doctor/options") return json(200, FX.options[new URL(req.url()).searchParams.get("language") ?? "en"]);
    if (path === `/patient/${PID}/which-doctor` && m === "POST") return json(200, FX[S.card]);
    const out = path.match(/^\/patient\/[^/]+\/which-doctor\/([^/]+)\/outcome$/);
    if (out) return json(200, { id: out[1], outcome: (req.postDataJSON() as { outcome: string }).outcome });
    S.missing.push(`${m} ${path}`);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return S;
}

test.describe("P5.2 Which Doctor", () => {
  test("flag off: no tile, no Which Doctor request, no 404 anywhere", async ({ page }) => {
    const S = await patient(page, { on: false });
    await expect(page.getByTestId("pa-quick-book")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("pa-tile-which-doctor")).toHaveCount(0);
    expect(S.calls).toEqual([]);
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("checklist must be answered; a recommendation shows every part; Book hands off to Visits filtered; booked is recorded", async ({ page }) => {
    const S = await patient(page, { on: true });
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("wd-screen")).toBeVisible();
    await expect(page.getByTestId("wd-checklist").locator('input[type="checkbox"]')).toHaveCount(21); // 20 signs (pregnancy only when pregnant) + None of these
    await page.getByTestId("wd-text").fill("Itchy red rash on my arms for two weeks");
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-block")).toContainText("warning signs question first");
    expect(S.calls.filter((c) => c.method === "POST")).toEqual([]);
    await page.getByTestId("wd-none").check();
    await page.getByTestId("wd-duration-weeks_1_2").click();
    await page.getByTestId("wd-severity-mild").click();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-answer")).toBeVisible();
    const post = S.calls.find((c) => c.method === "POST" && c.path.endsWith("/which-doctor"))!;
    expect(post.body).toMatchObject({ text: "Itchy red rash on my arms for two weeks", language: "en", warning_signs: [], no_warning_signs: true, duration: "weeks_1_2", severity: "mild", source: "text" });
    expect(post.key).toMatch(/^wd-[0-9a-f]{24}$/);
    await expect(page.getByTestId("wd-emergency")).toHaveCount(0);
    await expect(page.getByTestId("wd-sections")).toHaveAttribute("data-order", "doctor,why,urgency,next,documents,questions,doctors");
    await expect(page.getByTestId("wd-specialty")).toHaveText(FX.rash_en.specialty.label);
    await expect(page.getByTestId("wd-why").locator("li")).toHaveCount(FX.rash_en.why.length);
    await expect(page.getByTestId("wd-urgency")).toContainText(FX.rash_en.urgency.text);
    await expect(page.getByTestId("wd-documents")).toContainText(FX.rash_en.documents[0]);
    await expect(page.getByTestId("wd-questions").locator("li")).toHaveCount(FX.rash_en.questions.length);
    await expect(page.getByTestId("wd-foot")).toHaveText(FX.rash_en.foot_line);
    await expect(page.getByTestId("wd-doctor-row")).toHaveCount(1);
    await page.getByTestId("wd-see-all").click();
    await expect(page.getByTestId("pa-directory")).toBeVisible();
    await expect(page.getByTestId("pa-doctor")).toHaveCount(1);
    await expect(page.getByTestId("pa-doctor-name")).toHaveText(DOC.display_name);
    await page.getByTestId("pa-doctor-times").click();
    await page.getByTestId("pa-slot").first().click();
    await page.getByTestId("pa-book-consent").check();
    await page.getByTestId("pa-book-submit").click();
    await expect(page.getByTestId("pa-booked")).toBeVisible();
    await expect.poll(() => S.calls.filter((c) => c.path.endsWith("/outcome")).map((c) => (c.body as { outcome: string }).outcome)).toEqual(["booked"]);
    expect(S.missing).toEqual([]);
  });

  test("a ticked warning sign alone is enough: emergency guidance first with a call button; Close records dismissed", async ({ page }) => {
    const S = await patient(page, { on: true });
    S.card = "chest_tick_en";
    await page.getByTestId("pa-tile-which-doctor").click();
    await page.getByTestId("wd-sign-chest").check();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-emergency")).toBeVisible();
    const post = S.calls.find((c) => c.method === "POST" && c.path.endsWith("/which-doctor"))!;
    expect(post.body).toMatchObject({ text: "", warning_signs: ["chest"], no_warning_signs: false });
    await expect(page.getByTestId("wd-sections")).toHaveAttribute("data-order", /^emergency,doctor,/);
    await expect(page.getByTestId("wd-call").first()).toHaveAttribute("href", `tel:${FX.chest_tick_en.emergency_guidance.numbers[0]}`);
    await expect(page.getByTestId("wd-emergency-signs")).toContainText(FX.chest_tick_en.emergency.warning_signs[0]);
    await expect(page.getByTestId("wd-doctors")).toHaveCount(0);
    await page.getByTestId("wd-close").click();
    await expect(page.getByTestId("pa-home")).toBeVisible();
    await expect.poll(() => S.calls.filter((c) => c.path.endsWith("/outcome")).map((c) => (c.body as { outcome: string }).outcome)).toEqual(["dismissed"]);
  });

  test("Telugu: the screen, the checklist and the answer in Telugu", async ({ page }) => {
    const S = await patient(page, { on: true, lang: "te" });
    S.card = "rash_te";
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("page-title")).toHaveText("నేను ఏ డాక్టర్‌ను కలవాలి?");
    await expect(page.getByTestId("wd-checklist")).toContainText(FX.options.te.checklist.items[0].text);
    await page.getByTestId("wd-text").fill("చర్మం మీద దురద దద్దుర్లు");
    await page.getByTestId("wd-none").check();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-specialty")).toHaveText(FX.rash_te.specialty.label);
    await expect(page.getByTestId("wd-urgency")).toContainText(FX.rash_te.urgency.text);
    expect((S.calls.find((c) => c.method === "POST")!.body as { language: string }).language).toBe("te");
  });

  test("Hindi: a ticked sign gives the emergency guidance first, in Hindi", async ({ page }) => {
    const S = await patient(page, { on: true, lang: "hi" });
    S.card = "chest_tick_hi";
    await page.getByTestId("pa-tile-which-doctor").click();
    await expect(page.getByTestId("wd-submit")).toHaveText("डॉक्टर सुझाएँ");
    await page.getByTestId("wd-sign-chest").check();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-emergency")).toContainText("यह आपात स्थिति हो सकती है");
    await expect(page.getByTestId("wd-emergency-text")).toHaveText(FX.chest_tick_hi.emergency_guidance.text);
  });
});
