// WS2 front door (owner UAT 2026-12-31 items 1 and 2; owner approval 15:32 CST; home page brief 15:41 CST) end to end on
// the production build (dist-demo, built with Cloudflare's published TEST site key as in the CI e2e-saas jobs; Turnstile
// ON with the local stand-in of authStandIn.ts, never bypassed). Desktop Chromium and Pixel 7 (the "chromium" and
// "mobile" projects); synthetic @example.test people only.
// * Home page option A, the only layout since the owner's choice (2026-12-31 17:33 CST; ?home=b changes nothing): one
//   Sign in, one Get started, how it works, See MedBridge in action (option B's real screens), the licensed hero photo
//   (the original consultation photograph, restored 2027-01-01, 4:3 at every width), the language listbox (English,
//   తెలుగు, हिन्दी; keyboard and pointer), the pilot notice (dismissible), the six footer links (draft under legal
//   review) and the one safety line; EN, TE, HI.
// * Link check: every link on the home page (header, Menu, hero, sections, footer) goes somewhere that exists: an
//   in-page section, a policy page, the doctor and clinic pages, or a same-origin page that answers 200 and draws.
// * Every policy page shows "Draft under legal review"; the sign-in page carries the six links and still signs in.
// * axe: 0 WCAG 2.0/2.1 A and AA violations on the home page (option A, EN/TE/HI), a policy page and the sign-in page.
import { expect, type Page, test } from "@playwright/test";
import { acceptNotice, api, emailCode, fillCreate, googleCode, PAGE, PASSWORD, press, ready } from "./authStandIn";
import { axeViolations } from "./axe";

test.use({ bypassCSP: true }); // axe is injected as a script (axe.ts); the page's own behaviour is unchanged

