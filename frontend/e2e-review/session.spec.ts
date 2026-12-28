// M9 DEC-7: the review site keeps people signed in across a reload and normal navigation, safely.
// The web app keeps the access token and the CSRF value in memory only; after a reload it asks the API
// (POST /api/v2/auth/session, httpOnly refresh cookie, Origin on the allow-list) for the CSRF value of its
// cookie and refreshes once (HttpClient.resume). Web 127.0.0.1:<web port> and API 127.0.0.1:<api port>
// are different origins, as on Render. Every test starts on its own fresh copy of the database
// (fixtures.ts), so its sign-ins, sessions and rate-limit buckets never reach another test; the sign-in
// limit (5 per 5 minutes per account) is unchanged. Synthetic accounts only.
import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";
import { expect, reviewSessions, test } from "./fixtures";
import { accounts, claimCode, wrongCode } from "./creds";
import { REVIEW_API_PORT, REVIEW_BROWSER_API, REVIEW_CROSS_SITE, REVIEW_WEB_ORIGIN, REVIEW_WEB_PORT } from "../playwright.review.config";
import { REVIEW_LOGIN_INVALID } from "../src/saas/reviewText";

const API = `http://127.0.0.1:${REVIEW_API_PORT}`;
const WEB = REVIEW_WEB_ORIGIN; // http://127.0.0.1:<port>, or http://localhost:<port> with REVIEW_E2E_CROSS_SITE=1
const ASHA = "asha.patient@example.test";
const KIRAN = "kiran.doctor@example.test";
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;

/** Every token the API handed this page (access and CSRF values from the JSON bodies). */
function collectTokens(page: Page) {
  const seen: string[] = [];
  page.on("response", async (res) => {
    // the API as the page calls it (its own origin with REVIEW_E2E_SAME_ORIGIN=1, the Render /api rewrite)
    if (!res.url().startsWith(`${REVIEW_BROWSER_API}/api/v2/auth/`) || res.status() !== 200) return;
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    for (const k of ["access_token", "csrf_token"]) if (typeof body[k] === "string") seen.push(body[k] as string);
  });
  return seen;
}

/** The API's refresh cookie in this browser. (All cookies: cookies(url) leaves Secure cookies out for an http:// URL.) */
async function refreshCookie(ctx: BrowserContext) {
  return (await ctx.cookies()).find((c) => c.name === "mb_refresh" && c.domain === "127.0.0.1");
}

/** Signs in on the per-page review sign-in of a workspace page. */
async function signInOn(page: Page, path: string, email: string) {
  const a = accounts()[email];
  await page.goto(path);
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
}

/** Signs in on the common sign-in page at the site root (lands on the role's workspace page). */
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

/** Reloads and waits until the page has decided: the workspace (signed in) or its sign-in. */
async function reloadAndSettle(page: Page) {
  await page.reload();
  await expect(page.getByTestId("ws-header").or(page.getByTestId("review-signin")).or(page.getByTestId("review-common-signin").getByTestId("review-email"))).toBeVisible({ timeout: 30_000 });
}

/** Everything the page can store: localStorage, sessionStorage, every IndexedDB store, Cache Storage, document.cookie. */
async function browserStorage(page: Page) {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const [name, s] of [["local", localStorage], ["session", sessionStorage]] as const)
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i) ?? "";
        out.push(`${name}:${k}=${s.getItem(k)}`);
      }
    const dbs = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
    for (const d of dbs) {
      if (!d.name) continue;
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(d.name as string);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const st of Array.from(db.objectStoreNames)) {
        const all = await new Promise<unknown[]>((res, rej) => {
          const q = db.transaction(st, "readonly").objectStore(st).getAll();
          q.onsuccess = () => res(q.result);
          q.onerror = () => rej(q.error);
        });
        out.push(`idb:${d.name}/${st}=${JSON.stringify(all)}`);
      }
      db.close();
    }
    if (typeof caches !== "undefined") out.push(`caches=${(await caches.keys()).join(",")}`);
    return { text: out.join("\n"), cookie: document.cookie, idbListed: typeof indexedDB.databases === "function" };
  });
}

