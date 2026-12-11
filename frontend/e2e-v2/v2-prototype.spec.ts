import { expect, test, type Page } from "@playwright/test";
import { mockMedicineApis, noHorizontalScroll, selectPerson, watchConsole } from "./helpers";

// v2.0 prototype: new Home, the eight service cards and MedBridge Global, the simulated commercial
// workflow (doctor search -> slot -> test payment -> consultation -> signed e-prescription -> mock
// email + OTP -> reminders in My Medicines -> follow-up), the four role dashboards and the mobile layout.

async function startDemo(page: Page) {
  await mockMedicineApis(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
}

const SERVICES: [string, RegExp, string][] = [
  ["consult", /#\/consult$/, "consult-page"],
  ["ask", /#\/ask$/, "ask-input"],
  ["journey", /#\/care-journey$/, "care-journey-page"],
  ["passport", /#\/passport$/, "passport-page"],
  ["meds", /#\/my-medicines$/, "my-medicines-page"],
  ["labs", /#\/labs$/, "labs-page"],
  ["family", /#\/family-connect$/, "family-connect-page"],
  ["voice", /#\/voice$/, "voice-page"],
  ["global", /#\/global$/, "global-page"],
];

test.describe("v2 home and navigation", () => {
  test("home shows the brand, burgundy hero, search, eight services and Global", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await expect(page.getByTestId("logo")).toContainText("MedBridge AI");
    await expect(page.getByTestId("brand-powered")).toHaveText("Powered by RSPRS AI");
    await expect(page.getByTestId("brand-line")).toHaveText("MedBridge AI — Powered by RSPRS AI");
    await expect(page.locator("h1")).toHaveText("Your health. Your family. One bridge.");
    await expect(page.getByTestId("hero")).toContainText("From your first consultation to everyday healthcare management.");
    expect(await page.getByTestId("hero").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(135, 59, 70)");
    await expect(page.getByTestId("hero-search")).toHaveAttribute("placeholder", "Find doctors or ask a health question");
    await expect(page.getByTestId("hero-mic")).toHaveAttribute("aria-label", "Voice search");
    await expect(page.getByTestId("service-grid").locator("a")).toHaveCount(9);
    await expect(page.getByTestId("service-global")).toContainText("Miles Apart. Always Connected.");
    await expect(page.getByTestId("bell")).toBeVisible();
    await expect(page.getByTestId("profile-icon")).toBeVisible();
    expect(errors).toEqual([]);
  });

  for (const [id, url, marker] of SERVICES)
    test(`service card ${id} opens its module`, async ({ page }) => {
      const errors = watchConsole(page);
      await startDemo(page);
      await page.getByTestId(`service-${id}`).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByTestId(marker)).toBeVisible();
      if (id !== "ask") await expect(page.getByTestId("screen-badges").first()).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId("service-grid")).toBeVisible();
      expect(errors).toEqual([]);
    });

  test("header bell, profile icon and nav links all open working screens", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await page.getByTestId("bell").click();
    await expect(page.getByTestId("notifications-page")).toBeVisible();
    await page.getByTestId("profile-icon").click();
    await expect(page.getByTestId("account-page")).toBeVisible();
    for (const [nav, marker] of [["nav-dashboards", "dashboard-page"], ["nav-global", "global-page"], ["nav-real", "whats-real-page"], ["nav-family", "profile-list"], ["nav-privacy", "privacy-page"], ["nav-home", "service-grid"]]) {
      await page.getByTestId(nav).click();
      await expect(page.getByTestId(marker)).toBeVisible();
    }
    await page.goto("./#/data");
    await expect(page.getByTestId("screen-badges")).toContainText("Live");
    expect(errors).toEqual([]);
  });

  test("hero search: a doctor search opens Consult, a question opens Ask prefilled", async ({ page }) => {
    await startDemo(page);
    await page.getByTestId("hero-search").fill("heart doctor");
    await page.getByTestId("hero-search-submit").click();
    await expect(page).toHaveURL(/#\/consult\?q=heart/);
    await expect(page.getByTestId("f-specialty")).toHaveValue("Cardiologist");
    await expect(page.getByTestId("doctor-card").first()).toContainText("Cardiologist");
    await page.goto("./#/");
    await page.getByTestId("hero-search").fill("What is HbA1c?");
    await page.getByTestId("hero-search").press("Enter");
    await expect(page).toHaveURL(/#\/ask$/);
    await expect(page.getByTestId("ask-input")).toHaveValue("What is HbA1c?");
  });

  test("hero mic goes to the Voice Assistant when the browser has no speech recognition", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      delete w.SpeechRecognition;
      delete w.webkitSpeechRecognition;
    });
    await startDemo(page);
    await page.getByTestId("hero-mic").click();
    await expect(page.getByTestId("voice-page")).toBeVisible();
    await page.getByTestId("voice-text").fill("knee pain doctor");
    await page.getByTestId("voice-find").click();
    await expect(page.getByTestId("f-specialty")).toHaveValue("Orthopedic");
    await page.goto("./#/voice");
    await page.getByTestId("voice-text").fill("What is TSH?");
    await page.getByTestId("voice-ask").click();
    await expect(page.getByTestId("ask-input")).toHaveValue("What is TSH?");
  });

  test("What's real lists Functional, Simulated and Requires future investment, and mock providers", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/whats-real");
    await expect(page.getByTestId("whats-real-page")).toBeVisible();
    for (const st of ["functional", "simulated", "future"]) expect(await page.locator(`[data-testid="feature-row"][data-status="${st}"]`).count()).toBeGreaterThan(1);
    await expect(page.getByTestId("provider-row")).toHaveCount(4);
    for (const k of ["payment", "video", "email", "messaging"]) await expect(page.getByTestId("provider-config")).toContainText(`${k}: mock`);
  });

  test("doctor filters by specialty, language, city and fee", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult");
    await expect(page.getByTestId("doctor-card").first()).toBeVisible();
    const all = await page.getByTestId("doctor-card").count();
    expect(all).toBeGreaterThan(5);
    await page.getByTestId("f-language").selectOption("Telugu");
    await page.getByTestId("f-city").selectOption("Hyderabad");
    await expect(page.getByTestId("doctor-card")).not.toHaveCount(all);
    for (const c of await page.getByTestId("doctor-card").all()) {
      await expect(c).toContainText("Telugu");
      await expect(c).toContainText("Hyderabad");
    }
    await page.getByTestId("f-fee").selectOption("500");
    await expect(page.getByTestId("doctor-card")).toHaveCount(1);
    await expect(page.getByTestId("doctor-card")).toContainText("Dr. Ananya Varma");
    await expect(page.getByTestId("doctor-card")).toContainText("Fictional doctor");
    await page.getByTestId("f-specialty").selectOption("Cardiologist");
    await expect(page.getByTestId("doctor-card")).toHaveCount(0);
  });
});

test.describe("v2 commercial workflow (simulated)", () => {
  test("book -> test payment -> video consult -> signed prescription -> email + OTP -> reminders -> follow-up", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    await startDemo(page);
    await selectPerson(page, "Sita Rao");
    await page.goto("./#/");
    // 1. doctor search and selection
    await page.getByTestId("service-consult").click();
    await page.getByTestId("f-specialty").selectOption("General Physician");
    await page.getByTestId("f-city").selectOption("Hyderabad");
    await expect(page.getByTestId("doctor-card")).toHaveCount(1);
    await page.getByTestId("book-doctor").click();
    // 2. slot booking on the calendar
    await expect(page.getByTestId("book-page")).toBeVisible();
    await page.getByTestId("day-btn").nth(1).click();
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await expect(page.getByTestId("slot-zones")).toContainText("IST");
    await page.getByTestId("mode-video").click();
    await expect(page.getByTestId("book-for")).toHaveValue("demo-sita");
    await page.getByTestId("book-reason").fill("Tiredness and mild fever");
    await page.getByTestId("book-continue").click();
    // 3. test payment
    await expect(page.getByTestId("checkout-page")).toBeVisible();
    await expect(page.getByTestId("test-mode-banner")).toContainText("Test mode — no real payment");
    await expect(page.getByTestId("checkout-amount")).toHaveText("₹500");
    await noHorizontalScroll(page);
    await page.getByTestId("pm-card").click();
    await page.getByTestId("pay-fail").click();
    await expect(page.getByTestId("pay-error")).toContainText("Simulated decline");
    await page.getByTestId("pm-upi").click();
    await page.getByTestId("pay-now").click();
    // 4. consultation (video placeholder link)
    await expect(page.getByTestId("booking-confirmed")).toContainText("pay_test_");
    await expect(page.getByTestId("meet-link")).toContainText("meet.google.com/");
    await page.getByTestId("join-video").click();
    await expect(page.getByTestId("video-room")).toBeVisible();
    await noHorizontalScroll(page);
    await page.getByTestId("vc-mic").click();
    await expect(page.getByTestId("vc-mic")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("end-consult").click();
    await expect(page.getByTestId("awaiting-rx")).toBeVisible();
    // 5. doctor writes and signs the prescription
    await page.getByTestId("go-doctor").click();
    await expect(page.getByTestId("dash-doctor")).toBeVisible();
    await expect(page.getByTestId("role-doctor")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("consult-panel")).toContainText("Sita Rao");
    await noHorizontalScroll(page);
    await page.getByTestId("consult-notes").fill("Viral fever, hydration advised.");
    await page.getByTestId("notes-save").click();
    await page.getByTestId("rx-diagnosis").fill("Viral fever");
    await page.getByTestId("rxm-name").fill("Paracetamol");
    await page.getByTestId("rxm-strength").fill("500 mg");
    await page.getByTestId("rxm-time-21:00").check();
    await page.getByTestId("rxm-days").fill("3");
    await page.getByTestId("rxm-add").click();
    await page.getByTestId("rxm-name").nth(1).fill("Vitamin D3");
    await page.getByTestId("rxm-strength").nth(1).fill("60000 IU");
    await page.getByTestId("rx-sign").click();
    await expect(page.getByTestId("rx-error-msg")).toContainText("Type your full name");
    // draw on the signature pad
    await page.getByTestId("sig-pad").scrollIntoViewIfNeeded();
    const pad = await page.getByTestId("sig-pad").boundingBox();
    expect(pad).not.toBeNull();
    if (pad) {
      await page.mouse.move(pad.x + 20, pad.y + 40);
      await page.mouse.down();
      await page.mouse.move(pad.x + 120, pad.y + 70, { steps: 5 });
      await page.mouse.up();
    }
    await page.getByTestId("sig-name").fill("Dr. Ananya Varma");
    await page.getByTestId("sig-confirm").check();
    await page.getByTestId("rx-sign").click();
    await expect(page.getByTestId("rx-sent")).toContainText("sita.rao@example.test");
    // 6. patient receives the mock email with a secure link + OTP
    await page.getByTestId("view-inbox").click();
    await expect(page.getByTestId("inbox-page")).toBeVisible();
    await expect(page.getByTestId("mail-preview")).toContainText("Your prescription from Dr. Ananya Varma is ready");
    await expect(page.getByTestId("mail-preview")).toContainText("Simulated email");
    await noHorizontalScroll(page);
    await page.getByTestId("tab-msgs").click();
    await expect(page.getByTestId("msg-log")).toContainText("one-time code");
    await expect(page.getByTestId("msg-log")).toContainText("Update for Sita Rao");
    await page.getByTestId("tab-mail").click();
    await page.getByTestId("open-secure-link").click();
    await expect(page.getByTestId("otp-card")).toBeVisible();
    await page.getByTestId("otp-input").fill("000000");
    await page.getByTestId("otp-verify").click();
    await expect(page.getByTestId("otp-error")).toBeVisible();
    await page.getByTestId("otp-show").click();
    const code = (await page.getByTestId("otp-hint").locator("strong").textContent())!.trim();
    await page.getByTestId("otp-input").fill(code);
    await page.getByTestId("otp-verify").click();
    await expect(page.getByTestId("rx-document")).toContainText("Paracetamol 500 mg");
    await expect(page.getByTestId("rx-signature")).toContainText("Signed: Dr. Ananya Varma");
    await expect(page.getByTestId("rx-signature").getByRole("img", { name: "Signature of Dr. Ananya Varma" })).toBeVisible();
    await expect(page.getByTestId("rx-signature")).toContainText("SHA-256");
    await noHorizontalScroll(page);
    // 7. reminders auto-created in My Medicines (real medicine entries on this device)
    await expect(page.getByTestId("reminders-created")).toContainText("2 reminders added");
    await page.getByTestId("go-my-meds").click();
    await expect(page.locator('[data-testid="reminder-item"][data-source="prescription"]')).toHaveCount(2);
    await expect(page.getByTestId("reminder-list")).toContainText("21:00 IST");
    await page.goto("./#/medicines");
    await expect(page.getByTestId("med-card").filter({ hasText: "Paracetamol" })).toBeVisible();
    // 8. follow-up booking (free, no payment)
    await page.goBack();
    await page.goBack();
    await expect(page.getByTestId("followup-card")).toBeVisible();
    await page.getByTestId("book-followup").click();
    await expect(page.getByTestId("followup-note")).toBeVisible();
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("book-continue").click();
    await expect(page.getByTestId("booking-confirmed")).toContainText("Follow-up confirmed");
    // care journey shows every step done for the first consultation
    await page.goto("./#/care-journey");
    await expect(page.getByTestId("journey-item")).toHaveCount(2);
    await expect(page.getByTestId("journey-item").last().locator('[data-done="true"]')).toHaveCount(6);
    // notifications and passport reflect the flow
    await page.getByTestId("bell").click();
    await expect(page.getByTestId("notif-item").first()).toBeVisible();
    await page.goto("./#/passport");
    await expect(page.getByTestId("passport-rx")).toContainText("Paracetamol");
    // admin sees the test ledger and the audit log
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("ledger-row")).toHaveCount(2);
    await expect(page.getByTestId("payments-ledger")).toContainText("captured");
    await expect(page.getByTestId("payments-ledger")).toContainText("failed");
    await expect(page.getByTestId("audit-log")).toContainText("e-prescription signed");
    await expect(page.getByTestId("audit-log")).toContainText("prescription opened with OTP");
    await noHorizontalScroll(page);
    // family dashboard has the shared update
    await page.getByTestId("role-family").click();
    await expect(page.getByTestId("family-update")).toContainText("Sita Rao");
    expect(errors).toEqual([]);
  });

  test("in-person consultation shows the clinic address", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult/doctor/d-kiran");
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("book-continue").click();
    await page.getByTestId("pay-now").click();
    await expect(page.getByTestId("clinic-address")).toContainText("fictional address");
    await page.getByTestId("check-in").click();
    await expect(page.getByTestId("clinic-visit")).toBeVisible();
    await page.getByTestId("end-consult").click();
    await expect(page.getByTestId("awaiting-rx")).toBeVisible();
  });

  test("a secure link with a wrong token is refused", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/rx/rx-nope?t=bad");
    await expect(page.getByTestId("rx-invalid")).toBeVisible();
  });
});

test.describe("v2 role dashboards", () => {
  test("patient, doctor, family and admin dashboards render and switch", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await page.goto("./#/dashboard/patient");
    await expect(page.getByTestId("dash-patient")).toBeVisible();
    await page.getByTestId("role-doctor").click();
    await expect(page.getByTestId("dash-doctor")).toBeVisible();
    await expect(page.getByTestId("doctor-queue")).toBeVisible();
    await page.getByTestId("role-family").click();
    await expect(page.getByTestId("dash-family")).toBeVisible();
    await expect(page.getByTestId("family-member")).toHaveCount(3);
    await expect(page.getByTestId("nri-view")).toBeVisible();
    await page.getByTestId("role-admin").click();
    await expect(page.getByTestId("dash-admin")).toBeVisible();
    await expect(page.getByTestId("admin-metrics")).toContainText("Verified doctors");
    // the role is remembered: Dashboards in the nav opens the last role
    await page.getByTestId("nav-home").click();
    await page.getByTestId("nav-dashboards").click();
    await expect(page.getByTestId("dash-admin")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("admin verifies a pending fictional doctor, who then appears in search", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult");
    await page.getByTestId("doc-search").fill("Vikram");
    await expect(page.getByTestId("doctor-card")).toHaveCount(0);
    await page.goto("./#/dashboard/admin");
    const row = page.locator('[data-testid="admin-doctor"][data-doctor="d-vikram"]');
    await expect(row.getByTestId("verify-status")).toHaveText("pending");
    await row.getByTestId("verify-d-vikram").click();
    await expect(row.getByTestId("verify-status")).toHaveText("verified");
    await expect(page.getByTestId("audit-log")).toContainText("doctor verified");
    await page.goto("./#/consult");
    await page.getByTestId("doc-search").fill("Vikram");
    await expect(page.getByTestId("doctor-card")).toHaveCount(1);
    // reset puts it back
    await page.goto("./#/dashboard/admin");
    await page.getByTestId("proto-reset").click();
    await page.getByTestId("confirm-ok").click();
    await expect(row.getByTestId("verify-status")).toHaveText("pending");
  });

  test("Global: timezone and INR/USD switch, parents in India, book a local doctor", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/global");
    await expect(page.getByTestId("global-tagline")).toHaveText("Miles Apart. Always Connected.");
    await expect(page.getByTestId("global-parent")).toHaveCount(2);
    await page.getByTestId("cur-USD").click();
    await expect(page.getByTestId("sample-fee")).toHaveText("US$5.95");
    await page.getByTestId("tz-select").selectOption("Europe/London");
    await expect(page.getByTestId("clock")).toHaveCount(2);
    await page.getByTestId("global-parent").filter({ hasText: "Venkat Rao" }).getByTestId("global-book").click();
    await expect(page.getByTestId("f-city")).toHaveValue("Hyderabad");
    await expect(page.getByTestId("doctor-card").first()).toContainText("US$");
    await page.getByTestId("book-doctor").first().click();
    await expect(page.getByTestId("book-for")).toHaveValue("demo-venkat");
  });

  test("prototype data is kept apart from personal mode", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult/doctor/d-ananya");
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("book-continue").click();
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-appts").getByTestId("appt-row")).toHaveCount(1);
    await page.getByTestId("exit-demo").click();
    await page.getByTestId("start-personal").click();
    await page.getByTestId("f-name").fill("Asha Reddy");
    await page.getByTestId("f-age").fill("40");
    await page.getByTestId("f-relationship").selectOption("self");
    await page.getByTestId("save-profile").click();
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-appts").getByTestId("appt-row")).toHaveCount(0);
  });
});

