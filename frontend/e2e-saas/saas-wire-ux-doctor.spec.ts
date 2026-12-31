// wire-ux, doctor side, against the HTTP client (the production doctor bundle, dist-demo, with a mocked /api/v2 per
// test; synthetic data only).
// 2.13 consent-based sharing: Charts > Documents lists the library files patients shared with the doctor (GET
//   /doctor/shared-documents in the doctor's clinic), a file opens through the grant (GET /documents/{id}/content with
//   the clinic header), a sharing stopped since the list was read says so and disappears; with the library not served
//   nothing is asked and nothing is drawn; Telugu words; axe finds nothing serious or critical.
// 6.9 consented voice summary, end to end on the doctor's view: the chart of a patient who shares reports lists the
//   consented summaries by date, the words are read one at a time when opened (in the clinic), and with the voice
//   feature off or without shared reports no summary route is asked.
import { createRequire } from "node:module";
import { expect, type Page, type Request, type Route, test } from "@playwright/test";
import { CODE, mockApi, TOTP } from "./mockApi";
import { openTab } from "./nav";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const PID = "20000000-0000-0000-0000-000000000001";
const DOC1 = "61000000-0000-0000-0000-000000000001";
const SID = "62000000-0000-0000-0000-000000000001";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
test.use({ bypassCSP: true }); // the build's CSP meta tag would refuse the injected axe script; the page is unchanged

