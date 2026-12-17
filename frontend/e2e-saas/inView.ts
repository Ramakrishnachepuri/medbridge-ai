// M10 Phase 1 (FUNC-AUDIT pattern 5): Playwright scrolls to every element before it acts, and toBeVisible()
// is true for an element 3,000 px below the fold, so the old specs passed while the person saw nothing
// change. These helpers check what the person sees: right after a press, with no scrolling in between,
// the result is inside the viewport and not hidden under the phone's fixed bottom bar.
import { expect, type Locator, test } from "@playwright/test";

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
