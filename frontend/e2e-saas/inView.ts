// M10 Phase 1 (FUNC-AUDIT pattern 5): Playwright scrolls to every element before it acts, and toBeVisible()
// is true for an element 3,000 px below the fold, so the old specs passed while the person saw nothing
// change. These helpers check what the person sees: right after a press, with no scrolling in between,
// the result is inside the viewport and not hidden under the phone's fixed bottom bar.
import { expect, type Locator, type Page, test } from "@playwright/test";

/** The three sizes the owner's acceptance names (phone, tablet, desktop). */
export const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
} as const;
export type SizeName = keyof typeof SIZES;

/** The part of the window a person can read: above the phone's fixed bottom bar, below the top edge. */
function visibleBox(el: Element) {
  const nav = document.querySelector("[data-testid=ws-nav]");
  const bottom = nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().top : window.innerHeight;
  const r = el.getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), visibleBottom: Math.round(bottom), seen: r.height > 0 && r.top < bottom - 4 && r.bottom > 4 };
}

/** The result is on screen now (not just somewhere on the page): in the viewport and clear of the bottom bar. */
export async function expectInView(result: Locator) {
  const one = result.first();
  await expect(one).toBeInViewport();
  await expect.poll(async () => (await one.evaluate(visibleBox)).seen, { message: `${one} is on screen, above the bottom bar` }).toBe(true);
}

/** Press like a person (the control is brought on screen first, as they would scroll to it), then the result must be on screen. */
export async function pressAndSee(trigger: Locator, result: Locator) {
  await trigger.click();
  await expectInView(result);
}

/** Shorter than any approved mockup screen (the phone one is 390x844): iPhone 13 (390x664) is the one such project. */
const SHORT_SCREEN = 700;

/**
 * M10 Phase 2b (CI #180, iPhone 13 at 390x664): a part lower on a page that just opened (the last Privacy
 * row, the visit fee, Type the values instead) is on the first screen at every size the mockups were
 * approved for. On a shorter phone the page opens at its title (checked by the caller) and the part is
 * reached the way a person reaches it, by scrolling to it, and is then readable above the bottom bar.
 */
export async function expectOnFirstScreen(part: Locator) {
  const one = part.first();
  const h = one.page().viewportSize()?.height ?? 0;
  if (h < SHORT_SCREEN) {
    await expect(one).toBeVisible();
    await one.evaluate((e) => e.scrollIntoView({ block: "center" }));
  }
  await expectInView(one);
}

/** Press, then the page that opens is on screen at its title, and a part of it as expectOnFirstScreen says. */
export async function pressAndSeePage(trigger: Locator, title: Locator, part: Locator) {
  await trigger.click();
  await expectInView(title);
  await expectOnFirstScreen(part);
}

/**
 * The size blocks of a spec. Tagged so each project runs its own share without any skipped test
 * (playwright.saas.config.ts grepInvert): desktop Chromium runs the three named sizes (390x844, 820x1180,
 * 1440x900, tag @m10-sizes); every other project (Pixel 7, Firefox, WebKit, iPhone, iPad) runs the flows on
 * its own screen (tag @m10-native).
 */
export function eachSize(body: (size: SizeName | "native") => void) {
  for (const name of Object.keys(SIZES) as SizeName[]) {
    test.describe(`${name} ${SIZES[name].width}x${SIZES[name].height}`, { tag: "@m10-sizes" }, () => {
      test.use({ viewport: SIZES[name] });
      body(name);
    });
  }
  test.describe("this project's own screen", { tag: "@m10-native" }, () => {
    body("native");
  });
}

/**
 * How much wider than the screen the page is (0 or less when it fits). M10 Phase 2b phone audit: a phone
 * browser (Playwright isMobile: Pixel 7, iPhone 13) widens its layout to fit a page that is too wide, so
 * scrollWidth - innerWidth read 0 on a 390 px iPhone 13 whose page was 395 px wide. Measured against the
 * screen itself as well as the window.
 */
export function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - Math.min(window.innerWidth, window.screen.width));
}

