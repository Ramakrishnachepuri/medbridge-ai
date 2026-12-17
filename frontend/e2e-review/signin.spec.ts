// M3 review site: the common sign-in page at the site root (build:review index.html) against the
// real SaaS API in review mode. M9: every test starts on its own fresh copy of the database (fixtures.ts),
// so its sign-ins never share a rate-limit bucket with another test (limits unchanged: 5 tries per 5
// minutes per account, 30 per 15 minutes per IP).
// Each browser project lands one role; together the six cover all five review roles, both role
// choosers (Meena: family + patient; Dr Kiran: doctor + clinic admin) and a wrong code.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { REVIEW_BANNER_TEXT, REVIEW_LOGIN_INVALID } from "../src/saas/reviewText";
import { st } from "../src/saas/signinText";
import { NETWORK_MESSAGES } from "../src/saas/networkError";
import { expectInView } from "../e2e-saas/inView";
import { accounts, claimCode, wrongCode } from "./creds";

type Plan = { email: string; choose?: string[]; pick?: string; path: string; hash: string; ws: "patient" | "family" | "doctor" | "admin" };
const PLAN: Record<string, Plan> = {
  chromium: { email: "asha.patient@example.test", path: "/patient.html", hash: "", ws: "patient" },
  mobile: { email: "meena.family@example.test", choose: ["patient", "family"], pick: "family", path: "/family.html", hash: "", ws: "family" },
  firefox: { email: "kiran.doctor@example.test", choose: ["doctor", "clinic_admin"], pick: "doctor", path: "/doctor.html", hash: "", ws: "doctor" },
  webkit: { email: "clinic.admin@example.test", path: "/admin.html", hash: "#clinic", ws: "admin" },
  iphone: { email: "platform.admin1@example.test", path: "/admin.html", hash: "#platform", ws: "admin" },
  tablet: { email: "kiran.doctor@example.test", choose: ["doctor", "clinic_admin"], pick: "clinic_admin", path: "/admin.html", hash: "#clinic", ws: "admin" },
};
const BURGUNDY = "rgb(128, 0, 32)";
// Hostile parameters on the sign-in URL: none of them may choose where the user lands.
const HOSTILE = "/?next=https%3A%2F%2Fevil.example%2F&returnTo=%2F%2Fevil.example%2Fx&redirect=javascript%3Aalert(1)#https://evil.example/";

function plan(name: string) {
  const p = PLAN[name];
  if (!p) throw new Error(`no common sign-in plan for project ${name}`);
  return { ...p, account: accounts()[p.email] };
}

async function fill(page: Page, email: string, password: string, code: string) {
  await page.getByTestId("review-email").fill(email);
  await page.getByTestId("review-password").fill(password);
  await page.getByTestId("review-code").fill(code);
  await page.getByTestId("review-submit").click();
}

