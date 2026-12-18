// M10 rollback: copy this file as /sw.js into the v1.1.1 build that is deployed back on the SaaS origin.
// The SaaS build registers an app-shell service worker at /sw.js (scope /). v1.1.1 has none, so without
// this file the SaaS worker stays installed after a rollback: online it fetches pages from the network
// first (v1.1.1 is shown), but offline it would still open the SaaS shell. This worker replaces it, deletes
// only the SaaS shell caches (mb-shell-*), and unregisters itself. It never touches IndexedDB, so the
// person's v1.1.1 records ("medbridge-personal", "medbridge-demo") stay exactly as they are.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      const drop = async () => {
        for (const k of await caches.keys()) if (k.startsWith("mb-shell-")) await caches.delete(k);
      };
      await self.clients.claim(); // the SaaS worker no longer answers this site's requests
      await drop();
      // a request the SaaS worker took before this one activated can still re-open (empty) its cache: wait, then again
      await new Promise((r) => setTimeout(r, 2000));
      await drop();
      await self.registration.unregister(); // open pages are not reloaded: they already show v1.1.1 (pages come from the network first)
    })(),
  );
});
