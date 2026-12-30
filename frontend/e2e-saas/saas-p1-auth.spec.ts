// P1 auth defects (owner-approved assessment 2026-12-28, D1 to D10) end to end, with Cloudflare Turnstile ON.
// Production build (dist-demo, built with Cloudflare's published TEST site key as in the CI e2e-saas jobs) against a
// mocked /api/v2 that keeps state the way the API does, with a SINGLE-USE fake siteverify (a token is accepted once,
// as Cloudflare does) on every step that can create an account. Cloudflare's script is a local stand-in (route
// intercept): one new token per render or reset, with controls for a slow check, expiry and errors. Google is a
// stand-in that sends the browser straight back. Nothing reaches Cloudflare, Google or Resend.
// Synthetic @example.test people only. Each test fails on 4a35085 where it reproduces a defect (logs in
// /workspace/work/mbsaas/p1-auth/logs, before and after).
// P2 (2026-12-28) updates, each at least as strict (listed in /workspace/work/mbsaas/p2-ui/REPORT.md): Get started opens
// the role chooser first while doctors and clinics can apply (patientSignUp checks it and picks the patient journey);
// Send a new code waits out a 60 s countdown (checked: disabled, its words, nothing sent), and the page's clock moves on
// with the fake server's (later); Work with Us has one "Start your doctor application" link to the dedicated screen.
import { expect, type Page, type Route, test } from "@playwright/test";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const PASSWORD = "synthetic-pass-123";
const END = new Date(Date.UTC(2027, 0, 26, 18, 29)).toISOString(); // 2027-01-26 23:59 IST, as the API sends it (ISO)
const MIN = 60_000;
const TURNSTILE_JS = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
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
  workspaces: string[];
  memberships: M[];
  notice: boolean;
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
  codes: { code: string; at: number; used: boolean }[];
  reg?: { name: string; intent?: string };
}

/** Cloudflare's script, local stand-in: window.__ts controls it from a test. */
const FAKE_WIDGET = `(() => {
  let n = 0; const ws = new Map();
  const tok = () => "fresh-" + (++n) + "-" + Math.random().toString(36).slice(2, 8);
  const later = (o) => setTimeout(() => { if (!window.__ts.defer) { window.__ts.given++; o.callback(tok()); } }, 60);
  window.__ts = { defer: !!window.__tsDefer, renders: 0, resets: 0, asked: 0, given: 0,
    give() { for (const o of ws.values()) { window.__ts.given = window.__ts.asked; o.callback(tok()); } },
    expire() { for (const o of ws.values()) o["expired-callback"](); },
    error() { for (const o of ws.values()) o["error-callback"](); } };
  window.turnstile = {
    render(el, o) { const id = "w" + (++window.__ts.renders); window.__ts.asked++; ws.set(id, o); el.textContent = "[check stand-in]"; later(o); return id; },
    reset(id) { window.__ts.resets++; const o = ws.get(id); if (o) { window.__ts.asked++; later(o); } },
    remove(id) { ws.delete(id); },
  };
})();`;

