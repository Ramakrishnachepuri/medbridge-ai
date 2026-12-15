// M9 Ask verification: v1.1.1 voice in the SaaS patient Ask MedBridge (demo env). The browser speech
// APIs are replaced by fakes before the page loads (no microphone or speaker on CI):
// * speaking a question fills the box in the chosen language (en-IN, te-IN, hi-IN), a refused
//   microphone says so, and no microphone button where the browser cannot listen (as v1.1.1 ask.spec);
// * Read aloud speaks the answer without its [1] markers in the chosen language, Stop ends it, and a
//   language with no device voice says so (v1.1.1 SpeakButton);
// * the words around Ask are in Telugu and Hindi when chosen; no em dash, initials only.
import { expect, type Page, test } from "@playwright/test";
import { openTab } from "./nav";

const DEMO = `http://127.0.0.1:${Number(process.env.E2E_DEMOENV_PORT ?? 4179)}/`;
test.use({ baseURL: DEMO });

type Fakes = { heard?: string; error?: string; voices?: string[]; noRecognition?: boolean };
async function fakeSpeech(page: Page, f: Fakes) {
  await page.addInitScript((f: Fakes) => {
    const w = window as unknown as Record<string, unknown>;
    const log: { recLang: string[]; spoken: { text: string; lang: string }[]; cancelled: number } = { recLang: [], spoken: [], cancelled: 0 };
    w.__speech = log;
    if (f.noRecognition) {
      delete w.webkitSpeechRecognition;
      delete w.SpeechRecognition;
    } else {
      class FakeRec {
        lang = "";
        interimResults = true;
        maxAlternatives = 5;
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: { error: string }) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          log.recLang.push(this.lang);
          setTimeout(() => {
            if (f.error) this.onerror?.({ error: f.error });
            else this.onresult?.({ results: [[{ transcript: f.heard ?? "" }]] });
            this.onend?.();
          }, 50);
        }
        stop() {
          this.onend?.();
        }
      }
      w.webkitSpeechRecognition = FakeRec;
      w.SpeechRecognition = FakeRec;
    }
    const voices = (f.voices ?? ["en-IN"]).map((lang) => ({ lang, name: `Fake ${lang}`, default: false, localService: true, voiceURI: lang }));
    const synth = {
      speaking: false,
      getVoices: () => voices,
      speak(u: { text: string; lang: string; onend?: () => void }) {
        log.spoken.push({ text: u.text, lang: u.lang });
        this.speaking = true;
      },
      cancel() {
        log.cancelled += 1;
        this.speaking = false;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    class Utterance {
      text: string;
      lang = "";
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }
    w.SpeechSynthesisUtterance = Utterance;
  }, f);
}
const speech = (page: Page) => page.evaluate(() => (window as unknown as { __speech: { recLang: string[]; spoken: { text: string; lang: string }[]; cancelled: number } }).__speech);

async function openAsk(page: Page, lang: "en" | "te" | "hi" = "en") {
  await page.goto("./");
  await page.getByTestId("start-demo").click();
  await page.goto("./#/w/patient");
  await expect(page.getByTestId("ws-patient")).toBeVisible({ timeout: 45_000 });
  await openTab(page, "ask");
  if (lang !== "en") await page.getByTestId("pa-lang").selectOption(lang);
  await expect(page.getByTestId("pa-ask-input")).toBeVisible();
}
async function plain(page: Page) {
  const text = await page.getByTestId("pa-ask").innerText();
  expect(text).not.toContain("\u2014");
  expect(await page.locator("[data-testid=ws-patient] img").count()).toBe(0); // initials avatars, never photos
}

