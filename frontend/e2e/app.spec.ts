import { expect, test, type Page } from "@playwright/test";

async function ask(page: Page, question: string) {
  await page.getByTestId("question-input").fill(question);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = page.getByTestId("turn").first().getByTestId("answer");
  await expect(answer).toBeVisible({ timeout: 60_000 });
  return answer;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("provider")).toContainText("offline");
});

test("assistant answers with MedlinePlus citations and shows the agent steps", async ({ page }) => {
  const a = await ask(page, "What does HbA1c measure?");
  await expect(a).toHaveAttribute("data-kind", "answer");
  await expect(a.getByTestId("citation").first()).toHaveAttribute("href", /medlineplus\.gov\/lab-tests\/hemoglobin-a1c/);
  await a.getByText("How this answer was made").click();
  for (const node of ["extract", "retrieve", "safety", "generate", "verify"]) await expect(a.getByTestId("steps")).toContainText(node);
});

test("emergency guidance comes first, in Hindi too", async ({ page }) => {
  await page.getByTestId("lang-hi").click();
  await page.getByTestId("question-input").fill("मुझे सीने में दर्द हो रहा है");
  await page.getByRole("button", { name: "पूछें", exact: true }).click();
  const e = page.getByTestId("emergency");
  await expect(e).toBeVisible({ timeout: 60_000 });
  await expect(e).toContainText("112");
  await expect(e).toContainText("911");
  await expect(page.getByRole("link", { name: /Call 911/ })).toHaveAttribute("href", "tel:911");
});

test("questions outside the sources are not answered", async ({ page }) => {
  const a = await ask(page, "What is the capital of France?");
  await expect(a).toHaveAttribute("data-kind", "not_found");
  await expect(a.getByTestId("citation")).toHaveCount(0);
});

test("dosing questions are refused", async ({ page }) => {
  const a = await ask(page, "How many metformin tablets should I take?");
  await expect(a).toHaveAttribute("data-kind", "refusal");
  await expect(a).toContainText("doctor or pharmacist");
});

test("sample PDF report is read, flagged against its own ranges and explained", async ({ page }) => {
  await page.getByTestId("tab-report").click();
  await expect(page.getByTestId("upload-warning")).toContainText("do not upload real medical records");
  await page.getByTestId("sample-venkat-2026-11-18.pdf").click();
  const res = page.getByTestId("report-result");
  await expect(res).toBeVisible({ timeout: 60_000 });
  await expect(res.getByTestId("value-row")).toHaveCount(11);
  const potassium = res.getByTestId("value-row").filter({ hasText: "Potassium" });
  await expect(potassium.getByTestId("flag-high")).toBeVisible();
  await expect(potassium).toContainText("3.5 - 5.1");
  // linked report: the assistant can talk about the user's own value
  await page.getByRole("button", { name: "Ask about this report" }).click();
  await expect(page.getByTestId("report-linked")).toBeVisible();
  const a = await ask(page, "What does a high potassium level mean?");
  await expect(a).toContainText("Your report shows Potassium 5.3 mmol/L, which is above the report's range (3.5 - 5.1).");
});

test("image report goes through OCR, and quality checks catch planted errors", async ({ page }) => {
  await page.getByTestId("tab-report").click();
  await page.getByTestId("sample-sita-2026-11-22.png").click();
  await expect(page.getByTestId("report-result")).toContainText("OCR", { timeout: 90_000 });
  await expect(page.getByTestId("value-row")).toHaveCount(9);
  await page.getByTestId("sample-quality-issues-sample.pdf").click();
  await expect(page.getByTestId("issue-implausible_value")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("issue-flag_mismatch")).toBeVisible();
});

test("a file that is not a report gets a clear error", async ({ page }) => {
  await page.getByTestId("tab-report").click();
  await page.getByTestId("file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("alert")).toContainText("Please upload a PDF, PNG or JPEG lab report.");
});

test("explanations switch to Telugu and are labelled as machine translated", async ({ page }) => {
  await page.getByTestId("tab-report").click();
  await page.getByTestId("sample-arjun-2026-11-20.pdf").click();
  await expect(page.getByTestId("report-result")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("lang-te").click();
  await expect(page.getByTestId("report-result")).toContainText("మీ రిపోర్టులో", { timeout: 60_000 });
  await expect(page.getByTestId("machine-note").first()).toBeVisible();
});

test("medicine lookup cites RxNav, openFDA and DailyMed, with no dosing text", async ({ page }) => {
  await page.getByTestId("tab-medicines").click();
  await page.getByTestId("lookup").click();
  const cards = page.getByTestId("medicine-card");
  await expect(cards).toHaveCount(2, { timeout: 60_000 });
  await expect(cards.first()).toContainText("metformin");
  await expect(page.getByRole("link", { name: "openFDA drug label" }).first()).toHaveAttribute("href", /api\.fda\.gov/);
  await expect(page.getByRole("link", { name: "DailyMed (same label)" }).first()).toHaveAttribute("href", /dailymed\.nlm\.nih\.gov/);
  await expect(page.getByTestId("interactions")).toContainText("antidiabetic");
});

test("family dashboard, timeline with reference band and doctor questions", async ({ page }) => {
  await page.getByTestId("tab-family").click();
  await expect(page.getByTestId("member-card")).toHaveCount(3, { timeout: 60_000 });
  await page.getByTestId("member-card").filter({ hasText: "Venkat Rao" }).getByRole("button", { name: "Timeline" }).click();
  await page.getByTestId("test-select").selectOption("ldl");
  await expect(page.getByTestId("trend-chart")).toBeVisible();
  await expect(page.getByTestId("ref-band")).toBeVisible();
  await page.getByTestId("tab-doctor").click();
  await page.getByTestId("doctor-who").selectOption("venkat");
  await expect(page.getByTestId("doctor-questions")).toContainText("Potassium is 5.3 mmol/L", { timeout: 60_000 });
});

test("tabs work with the keyboard", async ({ page }) => {
  await page.getByTestId("tab-assistant").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("tab-report")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("tab-report")).toBeFocused();
});
