import { expect, test, type Frame, type FrameLocator, type Page } from "@playwright/test";
import { dobFor } from "../e2e-v2/helpers";

// The single-file preview hosted the way a private review page hosts it: inside an iframe with
// sandbox="allow-scripts" and WITHOUT allow-same-origin. localStorage, sessionStorage, IndexedDB and
// cookies are blocked there; the app must keep working in memory and say so in a banner.

declare global {
  interface Window {
    __mbErrs?: string[];
  }
}

async function open(page: Page, hostPath: string) {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`${m.text()} @ ${m.location().url ?? ""}`);
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  // runs in every frame, the sandboxed one included: records uncaught errors and rejections there
  await page.addInitScript(() => {
    window.__mbErrs = [];
    window.addEventListener("error", (e) => window.__mbErrs!.push(`error: ${e.message}`));
    window.addEventListener("unhandledrejection", (e) => window.__mbErrs!.push(`rejection: ${String((e as PromiseRejectionEvent).reason)}`));
  });
  // nothing may leave the machine
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.goto(hostPath);
  const f = page.frameLocator("#app");
  await expect(f.getByTestId("start-personal").or(f.getByTestId("service-grid"))).toBeVisible({ timeout: 30_000 });
  const frame = (await (await page.locator("#app").elementHandle())!.contentFrame())!;
  return { f, frame, consoleErrors, pageErrors };
}

/** In-frame hash navigation (the host page stays where it is). */
async function go(frame: Frame, path: string) {
  await frame.evaluate((p) => (location.hash = p), path);
}

async function profileMenu(f: FrameLocator, item: string) {
  await f.getByTestId("profile-icon").click();
  await f.getByTestId("account-menu").getByTestId(item).click();
}

/** The browser's own notice when the GitHub link tries a new window and the sandbox blocks popups
 * (the app then shows the address). It is the only console line allowed, and only where the test
 * clicks that link. */
const popupBlockedNotice = (t: string) => t.includes("https://github.com/Ramakrishnachepuri/medbridge-ai") && /sandbox|popup/i.test(t);

async function noErrors(frame: Frame, consoleErrors: string[], pageErrors: string[], allow: (t: string) => boolean = () => false) {
  expect(await frame.evaluate(() => window.__mbErrs ?? ["init script missing"])).toEqual([]);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors.filter((t) => !allow(t))).toEqual([]);
}

test("sandboxed iframe: storage is really blocked and the app says it is in review mode", async ({ page }) => {
  const { f, frame, consoleErrors, pageErrors } = await open(page, "host.html");
  const probe = await frame.evaluate(() => {
    const t = (fn: () => unknown) => {
      try {
        fn();
        return "ok";
      } catch (e) {
        return (e as Error).name;
      }
    };
    return { origin: window.origin, local: t(() => localStorage.length), session: t(() => sessionStorage.length), cookie: t(() => document.cookie) };
  });
  // IndexedDB: open() fails (at once or through the request's error event, by browser)
  const idb = await frame.evaluate(
    () =>
      new Promise<string>((res) => {
        try {
          // the browser's own IndexedDB (the app may have put an in-memory one on window already)
          const native = Object.getOwnPropertyDescriptor(Window.prototype, "indexedDB")?.get?.call(window) as IDBFactory;
          const r = native.open("mb-probe-test");
          r.onsuccess = () => res("ok");
          r.onerror = () => res(r.error?.name ?? "error");
        } catch (e) {
          res((e as Error).name);
        }
      }),
  );
  // the frame really is an opaque origin with Web Storage blocked (the case review mode exists for)
  expect(probe.origin).toBe("null");
  expect(probe.local).not.toBe("ok");
  expect(probe.session).not.toBe("ok");
  // cookies and IndexedDB are blocked too in Chromium; other engines differ, so they are recorded
  test.info().annotations.push({ type: "storage", description: `local=${probe.local} session=${probe.session} cookie=${probe.cookie} indexedDB=${idb}` });
  if (test.info().project.name === "chromium" || test.info().project.name === "mobile") {
    expect(probe.cookie).toBe("SecurityError");
    expect(idb).not.toBe("ok");
  }
  await expect(f.getByTestId("review-mode-banner")).toHaveText("Review mode: data is kept only until you close this tab.");
  await noErrors(frame, consoleErrors, pageErrors);
});

