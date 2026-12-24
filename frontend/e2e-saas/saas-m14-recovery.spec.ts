// M14 (owner, 2026-12-23): Forgot password on every browser. The screens promise no code, link or time the
// email may not carry (staff, clinic admins and platform admins get no code: their email says who can help),
// the same screen for every address, the code entry stays reachable but neutral ("My email has a code"),
// the request carries the page language (English, Telugu, Hindi) and a Google hint shows when Google is on.
// The /api/v2 calls are mocked; nothing leaves the page.
import { expect, type Page, test } from "@playwright/test";

const OPTS = { google: { enabled: true, client_id: "e2e-client.apps.example.test", mode: "redirect" }, registration: "off", password_sign_in: true, password_reset: true, patient_onboarding: false, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none", applications: { doctor: false, clinic: false }, professional_onboarding: false };
const NEUTRAL = { flow_id: "f1", expires_in: 600, message: "If an account uses this email, we sent instructions to it. Please follow the email." };

async function api(page: Page, google = true) {
  const forgot: unknown[] = [];
  const reset: unknown[] = [];
  await page.route("**/api/v2/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v2/, "");
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    if (path === "/auth/options") return json(200, google ? OPTS : { ...OPTS, google: { enabled: false, client_id: null, mode: null } });
    if (path === "/auth/session" || path === "/auth/refresh") return json(401, { error: "no_session", message: "Please sign in." });
    if (path === "/auth/password/forgot") return forgot.push(req.postDataJSON()), json(202, NEUTRAL);
    if (path === "/auth/password/reset") return reset.push(req.postDataJSON()), json(400, { error: "code_invalid", message: "That code is not right." });
    return json(404, { error: "not_found", message: "not found" });
  });
  return { forgot, reset };
}

async function askReset(page: Page, email: string) {
  await page.getByTestId("auth-forgot").click();
  await page.getByTestId("auth-forgot-email").fill(email);
  await page.getByTestId("auth-forgot-submit").click();
  await expect(page.getByTestId("auth-sent")).toBeVisible();
}

test.describe("M14 forgot password: neutral, accurate, three languages", () => {
  test("the same sent screen for a patient, a platform admin and an unknown address; it promises no code or link", async ({ page }) => {
    const { forgot } = await api(page);
    const seen: string[] = [];
    for (const email of ["asha.patient@example.test", "platform.admin1@example.test", "nobody@example.test"]) {
      await page.goto("./signin.html");
      await expect(page.getByTestId("auth-forgot")).toBeVisible();
      await askReset(page, email);
      seen.push(await page.getByTestId("auth-sent-screen").innerText());
    }
    expect(new Set(seen).size).toBe(1);
    const sent = page.getByTestId("auth-sent");
    await expect(sent).toHaveText("If an account uses this email, we sent instructions to it. Please follow the instructions in the email.");
    await expect(sent).not.toContainText(/link|code|minutes/i);
    await expect(page.getByTestId("auth-sent-staff")).toContainText("admins get no code");
    await expect(page.getByTestId("auth-sent-staff")).not.toContainText("clinic admin resets");
    await expect(page.getByTestId("auth-sent-google")).toContainText("Continue with Google");
    await expect(page.getByTestId("auth-have-code")).toHaveText("My email has a code");
    await expect(page.getByTestId("auth-have-code")).toBeInViewport();
    expect(forgot).toHaveLength(3);
    expect(forgot.every((b) => !("lang" in (b as object)))).toBe(true);
  });

  test("code entry stays reachable but neutral, and a wrong code is refused with a plain message", async ({ page }) => {
    const { reset } = await api(page);
    await page.goto("./signin.html");
    await askReset(page, "asha.patient@example.test");
    await page.getByTestId("auth-have-code").click();
    await expect(page.getByTestId("auth-reset-staff")).toHaveText("Doctors, clinic staff and admins cannot reset their own password here. Their email says who can help.");
    await page.getByTestId("auth-reset-code").fill("000000");
    await page.getByTestId("auth-new-password").fill("e2e-only-new-password");
    await page.getByTestId("auth-new-password2").fill("e2e-only-new-password");
    await page.getByTestId("auth-reset-submit").click();
    await expect(page.getByTestId("auth-error")).toContainText("That code is not right.");
    expect(reset).toHaveLength(1);
    await expect(page.getByTestId("auth-reset-done")).toHaveCount(0);
  });

  test("Telugu and Hindi: the request asks for the email in that language and the screens are translated", async ({ page }) => {
    const { forgot } = await api(page);
    for (const [lang, sentText, button] of [
      ["te", "ఈ ఈమెయిల్‌తో ఖాతా ఉంటే, దానికి సూచనలు పంపాము. దయచేసి ఈమెయిల్‌లోని సూచనలను పాటించండి.", "నా ఈమెయిల్‌లో కోడ్ ఉంది"],
      ["hi", "अगर इस ईमेल से कोई खाता है, तो हमने उस पर निर्देश भेजे हैं। कृपया ईमेल में दिए निर्देशों का पालन करें।", "मेरे ईमेल में कोड है"],
    ] as const) {
      await page.goto("./signin.html");
      await page.getByTestId(`signin-lang-${lang}`).click();
      await askReset(page, "asha.patient@example.test");
      await expect(page.getByTestId("auth-sent")).toHaveText(sentText);
      await expect(page.getByTestId("auth-have-code")).toHaveText(button);
      expect((forgot.at(-1) as { lang?: string }).lang).toBe(lang);
    }
  });

  test("no Google hint when Google sign-in is off", async ({ page }) => {
    await api(page, false);
    await page.goto("./signin.html");
    await askReset(page, "asha.patient@example.test");
    await expect(page.getByTestId("auth-sent-google")).toHaveCount(0);
    await expect(page.getByTestId("auth-have-code")).toBeVisible();
  });
});
