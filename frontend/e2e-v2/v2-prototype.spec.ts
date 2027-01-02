import { expect, test, type Page } from "@playwright/test";
import { confirmCountry, mockMedicineApis, noHorizontalScroll, openNotifications, pickLang, selectPerson, watchConsole, dobFor } from "./helpers";

// v2.0 prototype: new Home, the eight service cards and MedBridge Global, the simulated commercial
// workflow (doctor search -> slot -> test payment -> consultation -> signed e-prescription -> mock
// email + OTP -> reminders in My Medicines -> follow-up), the four role dashboards and the mobile layout.

async function startDemo(page: Page) {
  await mockMedicineApis(page);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
}

// The doctor directory: exactly these six private draft profiles, with only the given facts.
// A fact that was not given (null here) is not shown at all.
const SIX = [
  { id: "d-shiva-prasad", name: "Dr. Shiva Prasad", quals: "MBBS, MD (Pediatrics)", title: "Senior Consultant", years: "20 years", area: "Pediatrics" },
  { id: "d-soujanya", name: "Dr. Soujanya", quals: "MBBS (Osmania)", title: "Senior Consultant", years: "20 years", area: null },
  { id: "d-pranathi", name: "Dr. Pranathi", quals: "MBBS, DNB (Internal Medicine)", title: "Consultant", years: null, area: "Internal Medicine" },
  { id: "d-shathragna", name: "Dr. Shathragna", quals: "MBBS", title: "Consultant", years: null, area: null },
  { id: "d-anudeep", name: "Dr. Anudeep", quals: "MBBS", title: "Consultant", years: null, area: "Emergency Medicine" },
  { id: "d-karthik", name: "Dr. Karthik", quals: "MBBS, MCh", title: "Consultant", years: null, area: "Neurosurgery" },
];
/** Wording that must not appear: placeholders for missing facts, and any claim of doctor consent. */
const NO_CLAIMS = /not provided yet|added by owner|consent|fee to be confirmed/i;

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
    // SaaS demo build brand (hardening item 6): "MedBridge" alone (M12), burgundy #800020
    await expect(page.getByTestId("logo")).toContainText("MedBridge");
    await expect(page.getByTestId("logo")).not.toContainText("MedBridge AI");
    await expect(page.getByTestId("logo")).toHaveAttribute("aria-label", "MedBridge: home"); // M12 owner 2026-12-22: no "Powered by RSPRS AI"
    await expect(page.getByTestId("brand-powered")).toHaveCount(0);
    expect(await page.getByTestId("logo").locator("span span").first().evaluate((e) => getComputedStyle(e).color)).toBe("rgb(128, 0, 32)");
    expect(await page.getByTestId("demo-env-banner").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(128, 0, 32)");
    await expect(page).toHaveTitle("MedBridge");
    // no long footer on service pages (sources, GitHub and prototype details are on About)
    await expect(page.locator("footer")).toHaveCount(0);
    await expect(page.getByTestId("brand-line")).toHaveCount(0);
    await expect(page.locator("h1")).toHaveText("Your health. Your family. One bridge.");
    await expect(page.getByTestId("hero")).toContainText("From your first consultation to everyday healthcare management.");
    expect(await page.getByTestId("hero").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(128, 0, 32)");
    await expect(page.getByTestId("hero-search")).toHaveAttribute("placeholder", "Find doctors or ask a health question");
    await expect(page.getByTestId("hero-mic")).toHaveAttribute("aria-label", "Voice search");
    await expect(page.getByTestId("service-grid").locator("a")).toHaveCount(9);
    await expect(page.getByTestId("service-global")).toContainText("Miles Apart. Always Connected.");
    await expect(page.getByTestId("profile-icon")).toBeVisible();
    // the everyday tools row that repeated the service cards is gone
    await expect(page.getByTestId("home-actions")).toHaveCount(0);
    await expect(page.locator('[data-testid^="action-"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("header: logo and only the profile icon; bell and language live in the profile menu", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    const header = page.getByTestId("app-header");
    await expect(page.getByTestId("logo")).toContainText("MedBridge");
    await expect(page.getByTestId("logo")).not.toContainText("MedBridge AI");
    await expect(page.getByTestId("brand-powered")).toHaveCount(0);
    // the only control in the header bar (outside the nav) is the profile icon
    await expect(header.getByRole("button")).toHaveCount(1);
    await expect(header.getByRole("button")).toHaveAttribute("data-testid", "profile-icon");
    await expect(page.getByTestId("bell")).toHaveCount(0);
    await expect(header.locator('[data-testid^="lang-"]')).toHaveCount(0);
    await expect(page.getByTestId("active-person")).toBeVisible();
    // no unread notifications yet: no dot. A booking adds one: a dot on the profile icon and a count in the menu
    await expect(page.getByTestId("profile-unread")).toHaveCount(0);
    await page.goto("./#/consult/doctor/d-soujanya");
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("book-continue").click();
    await page.getByTestId("pay-now").click();
    await expect(page.getByTestId("profile-unread")).toBeVisible();
    await expect(page.getByTestId("profile-icon")).toHaveAttribute("aria-label", /unread notification/);
    await page.getByTestId("profile-icon").click();
    const count = Number(await page.getByTestId("notif-count").textContent());
    expect(count).toBeGreaterThan(0);
    await page.getByTestId("menu-notifications").click();
    await expect(page.getByTestId("notifications-page")).toBeVisible();
    await page.getByTestId("notifs-read").click();
    await expect(page.getByTestId("profile-unread")).toHaveCount(0);
    // language switch works from the menu and keeps working after reload
    await pickLang(page, "te");
    await expect(page.getByTestId("nav-home")).toContainText("హోమ్");
    await page.reload();
    await expect(page.getByTestId("nav-home")).toContainText("హోమ్");
    await pickLang(page, "hi");
    await expect(page.getByTestId("nav-home")).toContainText("होम");
    await pickLang(page, "en");
    await expect(page.getByTestId("nav-home")).toContainText("Home");
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("tools from the old Home row stay reachable from their modules", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    for (const [card, tile, marker] of [["labs", "labs-trends", /#\/timeline$/], ["journey", "journey-timeline", /#\/timeline$/], ["journey", "journey-doctor", /#\/doctor$/], ["meds", "open-med-assistant", /#\/medicines$/]] as const) {
      await page.goto("./#/");
      await page.getByTestId(`service-${card}`).click();
      await page.getByTestId(tile).click();
      await expect(page).toHaveURL(marker);
    }
    await page.goto("./#/labs");
    await expect(page.getByTestId("labs-report").first()).toBeVisible();
    await page.getByTestId("labs-report").first().click();
    await expect(page.getByTestId("report-detail")).toBeVisible();
    await page.getByTestId("profile-icon").click();
    await page.getByTestId("menu-family").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
    expect(errors).toEqual([]);
  });

  for (const [id, url, marker] of SERVICES)
    test(`service card ${id} opens its module`, async ({ page }) => {
      const errors = watchConsole(page);
      await startDemo(page);
      await page.getByTestId(`service-${id}`).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByTestId(marker)).toBeVisible();
      // no "Live" badge on any module; simulated parts keep their Prototype label
      await expect(page.getByTestId("badge-functional")).toHaveCount(0);
      await expect(page.locator("main")).not.toContainText(/\bLive\b/);
      await page.goBack();
      await expect(page.getByTestId("service-grid")).toBeVisible();
      expect(errors).toEqual([]);
    });

  test("main nav is exactly Home, Bookings, Ask MedBridge, My Care, Profile and each opens a working screen", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await expect(page.getByTestId("main-nav").locator("a")).toHaveText(["Home", "Bookings", "Ask MedBridge", "My Care", "Profile"]);
    for (const gone of ["Dashboards", "Global", "Family", "What's real"]) await expect(page.getByTestId("main-nav")).not.toContainText(gone);
    for (const [nav, marker] of [["nav-bookings", "consult-page"], ["nav-ask", "ask-input"], ["nav-mycare", "care-journey-page"], ["nav-profile", "account-page"], ["nav-home", "service-grid"]]) {
      await page.getByTestId(nav).click();
      await expect(page.getByTestId(marker)).toBeVisible();
      await expect(page.getByTestId(nav)).toHaveAttribute("aria-current", "page");
    }
    // Global and Family Connect stay reachable from their Home service cards
    await page.getByTestId("service-global").click();
    await expect(page.getByTestId("global-page")).toBeVisible();
    await page.goto("./#/");
    await page.getByTestId("service-family").click();
    await expect(page.getByTestId("family-connect-page")).toBeVisible();
    await openNotifications(page);
    await page.goto("./#/data");
    await expect(page.getByTestId("data-summary")).toBeVisible();
    await expect(page.getByTestId("screen-badges")).toHaveCount(0);
    await expect(page.getByTestId("badge-functional")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("profile menu: account, people, role dashboards, privacy, my data and About", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    const icon = page.getByTestId("profile-icon");
    await expect(icon).toHaveAttribute("aria-expanded", "false");
    await icon.click();
    const menu = page.getByTestId("account-menu");
    await expect(menu).toBeVisible();
    await expect(icon).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("menu-roles").locator("a")).toHaveText(["Patient", "Doctor", "Family", "Admin"]);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    for (const [item, marker] of [["menu-account", "account-page"], ["menu-family", "profile-list"], ["menu-privacy", "privacy-page"], ["menu-data", "data-summary"], ["menu-about", "about-page"], ["menu-role-doctor", "dash-doctor"], ["menu-role-admin", "dash-admin"], ["menu-role-family", "dash-family"], ["menu-role-patient", "dash-patient"]]) {
      await icon.click();
      await page.getByTestId(item).click();
      await expect(page.getByTestId(marker)).toBeVisible();
      await expect(menu).toHaveCount(0);
    }
    // the chosen role is marked in the menu
    await icon.click();
    await expect(page.getByTestId("menu-role-patient")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("menu-role-admin")).toHaveAttribute("aria-checked", "false");
    // a tap outside closes it
    await page.mouse.click(4, page.viewportSize()!.height - 4);
    await expect(menu).toHaveCount(0);
    // Privacy, My data and About live in the profile menu only (no footer links)
    await expect(page.locator('[data-testid^="footer-"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("hero search: a specialty or a doctor's name opens the matching doctor, an unmatched doctor search or a question opens Ask prefilled", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await page.getByTestId("hero-search").fill("child doctor");
    await page.getByTestId("hero-search-submit").click();
    await expect(page).toHaveURL(/#\/consult\?specialty=Pediatrics$/);
    await expect(page.getByTestId("doc-filtered")).toContainText("Doctors for Pediatrics");
    await expect(page.getByTestId("doctor-card")).toHaveCount(1);
    await expect(page.getByTestId("doctor-card")).toContainText("Dr. Shiva Prasad");
    await page.getByTestId("doc-show-all").click();
    await expect(page.getByTestId("doctor-card")).toHaveCount(6);
    await expect(page.getByTestId("doc-filtered")).toHaveCount(0);
    // a doctor's name opens that doctor
    await page.goto("./#/");
    await page.getByTestId("hero-search").fill("Dr. Karthik");
    await page.getByTestId("hero-search").press("Enter");
    await expect(page).toHaveURL(/#\/consult\/doctor\/d-karthik$/);
    await expect(page.getByTestId("book-page")).toContainText("Dr. Karthik");
    // no listed doctor has these: Ask opens with the words prefilled and nothing is sent, no doctor is made up
    for (const q of ["heart doctor", "diabetes doctor", "dermatologist"]) {
      await page.goto("./#/");
      await page.getByTestId("hero-search").fill(q);
      await page.getByTestId("hero-search").press("Enter");
      await expect(page).toHaveURL(/#\/ask$/);
      await expect(page.getByTestId("ask-input")).toHaveValue(q);
      await expect(page.getByTestId("answer")).toHaveCount(0);
    }
    await page.goto("./#/");
    await page.getByTestId("hero-search").fill("What is HbA1c?");
    await page.getByTestId("hero-search").press("Enter");
    await expect(page).toHaveURL(/#\/ask$/);
    await expect(page.getByTestId("ask-input")).toHaveValue("What is HbA1c?");
    expect(errors).toEqual([]);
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
    await page.getByTestId("voice-text").fill("neuro doctor");
    await page.getByTestId("voice-find").click();
    await expect(page.getByTestId("doc-filtered")).toContainText("Neurosurgery");
    await expect(page.getByTestId("doctor-card")).toHaveCount(1);
    await expect(page.getByTestId("doctor-card")).toContainText("Dr. Karthik");
    // a doctor search no listed doctor matches goes to Ask, prefilled
    await page.goto("./#/voice");
    await page.getByTestId("voice-text").fill("diabetes doctor");
    await page.getByTestId("voice-find").click();
    await expect(page.getByTestId("ask-input")).toHaveValue("diabetes doctor");
    await page.goto("./#/voice");
    await page.getByTestId("voice-text").fill("What is TSH?");
    await page.getByTestId("voice-ask").click();
    await expect(page.getByTestId("ask-input")).toHaveValue("What is TSH?");
  });

  test("What's real sits under About this prototype: Functional, Simulated, Requires future investment, mock providers", async ({ page }) => {
    await startDemo(page);
    await page.getByTestId("profile-icon").click();
    await page.getByTestId("menu-about").click();
    await expect(page).toHaveURL(/#\/about$/);
    await expect(page.locator("main h1")).toHaveText("About this prototype");
    await expect(page.getByTestId("about-info")).toBeVisible();
    await expect(page.getByTestId("whats-real-section")).toHaveText("What's real");
    // the old address still works
    await page.goto("./#/whats-real");
    await expect(page.getByTestId("whats-real-page")).toBeVisible();
    for (const st of ["functional", "simulated", "future"]) expect(await page.locator(`[data-testid="feature-row"][data-status="${st}"]`).count()).toBeGreaterThan(1);
    await expect(page.getByTestId("provider-row")).toHaveCount(4);
    for (const k of ["payment", "video", "email", "messaging"]) await expect(page.getByTestId("provider-config")).toContainText(`${k}: mock`);
    // information sources, the code link and the prototype details moved here from the old footer
    await page.goto("./#/about");
    const src = page.getByTestId("about-sources");
    for (const x of ["MedlinePlus", "openFDA", "RxNorm", "DailyMed", "Ramakrishna Chepuri"]) await expect(src).toContainText(x);
    await expect(src.getByTestId("brand-line")).toHaveText("MedBridge");
    await expect(page.getByTestId("about-github")).toHaveAttribute("href", "https://github.com/Ramakrishnachepuri/medbridge-ai");
    await expect(page.getByTestId("about-info")).toContainText("synthetic data");
    await expect(page.getByTestId("about-info")).toContainText("private drafts, pending verification");
    // v1.1.1: no confirmed country, no number; once India is confirmed, India's numbers
    await expect(page.getByTestId("about-info")).toContainText("contact your local emergency services");
    await expect(page.getByTestId("about-info")).not.toContainText("108");
    await confirmCountry(page, "IN");
    await page.goto("./#/about");
    await expect(page.getByTestId("about-info")).toContainText("108");
    await expect(page.getByTestId("about-info")).not.toContainText("911");
    await expect(page.locator("main")).not.toContainText(NO_CLAIMS);
  });

  test("no long footer on any screen; a short safety note only where it matters", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    const withNote = ["consult", "consult/doctor/d-pranathi", "my-medicines", "labs", "medicines", "reports", "doctor", "dashboard/doctor", "global"];
    const without = ["", "care-journey", "passport", "family-connect", "voice", "notifications", "account", "about", "inbox", "family", "privacy", "data"];
    for (const r of [...withNote, ...without]) {
      await page.goto(`./#/${r}`);
      await expect(page.locator("main h1")).toBeVisible();
      await expect(page.locator("footer")).toHaveCount(0);
      // the credit line lives only on About now
      if (r !== "about") await expect(page.locator("body")).not.toContainText("Independent project by");
      await expect(page.getByTestId("proto-disclaimer")).toHaveCount(0);
      await expect(page.getByTestId("safety-note"), r).toHaveCount(withNote.includes(r) ? 1 : 0);
    }
    // v1.1.1: the note names no number until the person confirms a country
    await page.goto(`./#/${withNote[0]}`);
    await expect(page.getByTestId("safety-note")).toContainText("contact your local emergency services");
    await expect(page.getByTestId("safety-note")).not.toHaveText(/[0-9]/);
    await confirmCountry(page, "IN");
    for (const r of withNote.slice(0, 3)) {
      await page.goto(`./#/${r}`);
      const note = page.getByTestId("safety-note");
      // WS2 (owner D1 2026-12-31, N1.4): the one approved safety sentence replaced "For learning only. Not medical advice."
      await expect(note).toContainText("MedBridge explains health information and does not replace a doctor.");
      await expect(note).not.toContainText("Not medical advice");
      await expect(note).toContainText("108");
      await expect(note).not.toContainText("911");
      expect((await note.innerText()).length, "short").toBeLessThan(160);
    }
    expect(errors).toEqual([]);
  });

  test("Family Members: no Live badge, no Showing for label, compact cards with the selected person highlighted", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await selectPerson(page, "Sita Rao");
    await page.goto("./#/family");
    await expect(page.getByTestId("profile-list")).toBeVisible();
    await expect(page.getByTestId("screen-badges")).toHaveCount(0);
    await expect(page.getByTestId("active-person")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/\bLive\b|Showing for|Viewing for/);
    const cards = page.getByTestId("profile-card");
    expect(await cards.count()).toBeGreaterThan(1);
    const active = cards.filter({ hasText: "Sita Rao" });
    await expect(active).toHaveAttribute("aria-current", "true");
    expect(await active.evaluate((e) => getComputedStyle(e).borderColor)).toBe("rgb(128, 0, 32)");
    await expect(page.locator('[data-testid="profile-card"][aria-current="true"]')).toHaveCount(1);
    for (const box of await Promise.all((await cards.all()).map((c) => c.boundingBox()))) expect(box!.height, "compact card").toBeLessThanOrEqual(120);
    for (const id of ["select-profile", "edit-profile", "delete-profile"]) {
      const b = (await page.getByTestId(id).first().boundingBox())!;
      expect(b.height, `${id} tap target`).toBeGreaterThanOrEqual(44);
    }
    await noHorizontalScroll(page);
    // other screens still show who is selected
    await page.goto("./#/reports");
    await expect(page.getByTestId("active-person")).toContainText("Sita Rao");
    expect(errors).toEqual([]);
  });

  test("Bookings: no search section, the six draft profiles show directly with only the given facts", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    await page.goto("./#/consult");
    const cards = page.getByTestId("doctor-card");
    await expect(cards).toHaveCount(6);
    // one concise prototype notice for the whole directory, placed above the six cards
    const notice = page.getByTestId("directory-notice");
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveText("Prototype directory: doctor profiles are drafts pending verification.");
    expect((await notice.boundingBox())!.y).toBeLessThan((await page.getByTestId("doctor-list").boundingBox())!.y);
    await expect(page.getByTestId("draft-chip")).toHaveCount(0);
    // the search section is gone: no heading, input, filters, count or unmatched note
    for (const gone of ["doc-search", "f-specialty", "f-language", "doc-count", "doc-none", "doc-area-chip", "doc-none-ask"]) await expect(page.getByTestId(gone)).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Search doctors");
    await expect(page.locator("main input")).toHaveCount(0);
    await expect(cards.getByTestId("doctor-name")).toHaveText(SIX.map((d) => d.name));
    for (const d of SIX) {
      const c = page.locator(`[data-testid="doctor-card"][data-doctor="${d.id}"]`);
      if (d.area) await expect(c.getByTestId("doctor-area")).toHaveText(d.area);
      else await expect(c.getByTestId("doctor-area")).toHaveCount(0);
      await expect(c.getByTestId("fact-qualifications")).toHaveText(`Qualifications:${d.quals}`);
      await expect(c.getByTestId("fact-title")).toHaveText(`Designation:${d.title}`);
      if (d.years) await expect(c.getByTestId("fact-years")).toHaveText(`Experience:${d.years}`);
      else await expect(c.getByTestId("fact-years")).toHaveCount(0);
      await expect(c.getByTestId("fact-languages")).toHaveText("Languages:Telugu, Hindi, English");
      // no per-card Draft chip (one directory notice instead); no placeholder text, no fee, no consent claim
      await expect(c.getByTestId("draft-chip")).toHaveCount(0);
      await expect(c).not.toContainText(/\bdraft\b/i);
      await expect(c).not.toContainText(/pending|verification/i);
      await expect(c).not.toContainText(NO_CLAIMS);
      await expect(c.getByTestId("doctor-fee")).toHaveCount(0);
      // nothing invented: no fee, rating, city, clinic, hospital, registration number or photo
      const text = (await c.innerText()).toLowerCase();
      for (const bad of ["₹", "fee", "★", "rating", "hyderabad", "clinic", "hospital", "reg.", "registration", "fictional", "diabetes", "fellowship"]) expect(text, `${d.name}: ${bad}`).not.toContain(bad);
      await expect(c.locator("img")).toHaveCount(0);
    }
    // the old fictional doctors are gone
    for (const old of ["Ananya", "Ravi Shankar", "Meera", "Vikram", "Kiran"]) await expect(page.getByTestId("doctor-list")).not.toContainText(old);
    // consistent cards: same height in a row, buttons lined up at the bottom
    const boxes = await Promise.all((await cards.all()).map(async (c) => ({ card: (await c.boundingBox())!, btn: (await c.getByTestId("book-doctor").boundingBox())! })));
    for (const a of boxes)
      for (const b of boxes)
        if (Math.abs(a.card.y - b.card.y) < 2) {
          expect(Math.abs(a.card.height - b.card.height), "same card height in a row").toBeLessThan(2);
          expect(Math.abs(a.btn.y - b.btn.y), "buttons aligned").toBeLessThan(2);
        }
    for (const b of boxes) expect(b.btn.height).toBeGreaterThanOrEqual(44);
    // the doctor page has no draft label, shows only given facts, no fee and no consent claim
    await page.goto("./#/consult/doctor/d-soujanya");
    await expect(page.getByTestId("book-page")).toBeVisible();
    await expect(page.getByTestId("draft-chip")).toHaveCount(0);
    await expect(page.getByTestId("directory-notice")).toHaveCount(0);
    await expect(page.getByTestId("doctor-profile")).not.toContainText(/draft|pending/i);
    await expect(page.getByTestId("doctor-profile")).toContainText("MBBS (Osmania)");
    await expect(page.getByTestId("doctor-profile")).toContainText("Senior Consultant");
    await expect(page.getByTestId("doctor-profile")).toContainText("20 years");
    await expect(page.getByTestId("book-page")).not.toContainText(/diabetes|fellowship/i);
    await expect(page.getByTestId("book-fee")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(NO_CLAIMS);
    await expect(page.locator("main")).not.toContainText(/fee/i);
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("an old doctor-search address still shows the six cards (no search section, no area chips)", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    for (const q of ["q=heart%20doctor", "q=thyroid", "specialty=Diabetes", "specialty=General%20(MBBS)"]) {
      await page.goto(`./#/consult?${q}`);
      await expect(page.getByTestId("doctor-card")).toHaveCount(6);
      await expect(page.getByTestId("doc-none")).toHaveCount(0);
      await expect(page.getByTestId("doc-area-chip")).toHaveCount(0);
      await expect(page.getByTestId("doc-filtered")).toHaveCount(0);
      await noHorizontalScroll(page);
    }
    expect(errors).toEqual([]);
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
    await expect(page.getByTestId("doctor-card")).toHaveCount(6);
    await page.locator('[data-testid="doctor-card"][data-doctor="d-shathragna"]').getByTestId("book-doctor").click();
    // 2. slot booking on the calendar
    await expect(page.getByTestId("book-page")).toBeVisible();
    await page.getByTestId("day-btn").nth(1).click();
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await expect(page.getByTestId("slot-zones")).toContainText("IST");
    await expect(page.getByTestId("sample-slots")).toContainText("Sample slots");
    await expect(page.getByTestId("book-fee")).toHaveCount(0);
    await page.getByTestId("mode-video").click();
    await expect(page.getByTestId("book-for")).toHaveValue("demo-sita");
    await page.getByTestId("book-reason").fill("Tiredness and mild fever");
    await page.getByTestId("book-continue").click();
    // 3. test payment
    await expect(page.getByTestId("checkout-page")).toBeVisible();
    await expect(page.getByTestId("test-mode-banner")).toContainText("Test mode, no real payment");
    await expect(page.getByTestId("checkout-amount")).toHaveText("₹500");
    await expect(page.getByTestId("test-amount-note")).toContainText("Test amount, not the doctor's fee");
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
    await page.getByTestId("sig-name").fill("Dr. Shathragna");
    await page.getByTestId("sig-confirm").check();
    await page.getByTestId("rx-sign").click();
    await expect(page.getByTestId("rx-sent")).toContainText("sita.rao@example.test");
    // 6. patient receives the mock email with a secure link + OTP
    await page.getByTestId("view-inbox").click();
    await expect(page.getByTestId("inbox-page")).toBeVisible();
    await expect(page.getByTestId("mail-preview")).toContainText("Your prescription from Dr. Shathragna is ready");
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
    await expect(page.getByTestId("rx-signature")).toContainText("Signed: Dr. Shathragna");
    await expect(page.getByTestId("rx-signature").getByRole("img", { name: "Signature of Dr. Shathragna" })).toBeVisible();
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
    await openNotifications(page);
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

  test("in-person consultation works and shows no made-up clinic address", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult/doctor/d-anudeep");
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("mode-clinic").click();
    await page.getByTestId("book-continue").click();
    await page.getByTestId("pay-now").click();
    await expect(page.getByTestId("booking-confirmed")).toContainText("In person");
    await expect(page.getByTestId("clinic-address")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(NO_CLAIMS);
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
    // the role is remembered and shown in the profile menu
    await page.getByTestId("nav-home").click();
    await page.getByTestId("profile-icon").click();
    await expect(page.getByTestId("menu-role-admin")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("menu-role-admin").click();
    await expect(page.getByTestId("dash-admin")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("admin: six doctors start as Pending verification; verify and hide are simulated, reset restores", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-doctor")).toHaveCount(6);
    await expect(page.getByTestId("admin-doctor").getByTestId("verify-status")).toHaveText(Array(6).fill("Pending verification"));
    await expect(page.getByTestId("admin-metrics")).toContainText("Pending verification");
    await expect(page.getByTestId("admin-doctors")).not.toContainText(NO_CLAIMS);
    await expect(page.getByTestId("admin-doctors")).not.toContainText("Registration number");
    const row = page.locator('[data-testid="admin-doctor"][data-doctor="d-pranathi"]');
    await row.getByTestId("verify-d-pranathi").click();
    await expect(row.getByTestId("verify-status")).toHaveText("Verified (simulated)");
    await expect(page.getByTestId("audit-log")).toContainText("doctor verified");
    const hide = page.locator('[data-testid="admin-doctor"][data-doctor="d-karthik"]');
    await hide.getByTestId("reject-d-karthik").click();
    await expect(hide.getByTestId("verify-status")).toHaveText("Hidden (simulated)");
    await page.goto("./#/consult");
    await expect(page.getByTestId("doctor-card")).toHaveCount(5);
    await expect(page.locator('[data-testid="doctor-card"][data-doctor="d-karthik"]')).toHaveCount(0);
    // no per-card chips either way; the one directory notice stays, Admin keeps the status
    await expect(page.getByTestId("draft-chip")).toHaveCount(0);
    await expect(page.getByTestId("directory-notice")).toHaveCount(1);
    // reset puts it back
    await page.goto("./#/dashboard/admin");
    await page.getByTestId("proto-reset").click();
    await page.getByTestId("confirm-ok").click();
    await expect(hide.getByTestId("verify-status")).toHaveText("Pending verification");
    await expect(row.getByTestId("verify-status")).toHaveText("Pending verification");
  });

  test("saved state from an earlier build (Added by owner) reads Pending verification", async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      const verification = { "d-shiva-prasad": "owner", "d-soujanya": "owner", "d-pranathi": "verified", "d-shathragna": "owner", "d-anudeep": "owner", "d-karthik": "owner" };
      for (const ns of ["demo", "personal"]) localStorage.setItem(`mb.proto.v2.${ns}`, JSON.stringify({ verification }));
    });
    await startDemo(page);
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-doctor").getByTestId("verify-status")).toHaveText(["Pending verification", "Pending verification", "Verified (simulated)", "Pending verification", "Pending verification", "Pending verification"]);
    await expect(page.locator("main")).not.toContainText(NO_CLAIMS);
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
    await expect(page.getByTestId("consult-for")).toContainText("Venkat Rao");
    await expect(page.getByTestId("doctor-card")).toHaveCount(6);
    await expect(page.getByTestId("doctor-card").first()).not.toContainText(/₹|fee/i);
    await page.getByTestId("book-doctor").first().click();
    await expect(page.getByTestId("book-for")).toHaveValue("demo-venkat");
  });

  test("prototype data is kept apart from personal mode", async ({ page }) => {
    await startDemo(page);
    await page.goto("./#/consult/doctor/d-shiva-prasad");
    await page.locator('[data-testid="slot-btn"]:not([disabled])').first().click();
    await page.getByTestId("book-continue").click();
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-appts").getByTestId("appt-row")).toHaveCount(1);
    await page.getByTestId("exit-demo").click();
    await page.getByTestId("start-personal").click();
    await page.getByTestId("f-name").fill("Asha Reddy");
    await page.getByTestId("f-dob").fill(dobFor("40"));
    await page.getByTestId("f-relationship").selectOption("self");
    await page.getByTestId("save-profile").click();
    await page.goto("./#/dashboard/admin");
    await expect(page.getByTestId("admin-appts").getByTestId("appt-row")).toHaveCount(0);
  });
});

test.describe("v2 layout", () => {
  const ROUTES = ["", "consult", "consult/doctor/d-shiva-prasad", "care-journey", "passport", "my-medicines", "labs", "family-connect", "voice", "global", "dashboard/patient", "dashboard/doctor", "dashboard/family", "dashboard/admin", "about", "whats-real", "notifications", "account", "inbox"];

  test("no sideways scrolling on any v2 screen, and every screen is labelled", async ({ page }) => {
    const errors = watchConsole(page);
    await startDemo(page);
    for (const r of ROUTES) {
      await page.goto(`./#/${r}`);
      await expect(page.locator("main h1")).toBeVisible();
      // no "Live" badge anywhere; About keeps the Functional legend
      await expect(page.getByTestId("badge-functional")).toHaveCount(0);
      if (r !== "about" && r !== "whats-real") await expect(page.locator("main")).not.toContainText(/\bLive\b/);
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
    for (const id of ["hero-mic", "hero-search-submit", "profile-icon", "nav-home", "nav-profile"]) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${id} width`).toBeGreaterThanOrEqual(44);
    }
    for (const box of [a, b, g]) expect(box.x + box.width).toBeLessThanOrEqual(w + 1);
    await noHorizontalScroll(page);
  });
});
