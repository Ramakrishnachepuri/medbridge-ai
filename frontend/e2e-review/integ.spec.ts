// M10 INTEG: the integrations as a person meets them, on the review build against the real local review
// API (every switch off, as review is deployed), with the switched-on answers faked by this test
// (synthetic only; no request ever leaves for Google: Google's pages are stood in for here).
// 1. Every switch off (the real API): no Google button, no "Sign-in and calendar" button for a doctor.
// 2. Continue with Google by redirect: the button goes to Google's page (a stand-in), Google sends the
//    browser back (to the site root, and to /patient.html as on production) with a one-time code and state, the code leaves the address bar at
//    once and the server is asked to finish; an address that already has an account is told to sign in
//    with its password once; "stopped at Google" changes nothing. No Google script is ever loaded.
// 3. A doctor's "Sign-in and calendar": add a passkey (the browser prompt is faked), connect Google
//    Calendar (goes to Google's consent page, a stand-in), save the video room link (host shown, link never).
import type { Page, Route } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { AUTH_TEXT } from "../src/saas/auth/authText";
import { INTEG_TEXT } from "../src/saas/auth/integText";

test.use({ serviceWorkers: "block" });
const KIRAN = "kiran.doctor@example.test";
const STATE = "e2eState_" + "x".repeat(34);
const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth";
const json = (r: Route, status: number, body: unknown) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
const ON = { google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" }, registration: "public", password_sign_in: true, password_reset: true, passkeys: { enabled: true, rp_id: "127.0.0.1" }, google_calendar: true, google_meet: true, video_fallback: "doctor_link" };

/** Every request that tries to reach Google, and a stand-in for Google's page that sends the browser back. */
async function fakeGoogle(page: Page, back: (origin: string) => string) {
  const seen: { url: string; type: string }[] = [];
  await page.route("https://accounts.google.com/**", async (r) => {
    seen.push({ url: r.request().url(), type: r.request().resourceType() });
    const origin = new URL(page.url() === "about:blank" ? "http://127.0.0.1/" : page.url()).origin;
    return r.fulfill({ status: 302, headers: { location: back(origin) } });
  });
  return seen;
}

async function signInDoctor(page: Page) {
  const a = accounts()[KIRAN];
  await page.goto("/doctor.html");
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
}

test("every switch off (the real review API): no Google button and no Sign-in and calendar button", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("review-email")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("auth-google")).toHaveCount(0);
  await signInDoctor(page);
  await expect(page.getByTestId("ws-devices").first()).toBeVisible();
  await expect(page.getByTestId("ws-extras")).toHaveCount(0);
});

