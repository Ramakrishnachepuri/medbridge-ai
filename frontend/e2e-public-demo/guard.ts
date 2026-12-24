// M14 public demo: what every public demo test watches. Any request that leaves the demo's own origin is
// stopped and recorded (requirement 4: the demo never reaches production or any other host), any same-origin
// request to /api/ is recorded, and every console error and uncaught page error is recorded (requirement 3).
import { expect, type Page } from "@playwright/test";
import { PUBLIC_DEMO_PORT } from "../playwright.public-demo.config";

export const ORIGIN = `http://127.0.0.1:${PUBLIC_DEMO_PORT}`;

export interface Guard {
  errors: string[];
  outside: string[];
  api: string[];
  sameOrigin: string[];
}

export async function guard(page: Page): Promise<Guard> {
  const g: Guard = { errors: [], outside: [], api: [], sameOrigin: [] };
  const local = (u: string) => u === ORIGIN || u.startsWith(`${ORIGIN}/`);
  const note = (u: string) => {
    if (u.startsWith("blob:") || u.startsWith("data:") || u === "about:blank") return;
    if (!local(u)) g.outside.push(u);
    else {
      g.sameOrigin.push(u);
      if (new URL(u).pathname.includes("/api/")) g.api.push(u);
    }
  };
  // stop (never only watch) anything that would leave the origin, for the page and its workers and popups
  await page.context().route(/^(https?|wss?):\/\//, (route) => {
    const u = route.request().url();
    if (local(u)) return route.continue();
    g.outside.push(u);
    return route.abort("blockedbyclient");
  });
  page.context().on("request", (r) => note(r.url()));
  page.context().on("page", (p) => {
    p.on("console", (m) => m.type() === "error" && g.errors.push(`popup: ${m.text()}`));
  });
  page.on("websocket", (w) => g.outside.push(`websocket ${w.url()}`));
  page.on("console", (m) => {
    if (m.type() === "error") g.errors.push(m.text());
  });
  page.on("pageerror", (e) => g.errors.push(`pageerror: ${e.message}`));
  return g;
}

export function expectClean(g: Guard, where: string) {
  expect(g.errors, `console errors (${where})`).toEqual([]);
  expect(g.outside, `requests outside the demo origin (${where})`).toEqual([]);
  expect(g.api, `requests to /api/ (${where})`).toEqual([]);
}

/** The one banner is on screen, the page is not blank and nothing is still loading. */
export async function expectScreen(page: Page, where: string) {
  await expect(page.getByTestId("demo-env-banner"), where).toBeVisible();
  await expect(page.getByTestId("demo-env-banner"), where).toContainText(/Not a healthcare service|ఆరోగ్య సేవ కాదు|स्वास्थ्य सेवा नहीं/);
  await expect(page.locator("main .animate-spin"), `${where}: still loading`).toHaveCount(0, { timeout: 30_000 });
  const text = (await page.getByTestId("public-demo-main").innerText()).trim();
  expect(text.length, `${where}: blank screen`).toBeGreaterThan(40);
  await expect(page.getByText(/could not start|Something went wrong|This page does not exist/i), `${where}: error screen`).toHaveCount(0);
}
