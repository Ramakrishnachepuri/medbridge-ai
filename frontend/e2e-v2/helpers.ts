import { expect, type Page } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/samples/reports");

/** Hosts the tests block on purpose (mockMedicineApis aborts every request to them). */
export const BLOCKED_HOSTS = ["rxnav.nlm.nih.gov", "api.fda.gov", "connect.medlineplus.gov"];

/** The exact console lines browsers print when a request we aborted fails. Chromium and WebKit put the
 * URL in the message location, Firefox puts it in the text. Nothing else is ignored. */
// Firefox wraps its line as: [JavaScript Error: "Cross-Origin Request Blocked: ... at https://host/... (Reason: CORS request did not succeed). Status code: (null)."]
const NETWORK_LINE = /^(?:\[JavaScript Error: ")?(Failed to load resource: (net::ERR_FAILED|the server responded|The network connection was lost|cancelled)|Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at |Fetch API cannot load |Origin .* is not allowed by Access-Control-Allow-Origin)/;

export function isBlockedHostNoise(text: string, url: string, hosts: string[] = BLOCKED_HOSTS): boolean {
  if (!NETWORK_LINE.test(text)) return false;
  const on = (h: string) => `https://${h}/`;
  // Firefox: the URL is in the text, right after "remote resource at", with the abort reason it gives.
  if (text.includes("Cross-Origin Request Blocked"))
    return /\(Reason: CORS request did not succeed\)\. Status code: \(null\)\./.test(text) && hosts.some((h) => text.includes(`remote resource at ${on(h)}`));
  // WebKit: "Fetch API cannot load <url> ..."
  if (text.includes("Fetch API cannot load ")) return hosts.some((h) => text.includes(`Fetch API cannot load ${on(h)}`));
  // Chromium and WebKit "Failed to load resource": the URL is the message location.
  return hosts.some((h) => url.startsWith(on(h)));
}

export function watchConsole(page: Page, hosts: string[] = BLOCKED_HOSTS) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    if (isBlockedHostNoise(m.text(), m.location().url ?? "", hosts)) return;
    errors.push(`${m.text()} @ ${m.location().url ?? ""}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

/** Medicine APIs are mocked so tests never depend on the network. */
export async function mockMedicineApis(page: Page) {
  await page.route(/rxnav\.nlm\.nih\.gov|api\.fda\.gov|connect\.medlineplus\.gov/, (r) => r.abort());
}

/** A date of birth that makes `age` today (1 January of that year): the profile form takes only a
 * date of birth and works the age out from it. */
export function dobFor(age: string | number): string {
  return `${new Date().getFullYear() - Number(age)}-01-01`;
}

/**
 * The profile form's page title takes focus once it is drawn (src/app/ui/kit.tsx PageTitle, a passive effect
 * that runs after the first paint). CI #204 (iPad, WebKit): fill() put the name in while that effect was still
 * to run; the title took focus mid-fill, the name field stayed empty ("Please type a name.") and the date of
 * birth typed after it was kept. A person cannot type before the title has focus, so neither does the test.
 */
export async function formReady(page: Page) {
  await expect(page.getByTestId("profile-form")).toBeVisible();
  await expect(page.locator("h1")).toBeFocused();
}

export async function startPersonal(page: Page, name = "Lakshmi Devi", age = "62", rel = "mother") {
  await page.goto("./");
  await page.getByTestId("start-personal").click();
  await formReady(page);
  await page.getByTestId("f-name").fill(name);
  if (age !== "") await page.getByTestId("f-dob").fill(dobFor(age));
  await page.getByTestId("f-relationship").selectOption(rel);
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("service-grid")).toBeVisible();
}

export async function addPerson(page: Page, name: string, age: string, rel = "father") {
  await page.goto("./#/family/new");
  await formReady(page);
  await page.getByTestId("f-name").fill(name);
  if (age !== "") await page.getByTestId("f-dob").fill(dobFor(age));
  await page.getByTestId("f-relationship").selectOption(rel);
  await page.getByTestId("save-profile").click();
  await expect(page.getByTestId("profile-list")).toBeVisible();
}

/** On the Family page the selected person is shown by the highlighted card (aria-current), not a "Showing for" chip. */
export async function expectSelectedOnFamily(page: Page, name: string) {
  const sel = page.locator('[data-testid="profile-card"][aria-current="true"]');
  await expect(sel).toHaveCount(1);
  await expect(sel).toContainText(name);
}

export async function selectPerson(page: Page, name: string) {
  await page.goto("./#/family");
  const card = page.getByTestId("profile-card").filter({ hasText: name });
  // Wait for the family list to load before deciding whether to click. Safari loads the page again
  // when sent to the address it is already on, and the people are read from storage after the first
  // render: an instant count() then saw no card, skipped the click, and the page went on to show the
  // person selected before (CI 48713250065, iPhone: "Showing for: Suresh Kumar").
  await expect(card).toBeVisible();
  if (await card.getByTestId("select-profile").count()) await card.getByTestId("select-profile").click();
  else {
    // already selected: the Family page highlights the card itself (it has no "Showing for" chip)
    await expect(card).toHaveAttribute("aria-current", "true");
    await page.goto("./#/");
  }
  await expect(page.getByTestId("active-person")).toContainText(name);
}

export type Row = { name: string; value: string; unit: string; low?: string; high?: string };
export async function manualReport(page: Page, date: string, rows: Row[], opts: { expectDuplicate?: boolean } = {}) {
  await page.goto("./#/reports/new?method=manual");
  await expect(page.getByTestId("review")).toBeVisible();
  await page.getByTestId("r-date").fill(date);
  for (let i = 0; i < rows.length; i++) {
    if (i > 0) await page.getByTestId("add-row").click();
    const row = page.getByTestId("review-row").nth(i);
    await row.getByTestId("row-name").fill(rows[i].name);
    await row.getByTestId("row-value").fill(rows[i].value);
    await row.getByTestId("row-unit").fill(rows[i].unit);
    if (rows[i].low !== undefined) await row.getByTestId("row-low").fill(rows[i].low!);
    if (rows[i].high !== undefined) await row.getByTestId("row-high").fill(rows[i].high!);
  }
  await page.getByTestId("save-report").click();
  if (opts.expectDuplicate) return;
  await expect(page.getByTestId("report-detail")).toBeVisible();
}

export async function noHorizontalScroll(page: Page) {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw, "page should not scroll sideways").toBeLessThanOrEqual(cw + 1);
}

/** Chooses a language from the profile menu (the header shows only the profile icon). */
export async function pickLang(page: Page, lang: string) {
  const menu = page.getByTestId("account-menu");
  if (!(await menu.isVisible())) await page.getByTestId("profile-icon").click();
  await menu.getByTestId(`lang-${lang}`).click();
  await expect(menu).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("lang", lang === "en" ? "en-IN" : lang);
}

/** Opens Notifications from the profile menu. */
export async function openNotifications(page: Page) {
  await page.getByTestId("profile-icon").click();
  await page.getByTestId("account-menu").getByTestId("menu-notifications").click();
  await expect(page.getByTestId("notifications-page")).toBeVisible();
}

/**
 * v1.1.1: emergency numbers appear only for a country the person confirmed. Picks it the way a person
 * does, on the Ask page (stored on this device only), then returns to where the test was.
 */
export async function confirmCountry(page: Page, code: string) {
  await page.goto("./#/ask");
  // the picker shows either the suggestion (time zone / browser language) or the list; wait for it first
  await expect(page.getByTestId("country-picker")).toBeVisible();
  if (await page.getByTestId("country-choose").isVisible()) await page.getByTestId("country-choose").click();
  await page.getByTestId("country-select").selectOption(code);
  await expect(page.getByTestId("country-select")).toHaveValue(code);
}
