import { expect, test } from "@playwright/test";
import { manualReport, startPersonal, watchConsole } from "./helpers";

test.describe("assistant (local mode, no server configured)", () => {
  test("suggested question gives a cited, labelled offline answer", async ({ page }) => {
    const errors = watchConsole(page);
    await startPersonal(page);
    await page.goto("./#/ask");
    await expect(page.getByTestId("ask-note")).toContainText("No AI model runs here");
    await page.getByTestId("suggestion").first().click();
    const a = page.getByTestId("answer").last();
    await expect(a.getByTestId("mode-badge")).toHaveText("Offline answer");
    await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
    expect(errors).toEqual([]);
  });

  test("Tenglish and Hinglish questions are understood", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("ask-input").fill("thyroid kya hota hai");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("answer").last().getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov/);
    await page.getByTestId("lang-te").click();
    await page.getByTestId("ask-input").fill("sugar ekkuva unte emi avutundi");
    await page.getByTestId("ask-input").press("Enter");
    const a = page.getByTestId("answer").last();
    await expect(a.getByTestId("mode-badge")).toHaveText("ఆఫ్‌లైన్ సమాధానం");
    await expect(a.getByTestId("answer-general")).toContainText(/[\u0C00-\u0C7F]/);
  });

  test("emergency words show urgent help first, in Hindi too", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("ask-input").fill("my father has chest pain right now");
    await page.getByTestId("ask-send").click();
    let a = page.getByTestId("answer").last();
    await expect(a).toHaveAttribute("data-mode", "emergency");
    // no country chosen: urgent advice without any number, and a hint to choose the country (v1.1.1)
    await expect(a.getByTestId("emergency")).not.toHaveText(/[0-9]/);
    await expect(a.getByTestId("emergency")).toContainText("local emergency services");
    await expect(a.getByTestId("emergency-pick-country")).toBeVisible();
    await expect(a.locator('a[href^="tel:"]')).toHaveCount(0);
    if (await page.getByTestId("country-choose").isVisible()) await page.getByTestId("country-choose").click();
    await page.getByTestId("country-select").selectOption("IN");
    await page.getByTestId("ask-input").fill("my father has chest pain right now");
    await page.getByTestId("ask-send").click();
    a = page.getByTestId("answer").last();
    await expect(a).toHaveAttribute("data-mode", "emergency");
    await expect(a.getByTestId("emergency")).toContainText("108");
    await expect(a.locator('a[href="tel:108"]')).toBeVisible();
    await expect(a.getByTestId("emergency")).not.toContainText("911");
    await page.getByTestId("lang-hi").click();
    await page.getByTestId("ask-input").fill("साँस नहीं आ रही");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "emergency");
    await expect(page.getByTestId("answer").last().getByTestId("mode-badge")).toHaveText("इमरजेंसी");
  });

  test("dosing and stopping medicines are refused politely", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("ask-input").fill("can I stop my metformin?");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("answer").last()).toHaveAttribute("data-mode", "refusal");
  });

  test("with saved data switched on, the answer adds 'From your report'", async ({ page }) => {
    await startPersonal(page);
    await manualReport(page, "2026-05-01", [{ name: "HbA1c", value: "6.4", unit: "%", low: "4", high: "5.6" }]);
    await page.goto("./#/ask");
    await page.getByTestId("use-data").check();
    await expect(page.getByTestId("ask-form")).toContainText("used only inside this browser");
    await page.getByTestId("ask-input").fill("What does HbA1c measure?");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("answer-yours")).toContainText("HbA1c on 2026-05-01: 6.4 % (Above range; range on report 4 - 5.6).");
  });

  test("unclear question asks for more detail", async ({ page }) => {
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("ask-input").fill("hello there");
    await page.getByTestId("ask-send").click();
    await expect(page.getByTestId("clarify")).toBeVisible();
  });
});

test.describe("voice", () => {
  test("microphone permission refused shows a clear message", async ({ page }) => {
    await page.addInitScript(() => {
      class FakeRec {
        lang = ""; interimResults = false; maxAlternatives = 1;
        onresult: unknown = null; onerror: ((e: { error: string }) => void) | null = null; onend: (() => void) | null = null;
        start() { setTimeout(() => { this.onerror?.({ error: "not-allowed" }); this.onend?.(); }, 50); }
        stop() { this.onend?.(); }
      }
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
      (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRec;
    });
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("voice-input").click();
    await expect(page.getByTestId("voice-msg")).toContainText("Microphone permission was not given");
  });

  test("spoken words fill the question box", async ({ page }) => {
    await page.addInitScript(() => {
      class FakeRec {
        lang = ""; interimResults = false; maxAlternatives = 1;
        onresult: ((e: unknown) => void) | null = null; onerror: unknown = null; onend: (() => void) | null = null;
        start() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: "thyroid kya hota hai" }]] }); this.onend?.(); }, 50); }
        stop() { this.onend?.(); }
      }
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
      (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRec;
    });
    await startPersonal(page);
    await page.goto("./#/ask");
    await page.getByTestId("voice-input").click();
    await expect(page.getByTestId("ask-input")).toHaveValue("thyroid kya hota hai");
  });

  test("no voice button when the browser cannot do speech input", async ({ page }) => {
    await page.addInitScript(() => {
      delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
      delete (window as unknown as Record<string, unknown>).SpeechRecognition;
    });
    await startPersonal(page);
    await page.goto("./#/ask");
    await expect(page.getByTestId("ask-input")).toBeVisible();
    await expect(page.getByTestId("voice-input")).toHaveCount(0);
  });
});