async function api(page: Page, opt: { googleEmail?: string; optionsDown?: number } = {}) {
  const S = {
    now: Date.UTC(2026, 11, 28, 20, 0),
    accounts: new Map<string, Acct>(),
    mailbox: [] as { to: string; code: string | null; at: number; subject: string }[],
    flows: new Map<string, Flow>(),
    seq: 0,
    seen: new Set<string>(),
    siteverify: [] as { token: string; ok: boolean }[],
    refuseNext: 0,
    startFails: false,
    resendFails: false,
    googleCancel: false,
    optionsDown: opt.optionsDown ?? 0,
    optionsCalls: 0,
    session: null as string | null,
    googleEmail: opt.googleEmail ?? "new.google@example.test",
    googleState: new Map<string, { intent?: string }>(),
    calls: [] as { path: string; body: Record<string, unknown> | null }[],
    advance(ms: number) {
      S.now += ms;
    },
    add(kind: Kind, email: string, name = `${kind} Synthetic`) {
      const r = kind === "applicant" ? { workspaces: [], memberships: [], staff: false } : ROLE[kind];
      const a: Acct = { id: `u${++S.seq}`, email, name, kind, notice: true, ...r };
      S.accounts.set(email, a);
      return a;
    },
    codeFor(email: string) {
      const m = S.mailbox.filter((x) => x.to === email && x.code).at(-1);
      if (!m?.code) throw new Error(`no code emailed to ${email}`);
      return m.code;
    },
    codesTo: (email: string) => S.mailbox.filter((x) => x.to === email && x.code).length,
  };
  const opts = () => ({
    google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" },
    registration: "invite",
    password_sign_in: true,
    password_reset: true,
    professional_onboarding: true,
    applications: { doctor: false, clinic: false },
    invite_pilot: true,
    open_pilot: true,
    open_pilot_until: END,
    turnstile: true,
    email_code_signin: true,
    passkeys: { enabled: false, rp_id: null },
    google_calendar: false,
    google_meet: false,
    video_fallback: "none",
  });
  /** Cloudflare's siteverify: a token is good once (a second check of the same token fails, timeout-or-duplicate). */
  const siteverify = (token: unknown): boolean => {
    const t = typeof token === "string" ? token : "";
    let ok = t.startsWith("fresh-") && !S.seen.has(t);
    if (t) S.seen.add(t);
    if (ok && S.refuseNext > 0) {
      S.refuseNext -= 1;
      ok = false;
    }
    S.siteverify.push({ token: t, ok });
    return ok;
  };
  const mail = (to: string, subject: string, code: string | null) => S.mailbox.push({ to, code, at: S.now, subject });
  const issue = (fl: Flow): string => {
    for (const c of fl.codes) c.used = true;
    const code = String(100000 + ((S.seq * 7919 + S.mailbox.length * 104729) % 900000));
    S.seq += 1;
    fl.codes.push({ code, at: S.now, used: false });
    return code;
  };
  const newFlow = (email: string, reg?: Flow["reg"]): Flow => {
    const fl: Flow = { id: `f${++S.seq}`, email, codes: [], reg };
    S.flows.set(fl.id, fl);
    return fl;
  };
  const verifyStep = (a: Acct, google = false) => {
    const fl = newFlow(a.email);
    const [u, d] = a.email.split("@");
    return { step: "verify", flow_id: fl.id, methods: ["email_code"], reasons: ["email_code_signin"], expires_in: 600, ...(google ? { email_hint: `${u[0]}\u2022\u2022\u2022@${d}` } : {}) };
  };
  const checkCode = (fl: Flow, code: string) => {
    const c = fl.codes.find((x) => !x.used);
    if (!c || S.now - c.at > 10 * MIN || c.code !== code) return false;
    c.used = true;
    return true;
  };
  const me = () => (S.session ? [...S.accounts.values()].find((a) => a.id === S.session) ?? null : null);

  await page.route(TURNSTILE_JS, (r) => r.fulfill({ status: 200, contentType: "application/javascript", body: FAKE_WIDGET }));
  await page.route("**/api/v2/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const ctype = req.headers()["content-type"] ?? "";
    const body = (["POST", "PUT"].includes(req.method()) && ctype.startsWith("application/json") ? req.postDataJSON() : null) as Record<string, unknown> | null;
    S.calls.push({ path, body });
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(data) });
    const meOf = (a: Acct) => ({ user_id: a.id, display_name: a.name, aal: "aal2", mfa_required: a.staff, mfa_satisfied: true, workspaces: a.workspaces, memberships: a.memberships });
    const signedIn = (a: Acct) => ((S.session = a.id), json(200, { access_token: "a1", csrf_token: "c1", aal: "aal2", mfa: "done", me: meOf(a) }));
    if (path === "/auth/options") {
      S.optionsCalls += 1;
      if (S.optionsDown > 0) {
        S.optionsDown -= 1; // the free API is asleep: Render's gateway answers with a page, not MedBridge's JSON
        return route.fulfill({ status: 502, contentType: "text/html", body: "<html><body>502 Bad Gateway</body></html>" });
      }
      return json(200, opts());
    }
    if (path === "/health") return json(200, { ok: true });
    if (path === "/auth/resume") {
      const a = me();
      return a ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done", me: meOf(a) }) : json(401, { error: "no_session", message: "Please sign in." });
    }
    if (path === "/auth/session") return S.session ? json(200, { csrf_token: "c0" }) : json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/refresh") return S.session ? json(200, { access_token: "a0", csrf_token: "c0", aal: "aal2", mfa: "done" }) : json(401, { error: "invalid_refresh", message: "x" });
    if (path === "/auth/logout") return (S.session = null), json(200, { ok: true });
    if (path === "/auth/password/login") {
      const a = S.accounts.get(String(body?.email).toLowerCase());
      if (!a || body?.password !== PASSWORD) return json(401, { error: "invalid_login", message: "x" });
      return json(200, verifyStep(a));
    }
    if (path === "/auth/login/email-code") {
      const fl = S.flows.get(String(body?.flow_id));
      if (!fl) return json(400, { error: "flow_invalid", message: "x" });
      const last = fl.codes.at(-1);
      if (last && S.now - last.at < MIN && !last.used) return json(200, { ok: true, expires_in: 600, resend_after: 30, already_sent: true });
      mail(fl.email, "Your MedBridge sign-in code", issue(fl));
      return json(200, { ok: true, expires_in: 600, resend_after: 60 });
    }
    if (path === "/auth/login/verify") {
      const fl = S.flows.get(String(body?.flow_id));
      const a = fl && S.accounts.get(fl.email);
      if (!fl || !a) return json(400, { error: "flow_invalid", message: "x" });
      return checkCode(fl, String(body?.code)) ? signedIn(a) : json(400, { error: "code_invalid", message: "x" });
    }
    if (path === "/auth/register/start") {
      if (!body?.accept_terms) return json(422, { error: "terms_required", message: "x" });
      if (!siteverify(body.turnstile)) return json(403, { error: "turnstile_failed", message: "x" });
      const email = String(body.email).toLowerCase();
      const fl = newFlow(email, { name: String(body.display_name ?? ""), intent: (body.intent as string) || undefined });
      if (S.startFails) return json(503, { error: "code_send_failed", message: "x" });
      mail(email, "Confirm your email for MedBridge", issue(fl));
      return json(202, { flow_id: fl.id, expires_in: 600, message: "If this email can be used, we sent a code to it." });
    }
    if (path === "/auth/register/resend") {
      // P1 (D1): bound to the flow register/start began (no Turnstile here), 60 s pace, the flow's own address only
      const fl = S.flows.get(String(body?.flow_id));
      if (!fl?.reg) return json(400, { error: "flow_invalid", message: "x" });
      const last = fl.codes.at(-1)!;
      if (S.now - last.at < MIN) return json(200, { ok: true, expires_in: 600, resend_after: Math.ceil((MIN - (S.now - last.at)) / 1000), already_sent: true });
      if (String(body?.email).toLowerCase() !== fl.email) return json(200, { ok: true, expires_in: 600, resend_after: 60 });
      if (S.resendFails) return json(503, { error: "code_send_failed", message: "x" });
      mail(fl.email, "Confirm your email for MedBridge", issue(fl));
      return json(200, { ok: true, expires_in: 600, resend_after: 60 });
    }
    if (path === "/auth/register/verify") {
      const fl = S.flows.get(String(body?.flow_id));
      if (!fl?.reg) return json(400, { error: "flow_invalid", message: "x" });
      if (!checkCode(fl, String(body?.code))) return json(400, { error: "code_invalid", message: "x" });
      const a = S.add(fl.reg.intent ? "applicant" : "patient", fl.email, fl.reg.name || "New Synthetic");
      a.notice = false;
      S.session = a.id;
      return json(201, { access_token: "a1", csrf_token: "c1", aal: "aal1", mfa: "not_required" });
    }
    if (path === "/auth/google/start") {
      if (body?.accept_terms && !body?.invite && !siteverify(body.turnstile)) return json(403, { error: "turnstile_failed", message: "x" });
      const state = `state-synthetic-${String(++S.seq).padStart(4, "0")}`;
      S.googleState.set(state, { intent: (body?.intent as string) || undefined });
      return json(200, { auth_url: `https://accounts.google.com/o/oauth2/v2/auth?client_id=e2e&response_type=code&state=${state}` });
    }
    if (path === "/auth/google/callback") {
      const st = S.googleState.get(String(body?.state));
      if (!st) return json(400, { error: "google_invalid", message: "x" });
      S.googleState.delete(String(body?.state));
      let a = S.accounts.get(S.googleEmail);
      if (!a) {
        a = S.add(st.intent ? "applicant" : "patient", S.googleEmail, "Google Synthetic");
        a.notice = false;
      }
      return json(200, verifyStep(a, true));
    }
    const a = me();
    if (!a) return json(401, { error: "unauthenticated", message: "Please sign in." });
    if (path === "/me") return json(200, meOf(a));
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: !a.notice, version: "pilot-2026-12-27" });
    if (path === "/me/pilot/accept") return (a.notice = true), json(200, { ok: true });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/onboarding" && a.kind === "applicant") return json(200, { email: a.email, mfa_enrolled: false, drafts: {}, applications: [] });
    if (/^\/onboarding\/(doctor|clinic)\/documents$/.test(path) && a.kind === "applicant") return json(200, { items: [] });
    if (path === "/workspaces/admin" && a.kind === "platform admin") return json(200, { workspace: "admin", tenant_id: PLATFORM, roles: ["platform_admin"], appointments: [], member_count: 1 });
    if (path === "/admin/overview" && a.kind === "platform admin")
      return json(200, { tenant: { id: PLATFORM, name: "MedBridge", kind: "platform", status: "active", is_synthetic: false, parent_name: null }, roles: ["platform_admin"], platform: true, members: 1, open_invites: 0, clinics: 0, doctors: {}, appointments_today: 0, checked_in_today: 0, no_show_today: null, open_today: null, break_glass_waiting: 0, break_glass_to_review: 0, tenants: 1 });
    if (path === "/admin/members" && a.kind === "platform admin") return json(200, { members: [{ membership_id: "m1", user_id: a.id, display_name: a.name, email: a.email, role: "platform_admin", scope: "tenant", status: "active" }], invitations: [] });
    return json(404, { error: "not_found", message: "not found" });
  });
  await page.route("https://accounts.google.com/**", async (r) => {
    const u = new URL(r.request().url());
    const origin = new URL(page.url()).origin;
    const st = u.searchParams.get("state");
    const back = S.googleCancel ? `${origin}/signin.html?error=access_denied&state=${st}` : `${origin}/signin.html?code=g-${st}&state=${st}`;
    await r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>Google stand-in</title><script>location.replace(${JSON.stringify(back)})</script>` });
  });
  return S;
}
type Api = Awaited<ReturnType<typeof api>>;

/** The stand-in widget has handed the page a token for its latest render or reset (works on any build). */
const ready = async (page: Page) => {
  await expect(page.getByTestId("auth-turnstile")).toBeVisible();
  await expect.poll(() => page.evaluate(() => { const t = (window as unknown as { __ts?: { asked: number; given: number } }).__ts; return !!t && t.asked > 0 && t.given >= t.asked; })).toBe(true);
};
const err = (page: Page, text: string | RegExp) => expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeVisible();
async function acceptNotice(page: Page) {
  await expect(page.getByTestId("pilot-notice")).toBeVisible();
  await page.getByTestId("pilot-accept").click();
  await expect(page.getByTestId("pilot-notice")).toHaveCount(0);
}
/** P2: Get started opens the role chooser (doctor and clinic onboarding on); the patient journey is picked first. */
async function patientSignUp(page: Page) {
  await page.getByTestId("auth-create").click();
  await expect(page.getByTestId("auth-start-screen")).toBeVisible();
  await expect(page.getByTestId("auth-start-patient")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("auth-start-continue").click();
  await expect(page.getByTestId("auth-create-screen")).toBeVisible();
}
/** P2: the fake server's clock and the page's clock (page.clock.install() before the page opens) move on together. */
async function later(page: Page, S: Api, ms: number) {
  S.advance(ms);
  await page.clock.fastForward(ms);
}
/** P2: Send a new code is on its 60 s countdown: disabled, with its words. */
async function countingDown(page: Page, testId = "auth-resend") {
  await expect(page.getByTestId(testId)).toBeDisabled();
  await expect(page.getByTestId(testId)).toHaveText(/^Send a new code in (1:00|0:[0-5]\d)$/);
}
async function fillCreate(page: Page, email: string, name = "Asha Synthetic") {
  if (await page.getByTestId("auth-name").count()) await page.getByTestId("auth-name").fill(name);
  await page.getByTestId("auth-create-email").fill(email);
  await page.getByTestId("auth-create-password").fill(PASSWORD);
  await page.getByTestId("auth-terms").check();
}
async function press(page: Page, testId: string, path: string) {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path));
  await page.getByTestId(testId).click();
  await answered;
}
async function emailCode(page: Page, S: Api, email: string) {
  await page.getByTestId("auth-verify-code").fill(S.codeFor(email));
  await page.getByTestId("auth-verify-submit").click();
}
async function googleCode(page: Page, S: Api, email: string) {
  await expect(page.getByTestId("auth-code")).toBeVisible();
  await page.getByTestId("auth-code").fill(S.codeFor(email));
  await page.getByTestId("auth-verify").click();
}

test.describe("P1 patient sign-up with Turnstile on", () => {
  test("email sign-up: the full typed address, Send a new code with no second check (60 s pace), the newest code works", async ({ page }) => {
    const S = await api(page);
    await page.clock.install();
    await page.goto("./signin.html");
    await patientSignUp(page);
    await ready(page);
    await fillCreate(page, "asha.p1@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    // P2: inside the minute Send a new code waits (countdown); nothing is asked of the server
    await countingDown(page);
    expect(S.calls.filter((c) => c.path === "/auth/register/resend")).toEqual([]);
    await expect(page.getByTestId("auth-error")).toHaveCount(0);
    await expect(page.getByTestId("auth-sent-to")).toHaveText("If asha.p1@example.test can be used for a new MedBridge account, a 6-digit code is on its way to it.");
    await expect(page.getByTestId("auth-reg-tips")).toContainText("Not there? Check Spam and Promotions.");
    await later(page, S, 61_000);
    await press(page, "auth-resend", "/auth/register/resend");
    await expect(page.getByTestId("auth-resent")).toHaveText("If this address can be used, a new code is on its way. It works for 10 minutes.");
    await countingDown(page); // the next minute starts again
    expect(S.codesTo("asha.p1@example.test")).toBe(2);
    const resend = S.calls.filter((c) => c.path === "/auth/register/resend");
    expect(resend.map((c) => c.body)).toEqual([{ flow_id: expect.any(String), email: "asha.p1@example.test" }]);
    expect(S.siteverify).toEqual([{ token: expect.stringMatching(/^fresh-/), ok: true }]); // one check, at the start only
    await emailCode(page, S, "asha.p1@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page);
    expect(S.accounts.get("asha.p1@example.test")).toMatchObject({ kind: "patient" });
  });

  test("Wrong address? Change it: back to the form with the fields kept; the corrected address gets the code", async ({ page }) => {
    const S = await api(page);
    await page.goto("./signin.html");
    await patientSignUp(page);
    await ready(page);
    await fillCreate(page, "asha.tpyo@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    await expect(page.getByTestId("auth-sent-to")).toContainText("asha.tpyo@example.test");
    await page.getByTestId("auth-change-address").click();
    await expect(page.getByTestId("auth-create-email")).toHaveValue("asha.tpyo@example.test");
    await expect(page.getByTestId("auth-name")).toHaveValue("Asha Synthetic");
    await page.getByTestId("auth-create-email").fill("asha.typo@example.test");
    await ready(page);
    await press(page, "auth-create-submit", "/auth/register/start");
    await expect(page.getByTestId("auth-sent-to")).toContainText("asha.typo@example.test");
    expect(S.siteverify.map((v) => v.ok)).toEqual([true, true]);
    await emailCode(page, S, "asha.typo@example.test");
    await expect(page).toHaveURL(PAGE.patient);
  });

  test("a code email that did not go out: honest words on the form and on the code screen, then it works", async ({ page }) => {
    const S = await api(page);
    await page.clock.install();
    await page.goto("./signin.html");
    await patientSignUp(page);
    await ready(page);
    S.startFails = true;
    await fillCreate(page, "nomail.p1@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    await err(page, "We could not send the code to this address. Please check the address, then press Create account again.");
    await expect(page.getByTestId("auth-verify-screen")).toHaveCount(0);
    S.startFails = false;
    await ready(page);
    await press(page, "auth-create-submit", "/auth/register/start");
    await expect(page.getByTestId("auth-verify-screen")).toBeVisible();
    await countingDown(page);
    await later(page, S, 61_000);
    S.resendFails = true;
    await press(page, "auth-resend", "/auth/register/resend");
    await err(page, "We could not send the code. Please press Send a new code to try again.");
    await expect(page.getByTestId("auth-resent")).toHaveCount(0);
    S.resendFails = false;
    await press(page, "auth-resend", "/auth/register/resend");
    await expect(page.getByTestId("auth-resent")).toContainText("a new code is on its way");
    await emailCode(page, S, "nomail.p1@example.test");
    await expect(page).toHaveURL(PAGE.patient);
  });

  test("Google sign-up (redirect): a fresh check, Google, then the code step names the Google inbox", async ({ page }) => {
    const S = await api(page, { googleEmail: "ravi.google@example.test" });
    await page.goto("./signin.html");
    await patientSignUp(page);
    await ready(page);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-google").click();
    await expect(page.getByTestId("auth-code-lead")).toHaveText("We sent a 6-digit code to the email of the Google account you chose (r\u2022\u2022\u2022@example.test). Type it here.");
    expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toMatchObject({ accept_terms: true, turnstile: expect.stringMatching(/^fresh-/) });
    await googleCode(page, S, "ravi.google@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page);
  });
});

test.describe("P1 Work with Us and Partner with Us with Turnstile on", () => {
  for (const kind of ["doctor", "clinic"] as const) {
    const hash = kind === "doctor" ? "#work-with-us" : "#partner-with-us";
    test(`${kind}: Apply with Google from ${hash}: the check, Google, the code, the application`, async ({ page }) => {
      const S = await api(page, { googleEmail: `${kind}.g@example.test` });
      await page.goto(`./${hash}`);
      await page.getByTestId("apply-start-link").click();
      await expect(page).toHaveURL(new RegExp(`signin\\.html\\?join=${kind}`));
      const join = page.getByTestId("auth-join");
      await expect(join).toBeVisible();
      await ready(page);
      await page.getByTestId("auth-join-terms").click();
      await join.getByRole("button", { name: "Continue with Google" }).click();
      await googleCode(page, S, `${kind}.g@example.test`);
      expect(S.calls.find((c) => c.path === "/auth/google/start")!.body).toMatchObject({ accept_terms: true, intent: kind, turnstile: expect.stringMatching(/^fresh-/) });
      await expect(page).toHaveURL(PAGE.applicant);
      await acceptNotice(page);
      await expect(page.getByTestId("onb-workspace")).toBeVisible();
      expect(S.accounts.get(`${kind}.g@example.test`)).toMatchObject({ kind: "applicant", workspaces: [] });
    });

    test(`${kind}: Apply with email from ${hash}: the check, the code, Send a new code, the application`, async ({ page }) => {
      const S = await api(page);
      await page.clock.install();
      const email = `${kind}.e@example.test`;
      await page.goto(`./${hash}`);
      await page.getByTestId("apply-start-link").click();
      await expect(page.getByTestId("auth-join")).toHaveAttribute("data-join", kind);
      await ready(page); // the check on the join box has its token, so nothing above the button moves while it is pressed
      await page.getByTestId("auth-join-email").click();
      await ready(page);
      await fillCreate(page, email);
      await press(page, "auth-create-submit", "/auth/register/start");
      await countingDown(page);
      await later(page, S, 61_000);
      await press(page, "auth-resend", "/auth/register/resend");
      await expect(page.getByTestId("auth-resent")).toContainText("a new code is on its way");
      await expect(page.getByTestId("auth-error")).toHaveCount(0);
      expect(S.codesTo(email)).toBe(2);
      expect((S.calls.find((c) => c.path === "/auth/register/start")!.body as Record<string, unknown>).intent).toBe(kind);
      await emailCode(page, S, email);
      await expect(page).toHaveURL(PAGE.applicant);
      await acceptNotice(page);
      await expect(page.getByTestId("onb-workspace")).toBeVisible();
    });
  }
});

test("P1 pilot words on Work with Us and Partner with Us: a code from your email, no authenticator app, no staff invitation line", async ({ page }) => {
  await api(page);
  for (const kind of ["doctor", "clinic"] as const) {
    await page.goto(`./signin.html?join=${kind}`);
    await expect(page.getByTestId("auth-join-lead")).toContainText("During the pilot, you confirm each sign-in with a code from your email.");
    await expect(page.getByTestId("auth-join")).not.toContainText("authenticator app");
    await ready(page); // the check on the join box has its token, so nothing above the button moves while it is pressed
    await page.getByTestId("auth-join-email").click();
    await expect(page.getByTestId("auth-join-email-lead")).toContainText("During the pilot, you confirm each sign-in with a code from your email.");
    await expect(page.getByTestId("auth-create-screen")).not.toContainText("authenticator app");
    await expect(page.getByTestId("auth-create-screen")).not.toContainText("Doctors and clinic staff join by invitation");
  }
});

test.describe("P1 the check itself: second press, waiting, expiry, errors", () => {
  test("second press: a refused check offers Try again, which uses a new token; a cancelled Google can be pressed again", async ({ page }) => {
    const S = await api(page);
    await page.goto("./signin.html");
    await patientSignUp(page);
    await ready(page);
    await page.getByTestId("auth-terms").check();
    S.refuseNext = 1; // Cloudflare says no to this token (as a managed challenge may)
    await press(page, "auth-google", "/auth/google/start");
    await err(page, "The automatic check did not work. Please press Try again.");
    await ready(page); // the widget ran again by itself
    S.googleCancel = true;
    await page.getByTestId("auth-turnstile-retry").click();
    await expect(page.getByTestId("auth-info")).toContainText("Google sign-in was stopped. Nothing was changed.");
    const tokens = S.calls.filter((c) => c.path === "/auth/google/start").map((c) => c.body?.turnstile);
    expect(tokens).toHaveLength(2);
    expect(tokens[1]).not.toBe(tokens[0]);
    S.googleCancel = false;
    await patientSignUp(page);
    await ready(page);
    await page.getByTestId("auth-terms").check();
    await page.getByTestId("auth-google").click();
    await expect(page.getByTestId("auth-code")).toBeVisible();
    expect(S.siteverify.map((v) => v.ok)).toEqual([false, true, true]);
  });

  test("buttons wait for the check; an expired token renews by itself; a widget that keeps failing offers Try again", async ({ page }) => {
    await page.addInitScript(() => ((window as { __tsDefer?: boolean }).__tsDefer = true));
    const S = await api(page);
    await page.goto("./signin.html");
    await patientSignUp(page);
    await expect(page.getByTestId("auth-turnstile")).toBeVisible();
    await expect(page.getByTestId("auth-create-submit")).toBeDisabled();
    await expect(page.getByTestId("auth-google")).toBeDisabled();
    await expect(page.getByTestId("auth-turnstile-checking")).toHaveText("Checking you are a person...");
    await page.evaluate(() => (window as unknown as { __ts: { defer: boolean; give(): void } }).__ts.give());
    await ready(page);
    await expect(page.getByTestId("auth-create-submit")).toBeEnabled();
    await page.evaluate(() => (window as unknown as { __ts: { defer: boolean } }).__ts.defer = false);
    await page.evaluate(() => (window as unknown as { __ts: { expire(): void } }).__ts.expire());
    await ready(page);
    await page.evaluate(() => {
      const ts = (window as unknown as { __ts: { defer: boolean; error(): void } }).__ts;
      ts.defer = true;
      ts.error();
      ts.error();
    });
    await expect(page.getByTestId("auth-turnstile-failed")).toContainText("The check did not load. Please press Try again.");
    await page.getByTestId("auth-turnstile-reload").click(); // a fresh render (the stand-in still holds its token back)
    await expect(page.getByTestId("auth-turnstile-failed")).toHaveCount(0);
    await expect(page.getByTestId("auth-turnstile-checking")).toBeVisible();
    await expect(page.getByTestId("auth-create-submit")).toBeDisabled();
    await page.evaluate(() => (window as unknown as { __ts: { give(): void } }).__ts.give());
    await ready(page);
    await fillCreate(page, "wait.p1@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    await expect(page.getByTestId("auth-verify-screen")).toBeVisible();
    expect(S.siteverify.map((v) => v.ok)).toEqual([true]);
  });
});

test.describe("P1 cold start", () => {
  test("sign-in page while the API wakes: the waking line, then the sign-in (never 'not available')", async ({ page }) => {
    const S = await api(page, { optionsDown: 2 });
    const sawWaking = page.getByTestId("signin-waking").filter({ hasText: "MedBridge is waking up. This can take up to a minute." }).waitFor({ timeout: 20_000 }).then(() => true, () => false);
    await page.goto("./signin.html");
    await expect(page.getByTestId("auth-signin")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("signin-unavailable")).toHaveCount(0);
    expect(S.optionsCalls).toBe(3);
    expect(await sawWaking).toBe(true);
  });

  test("Work with Us while the API wakes: the waking line, then the start button (never 'closed')", async ({ page }) => {
    await api(page, { optionsDown: 1 });
    const sawWaking = page.getByTestId("apply-waking").waitFor({ timeout: 20_000 }).then(() => true, () => false);
    await page.goto("./#work-with-us");
    await expect(page.getByTestId("apply-start-link")).toBeVisible({ timeout: 20_000 });
    expect(await sawWaking).toBe(true);
    await expect(page.getByTestId("apply-start-link")).toHaveAttribute("href", "/signin.html?join=doctor");
    await expect(page.getByTestId("apply-closed")).toHaveCount(0);
  });
});

test.describe("P1 existing sign-in with Turnstile on: unchanged in all five workspaces", () => {
  for (const who of ["patient", "family", "doctor", "clinic admin", "platform admin"] as const) {
    test(`${who}: password, the emailed code, the ${who} workspace; no check asked or sent`, async ({ page }) => {
      const S = await api(page);
      const email = `p1.${who.replace(/ /g, ".")}@example.test`;
      S.add(who, email);
      await page.goto("./signin.html");
      await expect(page.getByTestId("auth-signin")).toBeVisible();
      await expect(page.getByTestId("auth-turnstile")).toHaveCount(0);
      await page.getByTestId("auth-email").fill(email);
      await page.getByTestId("auth-password").fill(PASSWORD);
      await page.getByTestId("auth-submit").click();
      await googleCode(page, S, email);
      await expect(page).toHaveURL(PAGE[who]);
      await expect(page.getByTestId("ws-header").first()).toBeVisible();
      expect(S.siteverify).toEqual([]);
      expect(S.calls.filter((c) => c.body && "turnstile" in c.body)).toEqual([]);
    });
  }
});
