// M9 WP-O: registers the app-shell service worker (/sw.js, built by src/build/swPlugin.ts) on the SaaS
// pages of production builds, watches for a waiting update, and clears Cache Storage at sign-out.
import { useSyncExternalStore } from "react";
import { resetOfflineState } from "./offlineAsk";

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const swOk = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;

export function registerShellWorker(enabled: boolean = __SAAS_SW__ && import.meta.env.PROD): void {
  if (!enabled || !swOk() || typeof window === "undefined" || !window.isSecureContext) return;
  const url = `${import.meta.env.BASE_URL}sw.js`;
  // M12 (CI #254): register() can resolve without a registration (WebKit when the worker is blocked, as
  // Playwright does); that used to throw "undefined is not an object (evaluating 'e.waiting')" unhandled.
  // M15 (CI #275, iPad WebKit): on a first visit the first worker installs, activates and claims this page. WebKit
  // can deliver its "installed" state change after that claim, while reg.waiting still names that same worker, so
  // "waiting and controlled" was true and "A new version is ready" appeared on a first visit, moving the page down
  // under a click. The worker that first took control of a page that loaded uncontrolled is never an update.
  const sw = navigator.serviceWorker;
  let firstClaim: ServiceWorker | null = null;
  if (!sw.controller) sw.addEventListener?.("controllerchange", () => void (firstClaim = sw.controller), { once: true });
  const watch = (reg: ServiceWorkerRegistration | undefined | null) => {
    if (!reg) return;
    const check = () => {
      // An update waits only when an older worker controls this page; the very first install activates.
      const w = reg.waiting;
      const c = sw.controller;
      if (w && c && w !== c && w !== firstClaim && w.state === "installed") {
        waiting = w;
        emit();
      }
    };
    check();
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", check));
  };
  const go = () => sw.register(url, { scope: import.meta.env.BASE_URL, updateViaCache: "none" }).then(watch, () => undefined);
  if (document.readyState === "complete") void go();
  else window.addEventListener("load", () => void go(), { once: true });
}

/** True when a new version is installed and waiting for this tab. */
export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => waiting !== null,
    () => false,
  );
}

/** The person chose "Reload to update": the waiting worker takes over, then the page reloads once. */
export function applyUpdate(): void {
  const w = waiting;
  if (!w || !swOk()) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  w.postMessage({ type: "SKIP_WAITING" });
}

/** The v1.1.1 app's own database (src/app/data/db.ts dbName("personal")). */
export const V1_PERSONAL_DB = "medbridge-personal";

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, ko) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}

/** The v1.1.1 schema of that database (src/app/data/db.ts DB_VERSION 2 and its object stores). */
const V1_SCHEMA = { version: 2, stores: ["meta", "medicines", "profiles", "reports", "threads"] };

/**
 * Sign-out and workspace switch (defence in depth). The SaaS pages never open IndexedDB for their own
 * work (strings.tsx), but builds from SaaS M1 (94be33e) up to saas-m9-offline left an empty
 * "medbridge-personal" database on every SaaS page. That same database is where the v1.1.1 app keeps a
 * person's own health records on their device, and at M10 both run on one origin, so it is removed
 * only when it is provably that empty legacy shell:
 *  - indexedDB.databases() lists it (a database that is not there is never opened, so never created;
 *    a browser without databases() is left alone);
 *  - its version is at most the v1.1.1 schema version and it has no store outside that schema;
 *  - every store, meta included, has 0 records (counted only: no record is ever read).
 * Anything else (any record, an unknown store, a newer version, any error) leaves it untouched.
 */
export async function dropStaleV1Database(): Promise<"absent" | "deleted" | "kept" | "unsupported"> {
  const idb = typeof indexedDB === "undefined" ? null : indexedDB;
  if (!idb || typeof idb.databases !== "function") return "unsupported";
  try {
    const entry = (await idb.databases()).find((d) => d.name === V1_PERSONAL_DB);
    if (!entry) return "absent";
    if (typeof entry.version === "number" && entry.version > V1_SCHEMA.version) return "kept";
    const db = await done(idb.open(V1_PERSONAL_DB)); // listed, so it exists: no version, no upgrade, no new schema
    let empty = false;
    try {
      const names = Array.from(db.objectStoreNames);
      if (db.version <= V1_SCHEMA.version && names.every((n) => V1_SCHEMA.stores.includes(n))) {
        let records = 0;
        if (names.length) {
          const tx = db.transaction(names, "readonly");
          for (const n of names) records += await done(tx.objectStore(n).count());
        }
        empty = records === 0;
      }
    } finally {
      db.close();
    }
    if (!empty) return "kept";
    await new Promise<void>((ok) => {
      const r = idb.deleteDatabase(V1_PERSONAL_DB);
      r.onsuccess = r.onerror = r.onblocked = () => ok();
    });
    return "deleted";
  } catch {
    return "kept";
  }
}

/**
 * Sign-out: forget the offline state kept in memory, drop the stale empty v1 database (above) and
 * delete every Cache Storage entry of this site. The worker then puts back only the static app shell (pages, scripts, styles, fonts).
 */
export async function clearOfflineData(): Promise<void> {
  resetOfflineState();
  await dropStaleV1Database();
  if (typeof caches === "undefined") return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    return;
  }
  if (!swOk()) return;
  const refill = () => navigator.serviceWorker.controller?.postMessage({ type: "REFILL" });
  // Signed out while offline: the shell is put back as soon as the connection returns.
  if (navigator.onLine === false) window.addEventListener("online", refill, { once: true });
  else refill();
}
