// M9 WP-O: vite.config.ts defines __SAAS_SW__ as true for the production builds that ship the app-shell
// service worker (not the dev server, the single-file preview or the demo environment build).
declare global {
  const __SAAS_SW__: boolean;
}
export {};