test.describe("v2 layout", () => {
  const ROUTES = ["", "consult", "consult/doctor/d-ananya", "care-journey", "passport", "my-medicines", "labs", "family-connect", "voice", "global", "dashboard/patient", "dashboard/doctor", "dashboard/family", "dashboard/admin", "whats-real", "notifications", "account", "inbox"];

  test("no sideways scrolling on any v2 screen, and every screen is labelled", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    for (const r of ROUTES) {
      await page.goto(`./#/${r}`);
      await expect(page.locator("main h1")).toBeVisible();
      if (r) await expect(page.getByTestId("screen-badges").first()).toBeVisible();
      await noHorizontalScroll(page);
    }
    expect(errors).toEqual([]);
  });

  test("mobile: services in two columns, 44px tap targets, header fits", async ({ page }) => {
    await startDemo(page);
    const w = page.viewportSize()!.width;
    const a = (await page.getByTestId("service-consult").boundingBox())!;
    const b = (await page.getByTestId("service-ask").boundingBox())!;
    expect(Math.abs(a.y - b.y), "first two services share a row").toBeLessThan(2);
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    const g = (await page.getByTestId("service-global").boundingBox())!;
    expect(g.width).toBeGreaterThan(a.width * 1.8);
    for (const id of ["hero-mic", "hero-search-submit", "bell", "profile-icon"]) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${id} width`).toBeGreaterThanOrEqual(44);
    }
    for (const box of [a, b, g]) expect(box.x + box.width).toBeLessThanOrEqual(w + 1);
    await noHorizontalScroll(page);
  });
});
