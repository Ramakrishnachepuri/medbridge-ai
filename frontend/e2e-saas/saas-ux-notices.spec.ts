// UX review (owner section 13, ASSESSMENT 23.9): notices consolidated across the five workspaces, checked the way a
// person sees them in EN, TE and HI on the demo environment (PGlite, real migrations and seed, synthetic data only).
// * Patient Ask: the disclaimer, the emergency line and the country picker appear once, next to the question box;
//   the page lead no longer repeats "not a substitute" and the page footer is not drawn under them again.
// * Patient and family pages keep the footer disclaimer and emergency line (essential medical safety guidance).
// * Doctor, clinic admin and platform admin: the footer is the emergency line and country picker alone (owner M16
//   UAT-02 kept), without the patients' "educational only" line.
// * Platform admin: the privacy line on Home is in the workspace language; Emergency access states the safeguards
//   once (page lead and help tip), the line under the list adds only what they do not say.
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

type Lang = "en" | "te" | "hi";
// WS2 (owner UAT 2026-12-31, N1.4): the one concise safety line (src/saas/safety/safetyText.ts) replaced
// "Educational only, not medical advice"; it is still shown once per screen, in the same places
const EDU: Record<Lang, string> = {
  en: "MedBridge explains health information and does not replace a doctor.",
  te: "MedBridge ఆరోగ్య సమాచారాన్ని వివరిస్తుంది, డాక్టర్‌కు బదులు కాదు.",
  hi: "MedBridge स्वास्थ्य जानकारी समझाता है, डॉक्टर की जगह नहीं लेता।",
};
const NOT_SUBSTITUTE: Record<Lang, string> = {
  en: "Not a substitute for a doctor's advice.",
  te: "ఇది డాక్టర్ సలహాకు బదులు కాదు.",
  hi: "यह डॉक्टर की सलाह की जगह नहीं है।",
};
const LEAD: Record<Lang, string> = {
  en: "Ask general health questions in your language.",
  te: "మీ భాషలో సాధారణ ఆరోగ్య ప్రశ్నలు అడగండి.",
  hi: "अपनी भाषा में सेहत से जुड़े आम सवाल पूछें।",
};

async function start(page: Page, ws: "patient" | "family" | "doctor" | "admin", lang: Lang, persona?: string) {
  await page.addInitScript(([l]) => {
    window.localStorage.setItem("mb.lang", l);
    window.localStorage.setItem("mb.country", "IN");
  }, [lang]);
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto(`./#/w/${ws}`);
  await expect(page.getByTestId(`ws-${ws}`)).toBeVisible({ timeout: 45_000 });
  if (persona) {
    await page.getByTestId("demo-persona").selectOption(persona);
    await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
  }
  await expect(page.getByTestId("page-title")).toBeVisible({ timeout: 45_000 });
}

for (const lang of ["en", "te", "hi"] as const) {
  test(`patient Ask shows the disclaimer, emergency line and country picker once (${lang})`, async ({ page }) => {
    await start(page, "patient", lang);
    // Home keeps the footer: disclaimer and emergency line
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText(EDU[lang]);
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("112");
    await openTab(page, "ask");
    await expect(page.getByTestId("pa-ask-screen")).toBeVisible();
    await expect(page.getByTestId("pa-ask-screen")).toContainText(LEAD[lang]);
    await expect(page.getByTestId("pa-ask-screen")).not.toContainText(NOT_SUBSTITUTE[lang]);
    const line = page.getByTestId("pa-ask-emergency-line");
    await expect(line).toHaveAttribute("data-country", "IN");
    await expect(line).toContainText(EDU[lang]);
    await expect(line).toContainText("112");
    await expect(page.getByTestId("ws-footer")).toHaveCount(0);
    await expect(page.getByTestId("ws-footer-safety")).toHaveCount(0);
    await expect(page.getByTestId("country-picker")).toHaveCount(1);
    await expect(page.getByText(EDU[lang])).toHaveCount(1);
    // the pilot and privacy lines stay
    await expect(page.getByTestId("pa-ask-adult")).toBeVisible();
    await expect(page.getByTestId("pa-ask-privacy")).toBeVisible();
    // leaving Ask brings the footer back
    await openTab(page, "records");
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText(EDU[lang]);
  });

  test(`family keeps the footer disclaimer and emergency line (${lang})`, async ({ page }) => {
    await start(page, "family", lang);
    await expect(page.getByTestId("ws-footer-disclaimer")).toHaveText(EDU[lang]);
    await expect(page.getByTestId("ws-footer-emergency")).toContainText("112");
  });

  test(`doctor, clinic admin and platform admin footers: the emergency line without the patients' disclaimer (${lang})`, async ({ page }) => {
    await start(page, "doctor", lang);
    for (const ws of ["doctor", "admin", "padmin"] as const) {
      if (ws === "admin") {
        await page.getByTestId("demo-ws-admin").click();
        await expect(page.getByTestId("ws-admin")).toBeVisible({ timeout: 45_000 });
      }
      if (ws === "padmin") {
        await page.getByTestId("demo-persona").selectOption("padmin1");
        await expect(page.getByTestId("ws-user")).toContainText(/Platform admin 1/i, { timeout: 45_000 });
      }
      const f = page.getByTestId("ws-footer-safety");
      await expect(f).toHaveAttribute("data-country", "IN");
      await expect(page.getByTestId("ws-footer-emergency")).toContainText("112");
      await expect(page.getByTestId("ws-footer-country-picker")).toBeVisible();
      await expect(page.getByTestId("ws-footer-disclaimer")).toHaveCount(0);
      await expect(page.getByTestId("ws-footer")).not.toContainText(EDU[lang]);
    }
  });
}

const PRIVACY: Record<"te" | "hi", string> = {
  te: "ప్లాట్‌ఫారమ్ అడ్మిన్‌లు సంఖ్యలు, సెట్టింగ్‌లు మాత్రమే చూస్తారు. రోగి రికార్డులు అత్యవసర యాక్సెస్ ద్వారా మాత్రమే తెరుచుకుంటాయి.",
  hi: "प्लैटफ़ॉर्म एडमिन केवल गिनती और सेटिंग देखते हैं। मरीज़ के रिकॉर्ड केवल आपातकालीन पहुँच से खुलते हैं।",
};
for (const lang of ["te", "hi"] as const)
  test(`platform admin: the Home privacy line is in the workspace language (${lang})`, async ({ page }) => {
    await start(page, "admin", lang, "padmin1");
    await expect(page.getByTestId("adm-privacy-line")).toHaveText(PRIVACY[lang]);
  });

test("platform admin: Emergency access states its safeguards once", async ({ page }) => {
  await start(page, "admin", "en", "padmin1");
  await expect(page.getByTestId("adm-privacy-line")).toHaveText("Platform admins see counts and settings. Patient records open only through emergency access.");
  await openTab(page, "breakglass");
  await expect(page.getByTestId("page-title")).toContainText("Emergency access");
  const intro = page.getByTestId("bg-intro");
  await expect(intro).toHaveText("Every record opened is recorded, and the patient is told after another admin reviews the session.");
  await expect(intro).not.toContainText("Urgent access");
  await expect(page.getByText("Urgent, time-limited access to one patient's records, approved by a second admin.")).toHaveCount(1);
});
