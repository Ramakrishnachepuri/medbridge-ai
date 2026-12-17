// SaaS M9 restore of the v1.1.1 patient features on the demo environment (PGlite with the real
// migrations, seed and row security), signed in as the synthetic patient Asha: medicines (add, edit,
// delete, the in-app reminder notice, the calendar file), a prescription photo read on this phone with
// the lines checked before they are added, voice buttons hidden where the browser has no speech, visit
// questions printed and copied, profiles with the date of birth rules, a family profile and the person
// switcher, download my records, a backup file loaded with a confirm step, and deleting one person.
// Synthetic data only; nothing is sent off this site.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";
import { openPrivacy, openRecords } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
test.describe.configure({ timeout: 180_000 });
const RX = path.join(path.dirname(fileURLToPath(import.meta.url)), "../e2e-v2/fixtures/rx");

async function start(page: Page) {
  const errors: string[] = [];
  const offsite: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    if (!r.url().startsWith(DEMO.slice(0, -1)) && !/^(data|blob):/.test(r.url())) offsite.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  return { errors, offsite };
}

async function plainCopy(page: Page, testId: string) {
  const text = await page.getByTestId(testId).innerText();
  expect(text).not.toContain("\u2014");
  expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  expect(text).not.toMatch(/tenant|\bRLS\b|\bJSON\b|\bFHIR\b|database|HIPAA|DPDP compliant|clinically validated/i);
}

/** The delete confirm step: plain words, confirm it is you (the practice site shows the code), type the word. */
async function confirmDelete(page: Page) {
  const dlg = page.getByTestId("dr-confirm");
  await expect(dlg).toBeVisible();
  await plainCopy(page, "dr-confirm");
  await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled();
  await page.getByTestId("dr-reauth-send").click();
  const code = ((await page.getByTestId("dr-reauth-demo-code").innerText()).match(/\d{6}/) ?? [""])[0];
  expect(code).toMatch(/^\d{6}$/);
  await page.getByTestId("dr-reauth-code").fill(code);
  await page.getByTestId("dr-reauth-check").click();
  await expect(page.getByTestId("dr-reauth-ok")).toBeVisible();
  await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled();
  await page.getByTestId("dr-word").fill("DELETE");
  await page.getByTestId("dr-confirm-yes").click();
  await expect(dlg).toHaveCount(0);
}

const exact = (t: string) => new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
/** One medicine card by its exact name (Asha's seed already has "Metformin 500 mg (synthetic)"). */
const card = (page: Page, name: string) => page.getByTestId("med-card").filter({ has: page.getByTestId("med-card-name").filter({ hasText: exact(name) }) });

