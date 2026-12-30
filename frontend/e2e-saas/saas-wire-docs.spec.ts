// wire-docs: reading a stored record in My Health Records, against the HTTP client (the production patient bundle,
// dist-demo, with a mocked /api/v2 per test). The reading screen shows only when GET /auth/options says it is served
// (document_analysis, medicine_reads; both off by default and pinned off in production). The record's text is read on
// this device (a synthetic PDF with a text layer, read by pdf.js) and sent in the body with an Idempotency-Key, never in
// the address; the server finds the type itself. The screen shows each value with the page and line it came from, a
// value it could not read with no number and a check-the-paper mark, the urgency as given (an emergency is the alert),
// the comparison with earlier results, short forms, the charts note, and the 14 answers held for clinician review.
// A prescription goes to the medicine read, and an unclear field must be checked before it can be added. axe finds
// nothing serious or critical. Runs on desktop Chromium and the Pixel 7 project. Synthetic data only.
import { createRequire } from "node:module";
import { expect, type Page, type Request, type Route, test } from "@playwright/test";
import { CODE, mockApi } from "./mockApi";
import { openTab } from "./nav";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const PID = "20000000-0000-0000-0000-000000000001";
const DOC_REPORT = "60000000-0000-0000-0000-000000000001";
const DOC_RX = "60000000-0000-0000-0000-000000000002";
const READ_ID = "70000000-0000-0000-0000-000000000001";
const MED_ID = "70000000-0000-0000-0000-000000000002";

// the CSP meta tag of the build would refuse the injected axe script; the page's own behaviour is unchanged
test.use({ bypassCSP: true });

/** A one-page synthetic PDF with a real text layer (Helvetica, one line per Tj), xref offsets computed. */
function textPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = ["BT", "/F1 11 Tf", "14 TL", "50 780 Td", ...lines.map((l) => `(${esc(l)}) Tj T*`), "ET"].join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const REPORT_LINES = [
  "Sunrise Diagnostics (synthetic)   Patient: SYNTHETIC WD1   Age/Sex: 48 Y / Female",
  "COMPLETE BLOOD COUNT",
  "Haemoglobin 11.2 g/dL 12.0 - 15.0",
  "Total WBC Count #.8 cells/cumm 4000 - 11000",
  "BIOCHEMISTRY",
  "Random Blood Glucose 540 mg/dL 70 - 140",
];
const RX_LINES = ["Dr Fictional Clinic (synthetic)   Rx", "Tab Metformin 500 mg 1-0-1 after food x 30 days", "Tab Amlodipine 5 mg 0-0-1"];

type Doc = { id: string; title: string; folder_key: string; source_kind: string; body: Buffer };
interface State {
  analysis: boolean;
  medicines: boolean;
  docs: Doc[];
  posts: { url: string; body: Record<string, unknown>; key: string }[];
  reads: { id: string; kind: string; status: string; doc_type: string | null; created_at: string; confirmed_at: string | null; unclear_count: number; urgency: string | null }[];
  confirms: string[];
  medConfirms: unknown[];
  asked: string[];
}

