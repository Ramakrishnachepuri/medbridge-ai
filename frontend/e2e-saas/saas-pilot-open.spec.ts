// Open pilot and pilot email code sign-in (owner, 2026-12-27; SAAS_FLAG_OPEN_PILOT, SAAS_FLAG_EMAIL_CODE_SIGNIN).
// Production build (dist-demo) against a mocked /api/v2 that keeps state the way the API does (accounts, sign-in
// flows, one-time codes, the open pilot limits, the email budget and the 5-minute step-up window) and a captured
// mailbox for the codes. Google is a stand-in that sends the browser straight back (nothing reaches Google).
// The server-side rules themselves (limits under the advisory lock, the India day, the email budget, the 0029
// rule, single-use codes) are covered by backend/tests_saas/test_pilot_open.py and test_pilot_email_code.py on
// a real PostgreSQL; this file checks what a person sees and sends in every workspace, on every project.
// Synthetic @example.test people only.
import { expect, type Page, type Route, test } from "@playwright/test";
import { openTab } from "./nav";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const PASSWORD = "synthetic-pass-123";
const TOTP = "135790";
const END = "2027-01-26T18:29:00Z"; // 2027-01-26 23:59 IST
const MIN = 60_000;
type M = { tenant_id: string; tenant_name: string; tenant_kind: string; role: string; scope: string };
const plat = (role: string): M => ({ tenant_id: PLATFORM, tenant_name: "MedBridge", tenant_kind: "platform", role, scope: "tenant" });
const clin = (role: string): M => ({ tenant_id: CLINIC, tenant_name: "Synthetic City Clinic", tenant_kind: "clinic", role, scope: "tenant" });

type Kind = "patient" | "family" | "doctor" | "clinic admin" | "platform admin" | "applicant";
interface Acct {
  id: string;
  email: string;
  name: string;
  kind: Kind;
  staff: boolean;
  totp: boolean;
  workspaces: string[];
  memberships: M[];
  notice: boolean;
  joined: string;
  created_at: string;
  last_sign_in: string | null;
  status: string;
}
const ROLE: Record<Exclude<Kind, "applicant">, { workspaces: string[]; memberships: M[]; staff: boolean }> = {
  patient: { workspaces: ["patient"], memberships: [plat("patient")], staff: false },
  family: { workspaces: ["family"], memberships: [plat("family_member")], staff: false },
  doctor: { workspaces: ["doctor"], memberships: [clin("doctor")], staff: true },
  "clinic admin": { workspaces: ["admin"], memberships: [clin("tenant_admin")], staff: true },
  "platform admin": { workspaces: ["admin"], memberships: [plat("platform_admin")], staff: true },
};
const PAGE: Record<Kind, RegExp> = { patient: /\/patient\.html/, family: /\/family\.html/, doctor: /\/doctor\.html/, "clinic admin": /\/admin\.html/, "platform admin": /\/admin\.html/, applicant: /\/patient\.html/ };

interface Flow {
  id: string;
  email: string;
  purpose: "login" | "register" | "stepup";
  codes: { code: string; at: number; used: boolean }[];
  tries: number;
  reg?: { name: string; intent?: string; via: "email" | "google" };
}

