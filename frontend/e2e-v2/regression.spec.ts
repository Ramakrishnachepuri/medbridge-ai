// Regression suite requested for release: family members, switching, per-person isolation on every
// page, deletion cascades, refresh/Back persistence and "Delete all my data". Synthetic people only.
import { expect, test, type Page } from "@playwright/test";
import { manualReport, mockMedicineApis, noHorizontalScroll, selectPerson, startPersonal, watchConsole, dobFor } from "./helpers";

type Person = { name: string; age: string; rel: string; test: string; value: string; unit: string; low: string; high: string; date: string; med: string; question: string };
const PEOPLE: Person[] = [
  { name: "Kamala Devi", age: "64", rel: "mother", test: "TSH", value: "7.1", unit: "mIU/L", low: "0.4", high: "4.0", date: "2026-02-10", med: "Levothyroxine", question: "Kamala thyroid question" },
  { name: "Ramesh Babu", age: "68", rel: "father", test: "LDL cholesterol", value: "190", unit: "mg/dL", low: "0", high: "100", date: "2026-03-15", med: "Atorvastatin", question: "Ramesh cholesterol question" },
  { name: "Divya Sri", age: "31", rel: "self", test: "Vitamin D", value: "12", unit: "ng/mL", low: "30", high: "100", date: "2026-04-20", med: "Cholecalciferol", question: "Divya vitamin question" },
];

/** Every record in the personal database, read straight from IndexedDB. */
async function dump(page: Page): Promise<Record<string, { profileId?: string; id?: string; name?: string }[]>> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("medbridge-personal");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const d = req.result;
          const names = Array.from(d.objectStoreNames);
          const out: Record<string, unknown[]> = {};
          const tx = d.transaction(names, "readonly");
          for (const n of names) {
            const r = tx.objectStore(n).getAll();
            r.onsuccess = () => (out[n] = r.result);
          }
          tx.oncomplete = () => (d.close(), resolve(out as never));
        };
      }),
  );
}

async function addMedicine(page: Page, name: string) {
  await page.goto("./#/medicines");
  await page.getByTestId("med-add").click();
  await page.getByTestId("med-name").fill(name);
  await page.getByTestId("med-save").click();
  await expect(page.getByTestId("med-card").filter({ hasText: name })).toBeVisible();
}

async function askLocal(page: Page, q: string, count: number) {
  await page.goto("./#/ask");
  await page.getByTestId("ask-input").fill(q);
  await page.getByTestId("ask-send").click();
  await expect(page.getByTestId("answer")).toHaveCount(count);
}

async function seedFamily(page: Page) {
  const [first, ...rest] = PEOPLE;
  await startPersonal(page, first.name, first.age, first.rel);
  for (const p of rest) {
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill(p.name);
    await page.getByTestId("f-dob").fill(dobFor(p.age));
    await page.getByTestId("f-relationship").selectOption(p.rel);
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("profile-list")).toBeVisible();
  }
  for (const p of PEOPLE) {
    await selectPerson(page, p.name);
    await manualReport(page, p.date, [{ name: p.test, value: p.value, unit: p.unit, low: p.low, high: p.high }]);
    await addMedicine(page, p.med);
    await askLocal(page, p.question, 1);
  }
}

