// wire-ux 8.6 SAAS_FLAG_NEXT_STEPS: the next-step line WorkspaceShell draws under each tab, read from GET /auth/options
// (next_steps). Production build (dist-demo) against a mocked /api/v2 (the harness of saas-p52-which-doctor.spec.ts,
// synthetic). Proves: off (the default) draws no line on any tab; on draws exactly one line per tab, the tab's own,
// in English, Telugu and Hindi, and it changes with the tab. Every tab of all five workspaces has its words (unit test
// nextSteps.test.ts); here the patient workspace proves the shell draws them.
import { readFileSync } from "node:fs";
import { expect, type Page, type Route, test } from "@playwright/test";
import { openTab } from "./nav";

const FX = JSON.parse(readFileSync(new URL("./fixtures/p52-which-doctor.json", import.meta.url), "utf8"));
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC = FX.rash_en.doctors[0];
const OTHER = { id: "40000000-0000-0000-0000-0000000000c9", display_name: "Dr Ravi (synthetic)", specialties: ["Cardiology"], languages: ["en"], council: "Synthetic Council", registration_number: "SYN-2", organisation: "Synthetic Heart Clinic", cities: ["Pune"], synthetic: true, label: "synthetic_verified", next_slot: "2027-01-05T05:00:00Z", modes: ["video"], bookable: true };
const SLOT = { id: "60000000-0000-0000-0000-000000000001", starts_at: "2027-01-04T04:30:00Z", ends_at: "2027-01-04T04:50:00Z", mode: "video", clinic: "Synthetic Skin Clinic", city: "Hyderabad", fee_paise: 50000 };

type S = { calls: { method: string; path: string; body: unknown; key?: string }[]; missing: string[]; n404: string[]; card: string };

async function patient(page: Page, opt: { on: boolean; ns?: boolean; lang?: "te" | "hi" }) {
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
    if (path === "/auth/options") return json(200, { google: { enabled: false }, registration: "invite", password_sign_in: true, invite_pilot: true, open_pilot: true, email_code_signin: true, passkeys: { enabled: false }, ...(opt.on ? { which_doctor: true } : {}), ...(opt.ns ? { next_steps: true } : {}) });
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

test.describe("wire-ux 8.6 next-step line per tab", () => {
  test("off by default: no line on Home or Records", async ({ page }) => {
    await patient(page, { on: false });
    await expect(page.getByTestId("pa-quick-book")).toBeVisible();
    await expect(page.getByTestId("ws-next-step")).toHaveCount(0);
    await openTab(page, "records");
    await expect(page.getByTestId("ws-next-step")).toHaveCount(0);
  });

  test("on: one line per tab, the tab's own, in English", async ({ page }) => {
    const S = await patient(page, { on: false, ns: true });
    const line = page.getByTestId("ws-next-step");
    await expect(line).toHaveCount(1);
    await expect(line).toHaveAttribute("data-tab", "home");
    await expect(line).toHaveText("Next step:Upload your latest report or check your next visit.");
    await openTab(page, "records");
    await expect(line).toHaveAttribute("data-tab", "records");
    await expect(line).toHaveText("Next step:Open a report to see what each value means, or add a new one.");
    await openTab(page, "bookings");
    await expect(line).toHaveAttribute("data-tab", "bookings");
    await expect(line).toContainText("Choose a doctor and a time, then confirm the booking.");
    expect(S.missing).toEqual([]);
  });

  for (const [lang, label, home] of [
    ["te", "తదుపరి దశ:", "మీ తాజా రిపోర్టును అప్‌లోడ్ చేయండి లేదా మీ తదుపరి అపాయింట్‌మెంట్ చూడండి."],
    ["hi", "अगला कदम:", "अपनी नई रिपोर्ट अपलोड करें या अपनी अगली मुलाक़ात देखें।"],
  ] as const) {
    test(`on: ${lang}`, async ({ page }) => {
      await patient(page, { on: false, ns: true, lang });
      const line = page.getByTestId("ws-next-step");
      await expect(line).toHaveText(`${label}${home}`);
    });
  }
});
