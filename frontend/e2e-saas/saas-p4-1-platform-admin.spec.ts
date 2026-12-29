// P4.1 Platform Admin dashboards (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 1,
// recommended options) end to end. Part 1 on the demo environment build (PGlite with the real migrations,
// 0057 included, and the synthetic seed): the Directory group (Accounts, Applications, Organisations, Doctor
// checks) with server-side search, status chips and counts read through adm_platform_list; the approve or
// reject block on Applications and no longer in Platform team. Part 2 on the production build against the auth
// stand-in API (authStandIn.ts) plus a stand-in for the three P4.1 routes: the Public registration card asks
// for a reason and the authenticator code and sends exactly { on, reason }; the server setting always wins;
// Service status lists each service with no keys or addresses. Synthetic @example.test people only.
import { expect, type Page, type Route, test } from "@playwright/test";
import { type Api, api, googleCode, PAGE, PASSWORD } from "./authStandIn";
import { navLabels, openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function startDemo(page: Page, persona: "padmin1" | "clinicadmin") {
  await page.goto(DEMO);
  await page.getByTestId("start-demo").click();
  await page.goto(`${DEMO}#/w/admin`);
  await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
  if (persona === "padmin1") {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}

test.describe("P4.1 Directory on the demo environment (adm_platform_list in PGlite)", () => {
  test("platform admin: Directory holds Accounts, Applications, Organisations and Doctor checks; search, chips and counts", async ({ page }) => {
    await startDemo(page, "padmin1");
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Directory", "Emergency access", "Settings"]);
    if (await page.getByTestId("ws-nav-more").count()) throw new Error("no More button: four items fit");
    // Directory opens its first page, Accounts, with the level-2 switch naming all four
    await openTab(page, "accounts");
    await expect(page.getByTestId("page-title")).toHaveText("Accounts");
    await expect(page.getByTestId("ws-nav-directory")).toHaveAttribute("aria-current", "page");
    for (const id of ["accounts", "applications", "organisations", "doctors"]) await expect(page.getByTestId(`ws-nav-${id}`)).toBeVisible();
    const acc = page.getByTestId("p41-accounts");
    await expect(acc.getByTestId("p41-accounts-row").first()).toBeVisible();
    await expect(acc.getByTestId("p41-accounts-chip-active")).toHaveAttribute("aria-pressed", "true");
    await expect(acc.getByTestId("p41-accounts-chip-active")).toHaveText(/^Active \d+$/);
    // 44 px touch targets (PLAN.md section 3): chips, search and order
    for (const id of ["p41-accounts-chip-active", "p41-accounts-chip-all", "p41-accounts-search", "p41-accounts-sort"]) expect((await acc.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(44);
    // the demo has no server setting to show: no registration card
    await expect(page.getByTestId("p41-registration")).toHaveCount(0);
    // search: one character asks for more; two or more go to the database, names and emails only
    const total = await acc.getByTestId("p41-accounts-row").count();
    await acc.getByTestId("p41-accounts-search").fill("a");
    await expect(acc.getByTestId("p41-accounts-search-short")).toBeVisible();
    await acc.getByTestId("p41-accounts-search").fill("platform admin");
    await expect.poll(() => acc.getByTestId("p41-accounts-row").count()).toBeLessThan(total);
    for (const t of await acc.getByTestId("p41-accounts-row").allTextContents()) expect(t.toLowerCase()).toContain("platform admin");
    await acc.getByTestId("p41-accounts-search").fill("zz-no-such-person");
    await expect(acc.getByTestId("p41-accounts-none")).toBeVisible();
    await acc.getByTestId("p41-accounts-search").fill("");
    await acc.getByTestId("p41-accounts-chip-all").click();
    await expect(acc.getByTestId("p41-accounts-chip-all")).toHaveAttribute("aria-pressed", "true");
    await expect(acc.getByTestId("p41-accounts-row").first()).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // Applications: its own page, Pending first
    await openTab(page, "applications");
    await expect(page.getByTestId("page-title")).toHaveText("Applications");
    await expect(page.getByTestId("p41-applications")).toBeVisible();
    await expect(page.getByTestId("p41-applications-chip-pending")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("p41-applications-tiles")).toBeVisible();

    // Organisations: the list above the existing page (Add organisation still there)
    await openTab(page, "organisations");
    await expect(page.getByTestId("p41-clinics").getByTestId("p41-clinics-row").first()).toBeVisible();
    await expect(page.getByTestId("p41-clinics")).not.toContainText("MedBridge platform");
    await expect(page.getByTestId("org-row").first()).toBeVisible();

    // Doctor checks: all doctors, Waiting first, above the two-person checks
    await openTab(page, "doctors");
    await expect(page.getByTestId("p41-doctors-chip-waiting")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("p41-doctors-chip-verified").click();
    // the Waiting rows stay on screen (aria-busy) until the Verified page answers; then every row is Verified
    await expect.poll(async () => { const st = await page.getByTestId("p41-doctors-status").allTextContents(); return st.length > 0 && st.every((x) => x === "Verified") ? "all verified" : st.join(","); }).toBe("all verified");
    await expect(page.getByTestId("p41-doctors-rows")).toHaveAttribute("aria-busy", "false");
    for (const s of await page.getByTestId("p41-doctors-status").allTextContents()) expect(s).toBe("Verified");
    await expect(page.getByTestId("doctor-row").first()).toBeVisible();

    // Platform team no longer holds the approve or reject block
    await openTab(page, "members");
    await expect(page.getByTestId("member-row").first()).toBeVisible();
    await expect(page.getByTestId("applications")).toHaveCount(0);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("clinic admin and platform auditor get no Directory lists", async ({ page }) => {
    await startDemo(page, "clinicadmin");
    await expect(page.getByTestId("ws-nav").locator('[data-nav-children~="accounts"]')).toHaveCount(0);
    await expect(page.getByTestId("ws-nav-accounts")).toHaveCount(0);
    // the same demo, another person: the auditor of the platform
    await page.getByTestId("demo-persona").selectOption("auditor");
    await expect(page.getByTestId("ws-user")).toContainText(/Auditor/i, { timeout: 45_000 });
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Doctor checks", "Activity log"]);
    await expect(page.getByTestId("ws-nav-accounts")).toHaveCount(0);
    await expect(page.getByTestId("ws-nav-applications")).toHaveCount(0);
    await openTab(page, "doctors");
    await expect(page.getByTestId("p41-doctors")).toHaveCount(0);
  });
});

// ------------------------------------------------------------------ part 2: production build, stand-in API
const TOTP = "135790";
async function signIn(page: Page, S: Api, email: string) {
  await page.goto("./signin.html");
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill(PASSWORD);
  await page.getByTestId("auth-submit").click();
  await googleCode(page, S, email);
}
/** Stand-in for GET and PUT /admin/platform/registration, GET /admin/platform/providers and the lists. */
async function p41Api(page: Page, opt: { serverOpen: boolean }) {
  const R = { switch: true, stepped: false, puts: [] as unknown[], reads: [] as string[] };
  const view = () => ({
    env: "pilot",
    editable: true,
    server: { open_pilot: opt.serverOpen, invite_pilot: true, pilot_open: opt.serverOpen, ends_at: "2027-01-26T18:29:00Z" },
    switch: R.switch,
    effective: opt.serverOpen && R.switch,
    reason: !opt.serverOpen ? "server_off" : R.switch ? "open" : "switch_off",
    limits: { total: 3, max: 100, today: 1, daily_max: 20, day_zone: "Asia/Kolkata" },
    email: null,
  });
  const json = (route: Route, status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
  await page.route("**/api/v2/auth/mfa/verify", async (route) => {
    const body = route.request().postDataJSON() as { code?: string };
    if (body?.code !== TOTP) return json(route, 400, { error: "mfa_invalid", message: "That code is not right." });
    R.stepped = true;
    return json(route, 200, { access_token: "a3", csrf_token: "c3", aal: "aal2", mfa: "done" });
  });
  await page.route("**/api/v2/admin/platform/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    R.reads.push(`${req.method()} ${path}`);
    if (path === "/admin/platform/registration" && req.method() === "GET") return json(route, 200, view());
    if (path === "/admin/platform/registration" && req.method() === "PUT") {
      if (!R.stepped) return json(route, 403, { error: "step_up_required", message: "Please enter your authenticator code again." });
      const body = req.postDataJSON() as { on: boolean; reason: string };
      R.puts.push(body);
      R.switch = body.on;
      return json(route, 200, view());
    }
    if (path === "/admin/platform/providers")
      return json(route, 200, {
        env: "pilot",
        items: [
          { slot: "llm", service: 1, service_name: "AI assistant", interface: "LlmProvider", adapter: "groq", status: "working", activation: "free", available: true, capabilities: { runs_on: "external" }, reason: "" },
          { slot: "sms", service: 2, service_name: "Text messages", interface: "SmsProvider", adapter: "none", status: "needs_paid_activation", activation: "paid", available: false, capabilities: {}, reason: "Needs a paid plan." },
        ],
        counts: { working: 1, needs_paid_activation: 1 },
        unavailable: 1,
      });
    if (path.startsWith("/admin/platform/lists/"))
      return json(route, 200, { kind: path.split("/").pop(), status: "active", items: [], counts: { total: 0, active: 0, suspended: 0 }, next_cursor: null });
    return json(route, 404, { error: "not_found", message: "not found" });
  });
  return R;
}

test.describe("P4.1 Public registration and Service status (production build, stand-in API)", () => {
  test("closing new sign-ups asks for a reason and the authenticator code, then shows Closed by the admin switch", async ({ page }) => {
    const S = await api(page);
    S.add("platform admin", "padmin.p41@example.test");
    const R = await p41Api(page, { serverOpen: true });
    await signIn(page, S, "padmin.p41@example.test");
    await expect(page).toHaveURL(PAGE["platform admin"]);
    await openTab(page, "accounts");
    const card = page.getByTestId("p41-registration");
    await expect(card.getByTestId("p41-reg-effective")).toHaveText("Open");
    await expect(card.getByTestId("p41-reg-limits")).toContainText("Accounts 3 of 100");
    await card.getByTestId("p41-reg-toggle").click();
    await card.getByTestId("p41-reg-reason-input").fill("no");
    await card.getByTestId("p41-reg-yes").click();
    await expect(card.getByTestId("p41-reg-reason-error")).toBeVisible();
    expect(R.puts).toEqual([]);
    await card.getByTestId("p41-reg-reason-input").fill("Pause during the review week");
    await card.getByTestId("p41-reg-yes").click();
    await expect(page.getByTestId("stepup-dialog")).toBeVisible();
    // the stand-in server offers the emailed code first (pilot email sign-in); this admin uses the authenticator app
    await expect(page.getByTestId("stepup-switch")).toHaveText("Use my authenticator app instead");
    await page.getByTestId("stepup-switch").click();
    await expect(page.getByTestId("stepup-switch")).toHaveText("Email me a code instead");
    await page.getByTestId("stepup-code").fill(TOTP);
    await page.getByTestId("stepup-submit").click();
    await expect(page.getByTestId("stepup-dialog")).toHaveCount(0);
    await expect(card.getByTestId("p41-reg-ok")).toHaveText("New sign-ups are closed.");
    expect(R.puts).toEqual([{ on: false, reason: "Pause during the review week" }]);
    await expect(card.getByTestId("p41-reg-switch")).toHaveText("Off");
    await expect(card.getByTestId("p41-reg-effective")).toHaveText("Closed");
    await expect(card.getByTestId("p41-reg-reason")).toHaveText("Closed by the admin switch.");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("the server setting wins over the switch; Service status shows no keys or addresses", async ({ page }) => {
    const S = await api(page);
    S.add("platform admin", "padmin.p41b@example.test");
    await p41Api(page, { serverOpen: false });
    await signIn(page, S, "padmin.p41b@example.test");
    await expect(page).toHaveURL(PAGE["platform admin"]);
    await openTab(page, "accounts");
    const card = page.getByTestId("p41-registration");
    await expect(card.getByTestId("p41-reg-switch")).toHaveText("On");
    await expect(card.getByTestId("p41-reg-effective")).toHaveText("Closed");
    await expect(card.getByTestId("p41-reg-reason")).toHaveText("Closed by the server setting. The admin switch cannot open it.");
    await openTab(page, "flags");
    const prov = page.getByTestId("p41-providers");
    await expect(prov.getByTestId("p41-providers-summary")).toHaveText("1 working, 0 test stand-ins, 1 need paid activation, 1 not available.");
    await expect(prov.getByTestId("p41-provider-llm")).toHaveText("Available");
    await expect(prov.getByTestId("p41-provider-sms")).toHaveText("Not available");
    expect(await prov.textContent()).not.toMatch(/https?:|key=|secret|token/i);
  });
});
