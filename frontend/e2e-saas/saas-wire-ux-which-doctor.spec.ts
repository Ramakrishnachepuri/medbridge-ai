// wire-ux 5.7 Which Doctor from a saved report. Production build (dist-demo) against a mocked /api/v2 (the harness of
// saas-p52-which-doctor.spec.ts; answers are real rules-engine fixtures on synthetic text). Proves: with the flag off a
// saved report has no Which Doctor card and nothing asks a Which Doctor route; with it on each saved report has the
// card, its button opens Which Doctor with the readable out-of-range values described in the box (never a normal or
// unreadable one), the warning-signs checklist must still be answered before anything is sent, and the request
// carries the report's analysis id when it has one and none when it has not; Telugu and Hindi words. Synthetic only.
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { openRecords } from "./patient";
import { sharedPatientRoute } from "./mockApi";

const V = (name: string, value_text: string, flag: string, x: Record<string, unknown> = {}) => ({ name, value: Number(value_text) || null, value_text, unit: "g/dL", ref_low: 12, ref_high: 15, ref_text: null, unreadable: false, flag, provenance: "synthetic", ...x });
const REPORTS = [
  { id: "r-new", report_date: "2026-12-01", lab_name: "Synthetic Lab", source: "manual", label: "sample_data", analysis_id: "a-0001",
    values: [V("Haemoglobin", "9.1", "low"), V("Glucose", "95", "normal", { unit: "mg/dL", ref_low: 70, ref_high: 99 }), V("WBC", "16", "high", { unit: "10^3/uL", ref_low: 4, ref_high: 11 }), V("Platelets", "", "unknown", { unreadable: true })] },
  { id: "r-old", report_date: "2026-06-01", lab_name: "Synthetic Lab", source: "manual", label: "sample_data", values: [V("Haemoglobin", "13.2", "normal")] },
];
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
    if (path === `/patient/${PID}/home`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: profile.name, in_india: true, reports: 1, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 1, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(200, { patient_id: PID, relation: "owner", my_scopes: null, reports: REPORTS, medicines: [], prescriptions: [] });
    if (path.startsWith("/directory/doctors") && !path.includes("/slots")) return json(200, { items: [{ ...DOC, council: "Synthetic Council", registration_number: "SYN-1", label: "synthetic_verified" }, OTHER], drafts: [], environment: "test", synthetic_only: true });
    if (path.startsWith(`/directory/doctors/${DOC.id}/slots`)) return json(200, { items: [SLOT] });
    if (path === `/patient/${PID}/appointments` && m === "GET") return json(200, { items: [] });
    if (path === `/patient/${PID}/appointments` && m === "POST") return json(201, { id: "70000000-0000-0000-0000-000000000001", patient_id: PID, doctor_id: DOC.id, doctor_name: DOC.display_name, organisation: DOC.organisation, mode: "video", status: "confirmed", kind: "first", starts_at: SLOT.starts_at, ends_at: SLOT.ends_at, clinic: SLOT.clinic, city: SLOT.city });
    if (/^\/patient\/[^/]+\/(consents|access-history|grants|family|medicines)$/.test(path)) return json(200, { items: [] });
    if (path === "/patient/which-doctor/options") return json(200, FX.options[new URL(req.url()).searchParams.get("language") ?? "en"]);
    if (path === `/patient/${PID}/which-doctor` && m === "POST") return json(200, FX[S.card]);
    const out = path.match(/^\/patient\/[^/]+\/which-doctor\/([^/]+)\/outcome$/);
    if (out) return json(200, { id: out[1], outcome: (req.postDataJSON() as { outcome: string }).outcome });
    const shared = sharedPatientRoute(m, path);
    if (shared) return json(shared.status, shared.data);
    S.missing.push(`${m} ${path}`);
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.goto("./patient.html");
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  return S;
}

const toReports = async (page: Page) => {
  await openRecords(page, "reports");
  await expect(page.getByTestId("pa-report")).toHaveCount(2);
};