/** No auth token anywhere in browser storage (DEC-7). The page's cookie string may only carry the CSRF
 * pairing value, never the access or refresh token (the refresh cookie is httpOnly). */
async function expectNoTokenInStorage(page: Page, seen: string[], refresh: string) {
  const s = await browserStorage(page);
  expect(s.idbListed).toBe(true);
  expect(seen.length).toBeGreaterThan(0);
  for (const v of [...seen, refresh]) expect(s.text).not.toContain(v);
  expect(s.text).not.toMatch(JWT);
  expect(s.cookie).not.toMatch(JWT);
  expect(s.cookie).not.toContain("mb_refresh");
  expect(s.cookie).not.toContain(refresh);
}

async function bootstrapCsrf(request: APIRequestContext, cookie: string, origin: string | null = WEB) {
  return request.post(`${API}/api/v2/auth/session`, { headers: { Cookie: `mb_refresh=${cookie}`, ...(origin ? { Origin: origin } : {}) } });
}

test("a reload and normal navigation keep the person signed in; no token in any browser storage; cookie flags", async ({ page, context }) => {
  const seen = collectTokens(page);
  const asked: { url: string; origin: string | null; csrf: string | null }[] = [];
  page.on("request", async (r) => {
    if (/\/api\/v2\/auth\/(session|refresh|resume)$/.test(r.url())) asked.push({ url: r.url(), origin: await r.headerValue("origin"), csrf: await r.headerValue("x-mb-csrf") });
  });
  await signInAtRoot(page, ASHA);
  expect(new URL(page.url()).pathname).toBe("/patient.html");
  const c1 = await refreshCookie(context);
  expect(c1).toBeTruthy();
  // the refresh cookie: httpOnly, Secure, SameSite (Strict on one site; None, partitioned, across two
  // sites, as on Render), scoped to the API's auth path, host-only on the API's host
  expect(c1).toMatchObject({ httpOnly: true, secure: true, sameSite: REVIEW_CROSS_SITE ? "None" : "Strict", path: "/api/v2/auth", domain: "127.0.0.1" });
  await expectNoTokenInStorage(page, seen, c1!.value);

  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-header")).toBeVisible();
  await expect(page.getByTestId("ws-patient")).toBeVisible();
  await expect(page.getByTestId("review-signin")).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/patient.html");
  // the reload resumed from the web origin (login latency, 2026-12-27: one /auth/resume call does the /auth/session
  // Origin check and one rotation; /auth/refresh, when used, still carries the CSRF header)
  const boot = asked.filter((a) => a.url.endsWith("/auth/resume"));
  expect(boot.length).toBeGreaterThan(0);
  for (const a of asked) expect(a.origin).toBe(WEB);
  for (const a of asked.filter((x) => x.url.endsWith("/auth/refresh"))) expect(a.csrf).toBeTruthy();
  const c2 = await refreshCookie(context);
  expect(c2!.value).not.toBe(c1!.value);
  await expectNoTokenInStorage(page, seen, c2!.value);

  // typing the address again, and the site root (which sends a signed-in person to their workspace)
  await page.goto("/patient.html");
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await page.goto("/");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe("/patient.html");
  // back and forward
  await page.goBack();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await page.goForward();
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  // a second tab of the same browser shares the session (rotations take turns under one Web Lock)
  const tab2 = await context.newPage();
  await tab2.goto("/patient.html");
  await expect(tab2.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-header")).toBeVisible();
  await reloadAndSettle(tab2);
  await expect(tab2.getByTestId("ws-header")).toBeVisible();
  await expectNoTokenInStorage(tab2, seen, (await refreshCookie(context))!.value);
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
});

test("sign out, then a reload stays signed out (the server ended the session and cleared the cookie)", async ({ page, context, request }) => {
  await signInAtRoot(page, ASHA);
  const before = (await refreshCookie(context))!.value;
  await page.getByTestId("ws-signout").click();
  await expect(page.getByTestId("review-email")).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe("/");
  expect(await refreshCookie(context)).toBeUndefined();
  await reloadAndSettle(page);
  await expect(page.getByTestId("review-common-signin").getByTestId("review-email")).toBeVisible();
  await page.goto("/patient.html");
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
  // a copy of the old cookie is useless too: the session is over on the server
  const b = await bootstrapCsrf(request, before);
  expect(b.status()).toBe(200);
  const r = await request.post(`${API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${before}`, "X-MB-CSRF": ((await b.json()) as { csrf_token: string }).csrf_token, Origin: WEB } });
  expect(r.status()).toBe(401);
});

