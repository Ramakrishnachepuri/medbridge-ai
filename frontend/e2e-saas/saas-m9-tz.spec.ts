// M9-TZ: the demo environment end to end on FIXED clocks (page.clock; the demo database follows the
// page's clock) and fixed browser zones (timezoneId). Runs in the "tz" (desktop Chromium) and "tz-mobile"
// (Pixel 7) projects only. The boundaries: the 16:30-17:00 UTC window that broke CI run 49589711882,
// India's midnight, a patient in the USA looking at an India clinic (also across both US clock changes),
// and India clinic staff working from a browser in the USA. Every expected day and time comes from the
// seed's own formula (e2e-saas/clock.ts, src/saas/shell/zone.ts), never from "now + an offset".
import { expect, type Page, test } from "@playwright/test";
import { CLINIC_TZ, dayIn, seedVisitStart } from "../src/saas/shell/zone";
import { pinClock, seededVisitDay } from "./clock";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });
const Z = (s: string) => Date.parse(s);

async function openWs(page: Page, ws: "admin" | "patient" | "doctor", persona?: string, who?: RegExp) {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(who ?? new RegExp(persona, "i"), { timeout: 45_000 });
  }
}

async function frontDesk(page: Page) {
  await openWs(page, "admin", "frontdesk", /Front desk/);
  await expect(page.getByTestId("adm-queue")).toBeVisible({ timeout: 45_000 });
}

// M10 Phase 2b (d-home): the doctor's number tile draws the number above its words ("6 Visits today");
// before it the words came first. The count is the tile's one number, wherever it sits.
async function kpiToday(page: Page): Promise<string> {
  const t = (await page.getByTestId("kpi-today").innerText()).trim().split(/\s+/);
  const n = t.filter((x) => /^\d+$/.test(x));
  return n.length === 1 ? n[0] : `not one number: ${t.join(" ")}`;
}

test.describe("clinic in India, browser in India", () => {
  test.use({ timezoneId: "Asia/Kolkata" });

  test("16:45 UTC (22:15 in India, the CI window): today is still 15 Dec, the seeded visit is at midnight on 16 Dec", async ({ page }) => {
    const at = await pinClock(page, Z("2026-12-15T16:45:00Z"));
    expect(new Date(seedVisitStart(at)).toISOString()).toBe("2026-12-15T18:30:00.000Z");
    expect(seededVisitDay(at)).toBe("2026-12-16");
    expect(dayIn(at + 2 * 3600_000, CLINIC_TZ)).toBe(seededVisitDay(at)); // a spec's "now + 2 h" now agrees too
    await frontDesk(page);
    await expect(page.getByTestId("queue-day")).toHaveValue("2026-12-15");
    await expect(page.getByTestId("adm-queue")).toContainText("Day (India time)");
    await expect(page.getByTestId("queue-empty")).toBeVisible();
    await page.getByTestId("queue-day").fill(seededVisitDay(at));
    const row = page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("12:00 am");
  });

  test("India's midnight: at 23:55 the visit (01:00) is tomorrow's; at 00:01 it is today's, for the front desk and the doctor", async ({ browser }) => {
    for (const [at, today, count] of [
      ["2026-12-15T18:25:00Z", "2026-12-15", "0"],
      ["2026-12-15T18:31:00Z", "2026-12-16", "1"],
    ] as const) {
      const ctx = await browser.newContext({ timezoneId: "Asia/Kolkata", baseURL: DEMO });
      const page = await ctx.newPage();
      const seed = await pinClock(page, Z(at));
      expect(seededVisitDay(seed) === today).toBe(count === "1");
      await frontDesk(page);
      await expect(page.getByTestId("queue-day")).toHaveValue(today);
      await expect(page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" })).toHaveCount(Number(count));
      await page.getByTestId("demo-ws-doctor").click();
      await expect(page.getByTestId("ws-doctor")).toBeVisible({ timeout: 45_000 });
      await expect(page.getByTestId("kpi-today")).toBeVisible({ timeout: 45_000 });
      await expect.poll(() => kpiToday(page)).toBe(count);
      await ctx.close();
    }
  });
});

test.describe("patient in the USA, clinic in India", () => {
  test.use({ timezoneId: "America/Chicago" });

  test("Next visit in India time first, then the patient's own time; the greeting follows the patient's clock", async ({ page }) => {
    await pinClock(page, Z("2026-12-15T16:45:00Z")); // 10:45 in Chicago, 22:15 in India
    await openWs(page, "patient");
    const next = page.getByTestId("pa-next");
    await expect(next).toContainText("Wed 16 Dec, 12:00 am India time");
    await expect(next.getByTestId("pa-local-time")).toContainText("Your time: Tue 15 Dec, 12:30 pm CST");
    await expect(page.getByTestId("page-title")).toContainText("Good morning"); // the clinic's clock says evening
  });
});

test.describe("patient in New York across the US clock changes, clinic in India", () => {
  test.use({ timezoneId: "America/New_York" });

  test("clocks back (1 Nov 2026, during the repeated hour): the visit shows its standard-time hour", async ({ page }) => {
    await pinClock(page, Z("2026-11-01T05:30:00Z")); // 01:30 summer time, the first of the two; 11:00 in India
    await openWs(page, "patient");
    const next = page.getByTestId("pa-next");
    await expect(next).toContainText("Sun 1 Nov, 1:00 pm India time");
    await expect(next.getByTestId("pa-local-time")).toContainText("Your time: Sun 1 Nov, 2:30 am EST");
  });

  test("clocks forward (8 Mar 2026, just before the skipped hour): the visit shows its summer-time hour", async ({ page }) => {
    await pinClock(page, Z("2026-03-08T06:45:00Z")); // 01:45 standard time; 12:15 in India
    await openWs(page, "patient");
    const next = page.getByTestId("pa-next");
    await expect(next).toContainText("Sun 8 Mar, 2:00 pm India time");
    await expect(next.getByTestId("pa-local-time")).toContainText("Your time: Sun 8 Mar, 4:30 am EDT");
  });
});

test.describe("India clinic staff on a browser in the USA", () => {
  test.use({ timezoneId: "America/Chicago" });

  test("the front desk's today and times are India's, whatever the laptop's zone", async ({ page }) => {
    const at = await pinClock(page, Z("2026-12-15T18:31:00Z")); // 12:31 on 15 Dec in Chicago, 00:01 on 16 Dec in India
    await frontDesk(page);
    await expect(page.getByTestId("queue-day")).toHaveValue("2026-12-16");
    await expect(page.getByTestId("adm-queue")).toContainText("Day (India time)");
    expect(seededVisitDay(at)).toBe("2026-12-16");
    await expect(page.getByTestId("queue-row").filter({ hasText: "Dr Farah (synthetic)" })).toContainText("2:00 am");
  });
});
