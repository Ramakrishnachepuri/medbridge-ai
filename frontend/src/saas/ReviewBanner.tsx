// Fixed, non-dismissable REVIEW banner for the invite-only review site (build:review only).
// M9 UI-2: slimmer (13 px, one line on a desktop), same words, same burgundy, always on top.
import { REVIEW_BANNER_TEXT } from "./reviewText";

export function ReviewBanner() {
  return (
    <div role="status" aria-label="Review environment" data-testid="review-banner" className="sticky top-0 z-50 bg-brand-600 px-3 py-1 text-center text-[13px] font-semibold leading-[18px] text-white print:block">
      {REVIEW_BANNER_TEXT}
    </div>
  );
}