interface S {
  library: boolean;
  voice: boolean;
  reportsShared: boolean;
  revoked: boolean;
  asked: string[];
  tenants: string[];
}
const fresh = (o: Partial<S> = {}): S => ({ library: true, voice: true, reportsShared: true, revoked: false, asked: [], tenants: [], ...o });
const json = (route: Route, status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const pathOf = (req: Request) => new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");

async function doctorApi(page: Page, s: S) {
  await mockApi(page);
  page.on("request", (r) => /\/api\/v2\/(doctor\/shared-documents|documents\/|doctor\/patients\/[^/]+\/voice-summaries)/.test(r.url()) && s.asked.push(`${r.method()} ${pathOf(r)}`));
  await page.route("**/api/v2/auth/options", (route) => json(route, 200, { password_sign_in: false, records_library: s.library, voice_assistant: s.voice }));
  await page.route("**/api/v2/doctor/**", (route) => {
    const req = route.request();
    const path = pathOf(req);
    if (path === "/doctor/dashboard") return json(route, 200, { todays_appointments: 0, consultations_7d: 0, pending_notes: [], scribe_active: 0, follow_ups_due: 0, follow_ups: [], today: [] });
    if (path.startsWith("/doctor/patients?") || path === "/doctor/patients")
      return json(route, 200, { items: [{ patient_id: PID, name: "Asha Synthetic", dob: "1958-03-14", sex: "female", scopes: s.reportsShared ? ["demographics", "reports"] : ["demographics"], valid_until: "2027-01-20T10:00:00Z", next_appointment: null }] });
    if (path === `/doctor/patients/${PID}/record`)
      return json(route, 200, { patient: { id: PID, name: "Asha Synthetic", dob: "1958-03-14", sex: "female", language: "en" }, areas: { reports: s.reportsShared, medicines: false, notes: false, prescriptions: false }, reports: s.reportsShared ? [{ id: "r1", report_date: "2026-11-22", lab_name: "Synthetic Lab" }] : [], encounters: [], notes: [], prescriptions: [], care_plan: [], problems: [], vitals: [], attachments: [] });
    if (path === `/doctor/patients/${PID}/voice-summaries`) {
      s.tenants.push(req.headers()["x-mb-tenant"] ?? "");
      return json(route, 200, { items: [{ id: SID, created_at: "2026-12-19T17:00:00Z", summary_consent_at: "2026-12-19T17:01:00Z", language: "en", specialty: "dermatology", urgency: "routine" }] });
    }
    if (path === `/doctor/patients/${PID}/voice-summaries/${SID}`) {
      s.tenants.push(req.headers()["x-mb-tenant"] ?? "");
      return json(route, 200, { id: SID, text: "Itchy rash on both arms for three days, no fever (synthetic).", summary_consent_at: "2026-12-19T17:01:00Z", language: "en" });
    }
    if (path === "/doctor/shared-documents") {
      s.tenants.push(req.headers()["x-mb-tenant"] ?? "");
      return json(route, 200, {
        items: s.revoked ? [] : [{
          grant_id: "g1", patient_id: PID, valid_until: "2027-01-20T10:00:00Z",
          documents: [{ id: DOC1, patient_id: PID, folder_id: null, folder_key: "medical_reports", kind: "other", source_kind: "other", mime: "application/pdf", bytes: PDF.length, page_count: 1, doc_date: "2026-12-01", uploaded_at: "2026-12-02T10:00:00Z", updated_at: null, deleted_at: null, scan_status: "clean", scan_reason: null, title: "Blood test (synthetic)", hospital: "Synthetic Lab", doctor: "" }],
        }],
      });
    }
    return json(route, 404, { error: "not_found", message: "not found" });
  });
  await page.route("**/api/v2/documents/**", (route) => {
    const req = route.request();
    s.tenants.push(req.headers()["x-mb-tenant"] ?? "");
    if (s.revoked || pathOf(req) !== `/documents/${DOC1}/content`) return json(route, 404, { error: "not_found", message: "no such file" });
    return route.fulfill({ status: 200, contentType: "application/pdf", body: PDF });
  });
}

async function signInDoctor(page: Page) {
  await page.goto("./doctor.html");
  await page.getByTestId("signin-email").fill("farah.doctor@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await page.getByTestId("mfa-code").fill(TOTP);
  await page.getByTestId("mfa-verify").click();
  await expect(page.getByTestId("ws-chip")).toHaveText("Doctor", { timeout: 30_000 });
}

async function axeSerious(page: Page, include: string): Promise<string[]> {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async (sel) => {
    const axe = (window as unknown as { axe: { run: (c: object, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run({ include: [sel] }, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(" ")}`);
  }, include);
}

test.describe("wire-ux doctor side, against the HTTP client", () => {
  test("2.13: the library not served: Documents asks nothing about shared files and draws no section", async ({ page }) => {
    const s = fresh({ library: false });
    await doctorApi(page, s);
    await signInDoctor(page);
    await openTab(page, "documents");
    await expect(page.getByTestId("docs-patient").or(page.getByTestId("page-title")).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("sf-section")).toHaveCount(0);
    expect(s.asked.filter((a) => a.includes("shared-documents") || a.includes("/documents/"))).toEqual([]);
  });

  test("2.13: shared files listed in the clinic, opened through the grant, gone once the sharing stops; Telugu; axe clean", async ({ page }) => {
    const s = fresh();
    await doctorApi(page, s);
    await signInDoctor(page);
    await openTab(page, "documents");
    const sec = page.getByTestId("sf-section");
    await expect(sec).toBeVisible();
    await expect(sec.getByRole("heading", { name: "Files shared with you" })).toBeVisible();
    await expect(page.getByTestId("sf-patient")).toHaveText("Asha Synthetic");
    await expect(page.getByTestId("sf-avatar")).toHaveText("AS");
    await expect(page.getByTestId("sf-doc-title")).toHaveText(["Blood test (synthetic)"]);
    await expect(page.getByTestId("sf-open")).toHaveAccessibleName("Open Blood test (synthetic)");
    expect(await axeSerious(page, '[data-testid="sf-section"]')).toEqual([]);
    await page.getByTestId("sf-open").click();
    await expect(page.getByTestId("sf-preview")).toBeVisible();
    expect(s.asked).toContain(`GET /documents/${DOC1}/content`);
    expect([...new Set(s.tenants)]).toEqual([CLINIC]);
    await page.getByTestId("sf-close").click();
    // the patient stops sharing: the next open is refused, the doctor is told and the list no longer has it
    s.revoked = true;
    await page.getByTestId("sf-open").click();
    await expect(page.getByTestId("sf-msg")).toContainText("no longer shared");
    await expect(page.getByTestId("sf-grant")).toHaveCount(0);
    await expect(page.getByTestId("sf-empty")).toBeVisible();
    await page.getByTestId("dc-lang").selectOption("te");
    await expect(sec.getByRole("heading", { name: "మీతో పంచుకున్న ఫైళ్లు" })).toBeVisible();
    expect(await axeSerious(page, '[data-testid="sf-section"]')).toEqual([]);
  });

  test("6.9: the consented voice summary on the doctor's chart: dates first, the words read one at a time in the clinic", async ({ page }) => {
    const s = fresh();
    await doctorApi(page, s);
    await signInDoctor(page);
    await openTab(page, "patients");
    await page.getByTestId("pt-list").getByRole("button", { name: /Asha Synthetic/ }).click();
    const box = page.getByTestId("chart-voice-summaries");
    await expect(box).toBeVisible();
    await expect(page.getByTestId("voice-summary-item")).toHaveCount(1);
    await expect(page.getByTestId("voice-summary-text")).toHaveCount(0);
    expect(s.asked).toEqual([`GET /doctor/patients/${PID}/voice-summaries`]);
    await page.getByTestId("voice-summary-open").click();
    await expect(page.getByTestId("voice-summary-text")).toHaveText("Itchy rash on both arms for three days, no fever (synthetic).");
    await expect(page.getByTestId("voice-summary-open")).toHaveAttribute("aria-expanded", "true");
    expect(s.asked).toEqual([`GET /doctor/patients/${PID}/voice-summaries`, `GET /doctor/patients/${PID}/voice-summaries/${SID}`]);
    expect([...new Set(s.tenants)]).toEqual([CLINIC]);
    const tap = (await page.getByTestId("voice-summary-open").boundingBox())!;
    expect(tap.height).toBeGreaterThanOrEqual(44);
    expect(await axeSerious(page, '[data-testid="chart-voice-summaries"]')).toEqual([]);
    await page.getByTestId("voice-summary-open").click();
    await expect(page.getByTestId("voice-summary-text")).toHaveCount(0);
  });

  for (const [what, o] of [["voice off", { voice: false }], ["reports not shared", { reportsShared: false }]] as const) {
    test(`6.9: ${what}: no summary route is asked and nothing is drawn`, async ({ page }) => {
      const s = fresh(o);
      await doctorApi(page, s);
      await signInDoctor(page);
      await openTab(page, "patients");
      await page.getByTestId("pt-list").getByRole("button", { name: /Asha Synthetic/ }).click();
      await expect(page.getByTestId("chart-header")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.getByTestId("chart-voice-summaries")).toHaveCount(0);
      expect(s.asked.filter((a) => a.includes("voice-summaries"))).toEqual([]);
    });
  }
});