test("idle expiry and the absolute limit sign the person out on the next reload", async ({ page, context }) => {
  await signInOn(page, "/patient.html", ASHA);
  reviewSessions(ASHA, "idle"); // no activity for 31 minutes (the idle window is 30)
  await reloadAndSettle(page);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
  expect(await refreshCookie(context)).toBeUndefined(); // the API cleared it with its refusal
  await signInOn(page, "/patient.html", ASHA);
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-header")).toBeVisible(); // a fresh session works again
  reviewSessions(ASHA, "absolute"); // 12 hours after sign-in, however active
  await reloadAndSettle(page);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
});

test("a revoked session cannot refresh: the next reload shows the sign-in", async ({ page }) => {
  await signInOn(page, "/patient.html", ASHA);
  reviewSessions(ASHA, "revoke");
  await reloadAndSettle(page);
  await expect(page.getByTestId("review-signin")).toBeVisible();
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
});

test("refresh-token reuse: replaying a rotated cookie ends the whole session", async ({ page, context, request }) => {
  await signInOn(page, "/patient.html", ASHA);
  const stolen = (await refreshCookie(context))!.value;
  await reloadAndSettle(page); // the real tab rotates the cookie
  await expect(page.getByTestId("ws-header")).toBeVisible();
  const current = (await refreshCookie(context))!.value;
  expect(current).not.toBe(stolen);
  // an attacker who copied the old cookie replays it (even with a valid CSRF value and the right Origin)
  const b = await bootstrapCsrf(request, stolen);
  const csrf = ((await b.json()) as { csrf_token: string }).csrf_token;
  const r = await request.post(`${API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${stolen}`, "X-MB-CSRF": csrf, Origin: WEB } });
  expect(r.status()).toBe(401);
  expect(((await r.json()) as { error: string }).error).toBe("refresh_reused");
  // the real tab is signed out at its next reload too
  await reloadAndSettle(page);
  await expect(page.getByTestId("review-signin")).toBeVisible();
});

test("CSRF: refused without the token, with a wrong token and from a foreign Origin; nothing used up", async ({ page, context, request }) => {
  await signInOn(page, "/patient.html", ASHA);
  const cookie = (await refreshCookie(context))!.value;
  const refresh = (h: Record<string, string>) => request.post(`${API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${cookie}`, ...h } });
  expect((await refresh({ Origin: WEB })).status()).toBe(403); // the cookie alone, what a cross-site form sends
  expect(((await (await refresh({ Origin: WEB, "X-MB-CSRF": "A".repeat(43) })).json()) as { error: string }).error).toBe("csrf_failed");
  for (const origin of [null, "https://evil.example.test", "https://attacker.onrender.com", `http://127.0.0.1:${REVIEW_WEB_PORT + 1}`]) {
    const b = await bootstrapCsrf(request, cookie, origin);
    expect(b.status(), String(origin)).toBe(403);
    expect(b.headers()["access-control-allow-origin"]).toBeUndefined();
  }
  const good = ((await (await bootstrapCsrf(request, cookie)).json()) as { csrf_token: string }).csrf_token;
  expect((await refresh({ Origin: "https://evil.example.test", "X-MB-CSRF": good })).status()).toBe(403);
  // a cross-origin page in the browser cannot read the bootstrap answer either (CORS: only the web origin)
  const pre = await request.fetch(`${API}/api/v2/auth/session`, { method: "OPTIONS", headers: { Origin: "https://evil.example.test", "Access-Control-Request-Method": "POST" } });
  expect(pre.headers()["access-control-allow-origin"]).toBeUndefined();
  // the refused calls consumed nothing: the page still continues its session
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-header")).toBeVisible();
});

