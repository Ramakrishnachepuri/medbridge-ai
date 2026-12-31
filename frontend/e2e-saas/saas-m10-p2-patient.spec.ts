// M10 Phase 2b: the redesigned patient workspace against the approved mockups and owner decisions, at
// 390x844, 820x1180 and 1440x900 (desktop Chromium) and on every other project's own screen: five menu
// items (O8), Home with the P5.3 modules (four in the demo, owner's order) and three short rows (O1), Records with six rows that are each their
// own screen (O5), Profile with its rows and Family and sharing and Privacy as pages, Ask with the
// language chips and the medical safety lines kept (O10), Telugu and Hindi on Home and booking, no
// photos (initials only, O6), no AI-written notice in navigation, and every result on screen.
// Demo environment (PGlite with the real migrations and seed). Synthetic data only.
import { expect, type Page, test } from "@playwright/test";
import { eachSize, expectInView, expectOnFirstScreen, pressAndSee, pressAndSeePage } from "./inView";
import { navLabels, openTab } from "./nav";
import { openRecords } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

async function start(page: Page) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("pa-home")).toBeVisible({ timeout: 45_000 });
}

eachSize(() => {
  test("O8, O1 and P5.3: five menu items; Home is the four always modules in the owner's order and three short rows, all on the first screen", async ({ page }) => {
    await start(page);
    await expect.poll(() => navLabels(page)).toEqual(["Home", "Visits", "Ask MedBridge", "My health records", "Profile"]);
    await expect(page.getByTestId("page-title")).toHaveText(/^Good (morning|afternoon|evening), Asha$/);
    await expect(page.getByTestId("pa-tiles").getByRole("button")).toHaveCount(4);
    await expect.poll(() => page.getByTestId("pa-tiles").getByRole("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-testid")))).toEqual(["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"]); // P5.3 (8.1): the four always modules in the owner's order; no Ask or My family tile
    for (const id of ["pa-quick-report", "pa-tile-records", "pa-quick-medicines", "pa-quick-book"]) await expectInView(page.getByTestId(id));
    await expect(page.getByTestId("pa-tile-ask")).toHaveCount(0);
    await expect(page.getByTestId("pa-quick-share")).toHaveCount(0);
    await expectInView(page.getByTestId("pa-text-size")); // WS3: A-, A, A+ replace the Larger text switch
    await expect(page.getByTestId("pa-next-row")).toContainText("Dr Farah (synthetic)");
    await expect(page.getByTestId("pa-recent-head")).toContainText("Recent reports");
    await expect(page.getByTestId("pa-meds-today-head")).toContainText("Medicines today");
    await expect(page.locator("[data-testid=ws-patient] img")).toHaveCount(0); // O6: initials, never photos
    await expect(page.getByTestId("ws-header")).not.toContainText(/AI-written|not medically or legally reviewed/);
    await expect(page.getByTestId("ws-footer-safety")).toContainText("112"); // the medical safety line stays
  });

  test("O5: Records rows are separate screens with a back arrow; Upload offers a file and a photo", async ({ page }) => {
    await start(page);
    await openTab(page, "records");
    await expect(page.getByTestId("page-title")).toHaveText("My Health Records");
    await expect(page.getByTestId("pa-records-hub").getByRole("listitem")).toHaveCount(6);
    await openRecords(page, "upload");
    await expectInView(page.getByTestId("rep-choose-pdf"));
    await expectInView(page.getByTestId("rep-take-photo"));
    await expect(page.getByTestId("rep-take-photo")).toHaveAttribute("data-camera", /live|file/); // O4: the camera where there is one, else the file picker
    await pressAndSee(page.getByTestId("pa-back"), page.getByTestId("pa-reports-upload"));
    await pressAndSee(page.getByTestId("pa-back"), page.getByTestId("rec-tab-trend"));
  });

  test("Profile: its rows open Language, Family and sharing and Privacy; Back returns to Profile", async ({ page }) => {
    await start(page);
    await openTab(page, "account");
    await expect(page.getByTestId("page-title")).toHaveText("Profile");
    await expect(page.getByTestId("ws-subnav")).toHaveCount(0); // rows on the page, no switch
    await pressAndSee(page.getByTestId("pa-profile-language"), page.getByTestId("pa-lang-sheet"));
    await page.getByTestId("pa-lang-te").check();
    await expect(page.getByTestId("pa-lang-sheet")).toContainText("భాష");
    await page.getByTestId("pa-lang-en").check();
    await page.getByTestId("pa-lang-done").click();
    await pressAndSeePage(page.getByTestId("pa-profile-privacy"), page.getByTestId("page-title").filter({ hasText: "Privacy" }), page.getByTestId("pa-privacy-row-delete"));
    await expect(page.getByTestId("ws-nav-profile")).toHaveAttribute("aria-current", "page");
    await pressAndSee(page.getByTestId("pa-back"), page.getByTestId("pa-profile-sharing"));
    await pressAndSee(page.getByTestId("pa-profile-sharing"), page.getByTestId("pa-invite"));
  });

  test("O10: Ask keeps its safety lines; the language chips change the page; Telugu and Hindi on Home and the booking confirmation", async ({ page }) => {
    await start(page);
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText("112");
    await expect(page.getByTestId("pa-ask-adult")).toBeVisible();
    await page.getByTestId("pa-ask-submit").click(); // never pale: an empty question is said at the box
    await expectInView(page.getByTestId("pa-ask-short"));
    await page.getByTestId("pa-ask-lang-te").click();
    await expect(page.getByTestId("page-title")).toHaveText("MedBridge ని అడగండి");
    await openTab(page, "home");
    await expect(page.getByTestId("pa-quick-book")).toHaveText("అపాయింట్‌మెంట్ బుక్ చేయండి"); // P5.3 module label
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("pa-quick-book")).toHaveText("अपॉइंटमेंट बुक करें"); // P5.3 module label
    await page.getByTestId("pa-quick-book").click();
    await page.getByTestId("pa-doctor-times").last().click();
    await page.getByTestId("pa-slot").first().click();
    await expect(page.getByTestId("page-title")).toHaveText("विज़िट पक्की करें");
    await expectOnFirstScreen(page.getByTestId("pa-kv-fee"));
    await expect(page.getByTestId("pa-book-submit")).toHaveText("विज़िट बुक करें");
  });
});