const READING = {
  id: READ_ID,
  document_id: DOC_REPORT,
  kind: "report",
  status: "incomplete",
  type: { type: "blood_test", label: "blood test report", confidence: 0.92, written_report: true },
  measurements: [
    { name: "Haemoglobin", test_id: "hemoglobin", value: 11.2, value_text: "11.2", unit: "g/dL", range_text: "12.0 - 15.0", status: "low", source_page: 1, source_line: "Haemoglobin 11.2 g/dL 12.0 - 15.0" },
    { name: "Total WBC Count", test_id: "wbc", value: null, value_text: null, unit: "cells/cumm", range_text: "4000 - 11000", status: "cannot_determine", source_page: 1, source_line: "Total WBC Count #.8 cells/cumm 4000 - 11000", unclear_reason: "the value is smudged" },
    { name: "Random Blood Glucose", test_id: "glucose_random", value: 540, value_text: "540", unit: "mg/dL", range_text: "70 - 140", status: "high", source_page: 1, source_line: "Random Blood Glucose 540 mg/dL 70 - 140" },
  ],
  unclear: ["Total WBC Count: the value is smudged, check it on the paper"],
  uncertain_lines: [],
  figures: [],
  chart_note: "Charts, graphs and pictures on this document are not interpreted.",
  abbreviations: [{ surface: "WBC", term: "white blood cells", meaning: { en: "white blood cells, the cells that fight infection" } }],
  comparison: [{ name: "Haemoglobin", unit: "g/dL", now: "11.2", before: "12.4", before_date: "2026-06-02", change: "lower", source_page: 1, source_line: "Haemoglobin 11.2 g/dL 12.0 - 15.0" }],
  compared_with: 1,
  urgency: "emergency",
  answers: null,
  answers_note: "awaiting_clinician_review",
  confirmed_at: null,
  credits: { charged: 1, refunded: false },
};

const MED_READING = {
  id: MED_ID,
  document_id: DOC_RX,
  kind: "prescription",
  status: "succeeded",
  read: {
    kind: "prescription",
    handwritten: true,
    warnings: [],
    refused: null,
    uncertain_count: 1,
    items: [
      {
        line_no: 2, page: 1, source_line: RX_LINES[1],
        fields: {
          name: { value: "Metformin", status: "read", as_read: "Metformin", reason: null, origin: "printed" },
          strength: { value: "500 mg", status: "read", as_read: "500 mg", reason: null, origin: "printed" },
          frequency: { value: "twice a day", status: "uncertain", as_read: "1-0-1", reason: "the handwriting is not clear", origin: "printed" },
          food: { value: "after food", status: "read", as_read: "after food", reason: null, origin: "printed" },
          duration: { value: "30 days", status: "read", as_read: "x 30 days", reason: null, origin: "printed" },
        },
      },
    ],
  },
  original: { document_id: DOC_RX, content: `/documents/${DOC_RX}/content` },
  confirmed_at: null,
  credits: { charged: 1, refunded: false },
};

function docOut(d: Doc) {
  return {
    id: d.id, patient_id: PID, folder_id: `50000000-0000-0000-0000-00000000000${d.folder_key === "medical_reports" ? 1 : 2}`, folder_key: d.folder_key, kind: "other", source_kind: d.source_kind,
    mime: "application/pdf", bytes: d.body.length, page_count: 1, doc_date: "2026-12-20", uploaded_at: "2026-12-20T10:00:00Z", updated_at: null, deleted_at: null, purge_after: null,
    scan_status: "clean", scan_reason: null, title: d.title, hospital: "", doctor: "", uploaded_by_me: true, legal_hold: false, retention_until: null,
  };
}