test("MFA is still required on a fresh sign-in, while the signed-in browser stays signed in", async ({ page, browser }) => {
  await signInOn(page, "/doctor.html", KIRAN);
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 30_000 });
  // another browser (no cookie) must give the password AND a fresh authenticator code
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto("/doctor.html");
  await expect(p2.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  await expect(p2.getByTestId("review-code")).toHaveAttribute("required", "");
  const a = accounts()[KIRAN];
  await p2.getByTestId("review-email").fill(a.email);
  await p2.getByTestId("review-password").fill(a.password);
  await p2.getByTestId("review-code").fill(wrongCode(a));
  await p2.getByTestId("review-submit").click();
  await expect(p2.getByTestId("review-signin-error")).toHaveText(REVIEW_LOGIN_INVALID, { timeout: 30_000 });
  await expect(p2.getByTestId("ws-header")).toHaveCount(0);
  await p2.reload();
  await expect(p2.getByTestId("review-signin")).toBeVisible({ timeout: 30_000 });
  expect(await refreshCookie(other)).toBeUndefined();
  await other.close();
});

test("roles and workspaces after a reload: the patient opens no doctor, family or admin workspace; the doctor keeps only his own", async ({ page, browser }) => {
  await signInOn(page, "/patient.html", ASHA);
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 30_000 });
  for (const path of ["/doctor.html", "/family.html", "/admin.html#clinic", "/admin.html#platform"]) {
    await page.goto(path);
    await expect(page.getByTestId("ws-no-access")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("ws-header")).toHaveCount(0);
  }
  const kctx = await browser.newContext();
  const k = await kctx.newPage();
  await signInOn(k, "/doctor.html", KIRAN);
  await reloadAndSettle(k);
  await expect(k.getByTestId("ws-doctor")).toBeVisible({ timeout: 30_000 });
  for (const path of ["/patient.html", "/family.html"]) {
    await k.goto(path);
    await expect(k.getByTestId("ws-no-access")).toBeVisible({ timeout: 30_000 });
  }
  await kctx.close();
});

/** Opens "Sign out on other devices" in the workspace header. */
async function openOtherDevices(page: Page) {
  await page.getByTestId("ws-devices").click();
  await expect(page.getByTestId("ws-devices-dialog")).toBeVisible();
}

/** Another device (its own browser context) signed in as the same person on the same workspace page. */
async function otherDevice(browser: Browser, path: string, email: string) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await signInOn(p, path, email);
  return { ctx, p };
}

test("sign out on other devices (patient): a stale identity goes through the confirm step; the other device is signed out, this one stays", async ({ page, context, browser, request }) => {
  const other = await otherDevice(browser, "/patient.html", ASHA);
  const otherCookie = (await refreshCookie(other.ctx))!.value;
  await signInOn(page, "/patient.html", ASHA);
  reviewSessions(ASHA, "stale"); // the codes were entered more than 5 minutes ago
  await openOtherDevices(page);
  await page.getByTestId("ws-devices-go").click();
  await expect(page.getByTestId("ws-devices-reauth")).toBeVisible({ timeout: 30_000 }); // the server asked for the check
  await expect(page.getByTestId("ws-devices-done")).toHaveCount(0);
  await page.getByTestId("ws-devices-reauth-send").click();
  const a = accounts()[ASHA];
  await page.getByTestId("ws-devices-reauth-code").fill(wrongCode(a));
  await page.getByTestId("ws-devices-reauth-check").click();
  await expect(page.getByTestId("ws-devices-error")).toHaveText("That code is not right. Please try again.", { timeout: 30_000 });
  await reloadAndSettle(other.p); // a wrong code ended nothing
  await expect(other.p.getByTestId("ws-header")).toBeVisible();
  await page.getByTestId("ws-devices-reauth-code").fill(await claimCode(a)); // the right code, same dialog
  await page.getByTestId("ws-devices-reauth-check").click();
  await expect(page.getByTestId("ws-devices-done")).toHaveText("Done. One other sign-in was ended. You are still signed in here.", { timeout: 30_000 });
  await page.getByTestId("ws-devices-close").click();
  await expect(page.getByTestId("ws-devices-dialog")).toHaveCount(0);
  // the other device is signed out at its next reload, and its old cookie is refused by the API
  await reloadAndSettle(other.p);
  await expect(other.p.getByTestId("review-signin")).toBeVisible();
  await expect(other.p.getByTestId("ws-header")).toHaveCount(0);
  const b = await bootstrapCsrf(request, otherCookie);
  if (b.status() === 200) {
    const r = await request.post(`${API}/api/v2/auth/refresh`, { headers: { Cookie: `mb_refresh=${otherCookie}`, "X-MB-CSRF": ((await b.json()) as { csrf_token: string }).csrf_token, Origin: WEB } });
    expect(r.status()).toBe(401);
  } else expect(b.status()).toBe(401);
  // this device stays signed in, also after a reload
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-patient")).toBeVisible();
  expect(await refreshCookie(context)).toBeTruthy();
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
  await other.ctx.close();
});

