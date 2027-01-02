// M9 integration (saas-m9-int): the features built on separate M9 branches, used together on one build of
// the demo environment (PGlite with the real migrations 0001-0021, seed and row security). Each branch has
// its own spec; this one covers the combinations no single branch could: the new patient Home (saas-m9-ui)
// opening the restored Records parts (saas-m9-restore: medicines, visit preparation, person switcher) and
// the report upload with on-device reading (saas-m9-reports), with the v1.1.1 emergency rule (saas-m9-v111:
// the confirmed country's numbers only) on both the report safety lines and Ask. Synthetic data only.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";
import { openRecords, openPrivacy } from "./patient";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const SAMPLES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../data/samples/reports",
);

async function patientHome(page: Page, errors: string[], requests: string[]) {
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => {
    if (r.method() !== "GET")
      requests.push(
        `${r.method()} ${r.url()} ${r.postData()?.slice(0, 200) ?? ""}`,
      );
  });
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("pa-home")).toBeVisible();
}

// M10 O1: Home no longer shows counts; the reports are counted on Records > Reports, and Home's
// Recent reports row names the newest one
const countReports = async (page: Page) => {
  await openRecords(page, "reports");
  await expect(page.getByTestId("pa-report").first()).toBeVisible();
  const n = await page.getByTestId("pa-report").count();
  await openTab(page, "home");
  await expect(page.getByTestId("pa-home")).toBeVisible();
  return n;
};

