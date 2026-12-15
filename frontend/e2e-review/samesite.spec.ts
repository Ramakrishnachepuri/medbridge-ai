// M9 S15: staying signed in on Safari (iOS, iPadOS, macOS) needs the web site and the API on ONE site.
// Safari blocks every third-party cookie, Partitioned (CHIPS) ones included, so on the two onrender.com
// review hosts (two different sites: onrender.com is on the Public Suffix List) the httpOnly refresh cookie
// is never stored and a reload shows the sign-in. Chromium and Firefox keep the Partitioned cookie.
// This spec runs in every https layout of playwright.review.config.ts and states the result per browser:
//   REVIEW_E2E_SAME_ORIGIN=1  the Render static-site rewrite of /api/* to the API, emulated by
//                             scripts/review-tls-proxy.mjs: one origin, SameSite=Strict, every browser stays
//                             signed in (WebKit included);
//   REVIEW_E2E_CROSS_SITE=1 REVIEW_E2E_TLS=1  the current two-site review: WebKit stores no refresh cookie
//                             and a reload signs the person out (the documented limitation); Chromium and
//                             Firefox stay signed in.
// Every test starts on its own fresh copy of the database (fixtures.ts). Synthetic accounts only; the
// sign-in limit is unchanged.
import type { BrowserContext, Page, Request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { accounts, claimCode } from "./creds";
import { REVIEW_API_PORT, REVIEW_BROWSER_API, REVIEW_CROSS_SITE, REVIEW_SAME_ORIGIN, REVIEW_TLS, REVIEW_WEB_ORIGIN } from "../playwright.review.config";

const WEB = REVIEW_WEB_ORIGIN;
const ASHA = "asha.patient@example.test";

if (!REVIEW_TLS) throw new Error("samesite.spec.ts runs over https only: REVIEW_E2E_SAME_ORIGIN=1, or REVIEW_E2E_CROSS_SITE=1 with REVIEW_E2E_TLS=1");

/** Does this browser keep the session across a reload in this layout? Only WebKit across two sites does not. */
const persists = (browserName: string) => !(REVIEW_CROSS_SITE && browserName === "webkit");

async function signInAtRoot(page: Page, email: string) {
  const a = accounts()[email];
  await page.goto("/");
  await expect(page.getByTestId("review-email")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
}

async function reloadAndSettle(page: Page) {
  await page.reload();
  await expect(page.getByTestId("ws-header").or(page.getByTestId("review-signin")).or(page.getByTestId("review-common-signin").getByTestId("review-email"))).toBeVisible({ timeout: 30_000 });
}

/** The refresh cookie this browser stored (host-only on 127.0.0.1 in both layouts), or undefined. */
async function refreshCookie(ctx: BrowserContext) {
  return (await ctx.cookies()).find((c) => c.name === "mb_refresh" && c.domain === "127.0.0.1");
}

function apiRequests(page: Page) {
  const seen: Request[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) seen.push(r);
  });
  return seen;
}

test("reload, address bar and site root: same origin keeps every browser signed in; across two sites WebKit is signed out (Safari limitation)", async ({ page, context, browserName }) => {
  const calls = apiRequests(page);
  const answers: { path: string; status: number; error?: string }[] = [];
  page.on("response", async (res) => {
    const p = new URL(res.url()).pathname;
    if (p === "/api/v2/auth/session" || p === "/api/v2/auth/refresh") answers.push({ path: p, status: res.status(), error: ((await res.json().catch(() => ({}))) as { error?: string }).error });
  });
  await signInAtRoot(page, ASHA);
  expect(new URL(page.url()).pathname).toBe("/patient.html");
  // every API call goes where this layout says: the page's own origin (rewrite) or the API site
  expect(calls.length).toBeGreaterThan(0);
  for (const r of calls) expect(new URL(r.url()).origin).toBe(REVIEW_BROWSER_API);
  if (REVIEW_SAME_ORIGIN) {
    for (const r of calls) expect(new URL(r.url()).port).not.toBe(String(REVIEW_API_PORT));
    // the page's CSP lets it connect to its own origin only (no API host listed)
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    const connect = (csp ?? "").split("; ").find((d) => d.startsWith("connect-src ")) ?? "";
    expect(connect).toContain("'self'");
    expect(connect).not.toContain("127.0.0.1");
  }

  const c1 = await refreshCookie(context);
  answers.length = 0; // the page's first load (before signing in) asked too and was told no_session
  if (!persists(browserName)) {
    // WebKit (like Safari) refuses the API's cookie as a third-party cookie, Partitioned or not
    expect(c1).toBeUndefined();
    await reloadAndSettle(page);
    await expect(page.getByTestId("review-signin").or(page.getByTestId("review-common-signin").getByTestId("review-email"))).toBeVisible();
    await expect(page.getByTestId("ws-header")).toHaveCount(0);
    const boot = answers.filter((a) => a.path === "/api/v2/auth/session");
    expect(boot.length).toBeGreaterThan(0);
    for (const a of boot) expect(a).toMatchObject({ status: 401, error: "no_session" });
    return;
  }
  expect(c1).toBeTruthy();
  expect(c1).toMatchObject({ httpOnly: true, secure: true, path: "/api/v2/auth", sameSite: REVIEW_CROSS_SITE ? "None" : "Strict" });
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-header")).toBeVisible();
  await expect(page.getByTestId("ws-patient")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/patient.html");
  const c2 = await refreshCookie(context);
  expect(c2!.value).not.toBe(c1!.value); // the reload rotated the refresh token
  expect(answers.map((a) => a.path)).toContain("/api/v2/auth/session");
  for (const a of answers) expect(a.status).toBe(200);
  await page.goto("/patient.html");
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await page.goto("/");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 30_000 });
  for (const r of calls) expect(new URL(r.url()).origin).toBe(REVIEW_BROWSER_API);
});

