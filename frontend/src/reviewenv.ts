// Review environment flag (M3). vite.config.ts defines __REVIEW_ENV__ as a literal true only for
// build:review (VITE_REVIEW_ENV=1, the invite-only Render review site). Use sites are written as
// `__REVIEW_ENV__ ? ... : ...`, so every other build drops the review banner and the review
// sign-in. scripts/check-bundle.mjs fails a production build that still contains them.
declare global {
  const __REVIEW_ENV__: boolean;
  /** Production build only (VITE_ROOT_LANDING=1): the site root is the landing page, v1.1.1 is at /records/. */
  const __ROOT_LANDING__: boolean;
}
export {};
