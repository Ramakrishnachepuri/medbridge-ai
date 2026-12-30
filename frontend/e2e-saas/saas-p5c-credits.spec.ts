// P5.C credits against the HTTP client (the production bundles in dist-demo, with a mocked /api/v2 per test: each test
// has its own state). The web app reads the credits feature from GET /auth/options and asks no credits route while it
// is off (a flag-off 404 would be a console error). With credits on, the person opens My credits from the Home tile:
// the balance, the plan at ₹0, Buy credits disabled with "payments off" (nothing is sent), credits that end soon with
// the date in plain words, what never needs credits, and the history. A Platform Admin sees Credits and pricing under
// Settings: Approve only on another admin's draft, a fresh authenticator code before it goes live, and a new draft from
// the live list with the never-blocked actions kept at 0 and every price at 0. A family member finds My credits under
// Profile only while credits are on (nothing is read until it is opened). Synthetic data only.
import { expect, type Page, type Request, type Route, test } from "@playwright/test";
import { CODE, mockApi, PERSONAS, TOTP } from "./mockApi";
import { openTab } from "./nav";

const PID = "20000000-0000-0000-0000-000000000001";
// A box height as layout sees it: Firefox lays out in 1/60 px units but getBoundingClientRect returns float coordinates,
// so a 44 px button lower on the page can read 43.99997 (CI #492). Snapping to the 1/60 px grid removes only that float
// noise (under 1/120 px); a box one layout unit short of 44 px (Firefox 1/60, Chromium/WebKit 1/64) still fails.
const layoutPx = (h: number) => Math.round(h * 60) / 60;

const PLATFORM = "00000000-0000-0000-0000-000000000001";
PERSONAS["platform.admin@example.test"] = {
  name: "Platform admin (synthetic)",
  mfa: true,
  workspaces: ["admin"],
  memberships: [{ tenant_id: PLATFORM, tenant_name: "MedBridge platform", tenant_kind: "platform", role: "platform_admin", scope: "tenant" }],
};

const CONFIG = {
  currency: "INR",
  registration_credits: 50,
  registration_expiry_days: 365,
  monthly_allowance: 30,
  daily_allowance: 0,
  promo_expiry_days: 90,
  low_credit_threshold: 5,
  actions: { report_analysis: 2, prescription_read: 1, medicine_photo: 1, advanced_voice: 1, ask_library: 1, message_doctor: 0, emergency_guidance: 0, safety_info: 0, records_access: 0, booking: 0 },
  never_blocked: ["emergency_guidance", "safety_info", "records_access", "booking"],
  plans: { b2c_free: { kind: "individual", price_paise: 0, monthly_allowance: 30 }, b2c_family_free: { kind: "family", price_paise: 0, monthly_allowance: 60, members: 6 } },
  topup_packs: [{ code: "pack_50", credits: 50, price_paise: 0 }],
  referral: { enabled: false, referrer_credits: 0, referred_credits: 0 },
};
type Version = { id: string; version: number; status: string; config: typeof CONFIG; note: string; created_at: string; approved_at: string | null; retired_at: string | null; mine: boolean };

interface State {
  on: boolean;
  asked: string[];
  versions: Version[];
  approves: number;
  creates: { config: typeof CONFIG; note: string }[];
  mfa: number;
}
const fresh = (on = true): State => ({
  on,
  asked: [],
  versions: [
    { id: "v2", version: 2, status: "draft", config: { ...CONFIG, monthly_allowance: 40 }, note: "More monthly credits", created_at: "2026-12-28T15:00:00Z", approved_at: null, retired_at: null, mine: false },
    { id: "v1", version: 1, status: "live", config: CONFIG, note: "Pilot price list (all prices 0)", created_at: "2026-12-28T13:00:00Z", approved_at: "2026-12-28T13:00:00Z", retired_at: null, mine: false },
  ],
  approves: 0,
  creates: [],
  mfa: 0,
});