test("sandboxed iframe: full walk with 0 uncaught errors", async ({ page }) => {
  test.setTimeout(180_000);
  const { f, frame, consoleErrors, pageErrors } = await open(page, "host.html");
  await expect(f.getByTestId("review-mode-banner")).toBeVisible();

  // 1. onboarding: date of birth first, age worked out and read-only
  await f.getByTestId("start-personal").click();
  await expect(f.getByTestId("profile-form")).toBeVisible();
  await f.getByTestId("f-name").fill("Sita Rao");
  await f.getByTestId("f-dob").fill(dobFor(58));
  await expect(f.getByTestId("age-computed")).toContainText("58");
  await f.getByTestId("f-relationship").selectOption("mother");
  await f.getByTestId("save-profile").click();

  // 2. Home: header with only the profile icon, eight services and Global
  await expect(f.getByTestId("service-grid")).toBeVisible();
  await expect(f.getByTestId("service-grid").locator("a")).toHaveCount(9);
  await expect(f.getByTestId("app-header").getByRole("button")).toHaveCount(1);
  await expect(f.getByTestId("active-person")).toContainText("Sita Rao");

  // language from the profile menu (kept in memory here)
  await profileMenu(f, "lang-te");
  await expect(f.getByTestId("nav-home")).toContainText("హోమ్");
  await profileMenu(f, "lang-en");
  await expect(f.getByTestId("nav-home")).toContainText("Home");

  // 3. Bookings -> pick a doctor -> slot
  await f.getByTestId("nav-bookings").click();
  await expect(f.getByTestId("consult-page")).toBeVisible();
  await expect(f.getByTestId("doctor-card")).toHaveCount(6);
  await f.getByTestId("doc-search").fill("heart doctor");
  await expect(f.getByTestId("doc-none")).toContainText("No doctor in this area yet");
  await f.getByTestId("doc-area-chip").filter({ hasText: "General (MBBS)" }).click();
  await expect(f.getByTestId("doctor-card")).toHaveCount(1);
  await expect(f.getByTestId("doctor-card")).toContainText("Dr. Shathragna");
  await f.getByTestId("book-doctor").click();
  await expect(f.getByTestId("book-page")).toBeVisible();
  await f.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
  await f.getByTestId("mode-video").click();
  await f.getByTestId("book-reason").fill("Tiredness and mild fever");
  await f.getByTestId("book-continue").click();

  // 4. test checkout
  await expect(f.getByTestId("checkout-page")).toBeVisible();
  await expect(f.getByTestId("test-mode-banner")).toContainText("Test mode, no real payment");
  await f.getByTestId("pm-upi").click();
  await f.getByTestId("pay-now").click();
  await expect(f.getByTestId("booking-confirmed")).toContainText("pay_test_");
  await expect(f.getByTestId("profile-unread")).toBeVisible();
  await f.getByTestId("join-video").click();
  await expect(f.getByTestId("video-room")).toBeVisible();
  await f.getByTestId("end-consult").click();

  // 5. Doctor dashboard: e-prescription with a drawn signature
  await f.getByTestId("go-doctor").click();
  await expect(f.getByTestId("dash-doctor")).toBeVisible();
  await f.getByTestId("rx-diagnosis").fill("Viral fever");
  await f.getByTestId("rxm-name").fill("Paracetamol");
  await f.getByTestId("rxm-strength").fill("500 mg");
  await f.getByTestId("rxm-time-21:00").check();
  await f.getByTestId("rxm-days").fill("3");
  await f.getByTestId("sig-pad").scrollIntoViewIfNeeded();
  const pad = (await f.getByTestId("sig-pad").boundingBox())!;
  expect(pad).not.toBeNull();
  await page.mouse.move(pad.x + 20, pad.y + 40);
  await page.mouse.down();
  await page.mouse.move(pad.x + 120, pad.y + 70, { steps: 5 });
  await page.mouse.up();
  await f.getByTestId("sig-name").fill("Dr. Shathragna");
  await f.getByTestId("sig-confirm").check();
  await f.getByTestId("rx-sign").click();
  await expect(f.getByTestId("rx-sent")).toContainText("sita.rao@example.test");

  // 6. inbox: secure link + OTP
  await f.getByTestId("view-inbox").click();
  await expect(f.getByTestId("inbox-page")).toBeVisible();
  await f.getByTestId("open-secure-link").click();
  await expect(f.getByTestId("otp-card")).toBeVisible();
  await f.getByTestId("otp-show").click();
  const code = (await f.getByTestId("otp-hint").locator("strong").textContent())!.trim();
  await f.getByTestId("otp-input").fill(code);
  await f.getByTestId("otp-verify").click();
  await expect(f.getByTestId("rx-document")).toContainText("Paracetamol 500 mg");
  await expect(f.getByTestId("rx-signature").getByRole("img", { name: "Signature of Dr. Shathragna" })).toBeVisible();

  // 7. reminders in My Medicines
  await expect(f.getByTestId("reminders-created")).toContainText("1 reminder");
  const rxPage = await frame.evaluate(() => location.hash.slice(1));
  expect(rxPage).toMatch(/^\/rx\//);
  await f.getByTestId("go-my-meds").click();
  await expect(f.locator('[data-testid="reminder-item"][data-source="prescription"]')).toHaveCount(1);
  await expect(f.getByTestId("reminder-list")).toContainText("21:00 IST");

  // 8. follow-up (free)
  await f.getByTestId("nav-mycare").click();
  await expect(f.getByTestId("care-journey-page")).toBeVisible();
  await go(frame, rxPage);
  await expect(f.getByTestId("rx-document")).toContainText("Paracetamol 500 mg");
  await expect(f.getByTestId("followup-card")).toBeVisible();
  await f.getByTestId("book-followup").click();
  await expect(f.getByTestId("followup-note")).toBeVisible();
  await f.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
  await f.getByTestId("book-continue").click();
  await expect(f.getByTestId("booking-confirmed")).toContainText("Follow-up confirmed");

  // notifications from the profile menu
  await profileMenu(f, "menu-notifications");
  await expect(f.getByTestId("notif-item").first()).toBeVisible();

  // Family, Global, Admin and About screens
  await profileMenu(f, "menu-family");
  await expect(f.getByTestId("profile-list")).toContainText("Sita Rao");
  await go(frame, "/family-connect");
  await expect(f.getByTestId("family-connect-page")).toBeVisible();
  await profileMenu(f, "menu-role-family");
  await expect(f.getByTestId("dash-family")).toBeVisible();
  await go(frame, "/global");
  await expect(f.getByTestId("global-page")).toBeVisible();
  await profileMenu(f, "menu-role-admin");
  await expect(f.getByTestId("dash-admin")).toBeVisible();
  await expect(f.getByTestId("ledger-row")).toHaveCount(1);
  await expect(f.getByTestId("audit-log")).toContainText("e-prescription signed");
  await expect(f.getByTestId("admin-doctor").getByTestId("verify-status")).toHaveText(Array(6).fill("Added by owner"));
  await expect(f.locator("body")).not.toContainText(/draft profile|pending verification/i);
  await profileMenu(f, "menu-about");
  await expect(f.getByTestId("about-page")).toBeVisible();

  // a link that wants a new tab shows its address instead (popups are blocked in the sandbox)
  await f.getByTestId("footer-links").getByRole("link", { name: /GitHub/i }).click();
  await expect(f.getByTestId("link-blocked")).toContainText("github.com/Ramakrishnachepuri/medbridge-ai");

  // the data stays for this visit (memory), and the banner is still there
  await expect(f.getByTestId("review-mode-banner")).toBeVisible();
  await go(frame, "/");
  await expect(f.getByTestId("active-person")).toContainText("Sita Rao");
  await noErrors(frame, consoleErrors, pageErrors, popupBlockedNotice);
});

test("sandboxed srcdoc iframe: demo mode opens and routes with 0 uncaught errors", async ({ page }) => {
  const { f, frame, consoleErrors, pageErrors } = await open(page, "host-srcdoc.html");
  await expect(f.getByTestId("review-mode-banner")).toBeVisible();
  await f.getByTestId("start-demo").click();
  await expect(f.getByTestId("service-grid")).toBeVisible();
  for (const [nav, marker] of [["nav-bookings", "consult-page"], ["nav-ask", "ask-input"], ["nav-mycare", "care-journey-page"], ["nav-profile", "account-page"], ["nav-home", "service-grid"]]) {
    await f.getByTestId(nav).click();
    await expect(f.getByTestId(marker)).toBeVisible();
  }
  await f.getByTestId("nav-ask").click();
  await f.getByTestId("ask-input").fill("What is HbA1c?");
  await f.getByTestId("ask-send").click();
  await expect(f.getByTestId("answer").first()).toBeVisible({ timeout: 20_000 });
  await noErrors(frame, consoleErrors, pageErrors);
});