test.describe("M9 Ask MedBridge voice (v1.1.1 parity)", () => {
  for (const [lang, rec, heard, script] of [
    ["en", "en-IN", "what is fever", /fever/i],
    ["te", "te-IN", "జ్వరం అంటే ఏమిటి", /[\u0c00-\u0c7f]/],
    ["hi", "hi-IN", "बुखार क्या है", /[\u0900-\u097f]/],
  ] as const) {
    test(`spoken words fill the question in ${lang}, the answer is read aloud in ${rec} without markers, Stop ends it`, async ({ page }) => {
      await fakeSpeech(page, { heard, voices: ["en-IN", "te-IN", "hi-IN"] });
      await openAsk(page, lang);
      await expect(page.getByTestId("voice-input-note")).toBeVisible(); // says the browser's speech service listens, not MedBridge
      await page.getByTestId("voice-input").click();
      await expect(page.getByTestId("pa-ask-input")).toHaveValue(heard);
      expect((await speech(page)).recLang).toEqual([rec]);
      await page.getByTestId("pa-ask-submit").click();
      await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
      await expect(page.getByTestId("pa-ask-citations").getByRole("link")).toHaveCount(1);
      await expect(page.getByTestId("pa-ask-text")).toContainText(script);
      await page.getByTestId("speak").click();
      await expect(page.getByTestId("speak")).toHaveAttribute("aria-pressed", "true");
      const s = await speech(page);
      expect(s.spoken).toHaveLength(1);
      expect(s.spoken[0].lang).toBe(rec);
      expect(s.spoken[0].text).not.toMatch(/\[\d+\]/);
      expect(s.spoken[0].text).toMatch(script);
      await page.getByTestId("speak").click();
      await expect(page.getByTestId("speak")).toHaveAttribute("aria-pressed", "false");
      expect((await speech(page)).cancelled).toBeGreaterThan(0);
      await plain(page);
    });
  }

  test("a refused microphone says so in plain words", async ({ page }) => {
    await fakeSpeech(page, { error: "not-allowed" });
    await openAsk(page);
    await page.getByTestId("voice-input").click();
    await expect(page.getByTestId("voice-msg")).toContainText("Microphone permission was not given");
  });

  test("spoken personal details meet the same privacy guard as typed ones", async ({ page }) => {
    await fakeSpeech(page, { heard: "my sugar is 180 after food" });
    await openAsk(page);
    await page.getByTestId("voice-input").click();
    await expect(page.getByTestId("pa-ask-input")).toHaveValue("my sugar is 180 after food");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "private");
    await expect(page.getByTestId("pa-ask-noai")).toHaveText("Kept private, no AI used");
  });

  test("no microphone button where the browser cannot listen; no voice for Hindi says so", async ({ page }) => {
    await fakeSpeech(page, { noRecognition: true, voices: ["en-IN"] });
    await openAsk(page, "hi");
    await expect(page.getByTestId("voice-input")).toHaveCount(0);
    await page.getByTestId("pa-ask-input").fill("bukhar kya hai?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "library");
    await page.getByTestId("speak").click();
    await expect(page.getByTestId("speak-msg")).toBeVisible();
    expect((await speech(page)).spoken).toEqual([]);
  });

  test("the words around Ask follow the language: Telugu and Hindi labels, chips and the privacy line", async ({ page }) => {
    await fakeSpeech(page, {});
    await openAsk(page, "te");
    await expect(page.getByTestId("pa-ask-privacy")).toContainText("మీ గోప్యతే ముందు");
    await expect(page.getByTestId("pa-ask-input")).toHaveAttribute("placeholder", /ఉదాహరణకు/);
    await expect(page.getByTestId("pa-ask-input")).toHaveAccessibleName("మీ ప్రశ్న");
    await page.getByTestId("pa-ask-input").fill("జ్వరం అంటే ఏమిటి?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-ai-chip")).toHaveText("AI, డాక్టర్ సమీక్షించలేదు");
    await page.getByTestId("pa-lang").selectOption("hi");
    await expect(page.getByTestId("pa-ask-privacy")).toContainText("आपकी निजता सबसे पहले");
    await expect(page.getByTestId("pa-ask-input")).toHaveAccessibleName("आपका सवाल");
    await page.getByTestId("pa-ask-input").fill("मलेरिया क्या है?");
    await page.getByTestId("pa-ask-submit").click();
    await expect(page.getByTestId("pa-ask-answer")).toHaveAttribute("data-kind", "not_covered");
    await expect(page.getByTestId("pa-ask-text")).toContainText("डॉक्टर से पूछें");
    await expect(page.getByTestId("pa-ask-citations")).toHaveCount(0);
    await plain(page);
  });
});
