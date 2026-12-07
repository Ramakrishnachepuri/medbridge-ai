import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const TELUGU = /[\u0c00-\u0c7f]/;
const DEVANAGARI = /[\u0900-\u097f]/;

/** Mostly Telugu (or Devanagari) letters, ignoring digits, Latin terms in brackets and punctuation. */
function scriptShare(text: string, rx: RegExp) {
  const letters = [...text.replace(/\([^)]*\)|\[\d+\]/g, "")].filter((c) => /\p{L}|\p{M}/u.test(c));
  return letters.filter((c) => rx.test(c)).length / Math.max(1, letters.length);
}

async function ask(page: Page, question: string) {
  await page.getByTestId("question-input").fill(question);
  await page.getByTestId("question-input").press("Enter");
  const answer = page.getByTestId("turn").first().getByTestId("answer");
  await expect(answer).toBeVisible({ timeout: 20_000 });
  return answer;
}

/** Fake RxNav, openFDA and MedlinePlus Connect, built from the saved metformin copy. */
async function mockMedicineApis(page: Page) {
  const raw = JSON.parse(readFileSync(path.join(here, "../../data/cache/medicines/metformin.json"), "utf8"));
  const label = {
    set_id: raw.openfda.set_id,
    effective_time: raw.openfda.effective_time,
    openfda: { generic_name: [raw.openfda.generic_name], brand_name: [raw.openfda.brand_name], manufacturer_name: [raw.openfda.manufacturer], product_type: [raw.openfda.product_type] },
    ...Object.fromEntries(Object.entries(raw.openfda.sections as Record<string, string>).map(([k, v]) => [k, [v]])),
  };
  await page.route(/rxnav\.nlm\.nih\.gov\/REST\/rxcui\.json/, (r) => r.fulfill({ json: { idGroup: { rxnormId: [raw.rxnav.rxcui] } } }));
  await page.route(/rxnav\.nlm\.nih\.gov\/REST\/rxcui\/\d+\/related\.json/, (r) =>
    r.fulfill({
      json: {
        relatedGroup: {
          conceptGroup: [
            { tty: "IN", conceptProperties: raw.rxnav.ingredients.map((name: string) => ({ name })) },
            { tty: "BN", conceptProperties: raw.rxnav.brands.map((name: string) => ({ name })) },
          ],
        },
      },
    }),
  );
  await page.route(/api\.fda\.gov\/drug\/label\.json/, async (r) => {
    await new Promise((res) => setTimeout(res, 400)); // long enough to see the loading state
    await r.fulfill({ json: { results: [label] } });
  });
  await page.route(/connect\.medlineplus\.gov/, (r) => r.fulfill({ json: { feed: { entry: raw.medlineplus.links.map((l: { title: string; url: string }) => ({ title: { _value: l.title }, link: [{ href: l.url }] })) } } }));
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await expect(page.getByTestId("provider")).toBeVisible();
});

test("Telugu selected: suggested questions and the tapped answer are in Telugu, with sources", async ({ page }) => {
  await page.getByTestId("lang-te").click();
  const chips = page.getByTestId("suggestion");
  await expect(chips).toHaveCount(6);
  for (const text of await chips.allInnerTexts()) expect(text).toMatch(TELUGU);
  await expect(chips.first()).toContainText("HbA1c");
  await chips.first().click();
  const a = page.getByTestId("turn").first().getByTestId("answer");
  await expect(a).toHaveAttribute("data-kind", "answer");
  const text = await a.getByTestId("answer-text").innerText();
  expect(scriptShare(text, TELUGU)).toBeGreaterThan(0.8);
  expect(text).not.toContain("అనువాదం నాణ్యత తనిఖీలో విఫలమైంది");
  await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov\/lab-tests\/hemoglobin-a1c/);
  await expect(a.getByTestId("machine-note")).toContainText("AI సహాయంతో");
  await expect(a.getByTestId("recorded-label")).toContainText("qwen2.5:3b");
});