const LEGAL: [string, string][] = [
  ["terms", "Terms and Conditions"],
  ["privacy", "Privacy Policy"],
  ["refund", "Cancellation and Refund Policy"],
  ["contact", "Contact Us"],
  ["grievance", "Grievance Redressal"],
  ["deletion", "Account and Data Deletion Policy"],
];
const SAFETY = "MedBridge explains health information and does not replace a doctor. In an emergency call your local emergency number.";
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function tall(page: Page, testId: string) {
  const b = (await page.getByTestId(testId).first().boundingBox())!;
  expect(b.height, `${testId} touch height`).toBeGreaterThanOrEqual(44);
}
async function noAxe(page: Page, where: string) {
  const v = await axeViolations(page);
  expect(v.map((x) => `${x.impact} ${x.id}: ${x.targets.join(" ")}`), where).toEqual([]);
}
async function loadImages(page: Page) {
  // the pictures below the first screen are lazy: scroll through once so every one shown loads (a phone hides the
  // small phone frame of the hero), then back to the top
  // CI #550 (WebKit): the 60 ms-per-step pass scrolled past the family photo before WebKit's lazy loader had run a
  // rendering update with it in view, so it was never requested and the check below waited on an image that would not
  // load at the top of the page. Each shown picture is now brought into view and held there for two rendering frames
  // (the lazy loader's trigger point) before the next; the check itself is unchanged.
  await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
    for (let y = 0; y < document.body.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    for (const i of [...document.images].filter((x) => x.getClientRects().length > 0)) {
      i.scrollIntoView({ block: "center" });
      await frame();
      await frame();
    }
    window.scrollTo(0, 0);
  });
  await expect.poll(() => page.evaluate(() => [...document.images].filter((i) => i.getClientRects().length > 0).every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
}

async function chooseLang(page: Page, lang: string) {
  // WS2 (owner 17:33 CST): the language is an ARIA listbox (button + options), not a <select>
  await page.getByTestId("landing-lang").click();
  await page.getByTestId(`landing-lang-option-${lang}`).click();
}

test.describe("WS2 home page (option A)", () => {
  for (const [variant, q] of [["A", ""], ["A (old ?home=b link)", "?home=b"]] as const) {
    test(`option ${variant}: one Sign in and one Get started, the three steps, real screens and photos, six links, one safety line, axe 0`, async ({ page }) => {
      await api(page);
      await page.goto(`./${q}`);
      await expect(page.getByTestId("landing")).not.toHaveAttribute("data-variant", /.*/);
      await expect(page.locator("#landing-screens-title")).toHaveText("See MedBridge in action");
      await expect(page.getByTestId("landing-shot-patient")).toHaveCount(1);
      await expect(page.getByTestId("landing-shot-doctor")).toHaveCount(1);
      await expect(page.getByTestId("landing-policies-draft")).toHaveText("Policies: draft under legal review");
      await expect(page.locator("a, button").filter({ hasText: /^Sign in$/ })).toHaveCount(1);
      await expect(page.locator("a, button").filter({ hasText: /Get started/ })).toHaveCount(1);
      await expect(page.locator("a, button").filter({ hasText: /Google|email code/i })).toHaveCount(0);
      await expect(page.getByTestId("landing-signin")).toBeInViewport();
      await expect(page.getByTestId("landing-hero-start")).toBeInViewport();
      await expect(page.getByTestId("landing-step")).toHaveCount(3);
      await expect(page.getByTestId("landing-footer-safety")).toHaveCount(1);
      await expect(page.getByTestId("landing-footer-safety")).toHaveText(SAFETY);
      await expect(page.locator("body")).not.toContainText(/Educational only|not medical advice|Powered by|RSPRS|MedBridge AI|HIPAA|DPDP|ABDM|complian|[\u2013\u2014]/i);
      for (const [d, name] of LEGAL) await expect(page.getByTestId(`landing-legal-${d}`)).toHaveText(name);
      await loadImages(page);
      for (const id of ["landing-signin", "landing-hero-start", "landing-lang", "landing-journey-patient-cta", "landing-journey-doctor-cta", "landing-journey-clinic-cta", "landing-legal-terms"]) {
        await page.getByTestId(id).scrollIntoViewIfNeeded();
        await tall(page, id);
      }
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      // nothing in the header is cut off at the right edge (a clipped header does not show as page overflow)
      const edge = async () => {
        const vw = page.viewportSize()!.width;
        for (const id of ["landing-lang", "landing-signin"]) {
          const b = (await page.getByTestId(id).boundingBox())!;
          expect(b.x + b.width, `${id} inside the screen`).toBeLessThanOrEqual(vw);
        }
      };
      await page.evaluate(() => window.scrollTo(0, 0));
      await edge();
      await noAxe(page, `home ${variant} en`);
      // the hero photo (owner 2027-01-01 13:25 CST): the restored consultation photograph, 4:3 at every width, decoded,
      // from this site; the second photo is the family visit; no Pexels candidate is requested
      const hero = page.getByTestId("landing-photo-hero");
      const src = await hero.evaluate((i: HTMLImageElement) => i.currentSrc);
      expect(src).toMatch(/\/home\/consult-\d+\.(avif|webp)$/);
      expect(await hero.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
      const box = (await hero.boundingBox())!;
      expect(Math.abs(box.width / box.height - 4 / 3)).toBeLessThan(0.02);
      await expect(page.getByTestId("landing-photo-second")).toHaveAttribute("src", /\/home\/family-\d+\.webp$/);
      expect(await page.locator('img[src*="hero-c"], source[srcset*="hero-c"]').count()).toBe(0);
      for (const [lang, re] of [["te", /[\u0C00-\u0C7F]/], ["hi", /[\u0900-\u097F]/]] as const) {
        await chooseLang(page, lang);
        await expect(page.getByTestId("landing-title")).toHaveText(re);
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        await edge();
        await noAxe(page, `home ${variant} ${lang}`);
      }
    });
  }

  test("the language listbox: own-script names, keyboard (arrows, Enter, Escape), axe 0 while open, remembered after a reload", async ({ page }) => {
    await api(page);
    await page.goto("./");
    const btn = page.getByTestId("landing-lang");
    await expect(btn).toHaveAttribute("aria-haspopup", "listbox");
    await btn.focus();
    await page.keyboard.press("ArrowDown");
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    await expect(page.getByRole("option")).toHaveText(["English", "తెలుగు", "हिन्दी"]);
    await expect(page.getByRole("option", { name: "English" })).toHaveAttribute("aria-selected", "true");
    await noAxe(page, "language list open");
    for (const id of ["en", "te", "hi"]) await tall(page, `landing-lang-option-${id}`);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(list).toHaveCount(0);
    await expect(btn).toBeFocused();
    await expect(btn).toHaveAttribute("data-value", "hi");
    await expect(page.locator("html")).toHaveAttribute("lang", "hi");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(btn).toHaveAttribute("data-value", "hi");
    await page.reload();
    await expect(page.getByTestId("landing-lang")).toHaveAttribute("data-value", "hi");
    await expect(page.getByTestId("landing-title")).toHaveText(/[\u0900-\u097F]/);
  });

  test("the pilot notice: shown once, dismissed with one press, gone after a reload", async ({ page }) => {
    await api(page);
    await page.clock.setFixedTime(new Date("2026-12-31T21:45:00Z"));
    await page.goto("./");
    await expect(page.getByTestId("landing-pilot-notice")).toContainText("Pilot until 26 January 2027");
    await tall(page, "landing-pilot-dismiss");
    await page.getByTestId("landing-pilot-dismiss").click();
    await expect(page.getByTestId("landing-pilot-notice")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("landing-pilot-notice")).toHaveCount(0);
  });

  test("after 2027-01-26 12:00 CST the pilot notice is gone by itself", async ({ page }) => {
    await api(page);
    await page.clock.setFixedTime(new Date("2027-01-26T18:00:30Z"));
    await page.goto("./");
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("landing-pilot-notice")).toHaveCount(0);
  });
});

test.describe("WS2 link check", () => {
  for (const q of [""]) {
    test(`every link on the home page goes somewhere that exists`, async ({ page }) => {
      await api(page);
      await page.goto(`./${q}`);
      await expect(page.getByTestId("landing")).toBeVisible();
      const hrefs = [...new Set(await page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))];
      expect(hrefs.length).toBeGreaterThan(12);
      for (const h of hrefs) {
        if (h.startsWith("#")) {
          if (h === "#top") continue;
          if (h === "#work-with-us" || h === "#partner-with-us") continue; // opened below
          expect(await page.locator(h).count(), h).toBe(1);
          continue;
        }
        const u = new URL(h, page.url());
        expect(u.origin, h).toBe(new URL(page.url()).origin);
        if (u.hash && u.pathname.endsWith("welcome.html")) continue; // policy pages, opened below
        const r = await page.request.get(u.href);
        expect(r.status(), h).toBe(200);
      }
      // the menu (desktop bar, or the phone Menu) moves to each section, and the section is in view
      const menu = page.getByTestId("landing-nav");
      const viaMenu = await menu.isVisible();
      for (const [k, id] of [["navHow", "landing-how"], ["navPatients", "landing-patients"], ["navDoctors", "landing-doctors"], ["navClinics", "landing-clinics"]] as const) {
        if (!viaMenu) {
          await page.getByTestId("landing-menu").locator("summary").click();
          await page.getByTestId(`landing-menu-${k}`).click();
        } else await page.getByTestId(`landing-nav-${k}`).click();
        await expect(page.getByTestId(id)).toBeInViewport();
      }
      // the doctor and clinic buttons: the Work with Us / Partner with Us pages when the server offers no professional
      // onboarding with Google, else the sign-in page's own first step; both draw, both lead back home
      for (const who of ["doctor", "clinic"] as const) {
        await page.getByTestId(`landing-journey-${who}-cta`).click();
        await expect(page.getByTestId("auth-page").or(page.getByTestId("apply-page")).or(page.locator("main")).first()).toBeVisible();
        await expect(page.locator("body")).not.toContainText(/not found|cannot get/i);
        await page.goBack();
        await expect(page.getByTestId("landing")).toBeVisible();
      }
      for (const h of ["#work-with-us", "#partner-with-us"]) {
        await page.goto(`./${q}${h}`);
        await expect(page.getByTestId("landing")).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      }
    });
  }

  test("every footer link opens its policy, marked 'Draft under legal review', with Back to home; axe 0", async ({ page }) => {
    await api(page);
    await page.goto("./");
    for (const [d, name] of LEGAL) {
      await page.getByTestId(`landing-legal-${d}`).click();
      await expect(page.getByTestId("legal-page")).toHaveAttribute("data-doc", d);
      await expect(page.getByTestId("legal-title")).toHaveText(name);
      await expect(page.getByTestId("legal-status")).toHaveText("Draft under legal review");
      await expect(page.getByTestId("legal-footer-safety")).toHaveText(SAFETY);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      if (d === "privacy" || d === "grievance") await noAxe(page, `policy ${d}`);
      await page.getByTestId("legal-back").click();
      await expect(page.getByTestId("landing")).toBeVisible();
    }
    await page.goto("./welcome.html#grievance");
    await page.getByTestId("legal-lang").selectOption("hi");
    await expect(page.getByTestId("legal-status")).toHaveText("मसौदा, कानूनी समीक्षा में");
    await expect(page.getByTestId("legal-summary-note")).toBeVisible();
    await expect(page.getByTestId("legal-full")).toHaveAttribute("lang", "en");
    await noAxe(page, "policy grievance hi");
  });
});