test("sign out on other devices (doctor, in his clinic): the confirm step with the authenticator, in Telugu; MFA and roles kept", async ({ page, browser }) => {
  const other = await otherDevice(browser, "/doctor.html", KIRAN);
  await signInOn(page, "/doctor.html", KIRAN);
  await expect(page.getByTestId("ws-doctor")).toBeVisible();
  reviewSessions(KIRAN, "stale");
  await page.getByTestId("dc-lang").selectOption("te");
  await openOtherDevices(page);
  await expect(page.getByTestId("ws-devices-dialog")).toContainText("ఇతర పరికరాల్లో సైన్ అవుట్ చేయండి");
  await page.getByTestId("ws-devices-go").click();
  await expect(page.getByTestId("ws-devices-reauth")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("ws-devices-reauth-send").click();
  await expect(page.getByTestId("ws-devices-reauth")).toContainText("ఆథెంటికేటర్");
  await page.getByTestId("ws-devices-reauth-code").fill(await claimCode(accounts()[KIRAN]));
  await page.getByTestId("ws-devices-reauth-check").click();
  await expect(page.getByTestId("ws-devices-done")).toHaveText("పూర్తయింది. మరో ఒక సైన్ ఇన్ ముగిసింది. ఇక్కడ మీరు ఇంకా సైన్ ఇన్‌లోనే ఉన్నారు.", { timeout: 30_000 });
  await reloadAndSettle(other.p);
  await expect(other.p.getByTestId("review-signin")).toBeVisible();
  await reloadAndSettle(page);
  await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 30_000 });
  for (const path of ["/patient.html", "/family.html"]) {
    await page.goto(path);
    await expect(page.getByTestId("ws-no-access")).toBeVisible({ timeout: 30_000 });
  }
  await other.ctx.close();
});

test("sign out on other devices is in the family, clinic admin and platform admin workspaces too (fresh identity: no extra step; Hindi)", async ({ browser }) => {
  for (const [email, path, root] of [["meena.family@example.test", "/family.html", "ws-family"], ["clinic.admin@example.test", "/admin.html#clinic", "ws-admin"], ["platform.admin1@example.test", "/admin.html#platform", "ws-admin"]] as const) {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await signInOn(p, path, email);
    await expect(p.getByTestId(root)).toBeVisible({ timeout: 30_000 });
    await openOtherDevices(p);
    await expect(p.getByTestId("ws-devices-dialog")).toContainText("Sign out on other devices");
    await p.getByTestId("ws-devices-go").click(); // signed in a moment ago: the code from sign-in counts
    await expect(p.getByTestId("ws-devices-done")).toHaveText("Done. You were not signed in anywhere else.", { timeout: 30_000 });
    await expect(p.getByTestId("ws-devices-reauth")).toHaveCount(0);
    await p.getByTestId("ws-devices-close").click();
    await p.locator("select[data-testid$='-lang']").first().selectOption("hi");
    await openOtherDevices(p);
    await expect(p.getByTestId("ws-devices-dialog")).toContainText("दूसरे डिवाइस पर साइन आउट करें");
    expect(await p.locator("body").innerText(), email).not.toContain("\u2014");
    await p.getByTestId("ws-devices-cancel").click();
    await reloadAndSettle(p);
    await expect(p.getByTestId(root)).toBeVisible();
    await ctx.close();
  }
});