test.describe("M9 integration: new Home, restored Records, report upload and the v1.1.1 emergency rule together", () => {
  test("Add a report from the new Home: the PDF is read on the device, saved, and counted on Home; safety line names India's numbers", async ({
    page,
  }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    await patientHome(page, errors, requests);
    const before = await countReports(page);
    expect(Number.isFinite(before)).toBe(true);

    // the Home tile opens Records on its Upload screen (M10 O1, O5)
    await page.getByTestId("pa-quick-report").click();
    await expect(page.getByTestId("ws-nav-records")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("rep-upload")).toBeVisible();

    await page
      .getByTestId("rep-file-pdf")
      .setInputFiles(path.join(SAMPLES, "sita-2025-12-12.pdf"));
    await expect(page.getByTestId("rep-review")).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("rv-row")).toHaveCount(8);
    await page.getByTestId("rv-save").click();
    await expect(page.getByTestId("pa-reports-ok")).toHaveText(
      "Report saved. Every value is as you confirmed it.",
    );
    const saved = page.locator(
      '[data-testid=pa-report][data-date="2025-12-12"]',
    );
    await expect(saved).toBeVisible();

    // results safety notice: the confirmed country's numbers (India), never a hard-coded list. WS2 (owner UAT
    // 2026-12-31, N1.4): exactly one notice on the results screen, at its foot, not one per explanation
    const hb = saved.getByTestId("pa-value").filter({ hasText: "HbA1c" });
    await expect(hb.getByTestId("pa-explain")).toBeVisible(); // WS3 N8.1: shown without a click
    await expect(hb.getByTestId("pa-report-safety")).toHaveCount(0);
    await expect(page.getByTestId("pa-report-safety")).toHaveCount(1);
    // rc2 (owner UAT 2027-01-02): the footer draws no second safety line on this screen, so the emergency numbers show once
    await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0);
    await expect(page.getByTestId("pa-emergency-line")).toHaveCount(1);
    const safe = page.getByTestId("pa-reports-panel").getByTestId("pa-report-safety");
    await expect(safe.getByTestId("pa-disclaimer")).toContainText("does not diagnose");
    const line = safe.getByTestId("pa-emergency-line");
    await expect(line).toHaveAttribute("data-country", "IN");
    await expect(line).toContainText("108");
    await expect(line).not.toContainText("911");

    // the saved report is counted (and the medicines block is its own Records screen, saas-m9-restore WP-M)
    expect(await countReports(page)).toBe(before + 1);
    await openRecords(page, "medicines");
    await expect(page.getByTestId("pa-medicines")).toBeVisible();

    // the file itself never left the device (same check as saas-m9-reports.spec.ts)
    expect(requests.join("\n")).not.toMatch(
      /%PDF|sita-2025|Sita Rao|DEMO-SITA/,
    );
    expect(errors).toEqual([]);
  });

  test("the new Home's Medicines and Ask actions land on the restored medicines block and Ask with the country's numbers", async ({
    page,
  }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    await patientHome(page, errors, requests);
    await page.getByTestId("pa-quick-medicines").click();
    await expect(page.getByTestId("ws-nav-records")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("pa-medicines")).toBeVisible();
    await expect(page.getByTestId("med-add")).toBeVisible();

    const home = page.getByTestId("ws-nav-home");
    if (!(await home.isVisible()))
      await page.getByTestId("ws-nav-more").click();
    await home.click();
    await expect(page.getByTestId("pa-home")).toBeVisible();
    await expect(page.getByTestId("pa-tile-ask")).toHaveCount(0); // P5.3: Ask opens from the menu, not a Home tile
    const ask = page.getByTestId("ws-nav-ask");
    if (!(await ask.isVisible()))
      await page.getByTestId("ws-nav-more").click();
    await ask.click();
    await expect(page.getByTestId("ws-nav-ask")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("pa-ask-emergency-line")).toHaveAttribute(
      "data-country",
      "IN",
    );
    await expect(page.getByTestId("pa-ask-emergency-line")).toContainText(
      "112",
    );
    expect(errors).toEqual([]);
  });
  test("a report read on the device (saas-m9-reports) is deleted with Your data's per-item delete (saas-m9-restore WP-D): identity check, typed word, gone from Records and Home, medicines kept", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const requests: string[] = [];
    await patientHome(page, errors, requests);
    const before = await countReports(page);
    await page.getByTestId("pa-quick-report").click();
    await page
      .getByTestId("rep-file-pdf")
      .setInputFiles(path.join(SAMPLES, "sita-2025-12-12.pdf"));
    await expect(page.getByTestId("rep-review")).toBeVisible({
      timeout: 30_000,
    });
    await page.getByTestId("rv-save").click();
    const saved = page.locator(
      '[data-testid=pa-report][data-date="2025-12-12"]',
    );
    await expect(saved).toBeVisible();
    await openRecords(page, "medicines");
    await expect(page.getByTestId("pa-medicines")).toBeVisible();
    const meds = await page.getByTestId("med-card").count();

    // Privacy > Delete my data > reports or medicines: tick Reports only; the confirm step says what goes, then the two checks
    await openPrivacy(page, "delete");
    await page.getByTestId("dr-open-items").click();
    await page.getByTestId("dr-kind-reports").check();
    await page.getByTestId("dr-items-delete").click();
    await expect(page.getByTestId("dr-c-deleted")).toContainText(
      "Reports you added",
    );
    await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled();
    await page.getByTestId("dr-reauth-send").click();
    const code = ((
      await page.getByTestId("dr-reauth-demo-code").innerText()
    ).match(/\d{6}/) ?? [""])[0];
    await page.getByTestId("dr-reauth-code").fill(code);
    await page.getByTestId("dr-reauth-check").click();
    await expect(page.getByTestId("dr-reauth-ok")).toBeVisible();
    await expect(page.getByTestId("dr-confirm-yes")).toBeDisabled(); // the typed word is still missing
    await page.getByTestId("dr-word").fill("DELETE");
    await page.getByTestId("dr-confirm-yes").click();
    await expect(page.getByTestId("dr-confirm")).toHaveCount(0);
    await expect(
      page
        .getByTestId("dr-items")
        .getByTestId("rs-ok")
        .filter({ hasText: "Deleted for" }),
    ).toBeVisible();

    // Records: the uploaded report is gone, the medicines (not ticked) stay
    await openRecords(page, "medicines");
    await expect(page.getByTestId("med-card")).toHaveCount(meds);
    await openRecords(page, "reports");
    await expect(saved).toHaveCount(0);
    // no more reports than before the upload (a report a doctor added to a visit is kept)
    expect(await page.getByTestId("pa-report").count()).toBeLessThanOrEqual(before);
    expect(requests.join("\n")).not.toMatch(
      /%PDF|sita-2025|Sita Rao|DEMO-SITA/,
    );
    expect(errors).toEqual([]);
  });
});