async function mockAll(page: Page, s: State) {
  await mockApi(page);
  const json = (route: Route, status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
  const pathOf = (req: Request) => new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
  const notFound = (route: Route) => json(route, 404, { error: "not_found", message: "not found" });
  page.on("request", (r) => /\/api\/v2\/(documents\/[^/]+\/(analyses|medicine-reads|reads)|analyses|medicine-reads)/.test(r.url()) && s.asked.push(`${r.method()} ${r.url()}`));
  await page.route("**/api/v2/auth/options", (route: Route) =>
    json(route, 200, { password_sign_in: false, records_library: true, document_analysis: s.analysis, medicine_reads: s.medicines }),
  );
  await page.route("**/api/v2/patient/**", async (route: Route) => {
    const req = route.request();
    const path = pathOf(req);
    if (path === "/patient/profiles") return json(route, 200, { items: [{ id: PID, name: "Asha (synthetic)", dob: "1978-03-14", sex: "female", language: "en", in_india: true, guardian: false }] });
    if (path === "/patient/emergency") return json(route, 200, { country: "IN", numbers: ["112", "108", "14416"] });
    if (path === `/patient/${PID}/home`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 0, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    if (path === `/patient/${PID}/storage`) return json(route, 200, { used: 2048, limit: 25 * 1048576, file_limit: 5 * 1048576, percent: 0, files: s.docs.length, in_bin: 0, held: 0 });
    if (path === `/patient/${PID}/folders`)
      return json(route, 200, { items: [
        { id: "50000000-0000-0000-0000-000000000001", kind: "system", system_key: "medical_reports", name: "", sort: 10, count: s.docs.filter((d) => d.folder_key === "medical_reports").length },
        { id: "50000000-0000-0000-0000-000000000002", kind: "system", system_key: "handwritten_prescriptions", name: "", sort: 20, count: s.docs.filter((d) => d.folder_key === "handwritten_prescriptions").length },
      ] });
    if (path === `/patient/${PID}/documents` && req.method() === "GET") {
      const view = new URL(req.url()).searchParams.get("view");
      if (view === "timeline" || view === "shares") return json(route, 200, { items: [] });
      return json(route, 200, { items: s.docs.map(docOut), total: s.docs.length, offset: 0, limit: 100 });
    }
    return notFound(route);
  });
  // registered after the general /documents route, so the reading routes answer first
  await page.route("**/api/v2/documents/**", async (route: Route) => {
    const req = route.request();
    const m = /^\/documents\/([^/]+)(\/content)?$/.exec(pathOf(req));
    const d = s.docs.find((x) => x.id === m?.[1]);
    if (!d) return notFound(route);
    if (m?.[2] === "/content") return route.fulfill({ status: 200, contentType: "application/pdf", body: d.body });
    return json(route, 200, { ...docOut(d), via: "owner", previous: [] });
  });
  await page.route(/\/api\/v2\/documents\/[^/]+\/(analyses|medicine-reads|reads)$/, async (route: Route) => {
    const req = route.request();
    const [, docId, what] = /\/documents\/([^/]+)\/([a-z-]+)$/.exec(pathOf(req))!;
    const on = what === "medicine-reads" ? s.medicines : what === "analyses" ? s.analysis : s.analysis || s.medicines;
    if (!on) return notFound(route);
    if (what === "reads") return json(route, 200, { items: s.reads.filter(() => docId) });
    s.posts.push({ url: req.url(), body: req.postDataJSON() as Record<string, unknown>, key: req.headers()["idempotency-key"] ?? "" });
    const r = what === "analyses" ? READING : MED_READING;
    s.reads.unshift({ id: r.id, kind: r.kind, status: r.status, doc_type: what === "analyses" ? "blood_test" : "prescription", created_at: "2026-12-30T12:00:00Z", confirmed_at: null, unclear_count: 1, urgency: what === "analyses" ? "emergency" : null });
    return json(route, 201, r);
  });
  await page.route(/\/api\/v2\/analyses\/[^/?]+(\/confirm)?(\?.*)?$/, async (route: Route) => {
    const req = route.request();
    if (!s.analysis) return notFound(route);
    if (req.method() === "POST") {
      s.confirms.push(pathOf(req));
      return json(route, 200, { ok: true, confirmed_at: "2026-12-30T12:05:00Z" });
    }
    return json(route, 200, READING);
  });
  await page.route(/\/api\/v2\/medicine-reads\/[^/]+(\/confirm)?$/, async (route: Route) => {
    const req = route.request();
    if (!s.medicines) return notFound(route);
    if (req.method() === "POST") {
      s.medConfirms.push(req.postDataJSON());
      return json(route, 200, { count: 1 });
    }
    return json(route, 200, MED_READING);
  });
}

async function openRecord(page: Page, s: State, title: string) {
  await mockAll(page, s);
  await page.goto("./patient.html");
  await page.getByTestId("signin-email").fill("asha.patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
  await openTab(page, "records");
  await page.getByTestId("rec-tab-library").click();
  await expect(page.getByTestId("rec-library")).toBeVisible();
  await page.getByTestId("rec-doc").filter({ hasText: title }).click();
  await expect(page.getByTestId("rec-doc-sheet")).toBeVisible();
}

/** ARIA element reflection properties that axe-core 4.14 reads before it falls back to the aria-* attribute. */
const ARIA_REFLECTED = ["ariaLabelledByElements", "ariaDescribedByElements", "ariaOwnsElements", "ariaControlsElements", "ariaFlowToElements", "ariaDetailsElements", "ariaErrorMessageElements", "ariaActiveDescendantElement"];

async function axeSerious(page: Page): Promise<string[]> {
  // Firefox before 163 (Playwright 1.65 ships Firefox 159, build 1572) crashes the content process (SIGSEGV) when one
  // element's reflected ARIA element property, such as ariaLabelledByElements, is read from two JS worlds: Mozilla bug
  // 2090055, microsoft/playwright#43967. Playwright reads it in its utility world while it resolves roles and names
  // (here the record sheet and the reading section, both aria-labelledby), and axe then reads it in the page's world,
  // so CI #476 failed with "page.evaluate: Page crashed" at this scan. The page sets aria-* attributes only and never
  // these properties, so on Firefox they are taken off the page world's Element.prototype before the scan: axe reads
  // the same references from the attributes (getIdrefsValue falls back to them) and checks exactly the same rules.
  if (page.context().browser()?.browserType().name() === "firefox")
    await page.evaluate((props) => {
      for (const p of props) delete (Element.prototype as unknown as Record<string, unknown>)[p];
    }, ARIA_REFLECTED);
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document, o: object) => Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> } }).axe;
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => JSON.stringify(n.target)).join(" ")}`);
  });
}

const fresh = (on = true): State => ({
  analysis: on,
  medicines: on,
  docs: [
    { id: DOC_REPORT, title: "CBC and sugar (synthetic)", folder_key: "medical_reports", source_kind: "other", body: textPdf(REPORT_LINES) },
    { id: DOC_RX, title: "Prescription (synthetic)", folder_key: "handwritten_prescriptions", source_kind: "prescription_handwritten", body: textPdf(RX_LINES) },
  ],
  posts: [],
  reads: [],
  confirms: [],
  medConfirms: [],
  asked: [],
});

test.describe("wire-docs: reading a stored record", () => {
  test("flags off: no reading section, and no reading route is ever asked", async ({ page }) => {
    const s = fresh(false);
    await openRecord(page, s, "CBC and sugar");
    await expect(page.getByTestId("rec-open")).toBeVisible();
    await expect(page.getByTestId("dr-section")).toHaveCount(0);
    await expect(page.getByTestId("dr-start")).toHaveCount(0);
    expect(s.asked).toEqual([]);
  });

  test("a report is read on the device, every value has its line, an unclear value has no number, the emergency is the alert, answers wait for review; axe clean", async ({ page }) => {
    const s = fresh();
    await openRecord(page, s, "CBC and sugar");
    await expect(page.getByTestId("dr-section")).toBeVisible();
    await page.getByTestId("dr-start").click();
    await expect(page.getByTestId("dr-report")).toBeVisible({ timeout: 30_000 });
    // the device read: the PDF's own text went in the body, never in the address, with an Idempotency-Key
    expect(s.posts).toHaveLength(1);
    const post = s.posts[0];
    expect(new URL(post.url).pathname).toMatch(new RegExp(`/documents/${DOC_REPORT}/analyses$`));
    expect(new URL(post.url).search).toBe("");
    expect(post.key.length).toBeGreaterThan(8);
    expect(post.body.engine).toBe("tesseract_device");
    expect(post.body.language).toBe("en");
    const text = (post.body.pages as string[]).join("\n");
    expect(text).toContain("Random Blood Glucose 540");
    expect(text).toContain("Haemoglobin 11.2");
    expect(post.body.handwritten).toBeUndefined();
    for (const a of s.asked) expect(decodeURIComponent(a)).not.toContain("Glucose");
    // the type the server found, the emergency alert (never lowered), the values with their lines
    await expect(page.getByTestId("dr-type")).toContainText("blood test report");
    await expect(page.getByTestId("dr-emergency")).toContainText("emergency");
    await expect(page.getByRole("alert").filter({ has: page.getByTestId("dr-emergency") })).toBeVisible();
    await expect(page.getByTestId("dr-value")).toHaveCount(2);
    await expect(page.getByTestId("dr-value").filter({ hasText: "Random Blood Glucose" }).getByTestId("dr-value-text")).toHaveText("540 mg/dL");
    await expect(page.getByTestId("dr-value").filter({ hasText: "Haemoglobin" }).getByTestId("dr-source")).toHaveText("From page 1: Haemoglobin 11.2 g/dL 12.0 - 15.0");
    // the value it could not read: marked, with no number, never shown as confirmed
    const unclear = page.getByTestId("dr-value-unclear");
    await expect(unclear).toHaveCount(1);
    await expect(unclear).toContainText("Total WBC Count");
    await expect(unclear).toContainText("Not clear, check it on the paper");
    await expect(unclear.getByTestId("dr-value-text")).toHaveCount(0);
    await expect(page.getByTestId("dr-unclear")).toContainText("smudged");
    await expect(page.getByTestId("dr-charts")).toContainText("not interpreted");
    await expect(page.getByTestId("dr-abbr")).toContainText("WBC");
    await expect(page.getByTestId("dr-change")).toHaveCount(1);
    await expect(page.getByTestId("dr-change")).toContainText("Haemoglobin");
    await expect(page.getByTestId("dr-awaiting")).toBeVisible();
    await expect(page.getByTestId("dr-answers")).toHaveCount(0);
    expect(await axeSerious(page)).toEqual([]);
    // checked by the person, and the reading is listed to open again
    await page.getByTestId("dr-checked").click();
    await expect(page.getByTestId("dr-checked-done")).toBeVisible();
    expect(s.confirms).toEqual([`/analyses/${READ_ID}/confirm`]);
    await expect(page.getByTestId("dr-earlier-row")).toHaveCount(1);
    await page.getByTestId("dr-earlier-open").click();
    await expect(page.getByTestId("dr-report")).toBeVisible();
    expect(s.asked.some((a) => a.startsWith("GET ") && a.includes(`/analyses/${READ_ID}?lang=en`))).toBe(true);
  });

  test("a handwritten prescription goes to the medicine read; an unclear field must be checked before the medicine can be added; axe clean", async ({ page }) => {
    const s = fresh();
    await openRecord(page, s, "Prescription");
    await page.getByTestId("dr-start").click();
    await expect(page.getByTestId("dr-medicines")).toBeVisible({ timeout: 30_000 });
    expect(s.posts).toHaveLength(1);
    expect(new URL(s.posts[0].url).pathname).toMatch(new RegExp(`/documents/${DOC_RX}/medicine-reads$`));
    expect(s.posts[0].body.handwritten).toBe(true);
    expect((s.posts[0].body.pages as string[]).join("\n")).toContain("Metformin 500 mg");
    await expect(page.getByTestId("dr-original")).toBeVisible();
    await expect(page.getByTestId("dr-med-item")).toHaveCount(1);
    await expect(page.getByTestId("dr-field-unclear")).toHaveCount(1);
    await page.getByTestId("dr-med-tick-0").click();
    await expect(page.getByTestId("dr-med-todo-0")).toBeVisible();
    await expect(page.getByTestId("dr-med-add")).toBeDisabled();
    expect(await axeSerious(page)).toEqual([]);
    await page.getByTestId("dr-med-check-0-frequency").click();
    await expect(page.getByTestId("dr-med-todo-0")).toHaveCount(0);
    await page.getByTestId("dr-med-add").click();
    await expect(page.getByTestId("dr-med-added")).toBeVisible();
    expect(s.medConfirms).toHaveLength(1);
    const ans = (s.medConfirms[0] as { answers: { ticked: boolean; confirmed_fields: string[] }[] }).answers;
    expect(ans[0].ticked).toBe(true);
    expect(ans[0].confirmed_fields).toContain("frequency");
  });
});
