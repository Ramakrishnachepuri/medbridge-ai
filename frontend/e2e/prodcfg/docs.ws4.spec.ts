// WS4 prodcfg, production switches plus only the records library (sealed blobs) and document reading (PRODCFG_SET=docs).
// 1.4: a long photographed PDF is read past the old 3-page stop up to the safe limit (12 pages, one at a time), and the screen says which pages were not read.
// 8.5: the reading result has a read aloud button (on-device voice, the existing SpeakButton). Real local API, no mocks.
import { expect, test } from "../../e2e-review/fixtures";
import { openTab } from "../../e2e-saas/nav";
import type { Browser, Page } from "@playwright/test";
import { dit } from "../../src/saas/docintel/text";
import { ASHA, axeClean, pageErrors, shot, signIn } from "./support";

/**
 * A synthetic photographed PDF (no text layer): page 1 is a JPEG picture of a printed report, the other pages are
 * blank pictures of paper. Every page is an image, so the device reads it with OCR. xref offsets computed.
 */
function photoPdf(jpeg: Buffer, w: number, h: number, total: number): Buffer {
  const parts: (string | Buffer)[] = [];
  const objs: (string | Buffer)[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: total }, (_, i) => `${5 + 2 * i} 0 R`).join(" ")}] /Count ${total} >>`,
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, "latin1"), jpeg, Buffer.from("\nendstream", "latin1")]),
    "<< /Type /ExtGState >>",
  ];
  for (let i = 0; i < total; i++) {
    const stream = i === 0 ? "q 595 0 0 842 0 0 cm /Im1 Do Q" : "q 1 1 1 rg 0 0 595 842 re f Q";
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 3 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let len = 0;
  const push = (x: string | Buffer) => {
    const b = typeof x === "string" ? Buffer.from(x, "latin1") : x;
    parts.push(b);
    len += b.length;
  };
  push("%PDF-1.4\n");
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(len);
    push(`${i + 1} 0 obj\n`);
    push(o);
    push("\nendobj\n");
  });
  const xref = len;
  push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : p)));
}

const TOTAL = 14; // photographed pages are read on the device up to 12, one at a time
const REPORT = ["Sunrise Diagnostics (synthetic)", "Patient: SYNTHETIC WS4   Age/Sex: 48 Y / Female", "COMPLETE BLOOD COUNT", "Haemoglobin 11.2 g/dL 12.0 - 15.0", "Serum Creatinine 0.9 mg/dL 0.6 - 1.1"];

/** Sign in as the person, upload the 14-page photographed report to the records library and read it on the device. */
async function uploadAndRead(page: Page, browser: Browser) {
  // a picture of a printed synthetic report, drawn by the browser (595 x 842 points at 2x)
  const pic = await browser.newPage({ viewport: { width: 1190, height: 1684 } });
  await pic.setContent(`<body style="margin:0;background:#fff;font:34px Arial;padding:80px">${REPORT.map((l) => `<p>${l}</p>`).join("")}</body>`);
  const jpeg = await pic.screenshot({ type: "jpeg", quality: 90 });
  await pic.close();
  await signIn(page, ASHA, "/patient.html", "pa-home");
  await openTab(page, "records");
  await page.getByTestId("rec-tab-library").click();
  await expect(page.getByTestId("rec-library")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("rec-file-input").setInputFiles({ name: "synthetic-long-report.pdf", mimeType: "application/pdf", buffer: photoPdf(jpeg, 1190, 1684, TOTAL) });
  await expect(page.getByTestId("rec-outcome").first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("rec-doc").filter({ hasText: "synthetic-long-report" }).click();
  await expect(page.getByTestId("rec-doc-sheet")).toBeVisible();
  await page.getByTestId("dr-start").click();
  await expect(page.getByTestId("dr-report")).toBeVisible({ timeout: 100_000 });
}

test("1.4, 8.5: a 14-page photographed report is read past page 3 up to 12 pages, the person is told pages 13 to 14 were not read, and the result can be read aloud", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await uploadAndRead(page, browser);
  await expect(page.getByTestId("dr-pages-not-read")).toHaveText(
    `This file has ${TOTAL} pages. Only the first 12 were read on this device, so pages 13 to ${TOTAL} are not in this reading. Please check those pages yourself in the original.`,
  );
  await expect(page.getByTestId("dr-value").filter({ hasText: "Haemoglobin" })).toHaveCount(1);
  await expect(page.getByTestId("dr-speak")).toBeVisible();
  await axeClean(page);
  await page.getByTestId("dr-pages-not-read").scrollIntoViewIfNeeded();
  await shot(page, info, "1.4", "pages-not-read");
  await page.getByTestId("dr-speak").scrollIntoViewIfNeeded();
  await shot(page, info, "8.5", "read-aloud-on-reading");
  expect(errors).toEqual([]);
});

test("EN/TE/HI: the records library and the reading of a long report, with the pages not read named, in English, Telugu and Hindi", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await uploadAndRead(page, browser);
  for (const l of ["en", "te", "hi"] as const) {
    await page.getByTestId("pa-lang").selectOption(l);
    await expect(page.getByTestId("dr-pages-not-read")).toHaveText(dit(l, "pagesNotRead", { total: TOTAL, read: 12, next: 13 }));
    await expect(page.getByTestId("rec-doc-sheet")).toContainText(dit(l, "section"));
    if (l !== "en") await expect(page.getByTestId("dr-lang-note")).toHaveText(dit(l, "langNote"));
    await expect(page.getByTestId("dr-speak")).toBeVisible();
    await axeClean(page);
    await page.getByTestId("dr-pages-not-read").scrollIntoViewIfNeeded();
    await shot(page, info, "lang", `document-reading-${l}`);
  }
  expect(errors).toEqual([]);
});
