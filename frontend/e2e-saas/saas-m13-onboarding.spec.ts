// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): Google-first doctor and clinic onboarding in the production build
// (dist-demo), mocked /api/v2, synthetic @example.test people only. Runs on desktop and phone projects.
//   1. Work with Us, with onboarding on: "Apply with Google" opens signin.html?join=doctor; Continue with Google
//      needs the terms tick and sends the intent to /auth/google/start; nothing reaches the real Google
//   2. a role-less account on patient.html sees its onboarding workspace (no "no access" notice), saves its
//      draft, sends it with the terms and sees the status timeline
//   3. with onboarding off the sign-in page and the no-access page are exactly as before
import { expect, type Page, test } from "@playwright/test";

const OPTS = { google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" }, registration: "off", password_sign_in: true, password_reset: false, patient_onboarding: false, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth";

async function api(page: Page, { onboarding = true, signedIn = false } = {}) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const docs: Record<string, unknown>[] = [];
  const uploads: { ctype: string; label: string; head: string }[] = [];
  const mine = { email: "dr.onb@example.test", mfa_enrolled: false, drafts: {} as Record<string, unknown>, applications: [] as unknown[] };
  await page.route("**/api/v2/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const ctype = req.headers()["content-type"] ?? "";
    const body = ["POST", "PUT"].includes(req.method()) && ctype.startsWith("application/json") ? req.postDataJSON() : null;
    calls.push({ method: req.method(), path, body });
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/options") return json(200, { ...OPTS, applications: { doctor: false, clinic: false }, professional_onboarding: onboarding });
    if (path === "/auth/session") return signedIn ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return signedIn ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal1", mfa: "not_required" }) : json(401, { error: "invalid_refresh", message: "x" });
    if (path === "/auth/google/start") return json(200, { auth_url: `${GOOGLE}?client_id=e2e&response_type=code&state=s1&code_challenge_method=S256` });
    if (path === "/me" && signedIn) return json(200, { user_id: "u-app", display_name: "Dr Onboarda (synthetic)", aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: [], memberships: [] });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/onboarding" && onboarding) return json(200, mine);
    if (path === "/onboarding/doctor/documents" && onboarding && req.method() === "GET") return json(200, { items: docs });
    if (path === "/onboarding/doctor/documents" && onboarding && req.method() === "POST") {
      const raw = req.postDataBuffer();
      uploads.push({ ctype, label: new URL(req.url()).searchParams.get("label") ?? "", head: raw ? raw.subarray(0, 5).toString("latin1") : "" });
      const d = { id: `d${docs.length + 1}`, label: new URL(req.url()).searchParams.get("label"), content_type: ctype, bytes: raw?.length ?? 0, sent: false };
      docs.push(d);
      return json(201, d);
    }
    if (path === "/onboarding/doctor" && req.method() === "PUT" && onboarding) {
      mine.drafts = { doctor: { details: (body as { details: unknown }).details, updated_at: "2026-12-23T21:00:00Z" } };
      return json(200, { ok: true, kind: "doctor" });
    }
    if (path === "/onboarding/doctor/submit" && onboarding) {
      mine.applications = [{ id: "a1", kind: "doctor", status: "pending", submitted_at: "2026-12-23T21:01:00Z", decided_at: null, role: null, doctor_status: null, membership: false, invitation_waiting: false }];
      mine.drafts = {};
      return json(201, { id: "a1", kind: "doctor", status: "pending" });
    }
    return json(404, { error: "not_found", message: "not found" });
  });
  const google: string[] = [];
  await page.route("https://accounts.google.com/**", async (r) => {
    google.push(r.request().url());
    await r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Google stand-in</title><h1 data-testid=google-standin>Google stand-in</h1>" });
  });
  return { calls, google, uploads };
}