const json = (route: Route, status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
const pathOf = (req: Request) => new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");

/** mockApi, then the credits routes (registered after it, so they answer first). */
async function creditsApi(page: Page, state: State) {
  await mockApi(page);
  page.on("request", (r) => /\/api\/v2\/(credits|subscriptions|promo|referrals|admin\/pricing)/.test(r.url()) && state.asked.push(`${r.method()} ${pathOf(r)}`));
  await page.route("**/api/v2/auth/options", (route: Route) => json(route, 200, { password_sign_in: false, credits: state.on, email_code_signin: false }));
  await page.route("**/api/v2/patient/**", (route: Route) => {
    const path = pathOf(route.request());
    if (path === "/patient/profiles") return json(route, 200, { items: [{ id: PID, name: "Asha (synthetic)", dob: "1958-03-14", sex: "female", language: "en", in_india: true, guardian: false }] });
    if (path === "/patient/emergency") return json(route, 200, { country: "IN", numbers: ["112", "108", "14416"] });
    if (path === `/patient/${PID}/home`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, show_name: true, name: "Asha (synthetic)", in_india: true, reports: 0, medicines: 0, prescriptions: 0, next_appointment: null, active_consents: 2, family_links: 0, doctors_with_access: 0, emergency_notices: 0 });
    if (path === `/patient/${PID}/records`) return json(route, 200, { patient_id: PID, relation: "owner", my_scopes: null, reports: [], medicines: [], prescriptions: [] });
    return json(route, 404, { error: "not_found", message: "not found" });
  });
  await page.route("**/api/v2/credits/balance", (route: Route) =>
    json(route, 200, {
      balance: 48, account: "user", plan: "b2c_free", plan_kind: "individual", monthly_allowance: 30, low: false, low_threshold: 5,
      expiring: [{ credits: 20, expires_at: "2027-01-31T18:30:00Z", source: "allowance" }],
      prices: CONFIG.actions, never_blocked: CONFIG.never_blocked, free: true, pricing_version: 1, payments: "mock_test_mode",
      entitlements: {}, members: [], note: { en: "x", te: "x", hi: "x" },
    }),
  );
  await page.route("**/api/v2/credits/transactions*", (route: Route) =>
    json(route, 200, {
      items: [
        { id: "j3", kind: "usage", action: "report_analysis", credits: -2, account: "user", patient_id: PID, created_at: "2026-12-29T05:00:00Z", refund_of: null, refunded: false, expires_at: null },
        { id: "j1", kind: "registration", action: null, reference: "registration", credits: 50, account: "user", patient_id: null, created_at: "2026-11-30T12:00:00Z", refund_of: null, refunded: false, expires_at: "2027-11-30T12:00:00Z" },
      ],
    }),
  );
  await page.route("**/api/v2/subscriptions", (route: Route) =>
    json(route, 200, { current: { plan_code: "b2c_free", kind: "individual", status: "default", price_paise: 0 }, plans: [{ code: "b2c_free", name: "Free", kind: "individual", price_paise: 0, monthly_allowance: 30, members: null, features: {} }], free: true, paid_plans: false, payments: "mock_test_mode" }),
  );
  await page.route("**/api/v2/auth/mfa/verify", async (route: Route) => {
    state.mfa += 1;
    return route.fallback();
  });
  await page.route("**/api/v2/admin/**", (route: Route) => {
    const req = route.request();
    const path = pathOf(req);
    if (path === "/admin/overview") return json(route, 200, { tenant: { id: PLATFORM, name: "MedBridge platform", kind: "platform", status: "active", is_synthetic: true, parent_name: null }, roles: ["platform_admin"], platform: true, members: 2, open_invites: 0, clinics: 0, doctors: { verified: 1 }, appointments_today: 0, checked_in_today: 0, tenants: 5, break_glass_waiting: 0, break_glass_to_review: 0 });
    if (path === "/admin/flags") return json(route, 200, { environment: "test", editable: true, items: [] });
    if (path === "/admin/feature-requests") return json(route, 200, { items: [] });
    if (path === "/admin/pricing/versions" && req.method() === "GET") return json(route, 200, { items: state.versions });
    if (path === "/admin/pricing/versions" && req.method() === "POST") {
      // the API asks for a fresh code on every price change (step-up): refused until the dialog verified one
      if (state.mfa < 2) return json(route, 403, { error: "step_up_required", message: "Confirm it is you." });
      const b = req.postDataJSON() as { config: typeof CONFIG; note: string };
      state.creates.push(b);
      state.versions = [{ id: "v3", version: 3, status: "draft", config: b.config, note: b.note, created_at: "2026-12-29T06:00:00Z", approved_at: null, retired_at: null, mine: true }, ...state.versions];
      return json(route, 201, { id: "v3", version: 3, status: "draft" });
    }
    if (path === "/admin/pricing/versions/v2/approve") {
      state.approves += 1;
      if (state.mfa < 2) return json(route, 403, { error: "step_up_required", message: "Confirm it is you." });
      state.versions = state.versions.map((v) => (v.id === "v2" ? { ...v, status: "live", approved_at: "2026-12-29T06:00:00Z" } : v.id === "v1" ? { ...v, status: "retired", retired_at: "2026-12-29T06:00:00Z" } : v));
      return json(route, 200, { id: "v2", version: 2, status: "live", retired: 1 });
    }
    return json(route, 404, { error: "not_found", message: "not found" });
  });
}