test("the site root is the common sign-in page: noindex, banner, brand, labels, three languages, fits 360 px", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("MedBridge review: Sign in");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const banner = page.getByTestId("review-banner");
  await expect(banner).toHaveText(REVIEW_BANNER_TEXT);
  await expect(banner).toHaveCSS("background-color", BURGUNDY);
  const form = page.getByTestId("review-common-signin");
  await expect(form).toContainText("MedBridge");
  await expect(form).not.toContainText("RSPRS"); // M10 BRAND-01: MedBridge alone
  await expect(page.getByTestId("signin-brand")).toHaveCSS("color", BURGUNDY);
  // accessible labels (getByLabel goes through <label for>)
  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Password")).toHaveAttribute("type", "password");
  await expect(page.getByLabel("6-digit code from your authenticator app")).toHaveAttribute("autocomplete", "one-time-code");
  await expect(page.getByTestId("review-submit")).toHaveCSS("background-color", BURGUNDY);
  // M10 Phase 2b (owner acceptance): filled and pressable before anything is typed; checked on press
  await expect(page.getByTestId("review-submit")).toBeEnabled();
  await expect(page.getByTestId("signin-send")).toHaveCount(0); // no email-code sign-in on review
  await expect(page.getByTestId("role-switcher")).toHaveCount(0);
  await expect(page.getByTestId("signin-ai-note")).toHaveCount(0);
  let text = await page.locator("body").innerText();
  expect(text).not.toContain("\u2014");
  expect(text).not.toContain("MedBridge AI");
  // Telugu and Hindi (M10 O10: no AI-written notice in ordinary navigation; the human review is tracked, not announced)
  await page.getByTestId("signin-lang-te").click();
  await expect(page.getByTestId("signin-lang-te")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("lang", "te");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MedBridge లోకి సైన్ ఇన్ చేయండి");
  await expect(page.getByTestId("signin-ai-note")).toHaveCount(0);
  await expect(page.getByLabel("పాస్‌వర్డ్")).toHaveAttribute("type", "password");
  await page.getByTestId("signin-lang-hi").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("MedBridge में साइन इन करें");
  await expect(page.getByTestId("signin-ai-note")).toHaveCount(0);
  text = await page.locator("body").innerText();
  expect(text).not.toContain("\u2014");
  await page.getByTestId("signin-lang-en").click();
  await expect(page.getByTestId("signin-ai-note")).toHaveCount(0);
  // a 360 px phone: nothing wider than the viewport
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(form).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

// M10 Phase 2b (owner acceptance, as the auth screens): Sign in stays filled and pressable; pressed with
// a field missing, the message sits under that field in the page's language, in view, the cursor goes to
// the first field to fix, and nothing is sent to the server.
test("Sign in pressed with fields missing: the message at each field (English, Telugu, Hindi), cursor in the first, nothing sent", async ({ page }) => {
  let posted = 0;
  await page.route("**/api/v2/auth/review/login", (route) => (posted++, route.continue()));
  await page.goto("/");
  const submit = page.getByTestId("review-submit");
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveCSS("background-color", BURGUNDY);
  await submit.click();
  const form = page.getByTestId("review-common-signin");
  for (const k of ["needEmail", "needPassword", "needCode"] as const) await expect(form).toContainText(st("en", k));
  for (const id of ["review-email", "review-password", "review-code"]) await expect(page.getByTestId(id)).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("review-email")).toBeFocused();
  await expectInView(page.getByText(st("en", "needEmail")));
  await page.getByTestId("review-email").fill("someone@example.test");
  await expect(form).not.toContainText(st("en", "needEmail"));
  await page.getByTestId("signin-lang-te").click();
  await expect(form).toContainText(st("te", "needPassword"));
  await page.getByTestId("signin-lang-hi").click();
  await expect(form).toContainText(st("hi", "needCode"));
  await page.getByTestId("review-password").fill("not-the-password");
  await page.getByTestId("review-code").fill("123");
  await submit.click();
  await expect(form).toContainText(st("hi", "needCode"));
  await expect(page.getByTestId("review-code")).toBeFocused();
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
  expect(posted).toBe(0);
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
});

test("clinic-admin.html and platform-admin.html open admin.html", async ({ page }) => {
  for (const [alias, hash] of [
    ["/clinic-admin.html", "#clinic"],
    ["/platform-admin.html", "#platform"],
  ]) {
    await page.goto(alias);
    await expect(page).toHaveURL(new RegExp(`/admin\\.html${hash}$`));
    await expect(page.getByTestId("review-signin")).toBeVisible(); // admin.html's own per-page sign-in
    await expect(page).toHaveTitle("MedBridge review: Clinic and platform admin workspace"); // M7: "Admin and Clinic" retired
  }
});

test("a wrong authenticator code shows the same generic message and opens nothing", async ({ page }, info) => {
  const { account } = plan(info.project.name);
  await page.goto("/");
  await fill(page, account.email, account.password, wrongCode(account));
  const err = page.getByTestId("review-signin-error");
  await expect(err).toBeVisible({ timeout: 30_000 });
  await expect(err).toHaveText(REVIEW_LOGIN_INVALID);
  await expect(page.getByTestId("review-code")).toHaveValue("");
  await expect(page.getByTestId("ws-header")).toHaveCount(0);
  await expect(page.getByTestId("role-chooser")).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");
});

// M10 Phase 1, FUNC-07 (High): when the sign-in request gets no answer at all (offline, DNS, TLS, CORS),
// the page says "We couldn't reach MedBridge. Check your connection and try again." (networkError.ts), in the language chosen, and never "wrong password", so
// nobody retries their password and codes during an outage. The request is aborted in the browser; no
// code is used (wrongCode never reaches the server).
// These three run with the app-shell service worker blocked (every other review spec keeps it active, and
// review.spec.ts checks that it is): in Playwright WebKit (Desktop Safari, iPhone, iPad) neither page.route
// nor context.route sees a request from a page the worker controls, even a POST the worker passes through
// untouched (swCore.ts swRoute: never a non-GET request, never /api/). CI #175 (run 49995832367), WebKit:
// the abort never ran, the login reached the API and its refusal was shown. Taking the browser offline is
// not this case: the page then knows it is offline and pauses sign-in before any request (M9 offline mode).
test.describe("a sign-in request that gets no answer", () => {
  test.use({ serviceWorkers: "block" });
  for (const lang of ["en", "te", "hi"] as const) {
    test(`no answer from the server: "could not reach" in ${lang}, never the wrong-password message`, async ({ page }, info) => {
      const { account } = plan(info.project.name);
      let aborted = 0;
      await page.route("**/api/v2/auth/review/login", (route) => (aborted++, route.abort("internetdisconnected")));
      await page.goto("/");
      await page.getByTestId(`signin-lang-${lang}`).click();
      await fill(page, account.email, account.password, wrongCode(account));
      const err = page.getByTestId("review-signin-error");
      await expect(err).toHaveText(NETWORK_MESSAGES[lang]);
      await expect(err).not.toContainText(st(lang, "invalid"));
      await expectInView(err);
      expect(aborted).toBe(1);
      await expect(page.getByTestId("ws-header")).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe("/");
    });
  }
});

test("sign-in lands on the workspace page for the user's role (fixed allowlist, hostile URL parameters ignored)", async ({ page }, info) => {
  const { account, choose, pick, path, hash, ws } = plan(info.project.name);
  await page.goto(HOSTILE);
  const origin = new URL(page.url()).origin;
  await expect(page.getByTestId("review-common-signin")).toBeVisible();
  await fill(page, account.email, account.password, await claimCode(account));
  if (choose) {
    // a role chooser limited to this user's own roles
    const chooser = page.getByTestId("role-chooser");
    await expect(chooser).toBeVisible({ timeout: 30_000 });
    await expect(chooser.locator('[data-testid^="choose-"]')).toHaveCount(choose.length);
    for (const id of choose) await expect(page.getByTestId(`choose-${id}`)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    await page.getByTestId(`choose-${pick}`).click();
  }
  await expect(page.getByTestId("ws-header")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible();
  const url = new URL(page.url());
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe(path);
  expect(url.hash).toBe(hash);
  expect(url.search).toBe("");
  await expect(page).toHaveTitle(/^MedBridge review: /);
  await expect(page.getByTestId("review-banner")).toBeVisible();
  // M7: the role badge names the workspace (clinic admin and platform admin are two workspaces)
  await expect(page.getByTestId("ws-chip")).toHaveText(ws === "admin" ? (hash === "#platform" ? "Platform admin" : "Clinic admin") : ({ patient: "Patient", family: "Family member", doctor: "Doctor" } as Record<string, string>)[ws]);
  expect(await page.locator("body").innerText()).not.toContain("\u2014");
  if (ws === "admin") {
    // M4: the Clinic and Admin workspace renders behind the common sign-in, on the section's organisation.
    // M10 Phase 2b (O9, c-queue): a clinic admin opens on Appointments (the queue); the numbers are on Home.
    if (hash !== "#platform") {
      await expect(page.getByTestId("adm-queue")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("ws-nav-home").filter({ visible: true }).first().click();
    }
    await expect(page.getByTestId("adm-overview")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("adm-bar")).toBeVisible();
    // M7: on phones some tabs sit in the More sheet, so this checks the tab is offered, not that it is on the bar.
    // M10 Phase 2a (O8): a tab may sit inside a group (Team, Settings: the Activity log), named in data-nav-children.
    const offered = (id: string) => page.getByTestId("ws-nav").locator(`[data-nav-item="${id}"], [data-nav-children~="${id}"]`);
    await expect(offered("doctors")).toHaveCount(1);
    await expect(offered("audit")).toHaveCount(1);
    // platform admins land on the platform organisation (platform-only sections); clinic admins on their clinic
    await expect(offered("organisations")).toHaveCount(hash === "#platform" ? 1 : 0);
    await expect(offered("breakglass")).toHaveCount(hash === "#platform" ? 1 : 0);
    await expect(offered("billing")).toHaveCount(hash === "#platform" ? 0 : 1);
  }
  // signing out returns to the common sign-in page
  await page.getByTestId("ws-signout").click();
  await expect(page.getByTestId("review-common-signin")).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe("/");
});

// CI #166 attempt 2 (Firefox): the doctor's top bar changed while the workspace was still loading (the
// Medical reference button appeared once the clinical check answered, the context row wrapped and the
// bar grew), so Sign out moved under the click. Every browser: from the first frame the top bar is drawn
// until the workspace has finished loading, Sign out (and the bar around it) stays exactly where it was.
test("the doctor's top bar does not move while the workspace loads: Sign out stays where it was first drawn", async ({ page }) => {
  const account = accounts()["kiran.doctor@example.test"];
  await page.addInitScript(() => {
    const w = window as unknown as { __bar: string[]; __barOn: boolean };
    w.__bar = [];
    w.__barOn = true;
    const note = () => {
      const out = document.querySelector('[data-testid="ws-signout"]');
      const bar = document.querySelector('[data-testid="ws-header"]');
      if (!out || !bar) return;
      const r = out.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      const at = `sign out ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}; bar ${Math.round(b.width)}x${Math.round(b.height)}`;
      if (w.__bar[w.__bar.length - 1] !== at) w.__bar.push(at);
    };
    // before every paint (each DOM change) and on every frame, so no position a person could see is missed
    new MutationObserver(note).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    const frame = () => (note(), w.__barOn && requestAnimationFrame(frame));
    requestAnimationFrame(frame);
  });
  await page.goto("/");
  await fill(page, account.email, account.password, await claimCode(account));
  await expect(page.getByTestId("role-chooser")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("choose-doctor").click();
  await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 30_000 });
  // finished loading: the clinical check has answered (Medical reference) and the doctor's day is drawn
  await expect(page.getByTestId("dc-nav-assistant")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dc-nav-assistant-place")).toHaveCount(0);
  await expect(page.getByTestId("doctor-clinical")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("kpi-today")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __bar: string[]; __barOn: boolean };
    w.__barOn = false;
    return w.__bar;
  });
  expect(seen.length).toBeGreaterThan(0);
  expect(seen, `Sign out and the top bar as drawn, in order:\n${seen.join("\n")}`).toEqual([seen[0]]);
});