test.describe("M13: Google-first doctor and clinic onboarding", () => {
  test("Work with Us opens Apply with Google; Google needs the terms and gets the intent", async ({ page }) => {
    const { calls, google } = await api(page);
    await page.goto("./#work-with-us");
    await expect(page.getByTestId("apply-google")).toBeVisible();
    await expect(page.getByTestId("apply-closed")).toHaveCount(0);
    // P2 (2026-12-28): one start button to the dedicated doctor screen, whose title is now the page heading (h1);
    // that screen has no password sign-in form (stricter: checked here)
    await page.getByTestId("apply-start-link").click();
    await expect(page).toHaveURL(/signin\.html\?join=doctor$/);
    const join = page.getByTestId("auth-join");
    await expect(join).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Apply to join MedBridge as a doctor");
    await expect(page.getByTestId("auth-password")).toHaveCount(0);
    await expect(page.getByTestId("auth-forgot")).toHaveCount(0);
    await join.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page.getByText("Please tick that you agree first.")).toBeVisible();
    expect(calls.filter((c) => c.path === "/auth/google/start")).toEqual([]);
    await page.getByTestId("auth-join-terms").click();
    await join.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page.getByTestId("google-standin")).toBeVisible();
    const start = calls.filter((c) => c.path === "/auth/google/start");
    expect(start.map((c) => c.body)).toEqual([{ accept_terms: true, invite: "", intent: "doctor" }]);
    expect(google.length).toBe(1);
  });

  test("item 3 and 4: a supporting PDF is sent with its label; the workspace changes to Telugu and Hindi", async ({ page }) => {
    const { uploads } = await api(page, { signedIn: true });
    await page.goto("./patient.html");
    await expect(page.getByTestId("onb-docs-none")).toBeVisible();
    await page.getByTestId("onb-doc-label").selectOption("registration_certificate");
    await page.getByTestId("onb-doc-file").setInputFiles({ name: "synthetic-registration.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% synthetic test file\n%%EOF\n") });
    await page.getByTestId("onb-doc-add-file").click();
    await expect(page.getByTestId("onb-doc-0")).toContainText("Registration certificate");
    expect(uploads).toEqual([{ ctype: "application/pdf", label: "registration_certificate", head: "%PDF-" }]);
    // a file of another type never leaves the page
    await page.getByTestId("onb-doc-file").setInputFiles({ name: "x.html", mimeType: "text/html", buffer: Buffer.from("<html></html>") });
    await page.getByTestId("onb-doc-add-file").click();
    await expect(page.getByTestId("onb-doc-error")).toContainText("PDF, JPEG or PNG");
    expect(uploads).toHaveLength(1);
    await page.getByTestId("onb-lang").selectOption("te");
    await expect(page.getByTestId("onb-title")).toHaveText("MedBridgeలో చేరడానికి మీ దరఖాస్తు");
    await page.getByTestId("onb-lang").selectOption("hi");
    await expect(page.getByTestId("onb-title")).toHaveText("MedBridge से जुड़ने का आपका आवेदन");
    await expect(page.getByTestId("onb-submit")).toHaveText("मेरा आवेदन भेजें");
    const box = await page.getByTestId("onb-docs").boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  });

  test("item 6: the sample preview shows made-up rows only and sends nothing to the server", async ({ page }) => {
    const { calls } = await api(page, { signedIn: true });
    await page.goto("./patient.html");
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    const n = calls.length;
    await page.getByTestId("onb-preview-open").click();
    await expect(page.getByTestId("onb-preview")).toBeVisible();
    await expect(page.getByTestId("onb-preview-sample")).toContainText("made up");
    await expect(page.getByTestId("onb-preview-row-0")).toContainText("Asha (synthetic)");
    await page.getByTestId("onb-kind-clinic").click();
    await expect(page.getByTestId("onb-preview")).toHaveAttribute("data-kind", "clinic");
    const box = await page.getByTestId("onb-preview").boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await page.getByTestId("onb-preview-close").click();
    await expect(page.getByTestId("onb-preview")).toHaveCount(0);
    // only the clinic documents list was read (switching kind); nothing was written
    expect(calls.slice(n).filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("a role-less account fills, saves and sends its doctor application, then sees its status", async ({ page }) => {
    const { calls } = await api(page, { signedIn: true });
    await page.goto("./patient.html");
    const ws = page.getByTestId("onb-workspace");
    await expect(ws).toBeVisible();
    await expect(page.getByTestId("ws-no-access")).not.toContainText("You have no access");
    await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "new");
    await page.getByTestId("onb-full_name").fill("Dr Onboarda Synthetica");
    await page.getByTestId("onb-mobile").fill("+91 90000 00011");
    await page.getByTestId("onb-council").fill("Synthetic Medical Council");
    await page.getByTestId("onb-registration_number").fill("SYN-ONB-0001");
    await page.getByTestId("onb-specialization").fill("General medicine");
    await page.getByTestId("onb-qual-degree-0").fill("MBBS");
    await page.getByTestId("onb-years_experience").fill("9");
    await page.getByTestId("onb-consultation_fee_inr").fill("500");
    await page.getByTestId("onb-consultation_type").selectOption("both");
    // M13 demo finding (2026-12-23): the from and to times were cut off ("09:0") in 100 px columns
    for (const k of ["start", "end"]) expect((await page.getByTestId(`onb-slot-${k}-0`).boundingBox())!.width).toBeGreaterThanOrEqual(130);
    await page.getByTestId("onb-city").fill("Hyderabad");
    await page.getByTestId("onb-country").fill("India");
    await page.getByTestId("onb-save").click();
    await expect(page.getByTestId("onb-info")).toContainText("Saved");
    const put = calls.filter((c) => c.method === "PUT" && c.path === "/onboarding/doctor");
    expect(put).toHaveLength(1);
    expect((put[0].body as { details: Record<string, unknown> }).details).toMatchObject({ full_name: "Dr Onboarda Synthetica", consultation_fee_inr: 500, consultation_type: "both", availability: [{ day: "mon", start: "09:00", end: "13:00" }] });
    await page.getByTestId("onb-terms").click();
    await page.getByTestId("onb-submit").click();
    await expect(page.getByTestId("onb-info")).toContainText("with the MedBridge team");
    await expect(page.getByTestId("onb-form")).toHaveCount(0);
    await expect(page.getByTestId("onb-timeline")).toHaveAttribute("data-status", "pending");
    await expect(page.getByTestId("onb-step-review")).toHaveAttribute("data-state", "now");
    expect(calls.filter((c) => c.path === "/onboarding/doctor/submit").map((c) => c.body)).toEqual([{ accept_terms: true }]);
    // within the window on every project
    const box = await ws.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  });

  test("onboarding off: the sign-in page has no Apply panel and the no-access page is unchanged", async ({ page }) => {
    await api(page, { onboarding: false });
    await page.goto("./signin.html?join=doctor");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    await expect(page.getByTestId("auth-join")).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(page, { onboarding: false, signedIn: true });
    await page.goto("./patient.html");
    await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
    await expect(page.getByTestId("onb-workspace")).toHaveCount(0);
  });
});
