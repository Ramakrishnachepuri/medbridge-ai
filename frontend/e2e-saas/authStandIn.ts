// P2 (2026-12-28): the stateful stand-in API of saas-p1-auth.spec.ts (copied, not shared, so the P1 spec stays as it was
// reviewed), for saas-p2-ui.spec.ts: a mocked /api/v2 that keeps state the way the API does, a SINGLE-USE fake
// siteverify on every step that can create an account, a local stand-in for Cloudflare's script and for Google's page.
// Nothing reaches Cloudflare, Google or Resend. Synthetic @example.test people only.
import { expect, type Page, type Route } from "@playwright/test";

const PLATFORM = "00000000-0000-0000-0000-000000000001";
const CLINIC = "00000000-0000-0000-0000-0000000000c1";
export const PASSWORD = "synthetic-pass-123";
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
  /** P3 (opt roles): the account's own doctor and clinic drafts and applications (GET /onboarding). */
  drafts?: Record<string, { details: unknown; updated_at: string }>;
  apps?: { id: string; kind: string; status: string; submitted_at: string; decided_at: null; role: null; doctor_status: null; membership: boolean; invitation_waiting: boolean }[];
}
const ROLE: Record<Exclude<Kind, "applicant">, { workspaces: string[]; memberships: M[]; staff: boolean }> = {
  patient: { workspaces: ["patient"], memberships: [plat("patient")], staff: false },
  family: { workspaces: ["family"], memberships: [plat("family_member")], staff: false },
  doctor: { workspaces: ["doctor"], memberships: [clin("doctor")], staff: true },
  "clinic admin": { workspaces: ["admin"], memberships: [clin("tenant_admin")], staff: true },
  "platform admin": { workspaces: ["admin"], memberships: [plat("platform_admin")], staff: true },
};
export const PAGE: Record<Kind, RegExp> = { patient: /\/patient\.html/, family: /\/family\.html/, doctor: /\/doctor\.html/, "clinic admin": /\/admin\.html/, "platform admin": /\/admin\.html/, applicant: /\/patient\.html/ };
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

/** GAPS (a): `googleBack` is the page Google returns to (default /signin.html; production returns to /patient.html,
 * SAAS_GOOGLE_SIGNIN_REDIRECT_URI). */
export async function api(page: Page, opt: { googleEmail?: string; optionsDown?: number; options?: Record<string, unknown>; roles?: boolean; googleBack?: "/signin.html" | "/patient.html" } = {}) {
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
  const opts = () => ({ ...baseOpts(), ...(opt.options ?? {}) });
  const baseOpts = () => ({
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
      // GAPS (a), P3-5: as the API (accounts.with_apply), the journey from the one-time state is answered back as apply
      const apply = st.intent === "doctor" || st.intent === "clinic" ? { apply: st.intent } : {};
      return json(200, { ...verifyStep(a, true), ...apply });
    }
    const a = me();
    if (!a) return json(401, { error: "unauthenticated", message: "Please sign in." });
    if (path === "/me") return json(200, meOf(a));
    if (path === "/me/pilot") return json(200, { pilot: true, notice_required: !a.notice, version: "pilot-2026-12-27" });
    if (path === "/me/pilot/accept") return (a.notice = true), json(200, { ok: true });
    if (path === "/me/invitations") return json(200, { items: [] });
    if (path === "/onboarding" && a.kind === "applicant") return json(200, { email: a.email, mfa_enrolled: false, drafts: {}, applications: [] });
    if (/^\/onboarding\/(doctor|clinic)\/documents$/.test(path) && a.kind === "applicant") return json(200, { items: [] });
    // P3 (opt roles): an account that already has a role keeps its own doctor and clinic applications (onboarding.py)
    if (opt.roles && a.kind !== "applicant") {
      if (path === "/onboarding" && req.method() === "GET") return json(200, { email: a.email, mfa_enrolled: false, drafts: a.drafts ?? {}, applications: a.apps ?? [] });
      const kind = /^\/onboarding\/(doctor|clinic)$/.exec(path)?.[1];
      if (kind && req.method() === "PUT") return ((a.drafts ??= {})[kind] = { details: body?.details ?? {}, updated_at: new Date(S.now).toISOString() }), json(200, { ok: true, kind });
      if (/^\/onboarding\/(doctor|clinic)\/documents$/.test(path)) return json(200, { items: [] });
    }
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
    const to = `${origin}${opt.googleBack ?? "/signin.html"}`;
    const back = S.googleCancel ? `${to}?error=access_denied&state=${st}` : `${to}?code=g-${st}&state=${st}`;
    await r.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>Google stand-in</title><script>location.replace(${JSON.stringify(back)})</script>` });
  });
  return S;
}
export type Api = Awaited<ReturnType<typeof api>>;

/** The stand-in widget has handed the page a token for its latest render or reset (works on any build). */
export const ready = async (page: Page) => {
  await expect(page.getByTestId("auth-turnstile")).toBeVisible();
  await expect.poll(() => page.evaluate(() => { const t = (window as unknown as { __ts?: { asked: number; given: number } }).__ts; return !!t && t.asked > 0 && t.given >= t.asked; })).toBe(true);
};
export const err = (page: Page, text: string | RegExp) => expect(page.getByRole("alert").filter({ hasText: text }).first()).toBeVisible();
export async function acceptNotice(page: Page) {
  await expect(page.getByTestId("pilot-notice")).toBeVisible();
  await page.getByTestId("pilot-accept").click();
  await expect(page.getByTestId("pilot-notice")).toHaveCount(0);
}
export async function fillCreate(page: Page, email: string, name = "Asha Synthetic") {
  if (await page.getByTestId("auth-name").count()) await page.getByTestId("auth-name").fill(name);
  await page.getByTestId("auth-create-email").fill(email);
  await page.getByTestId("auth-create-password").fill(PASSWORD);
  await page.getByTestId("auth-terms").check();
}
export async function press(page: Page, testId: string, path: string) {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(path));
  await page.getByTestId(testId).click();
  await answered;
}
export async function emailCode(page: Page, S: Api, email: string) {
  await page.getByTestId("auth-verify-code").fill(S.codeFor(email));
  await page.getByTestId("auth-verify-submit").click();
}
export async function googleCode(page: Page, S: Api, email: string) {
  await expect(page.getByTestId("auth-code")).toBeVisible();
  await page.getByTestId("auth-code").fill(S.codeFor(email));
  await page.getByTestId("auth-verify").click();
}