test("Continue with Google by redirect: to Google's page and back, the code leaves the address at once", async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/v2/auth/**", async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    calls.push({ path, body: (r.request().postDataJSON?.() ?? {}) as Record<string, unknown> });
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/google/start") return json(r, 200, { auth_url: `${GOOGLE}?client_id=e2e&response_type=code&state=${STATE}&code_challenge_method=S256` });
    if (path === "/auth/google/callback") return json(r, 200, { step: "link_required", link_ticket: "t1", message: "server words" });
    return r.fallback();
  });
  const google = await fakeGoogle(page, (origin) => `${origin}/?code=e2e-one-time-code&state=${STATE}&scope=openid`);
  const scripts: string[] = [];
  page.on("request", (q) => q.resourceType() === "script" && q.url().includes("google") && scripts.push(q.url()));
  await page.goto("/");
  await expect(page.getByTestId("auth-google")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("auth-google").click();
  await expect(page.getByTestId("auth-info")).toContainText(AUTH_TEXT.googleLinkFirst[0], { timeout: 30_000 });
  expect(new URL(page.url()).search).toBe(""); // the one-time code is gone from the address bar
  expect(google.map((g) => g.type)).toEqual(["document"]); // only the top-level page, never a script or a call
  expect(scripts).toEqual([]);
  const start = calls.find((c) => c.path === "/auth/google/start");
  expect(start?.body).toEqual({ accept_terms: false, invite: "" });
  expect(calls.find((c) => c.path === "/auth/google/callback")?.body).toEqual({ code: "e2e-one-time-code", state: STATE });
  await expect(page.getByText("server words")).toHaveCount(0);
  await expect(page.getByTestId("auth-email")).toBeVisible(); // sign in with the password once to link
});

// GREDIRECT (2026-12-19): production's site root is the frozen v1.1.1 app, so SAAS_GOOGLE_SIGNIN_REDIRECT_URI is the
// patient page; its sign-in finishes there and a person who is not a patient opens their own page by role.
test("Google comes back to /patient.html: the code leaves the address there and the server is asked to finish", async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/v2/auth/**", async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    calls.push({ path, body: (r.request().postDataJSON?.() ?? {}) as Record<string, unknown> });
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/google/start") return json(r, 200, { auth_url: `${GOOGLE}?client_id=e2e&response_type=code&state=${STATE}&code_challenge_method=S256` });
    if (path === "/auth/google/callback") return json(r, 200, { step: "link_required", link_ticket: "t1", message: "server words" });
    return r.fallback();
  });
  const google = await fakeGoogle(page, (origin) => `${origin}/patient.html?code=e2e-one-time-code&state=${STATE}&scope=openid`);
  await page.goto("/");
  await expect(page.getByTestId("auth-google")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("auth-google").click();
  await expect(page.getByTestId("auth-info")).toContainText(AUTH_TEXT.googleLinkFirst[0], { timeout: 30_000 });
  const at = new URL(page.url());
  expect(at.pathname).toBe("/patient.html");
  expect(at.search).toBe(""); // the one-time code is gone from the address bar
  expect(google.map((g) => g.type)).toEqual(["document"]);
  expect(calls.filter((c) => c.path === "/auth/google/callback").map((c) => c.body)).toEqual([{ code: "e2e-one-time-code", state: STATE }]);
  await expect(page.getByText("server words")).toHaveCount(0);
  await expect(page.getByTestId("auth-email")).toBeVisible(); // the M10 sign-in, not the review one-step form
  await expect(page.getByTestId("review-signin")).toHaveCount(0);
});

test("Google back on /patient.html for a doctor: signed in there, then doctor.html opens", async ({ page }) => {
  const calls: string[] = [];
  await page.route(/\/api\/v2\/(auth\/options|auth\/google\/.*|me)$/, async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    calls.push(path);
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/google/callback") return json(r, 200, { access_token: "e2e-access", csrf_token: "e2e-csrf", aal: "aal1", mfa: "not_required" });
    if (path === "/me") return json(r, 200, { user_id: "u-e2e", display_name: "Dr Kiran", aal: "aal1", mfa_required: false, mfa_satisfied: true, workspaces: ["doctor"], memberships: [{ tenant_id: "t1", tenant_name: "Synthetic Clinic", tenant_kind: "clinic", role: "doctor", scope: "tenant" }] });
    return json(r, 404, { error: "not_found", message: "x" });
  });
  await page.goto(`/patient.html?code=e2e-one-time-code&state=${STATE}`);
  await page.waitForURL((u) => u.pathname === "/doctor.html", { timeout: 30_000 });
  expect(new URL(page.url()).search).toBe("");
  expect(calls.filter((p) => p === "/auth/google/callback")).toHaveLength(1);
  expect(calls).toContain("/me");
});

test("stopped at Google: back on MedBridge with nothing changed and nothing sent", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/v2/auth/**", async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    calls.push(path);
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/google/start") return json(r, 200, { auth_url: `${GOOGLE}?state=${STATE}` });
    return r.fallback();
  });
  await fakeGoogle(page, (origin) => `${origin}/?error=access_denied&state=${STATE}`);
  await page.goto("/");
  await page.getByTestId("auth-google").click();
  await expect(page.getByTestId("auth-info")).toContainText(AUTH_TEXT.googleCancelled[0], { timeout: 30_000 });
  expect(calls).not.toContain("/auth/google/callback");
  expect(new URL(page.url()).search).toBe("");
});

test("a doctor's Sign-in and calendar: passkey, Google Calendar and the video room link", async ({ page }) => {
  await signInDoctor(page);
  // the switches turned on from here (faked answers); the doctor's real session stays
  const keys: { id: string; label: string; created_at: string; last_used_at: string | null }[] = [];
  let room: { saved: boolean; host: string | null } = { saved: false, host: null };
  const posted: string[] = [];
  await page.route(/\/api\/v2\/(auth\/options|auth\/passkeys.*|integrations\/google-calendar.*|doctor\/video-link.*)$/, async (r) => {
    const path = new URL(r.request().url()).pathname.replace(/^.*\/api\/v2/, "");
    const m = r.request().method();
    if (m === "POST") posted.push(path);
    if (path === "/auth/options") return json(r, 200, ON);
    if (path === "/auth/passkeys") return json(r, 200, { items: keys });
    if (path === "/auth/passkeys/register/options") return json(r, 200, { challenge_id: "ch1", publicKey: { challenge: "AAAAAAAAAAAAAAAAAAAAAA", rp: { id: "127.0.0.1", name: "MedBridge" }, user: { id: "AAAA", name: KIRAN, displayName: "Dr Kiran" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "required", userVerification: "required" }, attestation: "none" } });
    if (path === "/auth/passkeys/register/verify") {
      keys.push({ id: "k1", label: "Passkey on this device", created_at: "2026-12-19T10:00:00Z", last_used_at: null });
      return json(r, 201, { passkey_id: "k1" });
    }
    if (path === "/integrations/google-calendar") return json(r, 200, { connected: false, scopes: [], requested_scopes: [], calendar_ready: false });
    if (path === "/integrations/google-calendar/connect") return json(r, 200, { auth_url: `${GOOGLE}?scope=calendar.freebusy&state=${STATE}`, scopes: [] });
    if (path === "/doctor/video-link" && m === "GET") return json(r, 200, { ...room, updated_at: null, hosts: [] });
    if (path === "/doctor/video-link") {
      const url = String((r.request().postDataJSON() as { url?: string }).url ?? "");
      if (!url.startsWith("https://meet.google.com/")) return json(r, 422, { error: "link_invalid", message: "server words" });
      room = { saved: true, host: "meet.google.com" };
      return json(r, 200, room);
    }
    return json(r, 404, { error: "not_found", message: "x" });
  });
  // the browser's passkey prompt, stood in for (no real authenticator in the test browsers)
  await page.addInitScript(() => {
    const buf = (n: number[]) => new Uint8Array(n).buffer;
    Object.defineProperty(navigator, "credentials", { configurable: true, value: { create: async () => ({ id: "AQID", rawId: buf([1, 2, 3]), type: "public-key", authenticatorAttachment: "platform", response: { clientDataJSON: buf([1]), attestationObject: buf([2]), getTransports: () => ["internal"] }, getClientExtensionResults: () => ({}) }), get: async () => null } });
    if (typeof window.PublicKeyCredential !== "function") Object.defineProperty(window, "PublicKeyCredential", { configurable: true, value: function PublicKeyCredential() {} });
  });
  await page.reload(); // the same browser session, now with the switches on (refresh cookie)
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 45_000 });
  const open = page.getByTestId("ws-extras").filter({ visible: true }).first();
  await expect(open).toBeVisible({ timeout: 30_000 });
  await open.click();
  const dlg = page.getByTestId("ws-extras-dialog");
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId("ws-pk-none")).toHaveText(INTEG_TEXT.pkNone[0]);
  await dlg.getByTestId("ws-pk-add").click();
  await expect(dlg.getByTestId("ws-extras-msg")).toHaveText(INTEG_TEXT.pkAdded[0]);
  await expect(dlg.getByTestId("ws-pk-item")).toContainText("Added 2026-12-19");
  // the video room link: a public Jitsi link is refused in plain words, a Meet room is kept by its host only
  await dlg.getByTestId("ws-room-input").fill("https://meet.jit.si/medbridge-room");
  await dlg.getByTestId("ws-room-save").click();
  await expect(dlg.getByTestId("ws-extras-msg")).toHaveText(INTEG_TEXT.roomBad[0]);
  await expect(page.getByText("server words")).toHaveCount(0);
  await dlg.getByTestId("ws-room-input").fill("https://meet.google.com/abc-defg-hij");
  await dlg.getByTestId("ws-room-save").click();
  await expect(dlg.getByTestId("ws-room-state")).toHaveText("Saved: a meet.google.com room");
  await expect(dlg).not.toContainText("abc-defg-hij");
  // every tap target in the dialog is at least 44 px tall (whole CSS pixels: Firefox reports 44 px as 43.99999)
  for (const b of await dlg.locator("button, input").all()) expect(Math.round((await b.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
  // Google Calendar: Connect goes to Google's own consent page (stood in for: it sends the browser back)
  await fakeGoogle(page, (origin) => `${origin}/gcal/callback/?error=access_denied&state=${STATE}`);
  await expect(dlg.getByTestId("ws-cal-state")).toHaveText(INTEG_TEXT.calNot[0]);
  await dlg.getByTestId("ws-cal-connect").click();
  await expect(page).toHaveURL(/\/gcal\/callback\//, { timeout: 30_000 });
  expect(posted).toEqual(["/auth/passkeys/register/options", "/auth/passkeys/register/verify", "/doctor/video-link", "/doctor/video-link", "/integrations/google-calendar/connect"]);
});