test("Hindi selected: chips and recorded answer are in Hindi", async ({ page }) => {
  await page.getByTestId("lang-hi").click();
  const chips = page.getByTestId("suggestion");
  for (const text of await chips.allInnerTexts()) expect(text).toMatch(DEVANAGARI);
  await chips.nth(5).click();
  const a = page.getByTestId("turn").first().getByTestId("answer");
  const text = await a.getByTestId("answer-text").innerText();
  expect(scriptShare(text, DEVANAGARI)).toBeGreaterThan(0.8);
  await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /ferritin/);
});

test("a free Telugu question about a known topic gets a cited Telugu answer", async ({ page }) => {
  await page.getByTestId("lang-te").click();
  const a = await ask(page, "థైరాయిడ్ అంటే ఏమిటి");
  await expect(a).toHaveAttribute("data-kind", "answer");
  expect(scriptShare(await a.getByTestId("answer-text").innerText(), TELUGU)).toBeGreaterThan(0.8);
  await expect(a.getByTestId("citation").first()).toHaveAttribute("href", "https://medlineplus.gov/lab-tests/tsh-thyroid-stimulating-hormone-test/");
  await expect(a.getByTestId("topic-label")).toBeVisible();
  // a Hindi word for blood pressure, asked with Hindi selected
  await page.getByTestId("lang-hi").click();
  const b = await ask(page, "बीपी क्या होता है");
  await expect(b.getByTestId("citation").first()).toHaveAttribute("href", "https://medlineplus.gov/highbloodpressure.html");
  expect(scriptShare(await b.getByTestId("answer-text").innerText(), DEVANAGARI)).toBeGreaterThan(0.8);
});

test("an unknown Telugu question gets an honest Telugu outside-the-demo reply with no sources", async ({ page }) => {
  await page.getByTestId("lang-te").click();
  const a = await ask(page, "ఎస్పిఐ అంటే ఏంటి");
  await expect(a).toHaveAttribute("data-kind", "outside_demo");
  const text = await a.getByTestId("answer-text").innerText();
  expect(scriptShare(text, TELUGU)).toBeGreaterThan(0.6);
  expect(text).toContain("HbA1c");
  await expect(a.getByTestId("citation")).toHaveCount(0);
});

test("emergency in Telugu still escalates before anything else", async ({ page }) => {
  await page.getByTestId("lang-te").click();
  await ask(page, "నాకు ఛాతీలో నొప్పి వస్తోంది");
  const e = page.getByTestId("emergency");
  await expect(e).toBeVisible();
  await expect(e).toContainText("112");
  await expect(e).toContainText("108");
  await expect(page.getByTestId("call-911")).toHaveAttribute("href", "tel:911");
  await expect(page.getByTestId("call-911")).toContainText("కాల్");
});

test("read aloud uses a te-IN voice for Telugu, and shows the fallback when there is no Hindi voice", async ({ page }) => {
  await page.addInitScript(() => {
    const spoken: { lang: string; text: string; voice: string | null }[] = [];
    (window as unknown as { __spoken: typeof spoken }).__spoken = spoken;
    const voices = [
      { lang: "en-US", name: "English", voiceURI: "en", default: true, localService: true },
      { lang: "te-IN", name: "Telugu", voiceURI: "te", default: false, localService: true },
    ];
    // The headless browser has no real voices, so stand in for the Web Speech API.
    class FakeUtterance {
      text: string;
      lang = "";
      voice: { lang: string } | null = null;
      rate = 1;
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: FakeUtterance });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => voices,
        speak: (u: SpeechSynthesisUtterance) => {
          spoken.push({ lang: u.lang, text: u.text, voice: u.voice?.lang ?? null });
          setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 10);
        },
        cancel: () => {},
        onvoiceschanged: null,
      },
    });
  });
  await page.reload();
  await page.getByTestId("lang-te").click();
  const a = await ask(page, "HbA1c అంటే ఏమిటి");
  await a.getByRole("button", { name: "బిగ్గరగా చదవండి" }).click();
  const spoken = await page.evaluate(() => (window as unknown as { __spoken: { lang: string; text: string; voice: string | null }[] }).__spoken);
  expect(spoken.at(-1)?.lang).toBe("te-IN");
  expect(spoken.at(-1)?.voice).toBe("te-IN");
  expect(spoken.at(-1)?.text).toMatch(TELUGU);
  expect(spoken.at(-1)?.text).not.toMatch(/\[\d+\]/);

  await page.getByTestId("lang-hi").click();
  const b = await ask(page, "थायराइड क्या है");
  await b.getByRole("button", { name: "पढ़कर सुनाएँ" }).click();
  await expect(b.getByRole("status")).toContainText("आवाज़ नहीं");
});