test.describe("M9 restore (demo env)", () => {
  test("medicines: add, edit, reminder notice, calendar file, delete", async ({ page }) => {
    const w = await start(page);
    await openRecords(page, "medicines"); // M10 O5: Records > My medicines
    await expect(page.getByTestId("pa-medicines")).toBeVisible();
    await page.getByTestId("med-add").click();
    await page.getByTestId("med-name").fill("Amlodipine (synthetic)");
    await page.getByTestId("med-strength").fill("5 mg");
    await page.getByTestId("med-instructions").fill("after breakfast");
    await page.getByTestId("med-add-time").click();
    await expect(page.getByTestId("med-time")).toHaveValue("08:00");
    await page.getByTestId("med-save").click();
    await expect(card(page, "Amlodipine (synthetic)")).toBeVisible();
    await expect(card(page, "Amlodipine (synthetic)").getByTestId("med-card-schedule")).toContainText("08:00");
    // edit
    await card(page, "Amlodipine (synthetic)").getByTestId("med-edit").click();
    await page.getByTestId("med-strength").fill("10 mg");
    await page.getByTestId("med-save").click();
    await expect(card(page, "Amlodipine (synthetic)").getByTestId("med-card-strength")).toHaveText("10 mg");
    // reminder in MedBridge: the notice says reminders never name the medicine
    await card(page, "Amlodipine (synthetic)").getByTestId("med-remind").click();
    await expect(card(page, "Amlodipine (synthetic)").getByTestId("med-remind-on")).toBeVisible();
    await expect(page.getByTestId("pa-medicines")).toContainText("never its name");
    // calendar file
    const [dl] = await Promise.all([page.waitForEvent("download"), card(page, "Amlodipine (synthetic)").getByTestId("med-ics").click()]);
    const ics = readFileSync((await dl.path())!, "utf8");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("RRULE:FREQ=DAILY");
    await plainCopy(page, "pa-medicines");
    // delete
    await card(page, "Amlodipine (synthetic)").getByTestId("med-delete").click();
    await page.getByTestId("med-delete-confirm-yes").click();
    await expect(card(page, "Amlodipine (synthetic)")).toHaveCount(0);
    expect(w.errors).toEqual([]);
    expect(w.offsite).toEqual([]);
  });

  test("prescription photo: read on this phone, every line checked, then added", async ({ page }) => {
    const w = await start(page);
    await openRecords(page, "medicines");
    await expect(page.getByTestId("rx-box")).toBeVisible();
    await page.getByTestId("rx-file").setInputFiles(path.join(RX, "clear.png"));
    await expect(page.getByTestId("rx-review")).toBeVisible({ timeout: 150_000 });
    const names = await page.getByTestId("rx-name").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    expect(names).toEqual(["Metformin", "Atorvastatin", "Pantoprazole"]);
    await expect(page.getByTestId("rx-on-device")).toBeVisible();
    // the person unticks one line and corrects another before adding
    await page.getByTestId("rx-on").nth(2).uncheck();
    await page.getByTestId("rx-instructions").nth(0).fill("after food (synthetic)");
    await page.getByTestId("rx-add").click();
    const ask = page.getByTestId("rx-confirm");
    if (await ask.isVisible().catch(() => false)) await page.getByTestId("rx-confirm-yes").click();
    await expect(page.getByTestId("rx-review")).toHaveCount(0);
    await expect(card(page, "Metformin")).toBeVisible();
    await expect(card(page, "Metformin").getByTestId("med-card-schedule")).toContainText("after food (synthetic)");
    await expect(card(page, "Atorvastatin")).toBeVisible();
    await expect(card(page, "Pantoprazole")).toHaveCount(0);
    expect(w.errors).toEqual([]);
    expect(w.offsite).toEqual([]);
  });

  test("no voice buttons where the browser has no speech; visit questions print and copy", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      for (const k of ["SpeechRecognition", "webkitSpeechRecognition", "speechSynthesis", "SpeechSynthesisUtterance"]) {
        try {
          delete (Window.prototype as unknown as Record<string, unknown>)[k];
        } catch {
          /* not configurable */
        }
        try {
          delete w[k];
        } catch {
          /* not configurable */
        }
      }
      w.__printed = 0;
      w.__copied = "";
      window.print = () => {
        w.__printed = (w.__printed as number) + 1;
      };
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void (w.__copied = t) } });
    });
    const w = await start(page);
    const gone = await page.evaluate(() => !("speechSynthesis" in window) && !("webkitSpeechRecognition" in window) && !("SpeechRecognition" in window));
    expect(gone).toBe(true);
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask")).toBeVisible();
    await expect(page.getByTestId("voice-input")).toHaveCount(0);
    await page.getByTestId("pa-ask-input").fill("What is anemia?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("speak")).toHaveCount(0);
    // prepare for a doctor visit
    await openTab(page, "records");
    await page.getByTestId("rec-tab-visit").click();
    await expect(page.getByTestId("visit-prep")).toBeVisible();
    await page.getByTestId("doc-report").first().check();
    await page.getByTestId("doc-symptoms").fill("Tired in the evenings (synthetic)");
    await expect(page.getByTestId("doc-questions").locator("li").first()).toBeVisible();
    await expect(page.getByTestId("doc-speak")).toHaveCount(0);
    const first = await page.getByTestId("doc-questions").locator("li").first().innerText();
    await page.getByTestId("doc-print").click();
    expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBeGreaterThan(0);
    await page.getByTestId("doc-copy").click();
    await expect(page.getByTestId("visit-prep").getByTestId("rs-ok")).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { __copied: string }).__copied);
    expect(copied).toContain(first);
    expect(copied).toContain("Tired in the evenings (synthetic)");
    expect(w.errors).toEqual([]);
    expect(w.offsite).toEqual([]);
  });

  test("visit preparation: the newest report is ticked from the first frame it is drawn, and the person's ticks are never undone by the page", async ({ page }) => {
    // CI #167 iPad: the list was first drawn with nothing ticked and the default tick (the newest report)
    // came a moment later, so a tap in between was reversed. Record the newest report's tick on every DOM
    // change and every frame from the moment it exists.
    await page.addInitScript(() => {
      const w = window as unknown as { __ticks: boolean[] };
      w.__ticks = [];
      const look = () => {
        const box = document.querySelector<HTMLInputElement>('[data-testid="doc-report"]');
        if (box && w.__ticks[w.__ticks.length - 1] !== box.checked) w.__ticks.push(box.checked);
      };
      new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true });
      const frame = () => {
        look();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const w = await start(page);
    await openTab(page, "records");
    await page.getByTestId("rec-tab-visit").click();
    await expect(page.getByTestId("visit-prep")).toBeVisible();
    const newest = page.getByTestId("doc-report").first();
    await expect(newest).toBeChecked();
    await expect(page.getByTestId("doc-outside").or(page.getByTestId("doc-none-outside"))).toBeVisible();
    await newest.uncheck();
    await expect(newest).not.toBeChecked();
    await expect(page.getByTestId("doc-outside").or(page.getByTestId("doc-none-outside"))).toHaveCount(0);
    await newest.check();
    await expect(newest).toBeChecked();
    // ticked when first drawn, then exactly the two taps, nothing else
    expect(await page.evaluate(() => (window as unknown as { __ticks: boolean[] }).__ticks)).toEqual([true, false, true]);
    expect(w.errors).toEqual([]);
    expect(w.offsite).toEqual([]);
  });

  test("profiles, family profile and switcher, download, load a backup with a confirm step, delete one person", async ({ page }) => {
    const w = await start(page);
    // a family profile with the v1.1.1 date of birth rules (M10 p-profile: People I manage > Add a person)
    await openTab(page, "account");
    await expect(page.getByTestId("pa-people")).toBeVisible();
    await page.getByTestId("prof-add").click();
    await page.getByTestId("prof-kind-dependent").check();
    await page.getByTestId("prof-name").fill("Nani (synthetic)");
    await page.getByTestId("prof-dob").fill("2999-01-01");
    await page.getByTestId("prof-save").click();
    await expect(page.getByTestId("prof-err-dob")).toBeVisible();
    await page.getByTestId("prof-dob").fill("1890-01-01");
    await page.getByTestId("prof-save").click();
    await expect(page.getByTestId("prof-err-dob")).toBeVisible();
    await page.getByTestId("prof-dob").fill("1948-03-01");
    await expect(page.getByTestId("prof-age-from-dob")).toBeVisible();
    await page.getByTestId("prof-relationship").selectOption("grandmother");
    await page.getByTestId("prof-save").click();
    await expect(page.getByTestId("prof-row-name").filter({ hasText: "Nani (synthetic)" })).toBeVisible();
    const row = (name: string) => page.getByTestId("prof-row").filter({ has: page.getByTestId("prof-row-name").filter({ hasText: name }) });
    const asha = (await row("Asha").getAttribute("data-person-id"))!;
    const nani = (await row("Nani (synthetic)").getAttribute("data-person-id"))!;
    const values = [[asha, "Asha"], [nani, "Nani (synthetic)"]];
    // saving a new profile makes it the active person (v1.1.1); switch back to download Asha's records
    await expect(row("Nani (synthetic)").getByTestId("prof-current")).toBeVisible();
    await row("Asha").getByTestId("prof-select").click();
    await expect(row("Asha").getByTestId("prof-current")).toBeVisible();
    await openTab(page, "home");
    await expect(page.getByTestId("pa-person")).toHaveValue(asha); // the switcher on the record pages
    await openPrivacy(page, "safe");
    await expect(page.getByTestId("pv-explainer")).toBeVisible();
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-privacy-row-delete").click();
    for (const id of ["dr-open-items", "dr-delete-person", "dr-delete-all", "dr-close-account", "dr-exceptions"]) await expect(page.getByTestId(id)).toBeVisible();
    await plainCopy(page, "dr-section");
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-privacy-row-export").click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("pa-download-button").click()]);
    const file = (await dl.path())!;
    const bundle = JSON.parse(readFileSync(file, "utf8"));
    expect(bundle.resourceType).toBe("Bundle");
    const reports = bundle.entry.filter((e: { resource: { resourceType: string } }) => e.resource.resourceType === "DiagnosticReport").length;
    expect(reports).toBeGreaterThan(0);
    // switch to Nani: her records start empty; load Asha's file into hers after the confirm step
    await openTab(page, "account");
    await row("Nani (synthetic)").getByTestId("prof-select").click();
    await openPrivacy(page, "import");
    await page.getByTestId("dr-import-file").setInputFiles(file);
    await expect(page.getByTestId("dr-import-confirm")).toBeVisible();
    await expect(page.getByTestId("dr-import-report")).toHaveCount(reports);
    await plainCopy(page, "dr-import-confirm");
    await page.getByTestId("dr-import-report").first().uncheck();
    await page.getByTestId("dr-import-add").click();
    await expect(page.getByTestId("dr-import").getByTestId("rs-ok")).toContainText(`Added ${reports - 1} reports`);
    // the same file again adds nothing twice
    await page.getByTestId("dr-import-file").setInputFiles(file);
    await page.getByTestId("dr-import-add").click();
    await expect(page.getByTestId("dr-import").getByTestId("rs-ok")).toContainText(`Added 1 reports`);
    // delete only her reports first: what goes and what stays is shown, then the two checks
    await page.getByTestId("pa-back").click();
    await page.getByTestId("pa-privacy-row-delete").click();
    await expect(page.getByTestId("dr-delete-person")).toContainText("Nani (synthetic)");
    await page.getByTestId("dr-open-items").click();
    await page.getByTestId("dr-kind-reports").check();
    await page.getByTestId("dr-items-delete").click();
    await expect(page.getByTestId("dr-c-deleted")).toContainText("Reports you added");
    await confirmDelete(page);
    await expect(page.getByTestId("dr-items").getByTestId("rs-ok").filter({ hasText: "Deleted for Nani (synthetic)" })).toBeVisible();
    // delete Nani; Asha stays, and the switcher goes with only one person left
    await page.getByTestId("pa-back").click();
    await page.getByTestId("dr-delete-person").click();
    await expect(page.getByTestId("dr-confirm")).toContainText("Nani (synthetic)");
    await expect(page.getByTestId("dr-c-kept")).toContainText("No clinic has marked");
    await confirmDelete(page);
    await expect(page.getByTestId("dr-notice")).toContainText("Nani (synthetic) was deleted.");
    await openTab(page, "home");
    await expect(page.getByTestId("pa-person-switch")).toHaveCount(0);
    await openTab(page, "account");
    await expect(page.getByTestId("prof-row-name")).toHaveCount(1);
    expect(values.map(([v]) => v)).toContain(asha);
    expect(w.errors).toEqual([]);
    expect(w.offsite).toEqual([]);
  });
});
