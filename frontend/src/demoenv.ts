// Demo environment flag (architecture.md 3). vite.config.ts defines __DEMO_ENV__ as a literal
// true only for build:demo-env and build:preview (VITE_DEMO_ENV=1). Each use site is written as
// `__DEMO_ENV__ ? ... : null`, so the bundler drops the demo-only modules (role switcher, DEMO
// banner, PGlite) from every other build. scripts/check-bundle.mjs fails a production build
// that still contains them.
declare global {
  const __DEMO_ENV__: boolean;
  /** True only in build:public-demo (VITE_PUBLIC_DEMO=1): the public, no sign-up demo (src/demo-env/public). */
  const __PUBLIC_DEMO__: boolean;
}
export {};