test.describe("WS2 sign-in still works", () => {
  test("Sign in from the home page: the six links on the sign-in page, then email, the code, the workspace", async ({ page }) => {
    const S = await api(page);
    S.add("patient", "pat.ws2@example.test");
    await page.goto("./");
    await page.getByTestId("landing-signin").click();
    await expect(page).toHaveURL(/\/signin\.html$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    for (const [d, name] of LEGAL) await expect(page.getByTestId(`signin-legal-${d}`)).toHaveText(name);
    await noAxe(page, "sign-in");
    await page.getByTestId("auth-email").fill("pat.ws2@example.test");
    await page.getByTestId("auth-password").fill(PASSWORD);
    await page.getByTestId("auth-submit").click();
    await googleCode(page, S, "pat.ws2@example.test");
    await expect(page).toHaveURL(PAGE.patient);
  });

  test("Get started: the patient account with the Turnstile check (not bypassed), the code, the pilot notice, the workspace", async ({ page }) => {
    const S = await api(page);
    await page.goto("./");
    await page.getByTestId("landing-hero-start").click();
    await expect(page).toHaveURL(/\/signin\.html\?start$/);
    await page.getByTestId("auth-start-continue").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create your patient account");
    await ready(page); // the Turnstile widget (local stand-in) gave its token; the server checks it (single use)
    await fillCreate(page, "asha.ws2@example.test");
    await press(page, "auth-create-submit", "/auth/register/start");
    expect(S.siteverify.length).toBeGreaterThan(0);
    await emailCode(page, S, "asha.ws2@example.test");
    await expect(page).toHaveURL(PAGE.patient);
    await acceptNotice(page);
    expect(S.accounts.get("asha.ws2@example.test")).toMatchObject({ kind: "patient" });
  });
});