test("close the tab and open the site again in the same browser: same answer as a reload", async ({ context, browserName }) => {
  const page = await context.newPage();
  await signInAtRoot(page, ASHA);
  await page.close();
  const again = await context.newPage();
  await again.goto("/patient.html");
  await expect(again.getByTestId("ws-header").or(again.getByTestId("review-signin"))).toBeVisible({ timeout: 30_000 });
  if (persists(browserName)) await expect(again.getByTestId("ws-header")).toBeVisible();
  else await expect(again.getByTestId("review-signin")).toBeVisible();
  // sign out still ends it for good
  if (persists(browserName)) {
    await again.getByTestId("ws-signout").click();
    await expect(again.getByTestId("review-email")).toBeVisible({ timeout: 30_000 });
    expect(await refreshCookie(context)).toBeUndefined();
    await again.goto("/patient.html");
    await expect(again.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  }
});

test("the API as the page reaches it still refuses foreign Origins, a missing Origin and a missing CSRF value; Set-Cookie passes through unchanged", async ({ page, context, playwright, browserName }) => {
  await signInAtRoot(page, ASHA);
  const cookie = (await refreshCookie(context))?.value;
  expect(Boolean(cookie)).toBe(persists(browserName));
  // the same refusals through the rewrite path as on the API's own host (the API sees Host = its own
  // host and Origin = the web origin, so only the allow-list can let a caller in)
  const api = await playwright.request.newContext({ ignoreHTTPSErrors: true });
  const raw = cookie ?? "not-a-cookie";
  for (const origin of [null, "https://evil.example.test", "https://attacker.onrender.com", "https://medbridge-review-api.onrender.com"]) {
    const b = await api.post(`${REVIEW_BROWSER_API}/api/v2/auth/session`, { headers: { Cookie: `mb_refresh=${raw}`, ...(origin ? { Origin: origin } : {}) } });
    expect(b.status(), String(origin)).toBe(403);
    expect(b.headers()["access-control-allow-origin"]).toBeUndefined();
  }
  const noCsrf = await api.post(`${REVIEW_BROWSER_API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${raw}`, Origin: WEB } });
  expect(noCsrf.status()).toBe(403); // what a cross-site form can send: the cookie, never the CSRF header
  if (!persists(browserName)) {
    await api.dispose();
    return;
  }
  // the allow-listed web origin gets the CSRF value; a refresh with it rotates the cookie, and the new
  // Set-Cookie arrives with every attribute the API set (Strict on one site, None + Partitioned across two)
  const ok = await api.post(`${REVIEW_BROWSER_API}/api/v2/auth/session`, { headers: { Cookie: `mb_refresh=${raw}`, Origin: WEB } });
  expect(ok.status()).toBe(200);
  const csrf = ((await ok.json()) as { csrf_token: string }).csrf_token;
  const r = await api.post(`${REVIEW_BROWSER_API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${raw}`, "X-MB-CSRF": csrf, Origin: WEB } });
  expect(r.status()).toBe(200);
  const set = r.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value.toLowerCase());
  const refresh = set.find((v) => v.startsWith("mb_refresh="));
  expect(refresh).toBeTruthy();
  for (const part of ["httponly", "secure", "path=/api/v2/auth", "max-age=1800"]) expect(refresh).toContain(part);
  expect(refresh).not.toContain("domain=");
  if (REVIEW_SAME_ORIGIN) {
    expect(refresh).toContain("samesite=strict");
    expect(refresh).not.toContain("partitioned");
  } else {
    expect(refresh).toContain("samesite=none");
    expect(refresh).toContain("partitioned");
  }
  await api.dispose();
});