async function signInPatient(page: Page) {
  await page.goto("./patient.html");
  await page.getByTestId("signin-email").fill("asha.patient@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 30_000 });
}
async function signInPlatformAdmin(page: Page) {
  await page.goto("./admin.html");
  await page.getByTestId("signin-email").fill("platform.admin@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await page.getByTestId("mfa-code").fill(TOTP);
  await page.getByTestId("mfa-verify").click();
  await expect(page.getByTestId("ws-chip")).toHaveText("Platform admin", { timeout: 30_000 });
}

async function signInFamily(page: Page) {
  // Meena helps Asha (synthetic): the family workspace with one person
  const people = [{ id: "l1", patient_id: PID, relationship: "mother", scopes: ["view_reports", "book_appointments"], status: "active", is_nri: false, invited_at: "Mon 2026-11-30 6:00 PM CST (UTC-06:00)", show_name: true, name: "Asha (synthetic)", next_appointment: null }];
  await page.route("**/api/v2/workspaces/family", (route: Route) => json(route, 200, { workspace: "family", tenant_id: PLATFORM, roles: ["family_member", "patient"], people: people.map((p) => ({ id: p.id, patient_id: p.patient_id, relationship: p.relationship, scopes: p.scopes, status: "active", is_nri: false })) }));
  await page.route("**/api/v2/family/**", (route: Route) => json(route, 200, { items: people }));
  await page.goto("./family.html");
  await page.getByTestId("signin-email").fill("meena.family@example.test");
  await page.getByTestId("signin-send").click();
  await page.getByTestId("signin-code").fill(CODE);
  await page.getByTestId("signin-verify").click();
  await expect(page.getByTestId("fam-open")).toHaveCount(1, { timeout: 30_000 });
}

test.describe("P5.C credits, against the HTTP client", () => {
  test("credits off: no My credits tile, no Credits and pricing, and no credits request", async ({ page }) => {
    const state = fresh(false);
    await creditsApi(page, state);
    await signInPatient(page);
    // saas-int: the P5.3 module registry (P5.C was written against the six-tile Home): the four always modules in the owner's order
    await expect.poll(() => page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.map((x) => x.getAttribute("data-testid")))).toEqual(["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"]);
    await expect(page.getByTestId("pa-tile-credits")).toHaveCount(0);
    await signInPlatformAdmin(page);
    await openTab(page, "flags");
    await expect(page.getByTestId("page-title")).toBeVisible();
    await expect(page.getByTestId("prc-admin")).toHaveCount(0);
    expect(state.asked).toEqual([]);
  });

  test("the person opens My credits from Home: balance, plan at ₹0, Buy disabled (payments off), what never needs credits, history", async ({ page }) => {
    const state = fresh();
    await creditsApi(page, state);
    await signInPatient(page);
    // saas-int: the P5.3 module registry: the four always modules, then My Credits and Subscription in its owner place (last)
    await expect.poll(() => page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.map((x) => x.getAttribute("data-testid")))).toEqual(["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book", "pa-tile-credits"]);
    await page.getByTestId("pa-tile-credits").click();
    await expect(page.getByTestId("cr-screen")).toBeVisible();
    await expect(page.getByTestId("cr-balance-value")).toHaveText("48 credits");
    await expect(page.getByTestId("cr-plan-row")).toContainText("Free plan");
    await expect(page.getByTestId("cr-plan-price")).toHaveText("Price: ₹0");
    const buy = page.getByTestId("cr-buy");
    await expect(buy).toBeDisabled();
    await expect(page.getByTestId("cr-payments-off")).toContainText("Payments are off during the pilot.");
    expect(layoutPx((await buy.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId("cr-expiring")).toHaveText(["20 credits end on 1 February 2027"]);
    await expect(page.getByTestId("cr-never-item")).toHaveText(["Emergency guidance", "Safety information", "Opening your health records", "Booking a visit"]);
    await expect(page.getByTestId("cr-move-amount")).toHaveText(["-2", "+50"]);
    await expect(page.getByTestId("cr-move").first()).toContainText("Used for Report explained");
    await expect(page.locator("body")).not.toContainText(/[\u2013\u2014]/);
    await buy.click({ force: true }); // a disabled button sends nothing
    expect(state.asked.filter((a) => !a.startsWith("GET "))).toEqual([]);
    expect(state.asked).toEqual(expect.arrayContaining(["GET /credits/balance", "GET /subscriptions"]));
  });

  test("Platform Admin: Approve only another admin's draft, after a fresh code; a new draft keeps the never-blocked actions at 0", async ({ page }) => {
    const state = fresh();
    await creditsApi(page, state);
    await signInPlatformAdmin(page);
    await openTab(page, "flags");
    await expect(page.getByTestId("prc-admin")).toBeVisible();
    await expect(page.getByTestId("prc-pilot")).toContainText("₹0");
    await expect(page.getByTestId("prc-status-1")).toHaveText("Live");
    await expect(page.getByTestId("prc-v-1")).toContainText("Made on 28 December 2026");
    await page.getByTestId("prc-approve-2").click();
    await expect(page.getByTestId("stepup-dialog")).toBeVisible();
    await page.getByTestId("stepup-code").fill(TOTP);
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("prc-msg")).toHaveText("Price list 2 is live.");
    await expect(page.getByTestId("prc-status-2")).toHaveText("Live");
    await expect(page.getByTestId("prc-status-1")).toHaveText("Retired");
    expect(state.approves).toBe(2);
    // a new draft from the live list (now version 2)
    await page.getByTestId("prc-new").click();
    await expect(page.getByTestId("prc-input-action:booking")).toHaveCount(0);
    await page.getByTestId("prc-input-action:report_analysis").fill("3");
    await page.getByTestId("prc-note").fill("Report help costs 3 (synthetic)");
    await page.getByTestId("prc-save").click();
    await expect(page.getByTestId("prc-msg")).toHaveText("Draft 3 saved. A second Platform Admin must approve it.");
    expect(state.creates).toHaveLength(1);
    expect(state.creates[0].note).toBe("Report help costs 3 (synthetic)");
    expect(state.creates[0].config.actions.report_analysis).toBe(3);
    expect(state.creates[0].config.monthly_allowance).toBe(40);
    for (const a of CONFIG.never_blocked) expect(state.creates[0].config.actions[a as keyof typeof CONFIG.actions]).toBe(0);
    expect(Object.values(state.creates[0].config.plans).every((p) => p.price_paise === 0)).toBe(true);
    await expect(page.getByTestId("prc-waiting-3")).toBeVisible();
    await expect(page.getByTestId("prc-approve-3")).toHaveCount(0);
    for (const b of await page.getByTestId("prc-admin").getByRole("button").all()) expect(layoutPx((await b.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  });
  test("a family member: no My credits entry and no credits request while credits are off", async ({ page }) => {
    const state = fresh(false);
    await creditsApi(page, state);
    await signInFamily(page);
    await openTab(page, "profile");
    await expect(page.getByTestId("fam-profile")).toBeVisible();
    await expect(page.getByTestId("fam-profile-credits")).toHaveCount(0);
    expect(state.asked).toEqual([]);
  });

  test("a family member opens My credits from Profile while credits are on, and goes back to Profile", async ({ page }) => {
    const state = fresh();
    await creditsApi(page, state);
    await signInFamily(page);
    await openTab(page, "profile");
    await expect(page.getByTestId("fam-profile-credits")).toContainText("My credits");
    expect(state.asked).toEqual([]); // nothing is read until the member opens it
    await page.getByTestId("fam-profile-credits").click();
    await expect(page.getByTestId("cr-screen")).toBeVisible();
    await expect(page.getByTestId("cr-balance-value")).toHaveText("48 credits");
    await expect(page.getByTestId("cr-buy")).toBeDisabled();
    await expect(page.getByTestId("cr-never-item")).toHaveText(["Emergency guidance", "Safety information", "Opening your health records", "Booking a visit"]);
    expect(state.asked.filter((a) => !a.startsWith("GET "))).toEqual([]);
    expect(state.asked).toEqual(expect.arrayContaining(["GET /credits/balance"]));
    await page.getByTestId("pa-back").click();
    await expect(page.getByTestId("fam-profile")).toBeVisible();
  });
});
