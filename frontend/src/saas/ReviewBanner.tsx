// Fixed, non-dismissable REVIEW banner for the invite-only review site (build:review only).
import { REVIEW_BANNER_TEXT } from "./reviewText";

export function ReviewBanner() {
  return (
    <div role="status" aria-label="Review environment" data-testid="review-banner" className="sticky top-0 z-50 bg-brand-600 px-4 py-1.5 text-center text-[14px] font-semibold leading-5 text-white print:block">
      {REVIEW_BANNER_TEXT}
    </div>
  );
}