test.describe("release regression: family, isolation, deletion, persistence", () => {
  test("family members: create, validate, edit, delete", async ({ page }) => {
    const errors = watchConsole(page);
    await page.goto("./");
    await page.getByTestId("start-personal").click();
    // empty and blank names
    await page.getByTestId("f-dob").fill(dobFor("40"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Please type a name.")).toBeVisible();
    await page.getByTestId("f-name").fill("    ");
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Please type a name.")).toBeVisible();
    // the age is read-only and empty until a date of birth is given; wrong dates are refused
    await page.getByTestId("f-name").fill("Anand Rao");
    await page.getByTestId("f-dob").fill("");
    await expect(page.getByTestId("f-age")).toHaveValue("");
    await expect(page.getByTestId("f-age")).not.toBeEditable();
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Please enter the date of birth.")).toBeVisible();
    for (const [bad, msg] of [[dobFor(121), "This date of birth makes the age over 120."], [dobFor(999), "This date of birth makes the age over 120."], [dobFor(-3), "Date of birth cannot be in the future."]]) {
      await page.getByTestId("f-dob").fill(bad);
      await page.getByTestId("save-profile").click();
      await expect(page.getByText(msg)).toBeVisible();
    }
    await expect(page.getByTestId("profile-form")).toBeVisible(); // nothing was saved
    await page.getByTestId("f-dob").fill(dobFor("45"));
    await page.getByTestId("f-relationship").selectOption("self");
    await page.getByTestId("save-profile").click();
    await expect(page.getByTestId("home-greeting")).toHaveText("Hello, Anand");

    // second member
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill("Saroja");
    await page.getByTestId("f-dob").fill(dobFor("70"));
    await page.getByTestId("f-relationship").selectOption("mother");
    await page.getByTestId("save-profile").click();
    const saroja = page.getByTestId("profile-card").filter({ hasText: "Saroja" });
    await expect(saroja).toContainText("Mother");
    await expect(saroja).toContainText("70 years");

    // edit name, age and relationship; the header follows
    await saroja.getByTestId("edit-profile").click();
    await page.getByTestId("f-name").fill("");
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("Please type a name.")).toBeVisible();
    await page.getByTestId("f-name").fill("Saroja Devi");
    await page.getByTestId("f-dob").fill(dobFor("121"));
    await page.getByTestId("save-profile").click();
    await expect(page.getByText("This date of birth makes the age over 120.")).toBeVisible();
    await page.getByTestId("f-dob").fill(dobFor("71"));
    await page.getByTestId("f-relationship").selectOption("grandmother");
    await page.getByTestId("save-profile").click();
    const edited = page.getByTestId("profile-card").filter({ hasText: "Saroja Devi" });
    await expect(edited).toContainText("71 years");
    await expect(edited).toContainText("Grandmother");
    await expect(page.getByTestId("active-person")).toContainText("Saroja Devi");

    // delete (cancel first), the other person becomes active
    await edited.getByTestId("delete-profile").click();
    await page.getByTestId("confirm-cancel").click();
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    await edited.getByTestId("delete-profile").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("profile-card")).toHaveCount(1);
    await expect(page.getByTestId("active-person")).toContainText("Anand Rao");
    await page.reload();
    await expect(page.getByTestId("profile-card")).toHaveCount(1);
    await noHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("three people: Medicines, Lab report, Timeline, Doctor visit and Ask show only the selected person's data", async ({ page }) => {
    test.setTimeout(180_000);
    const errors = watchConsole(page);
    await mockMedicineApis(page);
    await seedFamily(page);
    for (const p of PEOPLE) {
      const others = PEOPLE.filter((o) => o !== p);
      await selectPerson(page, p.name);

      await page.goto("./#/medicines");
      await expect(page.getByTestId("medicines-page")).toContainText(`Medicines for ${p.name}`);
      await expect(page.getByTestId("med-card")).toHaveCount(1);
      await expect(page.getByTestId("med-card")).toContainText(p.med);

      await page.goto("./#/reports");
      await expect(page.getByTestId("report-item")).toHaveCount(1);
      await page.getByTestId("report-item").first().click();
      const detail = page.getByTestId("report-detail");
      await expect(detail).toContainText(p.test);
      for (const o of others) await expect(detail).not.toContainText(o.test);

      await page.goto("./#/timeline");
      await expect(page.getByTestId("trend")).toHaveCount(1);
      await expect(page.getByTestId("trend")).toContainText(p.test);
      for (const o of others) await expect(page.getByTestId("trends")).not.toContainText(o.test);

      await page.goto("./#/doctor");
      const doc = page.getByTestId("doctor-page");
      await expect(page.getByTestId("doc-outside")).toContainText(p.test);
      await expect(doc).toContainText(p.med);
      for (const o of others) {
        await expect(doc).not.toContainText(o.test);
        await expect(doc).not.toContainText(o.med);
      }

      await page.goto("./#/ask");
      await expect(page.getByTestId("thread-for")).toContainText(p.name);
      await expect(page.getByTestId("conversation")).toContainText(p.question);
      for (const o of others) await expect(page.getByTestId("conversation")).not.toContainText(o.question);
      await noHorizontalScroll(page);
    }
    // the database itself: every record points at an existing person
    const db = await dump(page);
    const ids = new Set(db.profiles.map((p) => p.id));
    expect(ids.size).toBe(3);
    for (const store of ["reports", "medicines", "threads"]) {
      expect(db[store].length, store).toBe(3);
      for (const r of db[store]) expect(ids.has(r.profileId!), store).toBe(true);
    }
    expect(errors).toEqual([]);
  });

  test("deleting a person removes their reports, medicines and conversation, and nobody else's", async ({ page }) => {
    test.setTimeout(180_000);
    await mockMedicineApis(page);
    await seedFamily(page);
    const before = await dump(page);
    const ramesh = before.profiles.find((p) => p.name === "Ramesh Babu")!;
    await page.goto("./#/family");
    await page.getByTestId("profile-card").filter({ hasText: "Ramesh Babu" }).getByTestId("delete-profile").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByText("Ramesh Babu was deleted.")).toBeVisible();
    await expect(page.getByTestId("profile-card")).toHaveCount(2);
    const after = await dump(page);
    expect(after.profiles.map((p) => p.name).sort()).toEqual(["Divya Sri", "Kamala Devi"]);
    for (const store of ["reports", "medicines", "threads"]) {
      expect(after[store].length, store).toBe(2);
      expect(after[store].some((r) => r.profileId === ramesh.id), store).toBe(false);
    }
    await page.goto("./#/data");
    await expect(page.getByTestId("data-summary")).toContainText("people 2, reports 2, medicines 2");
    // nothing of Ramesh shows anywhere for the others
    for (const p of ["Kamala Devi", "Divya Sri"]) {
      await selectPerson(page, p);
      for (const r of ["medicines", "timeline", "doctor", "ask"]) {
        await page.goto(`./#/${r}`);
        await expect(page.locator("main")).not.toContainText("Atorvastatin");
        await expect(page.locator("main")).not.toContainText("LDL cholesterol");
        await expect(page.locator("main")).not.toContainText("Ramesh");
      }
    }
  });

  test("refresh and Back keep the selected person, the page and their data", async ({ page }) => {
    test.setTimeout(180_000);
    await mockMedicineApis(page);
    await seedFamily(page);
    await selectPerson(page, "Ramesh Babu");
    await page.goto("./#/medicines");
    await page.reload();
    await expect(page.getByTestId("active-person")).toContainText("Ramesh Babu");
    await expect(page.getByTestId("med-card")).toContainText("Atorvastatin");
    await page.goto("./#/timeline");
    await page.reload();
    await expect(page.getByTestId("trend")).toContainText("LDL cholesterol");
    await page.goBack();
    await expect(page).toHaveURL(/#\/medicines$/);
    await expect(page.getByTestId("med-card")).toContainText("Atorvastatin");
    await page.goForward();
    await expect(page).toHaveURL(/#\/timeline$/);
    // a new tab of the same site sees the same person and data
    const tab = await page.context().newPage();
    await tab.goto("./#/ask");
    await expect(tab.getByTestId("active-person")).toContainText("Ramesh Babu");
    await expect(tab.getByTestId("conversation")).toContainText("Ramesh cholesterol question");
    await tab.close();
  });

  test("Delete all my data removes every person, report, medicine and conversation; demo stays separate", async ({ page }) => {
    test.setTimeout(180_000);
    await mockMedicineApis(page);
    await seedFamily(page);
    await page.goto("./#/data");
    await expect(page.getByTestId("data-summary")).toContainText("people 3, reports 3, medicines 3");
    await page.getByTestId("clear-all").click();
    await page.getByTestId("confirm-cancel").click();
    expect((await dump(page)).profiles.length).toBe(3);
    await page.getByTestId("clear-all").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("profile-form")).toBeVisible();
    const after = await dump(page);
    for (const store of ["profiles", "reports", "medicines", "threads"]) expect(after[store].length, store).toBe(0);
    await page.reload();
    await expect(page.getByTestId("profile-form")).toBeVisible();
    // the demo family is untouched and still separate
    await page.goto("./#/welcome");
    await page.getByTestId("start-demo").click();
    await page.goto("./#/family");
    await expect(page.getByTestId("profile-card")).toHaveCount(3);
    for (const p of PEOPLE) await expect(page.getByTestId("profile-list")).not.toContainText(p.name);
  });

  test("a quick tap on another page while saving a new person still lands on the right person", async ({ page }) => {
    await startPersonal(page, "Padma", "58", "mother");
    await page.goto("./#/family/new");
    await page.getByTestId("f-name").fill("Gopal");
    await page.getByTestId("f-dob").fill(dobFor("61"));
    await page.getByTestId("f-relationship").selectOption("father");
    // press Save and immediately try to open Medicines from the address bar, as an impatient user might
    await page.getByTestId("save-profile").click();
    await page.evaluate(() => (location.hash = "#/medicines"));
    await expect(page.getByTestId("medicines-page")).toContainText(/Medicines for (Gopal|Padma)/);
    await expect(page.getByTestId("active-person")).toContainText("Gopal");
    await expect(page.getByTestId("medicines-page")).toContainText("Medicines for Gopal");
    // and the user is not pulled back to the family page afterwards
    await expect(page).toHaveURL(/#\/medicines$/);
    expect((await dump(page)).profiles.map((p) => p.name).sort()).toEqual(["Gopal", "Padma"]);
  });
});
