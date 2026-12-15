// M9 WP-O: the SaaS app-shell service worker. Both functions below are written into /sw.js at build
// time by their own source text (src/build/swPlugin.ts, swSource), so they must stay self-contained:
// no imports, no outer variables, only what a service worker global scope has.
//
// Owner safety rules (15 Dec 2026): the worker stores only the build-time list of static files (the
// pages, their JS, CSS, fonts, favicon). It never answers or stores /api/, a non-GET request, another
// origin, or a request carrying an Authorization header, and it never writes a run-time response into
// Cache Storage, so no token and no personal health information can end up there.

export interface SwManifest {
  /** Hash of the precache list and the page HTML: one cache per build. */
  version: string;
  /** Site base path, "/" or "/sub/". */
  base: string;
  /** Every precached path (pages first), absolute from the origin. */
  files: string[];
  /** Navigation routes: [path prefix or exact path, page file]. "/patient/" matches /patient/x. */
  routes: [string, string][];
}

export type SwRoute = { kind: "pass" } | { kind: "page"; key: string } | { kind: "asset"; key: string; immutable: boolean };

/** Which requests the worker may answer from its precache. Everything else goes to the network untouched. */
export function swRoute(url: string, method: string, mode: string, hasAuth: boolean, origin: string, m: SwManifest): SwRoute {
  if (method !== "GET" || hasAuth) return { kind: "pass" };
  let u;
  try {
    u = new URL(url);
  } catch {
    return { kind: "pass" };
  }
  if (u.origin !== origin) return { kind: "pass" };
  const path = u.pathname;
  if (path.indexOf("/api/") !== -1 || path.slice(-4) === "/api") return { kind: "pass" };
  if (mode === "navigate") {
    for (let i = 0; i < m.routes.length; i++) {
      const r = m.routes[i];
      if (r[0].slice(-1) === "/" && r[0] !== m.base ? path.indexOf(r[0]) === 0 : path === r[0]) return { kind: "page", key: r[1] };
    }
    return { kind: "pass" };
  }
  if (m.files.indexOf(path) === -1 || u.search) return { kind: "pass" };
  return { kind: "asset", key: path, immutable: path.indexOf(m.base + "assets/") === 0 };
}

/** Minimal shape of the service worker global scope used below (tests pass a fake). */
export interface SwScope {
  addEventListener(type: string, fn: (e: never) => void): void;
  skipWaiting(): Promise<void>;
  caches: CacheStorage;
  fetch: (req: Request | string, init?: RequestInit) => Promise<Response>;
  location: { origin: string };
  clients: { claim(): Promise<void> };
}
interface ExtEvent {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEv extends ExtEvent {
  request: Request;
  respondWith(r: Promise<Response>): void;
}
interface MsgEv extends ExtEvent {
  data: unknown;
}

export function serviceWorkerMain(sw: SwScope, m: SwManifest): void {
  const PREFIX = "mb-shell-";
  const NAME = PREFIX + m.version;
  const fill = () =>
    sw.caches.open(NAME).then((c) => c.addAll(m.files.map((f) => new Request(sw.location.origin + f, { cache: "reload", credentials: "same-origin" }))));
  sw.addEventListener("install", (e: ExtEvent) => {
    // A new build fills its own cache next to the old one and then waits: open tabs keep the version
    // they started with until the person chooses "Update ready, reload" (SKIP_WAITING below).
    e.waitUntil(fill());
  });
  sw.addEventListener("activate", (e: ExtEvent) => {
    e.waitUntil(
      sw.caches
        .keys()
        .then((keys) => Promise.all(keys.filter((k) => k.indexOf(PREFIX) === 0 && k !== NAME).map((k) => sw.caches.delete(k))))
        .then(() => sw.clients.claim()),
    );
  });
  sw.addEventListener("message", (e: MsgEv) => {
    const t = e.data && typeof e.data === "object" ? (e.data as { type?: unknown }).type : null;
    if (t === "SKIP_WAITING") e.waitUntil(sw.skipWaiting());
    // After sign-out the page deletes every cache; this puts back only the static shell.
    if (t === "REFILL") e.waitUntil(fill());
  });
  sw.addEventListener("fetch", (e: FetchEv) => {
    const req = e.request;
    const r = swRoute(req.url, req.method, req.mode, req.headers.has("authorization"), sw.location.origin, m);
    if (r.kind === "pass") return; // the browser fetches it normally; nothing is stored
    const cached = () => sw.caches.open(NAME).then((c) => c.match(r.key)).then((hit) => hit || Promise.reject(new TypeError("offline and not in the app shell")));
    if (r.kind === "asset" && r.immutable) {
      e.respondWith(sw.caches.open(NAME).then((c) => c.match(r.key)).then((hit) => hit || sw.fetch(req)));
      return;
    }
    // Pages and unhashed files: the network first (always the current version online), the shell copy
    // only when the network cannot be reached. The network response is never stored.
    e.respondWith(sw.fetch(req).catch(() => cached()));
  });
}

/** The text of /sw.js for one build. */
export function swSource(m: SwManifest): string {
  return [
    "// MedBridge SaaS app shell (generated at build time from src/saas/offline/swCore.ts). Static files only:",
    "// never /api/, never a token, never a run-time response.",
    '"use strict";',
    swRoute.toString(),
    `(${serviceWorkerMain.toString()})(self, ${JSON.stringify(m)});`,
    "",
  ].join("\n");
}