/** The mocked API with its own clock (S.now): a test moves time with S.advance, never the browser's clock. */
async function pilotApi(page: Page, opt: { open?: boolean; closedAfterLoad?: boolean; total?: number; today?: number; ipUsed?: number; googleEmail?: string; slowVerifyMs?: number } = {}) {
  const S = {
    now: Date.parse("2026-12-28T05:00:00Z"),
    open: opt.open ?? true,
    accounts: new Map<string, Acct>(),
    mailbox: [] as { to: string; code: string; at: number }[],
    flows: new Map<string, Flow>(),
    seq: 0,
    open_total: opt.total ?? 0,
    open_today: opt.today ?? 0,
    max: 100,
    daily: 20,
    ip_used: opt.ipUsed ?? 0,
    email: { today: 0, month: 0, budget: 90, reserve: 15, guard: 2700, cap: 3000 },
    session: null as string | null,
    stepupAt: 0,
    googleEmail: opt.googleEmail ?? "new.google@example.test",
    googleState: new Map<string, { intent?: string; invite: string }>(),
    calls: [] as { method: string; path: string; body: unknown }[],
    revoked: [] as string[],
    missing: [] as string[],
    advance(ms: number) {
      S.now += ms;
    },
    add(kind: Kind, email: string, extra: Partial<Acct> = {}) {
      const r = kind === "applicant" ? { workspaces: [], memberships: [], staff: false } : ROLE[kind];
      const a: Acct = { id: `u${++S.seq}`, email, name: `${kind} Synthetic`, kind, totp: false, notice: true, joined: "allowlist_email", created_at: new Date(S.now - 86_400_000).toISOString(), last_sign_in: null, status: "active", ...r, ...extra };
      S.accounts.set(email, a);
      return a;
    },
    /** The newest code emailed to this address (the captured mailbox). */
    codeFor(email: string) {
      const m = S.mailbox.filter((x) => x.to === email).at(-1);
      if (!m) throw new Error(`no code emailed to ${email}`);
      return m.code;
    },
  };
  const opts = () => ({
    google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" },
    registration: "invite",
    password_sign_in: true,
    password_reset: true,
    patient_onboarding: false,
    professional_onboarding: true,
    applications: { doctor: true, clinic: true },
    invite_pilot: S.open,
    open_pilot: S.open,
    open_pilot_until: S.open ? END : null,
    turnstile: false,
    email_code_signin: true,
    passkeys: { enabled: false, rp_id: null },
    google_calendar: false,
    google_meet: false,
    video_fallback: "none",
  });
  /** The email budget (mailer._take_budget): staff codes may use the reserve; everything else the shared pool. */
  const takeEmail = (staff: boolean): boolean => {
    const e = S.email;
    const dayLimit = staff ? e.budget : e.budget - e.reserve;
    const monthLimit = staff ? e.cap : e.guard;
    if (e.month >= monthLimit || e.today >= dayLimit) return false;
    e.today += 1;
    e.month += 1;
    return true;
  };
  const sendCode = (fl: Flow, staff: boolean): { status: number; body: unknown } | null => {
    const last = fl.codes.at(-1);
    if (last && S.now - last.at < MIN) {
      // login latency (2026-12-27, accounts.code_pace): the code sent under a minute ago is still good, so a second
      // request is idempotent (success, no second email); a used or locked one still waits (code_wait)
      if (!last.used && fl.tries < 5) return { status: 200, body: { ok: true, expires_in: 600, resend_after: Math.ceil((MIN - (S.now - last.at)) / 1000), already_sent: true } };
      return { status: 429, body: { error: "code_wait", message: "Please wait a minute before asking for a new code." } };
    }
    const recent = S.mailbox.filter((m) => m.to === fl.email && S.now - m.at < 15 * MIN).length;
    if (recent >= 3) return { status: 429, body: { error: "rate_limited", message: "Too many tries." } };
    if (!takeEmail(staff)) return { status: 503, body: { error: "codes_used_up", message: "Sign-in codes are used up." } };
    for (const c of fl.codes) c.used = true;
    const code = String(100000 + ((S.seq * 7919 + S.mailbox.length * 104729) % 900000));
    S.seq += 1;
    fl.codes.push({ code, at: S.now, used: false });
    S.mailbox.push({ to: fl.email, code, at: S.now });
    return null;
  };
  const checkCode = (fl: Flow, code: string): { status: number; body: unknown } | null => {
    if (fl.tries >= 5) return { status: 400, body: { error: "code_locked", message: "Too many wrong tries." } };
    const c = fl.codes.find((x) => !x.used);
    if (!c) return { status: 400, body: { error: "code_expired", message: "Expired." } };
    if (S.now - c.at > 10 * MIN) return { status: 400, body: { error: "code_expired", message: "Expired." } };
    if (c.code !== code) {
      fl.tries += 1;
      return fl.tries >= 5 ? { status: 400, body: { error: "code_locked", message: "Too many wrong tries." } } : { status: 400, body: { error: "code_invalid", message: "That code is not right." } };
    }
    c.used = true;
    return null;
  };
  const openRefusal = (): string | null => (!S.open ? "open_pilot_closed" : S.open_total >= S.max ? "open_pilot_full" : S.open_today >= S.daily ? "open_pilot_today_full" : S.ip_used >= 5 ? "rate_limited" : null);
  const newFlow = (email: string, purpose: Flow["purpose"], reg?: Flow["reg"]): Flow => {
    const fl: Flow = { id: `f${++S.seq}`, email, purpose, codes: [], tries: 0, reg };
    S.flows.set(fl.id, fl);
    return fl;
  };
  const verifyStep = (a: Acct) => {
    const fl = newFlow(a.email, "login");
    return { step: "verify", flow_id: fl.id, methods: a.totp ? ["totp", "email_code"] : ["email_code"], reasons: ["email_code_signin"], expires_in: 600 };
  };
  const createOpen = (email: string, name: string, via: "email" | "google", intent?: string) => {
    const a = S.add(intent ? "applicant" : "patient", email, { name: name || "New Synthetic", notice: false, joined: via === "google" ? "open_google" : "open_email", created_at: new Date(S.now).toISOString() });
    S.open_total += 1;
    S.open_today += 1;
    S.ip_used += 1;
    return a;
  };
  const me = () => (S.session ? [...S.accounts.values()].find((a) => a.id === S.session) ?? null : null);

  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const ctype = req.headers()["content-type"] ?? "";
    const body = (["POST", "PUT"].includes(req.method()) && ctype.startsWith("application/json") ? req.postDataJSON() : null) as Record<string, string> | null;
    S.calls.push({ method: req.method(), path, body });
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    const answer = (r: { status: number; body: unknown }) => json(r.status, r.body);
    const meOf = (a: Acct) => ({ user_id: a.id, display_name: a.name, aal: "aal2", mfa_required: a.staff, mfa_satisfied: true, workspaces: a.workspaces, memberships: a.memberships });
    // login latency (2026-12-27): a finished sign-in and /auth/resume carry GET /me's answer, as the API does
    const signedIn = (a: Acct) => {
      S.session = a.id;
      a.last_sign_in = new Date(S.now).toISOString();
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal2", mfa: "done", me: meOf(a) });
    };
    if (path === "/auth/resume") {
      const a = me();
      return a ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me: meOf(a) }) : json(401, { error: "no_session", message: "Please sign in." });
    }
    if (path === "/auth/options") return json(200, opts());
    if (path === "/auth/session") return S.session ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return S.session ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" }) : json(401, { error: "invalid_refresh", message: "Please sign in." });
    if (path === "/auth/logout") return (S.session = null), json(200, { ok: true });
    if (path === "/auth/password/login") {
      const a = S.accounts.get(String(body?.email).toLowerCase());
      if (!a || body?.password !== PASSWORD || a.status !== "active") return json(401, { error: "invalid_login", message: "x" });
      return json(200, verifyStep(a));
    }
    if (path === "/auth/login/email-code") {
      const fl = S.flows.get(String(body?.flow_id));
      if (!fl) return json(400, { error: "flow_invalid", message: "x" });
      const a = S.accounts.get(fl.email);
      const r = sendCode(fl, !!a?.staff);
      return r ? answer(r) : json(200, { ok: true });
    }
    if (path === "/auth/login/verify") {
      if (opt.slowVerifyMs) await new Promise((r) => setTimeout(r, opt.slowVerifyMs)); // a waking service
      const fl = S.flows.get(String(body?.flow_id));
      const a = fl && S.accounts.get(fl.email);
      if (!fl || !a) return json(400, { error: "flow_invalid", message: "x" });
      if (body?.method === "totp") return a.totp && body.code === TOTP ? signedIn(a) : json(400, { error: "code_invalid", message: "x" });
      const r = checkCode(fl, String(body?.code));
      return r ? answer(r) : signedIn(a);
    }
    if (path === "/auth/register/start") {
      if (body?.invite === "inv-platform-admin") return json(403, { error: "platform_admin_locked", message: "x" });
      if (!body?.accept_terms) return json(400, { error: "terms_required", message: "x" });
      const email = String(body.email).toLowerCase();
      if (!body.invite) {
        const no = openRefusal();
        if (no) return json(no === "open_pilot_closed" ? 403 : 429, { error: no, message: "x" });
      }
      const fl = newFlow(email, "register", { name: String(body.display_name ?? ""), intent: body.intent || undefined, via: "email" });
      const r = sendCode(fl, false);
      return r ? answer(r) : json(200, { flow_id: fl.id, expires_in: 600, message: "" });
    }
    if (path === "/auth/register/verify") {
      const fl = S.flows.get(String(body?.flow_id));
      if (!fl?.reg) return json(400, { error: "flow_invalid", message: "x" });
      const r = checkCode(fl, String(body?.code));
      if (r) return answer(r);
      const a = createOpen(fl.email, fl.reg.name, "email", fl.reg.intent);
      S.session = a.id;
      a.last_sign_in = new Date(S.now).toISOString();
      return json(200, { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" });
    }
    if (path === "/auth/google/start") {
      const no = body?.accept_terms && !body?.invite ? openRefusal() : null;
      if (no) return json(no === "open_pilot_closed" ? 403 : 429, { error: no, message: "x" });
      const state = `state-synthetic-${String(++S.seq).padStart(4, "0")}`;
      S.googleState.set(state, { intent: body?.intent || undefined, invite: String(body?.invite ?? "") });
      return json(200, { auth_url: `https://accounts.google.com/o/oauth2/v2/auth?client_id=e2e&response_type=code&state=${state}&code_challenge_method=S256` });
    }
    if (path === "/auth/google/callback") {
      const st = S.googleState.get(String(body?.state));
      if (!st) return json(400, { error: "google_invalid", message: "x" });
      S.googleState.delete(String(body?.state));
      let a = S.accounts.get(S.googleEmail);
      if (!a) {
        const no = openRefusal();
        if (no) return json(no === "open_pilot_closed" ? 403 : 429, { error: no, message: "x" });
        a = createOpen(S.googleEmail, "Google Synthetic", "google", st.intent);
      }
      return json(200, verifyStep(a));
    }
    if (path === "/auth/stepup/email-code") {
      const a = me();
      if (!a) return json(401, { error: "unauthenticated", message: "x" });
      const fl = S.flows.get(`stepup-${a.id}`) ?? { id: `stepup-${a.id}`, email: a.email, purpose: "stepup" as const, codes: [], tries: 0 };
      S.flows.set(fl.id, fl);
      const r = sendCode(fl, a.staff);
      return r ? answer(r) : json(200, { ok: true, expires_in: 600 });
    }
    if (path === "/auth/stepup/email-verify") {
      const a = me();
      const fl = a && S.flows.get(`stepup-${a.id}`);
      if (!a || !fl) return json(400, { error: "code_invalid", message: "x" });
      const r = checkCode(fl, String(body?.code));
      if (r) return answer(r);
      S.stepupAt = S.now;
      return json(200, { ok: true, aal: "aal2" });
    }
    const a = me();
    if (!a) return json(401, { error: "unauthenticated", message: "Please sign in." });
    if (path === "/me") return json(200, meOf(a));
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: !a.notice, version: "pilot-2026-12-27" });
    if (path === "/me/pilot/accept") return body?.version === "pilot-2026-12-27" ? ((a.notice = true), json(200, { ok: true })) : json(400, { error: "notice_version", message: "x" });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/onboarding" && a.kind === "applicant") return json(200, { email: a.email, mfa_enrolled: false, drafts: {}, applications: [] });
    if (/^\/onboarding\/(doctor|clinic)\/documents$/.test(path) && a.kind === "applicant") return json(200, { items: [] });
    if (path === "/workspaces/admin" && a.kind === "platform admin") return json(200, { workspace: "admin", tenant_id: PLATFORM, roles: ["platform_admin"], appointments: [], member_count: 1 });
    if (path === "/admin/overview" && a.kind === "platform admin")
      return json(200, { tenant: { id: PLATFORM, name: "MedBridge", kind: "platform", status: "active", is_synthetic: false, parent_name: null }, roles: ["platform_admin"], platform: true, members: 1, open_invites: 0, clinics: 0, doctors: {}, appointments_today: 0, checked_in_today: 0, no_show_today: null, open_today: null, break_glass_waiting: 0, break_glass_to_review: 0, tenants: 1 });
    if (path === "/admin/members" && a.kind === "platform admin") return json(200, { members: [{ membership_id: "m1", user_id: a.id, display_name: a.name, email: a.email, role: "platform_admin", scope: "tenant", status: "active" }], invitations: [] });
    if (path === "/admin/pilot/accounts" && a.kind === "platform admin") {
      const rows = [...S.accounts.values()]
        .filter((x) => x.joined.startsWith("open") || x.kind === "patient" || x.kind === "applicant")
        .map((x) => ({ id: x.id, email: x.email, display_name: x.name, kind: x.kind === "applicant" ? "applicant" : "patient", status: x.status, notice_current: x.notice, joined: x.joined, created_at: x.created_at, last_sign_in: x.last_sign_in }));
      const e = S.email;
      return json(200, {
        items: rows,
        open_pilot: { on: S.open, flag: true, total: S.open_total, max: S.max, today: S.open_today, daily_max: S.daily, ends_at: END, day_zone: "Asia/Kolkata" },
        email: { budget: true, today: e.today, month: e.month, daily_budget: e.budget, shared_left: Math.max(0, e.budget - e.reserve - e.today), reserve_left: Math.max(0, e.budget - Math.max(e.today, e.budget - e.reserve)), monthly_guard: e.guard, monthly_cap: e.cap },
      });
    }
    const revoke = path.match(/^\/admin\/pilot\/accounts\/([^/]+)\/revoke$/);
    if (revoke && a.kind === "platform admin") {
      if (S.now - S.stepupAt > 5 * MIN) return json(403, { error: "step_up_required", message: "Please confirm it is you." });
      const x = [...S.accounts.values()].find((y) => y.id === revoke[1]);
      if (x) x.status = "suspended";
      S.revoked.push(revoke[1]);
      return json(200, { ok: true });
    }
    S.missing.push(path);
    return json(404, { error: "not_found", message: "not found" });
  });
  // Google's page: a stand-in that sends the browser back with a code, as Google does after a sign-in (a page that
  // moves on by itself: WebKit's route.fulfill takes no redirect status)
  await page.route("https://accounts.google.com/**", async (r) => {
    const u = new URL(r.request().url());
    const origin = new URL(page.url()).origin;
    const back = `${origin}/signin.html?code=g-${u.searchParams.get("state")}&state=${u.searchParams.get("state")}`;
    await r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>Google stand-in</title><script>location.replace(${JSON.stringify(back)})</script>` });
  });
  return S;
}

const codeScreen = (page: Page) => expect(page.getByTestId("auth-code")).toBeVisible();
/** Type a code on the sign-in code screen, press Verify and wait for the server's answer. */
async function enterCode(page: Page, code: string) {
  await page.getByTestId("auth-code").fill(code);
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/auth/login/verify"));
  await page.getByTestId("auth-verify").click();
  await answered;
}
/** Press a button that asks the server for a code and wait for its answer (the screen changes only after it).
 * The answer reaching the browser is not the page having acted on it: the app still reads the body and then sets
 * its state (the resend countdown, a message). So a test waits for that screen change (countingDown, a message)
 * before it moves the clock on: moved first, the countdown starts after the jump and waits a real minute
 * (saas-triage-r7 CI #434, Firefox: FLAKE-resend.md). */
async function askCode(page: Page, testId: string, path: string) {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path));
  await page.getByTestId(testId).click();
  await answered;
}
async function passwordStep(page: Page, email: string) {
  await expect(page.getByTestId("auth-signin")).toBeVisible();
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill(PASSWORD);
  await page.getByTestId("auth-submit").click();
}
async function acceptNotice(page: Page, S: Awaited<ReturnType<typeof pilotApi>>) {
  await expect(page.getByTestId("pilot-notice")).toBeVisible();
  await expect(page.getByTestId("pilot-notice")).toContainText("Use made-up information only");
  await page.getByTestId("pilot-accept").click();
  await expect(page.getByTestId("pilot-notice")).toHaveCount(0);
  expect(S.calls.filter((c) => c.path === "/me/pilot/accept").map((c) => c.body)).toEqual([{ version: "pilot-2026-12-27" }]);
}
const err = (page: Page, text: string | RegExp) => expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeVisible();
// P2 (2026-12-28) updates, each at least as strict (listed in /workspace/work/mbsaas/p2-ui/REPORT.md): Get started opens
// the role chooser first while doctors and clinics can apply (patientSignUp checks it and picks the patient journey);
// Send a new code waits out a 60 s countdown (checked: disabled, its words, nothing sent), and the page's clock
// (page.clock.install) moves on with the fake server's (later).
async function patientSignUp(page: Page) {
  await page.getByTestId("auth-create").click();
  await expect(page.getByTestId("auth-start-screen")).toBeVisible();
  await expect(page.getByTestId("auth-start-patient")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("auth-start-continue").click();
  await expect(page.getByTestId("auth-create-screen")).toBeVisible();
}
async function later(page: Page, S: { advance(ms: number): void }, ms: number) {
  S.advance(ms);
  await page.clock.fastForward(ms);
}
async function countingDown(page: Page, testId: string) {
  await expect(page.getByTestId(testId)).toBeDisabled();
  await expect(page.getByTestId(testId)).toHaveText(/^Send a new code in (1:00|0:[0-5]\d)$/);
}

test.describe("Open pilot: registration", () => {
  test("a patient creates an account with email: the pilot note with the end date, the emailed code, then the pilot notice", async ({ page }) => {
    const S = await pilotApi(page);
    await page.goto("./signin.html");
    await patientSignUp(page);
    await expect(page.getByTestId("auth-open-pilot")).toContainText("until 2027-01-26 (IST)");
    await expect(page.getByTestId("auth-open-pilot")).toContainText("Use made-up information only");
    await page.getByTestId("auth-name").fill("Asha Synthetic");
    await page.getByTestId("auth-create-email").fill("asha.open@example.test");
    await page.getByTestId("auth-create-password").fill(PASSWORD);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-create-submit").click();
    await expect(page.getByTestId("auth-verify-code")).toBeVisible();
    const start = S.calls.find((c) => c.path === "/auth/register/start")!.body as Record<string, unknown>;
    expect(start).toMatchObject({ email: "asha.open@example.test", invite: "", accept_terms: true });
    expect(start).not.toHaveProperty("intent");
    expect(start).not.toHaveProperty("role");
    await page.getByTestId("auth-verify-code").fill(S.codeFor("asha.open@example.test"));
    await page.getByTestId("auth-verify-submit").click();
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page, S);
    await expect(page.getByTestId("ws-header").first()).toBeVisible();
    expect(S.accounts.get("asha.open@example.test")).toMatchObject({ kind: "patient", joined: "open_email", workspaces: ["patient"] });
    expect(S.open_total).toBe(1);
  });

  test("a patient creates an account with Google: terms first, Google, the emailed code, the pilot notice, patient only", async ({ page }) => {
    const S = await pilotApi(page, { googleEmail: "ravi.google@example.test" });
    await page.goto("./signin.html");
    await patientSignUp(page);
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page.getByText("Please tick that you agree first.")).toBeVisible();
    expect(S.calls.filter((c) => c.path === "/auth/google/start")).toEqual([]);
    await page.getByTestId("auth-terms").check();
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await codeScreen(page);
    await expect(page.getByTestId("auth-code-why")).toContainText("During the pilot, every sign-in needs a code from your email");
    expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toEqual({ accept_terms: true, invite: "" });
    await enterCode(page, S.codeFor("ravi.google@example.test"));
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page, S);
    expect(S.accounts.get("ravi.google@example.test")).toMatchObject({ kind: "patient", joined: "open_google" });
    // no admin, doctor or clinic through Google sign-up: those pages say no access
    for (const p of ["doctor", "admin"]) {
      await page.goto(`./${p}.html`);
      await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
    }
  });

  test("a doctor applies with Google: an account with no role and no workspace", async ({ page }) => {
    const S = await pilotApi(page, { googleEmail: "dr.apply@example.test" });
    await page.goto("./signin.html?join=doctor");
    const join = page.getByTestId("auth-join");
    await expect(join).toBeVisible();
    await page.getByTestId("auth-join-terms").click();
    await join.getByRole("button", { name: "Continue with Google" }).click();
    await codeScreen(page);
    expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toEqual({ accept_terms: true, invite: "", intent: "doctor" });
    await enterCode(page, S.codeFor("dr.apply@example.test"));
    await expect(page).toHaveURL(PAGE.applicant);
    await acceptNotice(page, S);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    expect(S.accounts.get("dr.apply@example.test")).toMatchObject({ kind: "applicant", workspaces: [], memberships: [] });
    await page.goto("./doctor.html");
    await expect(page.getByTestId("ws-no-access")).toBeVisible();
    await expect(page.getByTestId("onb-workspace")).toBeVisible(); // the application, never the doctor workspace
    expect(S.open_total).toBe(1);
  });

  test("a clinic applies with email: an account with no role and no workspace", async ({ page }) => {
    const S = await pilotApi(page);
    await page.goto("./signin.html?join=clinic");
    await page.getByTestId("auth-join-email").click();
    await expect(page.getByTestId("auth-open-pilot")).toBeVisible();
    await page.getByTestId("auth-create-email").fill("clinic.apply@example.test");
    await page.getByTestId("auth-create-password").fill(PASSWORD);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-create-submit").click();
    await page.getByTestId("auth-verify-code").fill(S.codeFor("clinic.apply@example.test"));
    await page.getByTestId("auth-verify-submit").click();
    await expect(page).toHaveURL(PAGE.applicant);
    await acceptNotice(page, S);
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
    expect((S.calls.find((c) => c.path === "/auth/register/start")!.body as Record<string, unknown>).intent).toBe("clinic");
    expect(S.accounts.get("clinic.apply@example.test")).toMatchObject({ kind: "applicant", joined: "open_email", workspaces: [] });
    await page.goto("./admin.html");
    await expect(page.getByTestId("ws-no-access")).toBeVisible();
    await expect(page.getByTestId("onb-workspace")).toBeVisible();
  });

  test("limits: full in total, full today (India day), too many from one network; nothing is emailed", async ({ page }) => {
    const S = await pilotApi(page, { total: 100 });
    await page.goto("./signin.html");
    await patientSignUp(page);
    const fill = async (email: string) => {
      await page.getByTestId("auth-create-email").fill(email);
      await page.getByTestId("auth-create-password").fill(PASSWORD);
      await page.getByTestId("auth-terms").check();
      await page.getByTestId("auth-create-submit").click();
    };
    await fill("full@example.test");
    await err(page, "The MedBridge pilot is full, so no new accounts can be made.");
    S.open_total = 40;
    S.open_today = 20;
    await fill("today@example.test");
    await err(page, "Today's places in the MedBridge pilot are taken. Please try again tomorrow (India time).");
    S.open_today = 3;
    S.ip_used = 5;
    await fill("ip@example.test");
    await err(page, "Too many");
    // Google is refused the same way before it opens
    S.ip_used = 0;
    S.open_total = 100;
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await err(page, "The MedBridge pilot is full");
    expect(S.mailbox).toEqual([]);
    expect(S.accounts.size).toBe(0);
  });

  test("after the end date: Create an account says invite only; a create screen left open is refused with the closed words", async ({ page }) => {
    const S = await pilotApi(page);
    await page.goto("./signin.html");
    await patientSignUp(page);
    await expect(page.getByTestId("auth-open-pilot")).toBeVisible();
    S.open = false; // the end time passes while the screen is open
    await page.getByTestId("auth-create-email").fill("late@example.test");
    await page.getByTestId("auth-create-password").fill(PASSWORD);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-create-submit").click();
    await err(page, "The MedBridge pilot is closed for new accounts.");
    await page.reload();
    await expect(page.getByTestId("auth-signin")).toBeVisible();
    await expect(page.getByTestId("auth-create")).toHaveCount(0);
    await expect(page.getByTestId("auth-open-pilot")).toHaveCount(0);
    expect(S.mailbox).toEqual([]);
  });

  test("an invitation can never give platform admin while the pilot is on (the server refuses; the page says why)", async ({ page }) => {
    await pilotApi(page);
    await page.goto("./signin.html?invite=inv-platform-admin");
    await expect(page.getByTestId("auth-open-pilot")).toHaveCount(0);
    await page.getByTestId("auth-create-email").fill("would.be.admin@example.test");
    await page.getByTestId("auth-create-password").fill(PASSWORD);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-create-submit").click();
    await err(page, "Platform admin cannot be given by invitation during the pilot.");
  });
});

test.describe("Pilot email code sign-in", () => {
  for (const who of ["patient", "family", "doctor", "clinic admin", "platform admin"] as const) {
    test(`${who}: password, then the code from email, then the ${who} workspace`, async ({ page }) => {
      const S = await pilotApi(page);
      const email = `${who.replace(/ /g, ".")}@example.test`;
      S.add(who, email, { name: `${who} Synthetic` });
      await page.goto("./signin.html");
      await passwordStep(page, email);
      await codeScreen(page);
      await expect(page.getByTestId("auth-code-why")).toContainText("During the pilot, every sign-in needs a code from your email");
      expect(S.mailbox.map((m) => m.to)).toEqual([email]);
      await enterCode(page, S.codeFor(email));
      await expect(page).toHaveURL(PAGE[who]);
      await expect(page.getByTestId("ws-header").first()).toBeVisible();
      await expect(page.locator("body")).toContainText(`${who} Synthetic`);
      // staff codes may use the reserve; everyone counts against the day
      expect(S.email.today).toBe(1);
    });
  }

  test("a patient cannot open the doctor, clinic or admin workspaces", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("patient", "pat@example.test");
    await page.goto("./signin.html");
    await passwordStep(page, "pat@example.test");
    await codeScreen(page);
    await enterCode(page, S.codeFor("pat@example.test"));
    await expect(page).toHaveURL(PAGE.patient);
    for (const p of ["doctor", "admin", "family"]) {
      await page.goto(`./${p}.html`);
      await expect(page.getByTestId("ws-no-access")).toContainText("You have no access");
    }
  });

  test("a code older than 10 minutes is refused; a new one works", async ({ page }) => {
    const S = await pilotApi(page);
    await page.clock.install();
    S.add("patient", "slow@example.test");
    await page.goto("./signin.html");
    await passwordStep(page, "slow@example.test");
    await codeScreen(page);
    const old = S.codeFor("slow@example.test");
    await countingDown(page, "auth-code-resend");
    await later(page, S, 10 * MIN + 1000);
    await enterCode(page, old);
    await err(page, /expired|new code/i);
    await askCode(page, "auth-code-resend", "/auth/login/email-code");
    await expect(page.getByTestId("auth-code-resent")).toContainText("A new code is on its way. It works for 10 minutes.");
    await enterCode(page, S.codeFor("slow@example.test"));
    await expect(page).toHaveURL(PAGE.patient);
  });

  test("five wrong codes end the code: even the right one is refused after that", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("doctor", "wrong@example.test");
    await page.goto("./signin.html");
    await passwordStep(page, "wrong@example.test");
    await codeScreen(page);
    const right = S.codeFor("wrong@example.test");
    const bad = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      await enterCode(page, bad);
      await err(page, /not right|wrong/i);
    }
    await enterCode(page, bad);
    await err(page, /expired|new code/i);
    await enterCode(page, right);
    await err(page, /expired|new code/i);
    await expect(page).toHaveURL(/signin\.html/);
    expect(S.session).toBeNull();
  });

  test("resend: no second email within 60 seconds, then a new code; at most 3 codes per 15 minutes", async ({ page }) => {
    const S = await pilotApi(page);
    await page.clock.install();
    S.add("patient", "again@example.test");
    await page.goto("./signin.html");
    await passwordStep(page, "again@example.test");
    await codeScreen(page);
    // P2: inside the minute Send a new code waits (countdown), so no second email can be asked for
    await countingDown(page, "auth-code-resend");
    expect(S.calls.filter((c) => c.path === "/auth/login/email-code")).toHaveLength(1);
    expect(S.mailbox).toHaveLength(1);
    await later(page, S, 61_000);
    await askCode(page, "auth-code-resend", "/auth/login/email-code");
    await expect(page.getByTestId("auth-code-resent")).toBeVisible();
    await countingDown(page, "auth-code-resend");
    await later(page, S, 61_000);
    await askCode(page, "auth-code-resend", "/auth/login/email-code");
    // the new countdown is on screen (the page has acted on the answer) before the clock moves on
    await countingDown(page, "auth-code-resend");
    expect(S.mailbox).toHaveLength(3);
    await later(page, S, 61_000);
    await askCode(page, "auth-code-resend", "/auth/login/email-code");
    await err(page, "Too many");
    expect(S.mailbox).toHaveLength(3);
    // only the newest code works
    await enterCode(page, S.mailbox[0].code === S.mailbox[2].code ? "999999" : S.mailbox[0].code);
    await err(page, /not right|expired|new code/i);
    await enterCode(page, S.codeFor("again@example.test"));
    await expect(page).toHaveURL(PAGE.patient);
  });

  test("email budget: the shared pool is spent, a patient is told; staff still get a code from the reserve", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("patient", "pool.pat@example.test");
    S.add("platform admin", "pool.admin@example.test");
    S.email.today = 75; // 90 a day less the 15 kept for staff
    await page.goto("./signin.html");
    await passwordStep(page, "pool.pat@example.test");
    await err(page, "Sign-in codes are used up for today.");
    expect(S.mailbox).toEqual([]);
    await page.goto("./signin.html");
    await passwordStep(page, "pool.admin@example.test");
    await codeScreen(page);
    await enterCode(page, S.codeFor("pool.admin@example.test"));
    await expect(page).toHaveURL(PAGE["platform admin"]);
    expect(S.email.today).toBe(76);
  });

  test("email budget: the monthly guard stops patient codes; staff keep the reserve up to the monthly cap", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("patient", "month.pat@example.test");
    S.add("clinic admin", "month.admin@example.test");
    S.email.month = 2700;
    await page.goto("./signin.html");
    await passwordStep(page, "month.pat@example.test");
    await err(page, "Sign-in codes are used up for today.");
    await page.goto("./signin.html");
    await passwordStep(page, "month.admin@example.test");
    await codeScreen(page);
    await enterCode(page, S.codeFor("month.admin@example.test"));
    await expect(page).toHaveURL(PAGE["clinic admin"]);
  });

  test("login latency: Verifying... then Still working on a slow answer; a second press sends nothing more; the workspace opens", async ({ page }) => {
    const S = await pilotApi(page, { slowVerifyMs: 6_500 });
    S.add("patient", "slow.verify@example.test", { name: "Slow Verify" });
    await page.goto("./signin.html");
    await passwordStep(page, "slow.verify@example.test");
    await codeScreen(page);
    await page.getByTestId("auth-code").fill(S.codeFor("slow.verify@example.test"));
    await page.getByTestId("auth-verify").click();
    await expect(page.getByTestId("auth-verify")).toHaveText("Verifying...");
    await expect(page.getByTestId("auth-verify")).toBeDisabled();
    await page.getByTestId("auth-verify").click({ force: true }); // a second press while it runs
    // the line appears 5 s after the press (STILL_WORKING_MS); the stand-in answers after 6.5 s
    await expect(page.getByTestId("auth-still-working")).toContainText("Still working, MedBridge may be waking up.", { timeout: 6_000 });
    await expect(page).toHaveURL(PAGE.patient);
    await expect(page.locator("body")).toContainText("Slow Verify");
    expect(S.calls.filter((c) => c.path === "/auth/login/verify")).toHaveLength(1);
    await expect(page.locator("body")).not.toContainText("Please sign in again");
    // one resume when the sign-in page opened (no session yet) and one on the workspace page, which used the me that
    // came with it; never /auth/session or /auth/refresh
    expect(S.calls.filter((c) => c.path === "/auth/resume")).toHaveLength(2);
    expect(S.calls.filter((c) => c.path === "/auth/session" || c.path === "/auth/refresh")).toEqual([]);
    expect(S.calls.filter((c) => c.path === "/me")).toEqual([]);
    // the warm-up: exactly one call for the one sign-in page open (the code screen was on view under 4 minutes)
    expect(S.calls.filter((c) => c.path === "/health")).toHaveLength(1);
  });

  test("an authenticator stays a backup: a doctor with one signs in with it instead of an emailed code", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("doctor", "dr.totp@example.test", { totp: true });
    await page.goto("./signin.html");
    await passwordStep(page, "dr.totp@example.test");
    await codeScreen(page);
    await expect(page.getByTestId("auth-code-why")).toContainText("You can use your authenticator app instead");
    await enterCode(page, TOTP);
    await expect(page).toHaveURL(PAGE.doctor);
    expect(S.mailbox).toEqual([]);
    expect(S.calls.find((c) => c.path === "/auth/login/verify")!.body).toMatchObject({ method: "totp" });
  });

  test("an authenticator user may still choose an emailed code", async ({ page }) => {
    const S = await pilotApi(page);
    S.add("clinic admin", "ca.totp@example.test", { totp: true });
    await page.goto("./signin.html");
    await passwordStep(page, "ca.totp@example.test");
    await codeScreen(page);
    await askCode(page, "auth-email-code", "/auth/login/email-code");
    expect(S.mailbox).toHaveLength(1);
    await expect(page.getByTestId("auth-code-resend")).toBeVisible(); // the code screen is in emailed-code mode
    await enterCode(page, S.codeFor("ca.totp@example.test"));
    await expect(page).toHaveURL(PAGE["clinic admin"]);
  });
});

test.describe("Platform admin: pilot monitoring and step-up by email code", () => {
  test("Pilot accounts shows how each joined, registration, last sign-in, status and email use; Revoke asks for an emailed code once per 5 minutes", async ({ page }) => {
    const S = await pilotApi(page);
    S.open_total = 3;
    S.open_today = 2;
    const g = S.add("patient", "g.open@example.test", { joined: "open_google", notice: true, created_at: "2026-12-27T10:00:00Z", last_sign_in: "2026-12-27T12:30:00Z" });
    const e = S.add("patient", "e.open@example.test", { joined: "open_email", notice: false, created_at: "2026-12-27T11:00:00Z" });
    const ap = S.add("applicant", "app.open@example.test", { joined: "open_email", created_at: "2026-12-27T11:30:00Z" });
    S.add("platform admin", "padmin@example.test");
    await page.goto("./signin.html");
    await passwordStep(page, "padmin@example.test");
    await codeScreen(page);
    await enterCode(page, S.codeFor("padmin@example.test"));
    await expect(page).toHaveURL(PAGE["platform admin"]);
    await expect(page.getByTestId("ws-header").first()).toBeVisible();
    await openTab(page, "members");
    const list = page.getByTestId("pilot-accounts");
    await expect(list).toBeVisible();
    await expect(page.getByTestId("pilot-open-summary")).toContainText("Open sign-ups: 3 of 100 in total, 2 of 20 today (India day). Open sign-up ends 2027-01-26 23:59 IST.");
    await expect(page.getByTestId("pilot-email-usage")).toContainText("Emails today (UTC): 1 of 90, 74 left for everyone and 15 kept for staff sign-in codes. This month: 1 of 2700.");
    await expect(page.getByTestId(`pilot-joined-${g.id}`)).toHaveText("Open sign-up with Google · Patient");
    await expect(page.getByTestId(`pilot-joined-${e.id}`)).toHaveText("Open sign-up with email · Patient");
    await expect(page.getByTestId(`pilot-joined-${ap.id}`)).toHaveText("Open sign-up with email · Doctor or clinic applicant (no role yet)");
    await expect(page.getByTestId(`pilot-dates-${g.id}`)).toHaveText("Registered 2026-12-27 15:30 IST · Last sign-in 2026-12-27 18:00 IST");
    await expect(page.getByTestId(`pilot-dates-${e.id}`)).toContainText("No sign-in yet");
    await expect(page.getByTestId(`pilot-state-${g.id}`)).toContainText("Active");
    // Revoke: the step-up popup offers the emailed code first
    await page.getByTestId(`pilot-revoke-${e.id}`).click();
    const dlg = page.getByTestId("stepup-dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("this check lasts 5 minutes");
    await askCode(page, "stepup-email-send", "/auth/stepup/email-code");
    await expect(page.getByTestId("stepup-email-sent")).toBeVisible();
    await page.getByTestId("stepup-code").fill(S.codeFor("padmin@example.test"));
    await page.getByTestId("stepup-submit").click();
    await expect(dlg).toHaveCount(0);
    await expect.poll(() => S.revoked).toEqual([e.id]);
    await expect(page.getByTestId(`pilot-state-${e.id}`)).toContainText("Suspended");
    // within 5 minutes: no new check
    S.advance(4 * MIN);
    await page.getByTestId(`pilot-revoke-${ap.id}`).click();
    await expect.poll(() => S.revoked).toEqual([e.id, ap.id]);
    await expect(dlg).toHaveCount(0);
    // after 5 minutes: asked again
    S.advance(2 * MIN);
    await page.getByTestId(`pilot-revoke-${g.id}`).click();
    await expect(dlg).toBeVisible();
    await askCode(page, "stepup-email-send", "/auth/stepup/email-code");
    await page.getByTestId("stepup-code").fill("000001");
    await page.getByTestId("stepup-submit").click();
    await expect(dlg.getByRole("alert")).toContainText(/not right/);
    await page.getByTestId("stepup-code").fill(S.codeFor("padmin@example.test"));
    await page.getByTestId("stepup-submit").click();
    await expect.poll(() => S.revoked).toEqual([e.id, ap.id, g.id]);
  });
});