test.describe("wire-ux 5.7 Which Doctor from a saved report", () => {
  test("flag off: no card on a saved report and no Which Doctor request", async ({ page }) => {
    const S = await patient(page, { on: false });
    await toReports(page);
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("pa-report-wd")).toHaveCount(0);
    expect(S.calls).toEqual([]);
    expect(S.missing).toEqual([]);
    expect(S.n404).toEqual([]);
  });

  test("flag on: the card opens Which Doctor prefilled; the checklist is still required; analysis id is sent", async ({ page }) => {
    const S = await patient(page, { on: true });
    await toReports(page);
    const first = page.getByTestId("pa-report").first();
    await expect(first.getByTestId("pa-report-wd")).toHaveAttribute("data-out", "2");
    await expect(first.getByTestId("pa-report-wd-lead")).toHaveText("2 values on this report are outside the range. See which kind of doctor can help and how soon. You answer a few safety questions first.");
    await expect(page.getByTestId("pa-report").nth(1).getByTestId("pa-report-wd-lead")).toHaveText("No values on this report are outside the range. If you still feel unwell, you can check which kind of doctor to see.");
    await first.getByTestId("pa-report-wd-open").click();
    await expect(page.getByTestId("wd-screen")).toBeVisible();
    await expect(page.getByTestId("wd-from-report")).toContainText("We filled in the values outside the range from your report of");
    const text = page.getByTestId("wd-text");
    await expect(text).toHaveValue(/^My lab report of .+ has values outside the range: Haemoglobin 9\.1 g\/dL \(low, range 12 to 15\); WBC 16 10\^3\/uL \(high, range 4 to 11\)\.$/);
    await expect(text).not.toHaveValue(/Glucose|Platelets/);
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-block")).toBeVisible();
    expect(S.calls.filter((c) => c.method === "POST")).toEqual([]);
    await page.getByTestId("wd-none").click();
    await page.getByTestId("wd-submit").click();
    await expect(page.getByTestId("wd-answer")).toBeVisible();
    const post = S.calls.find((c) => c.method === "POST" && c.path.endsWith("/which-doctor"));
    expect(post?.body).toMatchObject({ analysis_id: "a-0001", no_warning_signs: true, warning_signs: [], source: "text", language: "en" });
    expect((post?.body as { text: string }).text).toContain("Haemoglobin 9.1 g/dL (low, range 12 to 15)");
    expect(S.missing).toEqual([]);
  });

  test("a report without an analysis id uses the text path only", async ({ page }) => {
    const S = await patient(page, { on: true });
    await toReports(page);
    await page.getByTestId("pa-report").nth(1).getByTestId("pa-report-wd-open").click();
    await expect(page.getByTestId("wd-screen")).toBeVisible();
    await expect(page.getByTestId("wd-text")).toHaveValue("");
    await expect(page.getByTestId("wd-from-report")).toHaveCount(0);
    await page.getByTestId("wd-text").fill("tired for two weeks");
    await page.getByTestId("wd-none").click();
    await page.getByTestId("wd-submit").click();
    await expect.poll(() => S.calls.filter((c) => c.method === "POST").length).toBe(1);
    expect(S.calls.find((c) => c.method === "POST")?.body).not.toHaveProperty("analysis_id");
  });

  for (const [lang, lead, word] of [
    ["te", "ఈ రిపోర్టులో 2 విలువలు పరిధి దాటి ఉన్నాయి.", "తక్కువ, పరిధి 12 నుండి 15"],
    ["hi", "इस रिपोर्ट में 2 मान सीमा से बाहर हैं।", "कम, सीमा 12 से 15"],
  ] as const) {
    test(`${lang}: the card and the prefilled words`, async ({ page }) => {
      await patient(page, { on: true, lang });
      await toReports(page);
      const first = page.getByTestId("pa-report").first();
      await expect(first.getByTestId("pa-report-wd-lead")).toContainText(lead);
      await first.getByTestId("pa-report-wd-open").click();
      await expect(page.getByTestId("wd-screen")).toBeVisible();
      await expect(page.getByTestId("wd-text")).toHaveValue(new RegExp(word));
    });
  }
});
