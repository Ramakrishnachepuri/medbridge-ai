// Product name in the outer v2 shell. The SaaS demo build (VITE_DEMO_ENV=1: dist-demoenv and the
// single-file preview) uses the SaaS brand "MedBridge", powered by RSPRS AI, burgundy #800020. Every
// other build (the production v1.1.0 app and dist-demo) keeps "MedBridge AI" and its old accent, so
// the live site does not change. __DEMO_ENV__ is a build-time literal: the bundler keeps one branch.
// The review site (build:review, __REVIEW_ENV__) uses the same SaaS brand as the demo build.
export const SAAS_BRANDED: boolean = __DEMO_ENV__ || __REVIEW_ENV__;
export const PRODUCT_NAME: string = SAAS_BRANDED ? "MedBridge" : "MedBridge AI";
export const ASK_LABEL: string = `Ask ${PRODUCT_NAME}`;

/** Root class that maps the old accent tokens onto the burgundy brand tokens (index.css). */
export const SAAS_BRAND_CLASS = "mb-saas-brand";
export function applySaasBrand(root: HTMLElement = document.documentElement): void {
  if (!SAAS_BRANDED) return;
  root.classList.add(SAAS_BRAND_CLASS);
  document.title = `${PRODUCT_NAME} · Powered by RSPRS AI`;
}
