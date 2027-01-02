// WS4 prodcfg helpers: sign in through the real review sign-in form, a fresh authenticator code when the server asks
// for one, screenshots per requirement (desktop and phone, English) and the axe WCAG A/AA check.
import { mkdirSync } from "node:fs";
import { type Locator, type Page, type TestInfo, expect } from "@playwright/test";
import { accounts, claimCode } from "../../e2e-review/creds";
import { axeViolations } from "../../e2e-saas/axe";

export const ASHA = "asha.patient@example.test";
export const MEENA = "meena.family@example.test";
export const ADMIN = "platform.admin1@example.test";
export const SHOTS = process.env.PRODCFG_SHOTS ?? "/workspace/work/mbsaas/uat-prod/ws4/shots";

export async function signIn(page: Page, email: string, path: string, ready: string) {
  const a = accounts()[email];
  await page.goto(path);
  await expect(page.getByTestId("review-signin")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("review-email").fill(a.email);
  await page.getByTestId("review-password").fill(a.password);
  await page.getByTestId("review-code").fill(await claimCode(a));
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId(ready)).toBeVisible({ timeout: 60_000 });
}

/** Press a change; when the server asks for a fresh authenticator code, enter one and wait for the result. */
export async function withStepUp(page: Page, email: string, press: () => Promise<void>, done: Locator) {
  await press();
  const dlg = page.getByTestId("stepup-dialog");
  await expect(done.or(dlg).first()).toBeVisible({ timeout: 30_000 });
  if (await dlg.isVisible()) {
    await dlg.getByTestId("stepup-code").fill(await claimCode(accounts()[email]));
    await dlg.getByTestId("stepup-submit").click();
  }
  await expect(done).toBeVisible({ timeout: 30_000 });
}

/** <req>-<name>-<desktop|mobile>.png in the shots folder, the whole page. */
export async function shot(page: Page, info: TestInfo, req: string, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const kind = info.project.name === "mobile" ? "mobile" : "desktop";
  await page.screenshot({ path: `${SHOTS}/${req}-${name}-${kind}.png`, fullPage: true });
}

export async function axeClean(page: Page) {
  expect(await axeViolations(page)).toEqual([]);
}

export function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}