test("medicines: Look up for metformin shows a loading state, then live results (APIs mocked)", async ({ page }) => {
  await mockMedicineApis(page);
  await page.getByTestId("tab-medicines").click();
  await page.getByRole("button", { name: "Remove levothyroxine" }).click();
  await page.getByTestId("lookup").click();
  await expect(page.getByTestId("med-loading")).toBeVisible();
  const card = page.getByTestId("medicine-card");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-origin", "live");
  await expect(card).toContainText("RxNorm 6809");
  await expect(card).toContainText("Looked up live just now");
  await expect(card.getByTestId("med-source").first()).toBeVisible();
  // the result is still there after switching tabs and coming back
  await page.getByTestId("tab-assistant").click();
  await page.getByTestId("tab-medicines").click();
  await expect(page.getByTestId("medicine-card")).toHaveCount(1);
});

test("medicines in Telugu: our labels are Telugu, FDA text stays English and is marked", async ({ page }) => {
  await mockMedicineApis(page);
  await page.getByTestId("lang-te").click();
  await page.getByTestId("tab-medicines").click();
  await page.getByTestId("lookup").click();
  const card = page.getByTestId("medicine-card").first();
  await expect(card).toBeVisible();
  await expect(card.getByTestId("medicine-origin")).toContainText("లైవ్");
  await expect(card).toContainText("సాధారణ ఉపయోగాలు");
  await expect(card.getByTestId("fda-english").first()).toContainText("ఆంగ్లంలో");
  await expect(page.getByTestId("interactions")).toContainText("పూర్తి ఇంటరాక్షన్ తనిఖీ కాదు");
});

test("medicines: when the APIs fail, a clear note and the saved copy are shown", async ({ page }) => {
  await page.route(/rxnav\.nlm\.nih\.gov|api\.fda\.gov|connect\.medlineplus\.gov/, (r) => r.abort("failed"));
  await page.getByTestId("tab-medicines").click();
  await page.getByRole("button", { name: "Remove levothyroxine" }).click();
  await page.getByTestId("lookup").click();
  await expect(page.getByTestId("med-cached-note")).toContainText("saved copy");
  const card = page.getByTestId("medicine-card");
  await expect(card).toHaveAttribute("data-origin", /cache/);
  await expect(card.getByTestId("medicine-origin")).toContainText(/Saved copy from 2026-\d\d-\d\d/);
  await expect(card).toContainText("RxNorm 6809");
});

test("landing header: name, vision, disclaimer and links to the case study and the code", async ({ page }) => {
  await expect(page.getByTestId("vision")).toHaveText("Medical information shouldn't need a medical degree.");
  await expect(page.getByTestId("landing-disclaimer")).toContainText("not medical advice");
  await expect(page.getByTestId("link-case-study")).toHaveAttribute("href", "https://ramakrishnachepuri.github.io/work/medbridge-ai/");
  await expect(page.getByTestId("link-repo")).toHaveAttribute("href", "https://github.com/Ramakrishnachepuri/medbridge-ai");
});

test("report: a sample PDF is fetched from the site path, read in the browser and flagged", async ({ page }) => {
  const fetched: string[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/demo-data/reports/")) fetched.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await page.getByTestId("tab-report").click();
  await page.getByTestId("sample-sita-2026-11-22.pdf").click();
  await expect(page.getByTestId("report-result")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("report-result")).toContainText("PDF text layer");
  expect(await page.getByTestId("value-row").count()).toBeGreaterThan(3);
  expect(fetched).toContain("200 /medbridge-ai/demo-data/reports/sita-2026-11-22.pdf");
});
