// M9 WP-O: the app-shell service worker's cache rules, run against a fake service worker scope, both
// as the TypeScript function and as the generated /sw.js text.
import { describe, expect, it } from "vitest";
import { serviceWorkerMain, type SwManifest, swRoute, swSource } from "./swCore";

const ORIGIN = "https://medbridge.test";
const M: SwManifest = {
  version: "v1",
  base: "/",
  files: ["/patient.html", "/doctor.html", "/assets/entry-abc.js", "/assets/ui-abc.css", "/assets/inter-abc.woff2", "/favicon.svg"],
  routes: [
    ["/patient.html", "/patient.html"],
    ["/patient/", "/patient.html"],
    ["/patient", "/patient.html"],
    ["/doctor.html", "/doctor.html"],
  ],
};

class FakeCache {
  store = new Map<string, Response>();
  puts: string[] = [];
  async match(k: string | Request) {
    const key = typeof k === "string" ? k : new URL(k.url).pathname;
    return this.store.get(key)?.clone();
  }
  async addAll(reqs: Request[]) {
    for (const r of reqs) {
      const p = new URL(r.url, ORIGIN).pathname;
      this.store.set(p, new Response(`body of ${p}`, { status: 200 }));
    }
  }
  async put(k: string, r: Response) {
    this.puts.push(k);
    this.store.set(k, r);
  }
}
class FakeCaches {
  m = new Map<string, FakeCache>();
  async open(n: string) {
    if (!this.m.has(n)) this.m.set(n, new FakeCache());
    return this.m.get(n)!;
  }
  async keys() {
    return [...this.m.keys()];
  }
  async delete(n: string) {
    return this.m.delete(n);
  }
  async match() {
    return undefined;
  }
  async has(n: string) {
    return this.m.has(n);
  }
}

type Handler = (e: never) => void;
function fakeScope(online = { up: true }, caches = new FakeCaches()) {
  const listeners: Record<string, Handler[]> = {};
  const fetched: string[] = [];
  const scope = {
    location: { origin: ORIGIN },
    caches: caches as unknown as CacheStorage,
    skipped: 0,
    claimed: 0,
    addEventListener(t: string, f: Handler) {
      (listeners[t] ??= []).push(f);
    },
    async skipWaiting() {
      scope.skipped++;
    },
    clients: {
      async claim() {
        scope.claimed++;
      },
    },
    async fetch(req: Request | string) {
      const u = typeof req === "string" ? req : req.url;
      fetched.push(u);
      if (!online.up) throw new TypeError("Failed to fetch");
      return new Response(`network ${new URL(u).pathname}`, { status: 200 });
    },
  };
  const ext = async (type: string, extra: Record<string, unknown> = {}) => {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | null = null;
    const e = { ...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (responded = p) };
    for (const f of listeners[type] ?? []) f(e as never);
    await Promise.all(waits);
    return responded as Promise<Response> | null;
  };
  return { scope, caches, fetched, ext, online };
}

const req = (path: string, init: RequestInit & { mode?: string } = {}, origin = ORIGIN) => {
  const { mode, ...rest } = init;
  const r = new Request(origin + path, rest);
  if (mode === "navigate") Object.defineProperty(r, "mode", { value: "navigate" });
  return r;
};

async function installed(env = fakeScope()) {
  serviceWorkerMain(env.scope, M);
  await env.ext("install");
  await env.ext("activate");
  return env;
}

describe("swRoute: what the worker may answer", () => {
  it("never /api/, never a non-GET, never another origin, never a request with Authorization", () => {
    expect(swRoute(`${ORIGIN}/api/v2/me`, "GET", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/api/v2/patient/ask`, "POST", "cors", true, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/sub/api/v2/x`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/api`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/assets/entry-abc.js`, "POST", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/assets/entry-abc.js`, "GET", "cors", true, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute("https://api.medbridge.test/assets/entry-abc.js", "GET", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/assets/other-xyz.js`, "GET", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/assets/entry-abc.js?x=1`, "GET", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute("not a url", "GET", "cors", false, ORIGIN, M)).toEqual({ kind: "pass" });
  });
  it("SaaS pages (and their /patient/* routes) for navigations; the v1 root page is not answered", () => {
    expect(swRoute(`${ORIGIN}/patient.html`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "page", key: "/patient.html" });
    expect(swRoute(`${ORIGIN}/patient/ask`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "page", key: "/patient.html" });
    expect(swRoute(`${ORIGIN}/patient`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "page", key: "/patient.html" });
    expect(swRoute(`${ORIGIN}/`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/index.html`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "pass" });
    expect(swRoute(`${ORIGIN}/patients-list`, "GET", "navigate", false, ORIGIN, M)).toEqual({ kind: "pass" });
  });
  it("precached static files only; hashed /assets/ are immutable", () => {
    expect(swRoute(`${ORIGIN}/assets/entry-abc.js`, "GET", "script", false, ORIGIN, M)).toEqual({ kind: "asset", key: "/assets/entry-abc.js", immutable: true });
    expect(swRoute(`${ORIGIN}/favicon.svg`, "GET", "no-cors", false, ORIGIN, M)).toEqual({ kind: "asset", key: "/favicon.svg", immutable: false });
  });
});

describe("serviceWorkerMain", () => {
  it("install fills one versioned cache with the precache list only", async () => {
    const env = await installed();
    expect(await env.caches.keys()).toEqual(["mb-shell-v1"]);
    expect([...env.caches.m.get("mb-shell-v1")!.store.keys()].sort()).toEqual([...M.files].sort());
    expect(env.scope.skipped).toBe(0); // never takes over by itself
  });

  it("does not answer /api/ (the browser fetches it) and never stores any run-time response", async () => {
    const env = await installed();
    for (const r of [req("/api/v2/me", { headers: { Authorization: "Bearer secret-token" } }), req("/api/v2/patient/ask", { method: "POST", body: "{}" }), req("/api/v2/patients/p1/reports"), req("/assets/entry-abc.js", { headers: { Authorization: "Bearer t" } })]) {
      expect(await env.ext("fetch", { request: r })).toBeNull();
    }
    await (await env.ext("fetch", { request: req("/patient.html", { mode: "navigate" }) }))!;
    await (await env.ext("fetch", { request: req("/favicon.svg") }))!;
    const c = env.caches.m.get("mb-shell-v1")!;
    expect(c.puts).toEqual([]);
    expect([...c.store.keys()].some((k) => k.includes("/api/"))).toBe(false);
    for (const [, res] of c.store) expect(await res.clone().text()).not.toMatch(/token|Bearer|secret/i);
  });

  it("pages: network first online, the shell copy offline; immutable assets from the cache", async () => {
    const env = await installed();
    const online = await (await env.ext("fetch", { request: req("/patient/bookings", { mode: "navigate" }) }))!;
    expect(await online.text()).toBe("network /patient/bookings");
    env.online.up = false;
    const offline = await (await env.ext("fetch", { request: req("/patient/bookings", { mode: "navigate" }) }))!;
    expect(await offline.text()).toBe("body of /patient.html");
    const asset = await (await env.ext("fetch", { request: req("/assets/entry-abc.js") }))!;
    expect(await asset.text()).toBe("body of /assets/entry-abc.js");
    // a page that is not in the shell is not answered offline (the browser shows its own offline page)
    expect(await env.ext("fetch", { request: req("/", { mode: "navigate" }) })).toBeNull();
  });

  it("offline with an emptied cache: the page fails cleanly instead of serving anything else", async () => {
    const env = await installed();
    env.online.up = false;
    await env.caches.delete("mb-shell-v1");
    await expect(env.ext("fetch", { request: req("/doctor.html", { mode: "navigate" }) })).rejects.toThrow(TypeError);
  });

  it("safe update: a new version fills its own cache and waits; the old one goes only when the new one activates", async () => {
    const env = await installed();
    await env.caches.open("someone-else");
    const env2 = fakeScope({ up: true }, env.caches); // the next build's worker, same origin caches
    serviceWorkerMain(env2.scope, { ...M, version: "v2" });
    await env2.ext("install");
    expect((await env.caches.keys()).sort()).toEqual(["mb-shell-v1", "mb-shell-v2", "someone-else"]);
    expect(env2.scope.skipped).toBe(0); // waits for the person's "Reload to update"
    // the open tab still gets the old version's files
    expect(await (await (await env.ext("fetch", { request: req("/assets/entry-abc.js") }))!).text()).toBe("body of /assets/entry-abc.js");
    await env2.ext("message", { data: { type: "SKIP_WAITING" } });
    expect(env2.scope.skipped).toBe(1);
    await env2.ext("activate");
    expect((await env.caches.keys()).sort()).toEqual(["mb-shell-v2", "someone-else"]);
  });

  it("activate deletes older mb-shell caches and keeps the current one", async () => {
    const env = fakeScope();
    await env.caches.open("mb-shell-old");
    await env.caches.open("other");
    serviceWorkerMain(env.scope, M);
    await env.ext("install");
    await env.ext("activate");
    expect((await env.caches.keys()).sort()).toEqual(["mb-shell-v1", "other"]);
    expect(env.scope.claimed).toBe(1);
  });

  it("SKIP_WAITING only when asked; REFILL puts back only the static shell after sign-out cleared everything", async () => {
    const env = await installed();
    await env.ext("message", { data: "SKIP_WAITING" });
    await env.ext("message", { data: { type: "other" } });
    expect(env.scope.skipped).toBe(0);
    await env.ext("message", { data: { type: "SKIP_WAITING" } });
    expect(env.scope.skipped).toBe(1);
    for (const k of await env.caches.keys()) await env.caches.delete(k);
    await env.ext("message", { data: { type: "REFILL" } });
    expect(await env.caches.keys()).toEqual(["mb-shell-v1"]);
    expect([...env.caches.m.get("mb-shell-v1")!.store.keys()].sort()).toEqual([...M.files].sort());
  });
});

describe("swSource: the generated /sw.js", () => {
  it("runs as a classic script and keeps the same rules", async () => {
    const src = swSource(M);
    expect(src).not.toMatch(/^\s*(import|export)\s/m);
    expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|access_token|\.put\(/);
    const env = fakeScope();
    new Function("self", src)(env.scope);
    await env.ext("install");
    expect(await env.caches.keys()).toEqual(["mb-shell-v1"]);
    expect(await env.ext("fetch", { request: req("/api/v2/me") })).toBeNull();
    env.online.up = false;
    const page = await (await env.ext("fetch", { request: req("/patient.html", { mode: "navigate" }) }))!;
    expect(await page.text()).toBe("body of /patient.html");
  });
});

// M9 WP-O, owner addition (15 Dec 11:07): whatever personal data passes through the worker's fetch
// handler, none of it is ever written to Cache Storage. Here the network answers EVERY request with a
// synthetic patient's health data and a token, for every kind of request the pages make, online, offline
// and back online, and the cache must stay byte-for-byte the install-time static shell.
describe("fetch handler: a response with personal data is never put in the cache", () => {
  const PHI = {
    name: "Zephyrine Offlinetest",
    report: { lab_name: "Synthetic Offline Lab", values: [{ name: "HbA1c", value_text: "9.4", unit: "%" }] },
    medicines: [{ name: "Metformin 500 mg", instructions: "twice a day" }],
    access_token: "tok-offline-SECRET-7f3a",
  };
  const PHI_TEXT = JSON.stringify(PHI);
  const PHI_MARKERS = ["Zephyrine", "Offlinetest", "Synthetic Offline Lab", "HbA1c", "Metformin", "tok-offline-SECRET", "access_token"];

  function phiScope() {
    const env = fakeScope();
    const s = env.scope as unknown as { fetch: (r: Request | string) => Promise<Response> };
    s.fetch = async (r: Request | string) => {
      env.fetched.push(typeof r === "string" ? r : r.url);
      if (!env.online.up) throw new TypeError("Failed to fetch");
      return new Response(PHI_TEXT, { status: 200, headers: { "Content-Type": "application/json", "Set-Cookie": "mb_refresh=SECRET; HttpOnly" } });
    };
    return env;
  }
  // every request shape the SaaS pages send or a browser can send to this origin
  const requests = () => [
    req("/api/v2/patient/p1/records"),
    req("/api/v2/patient/p1/records", { headers: { Authorization: "Bearer tok-offline-SECRET-7f3a" } }),
    req("/api/v2/patient/p1/medicines", { headers: { Authorization: "Bearer tok-offline-SECRET-7f3a", "X-MB-Tenant": "t1" } }),
    req("/api/v2/patients/p1/reports", { headers: { "X-MB-Tenant": "t1" } }),
    req("/api/v2/family/people"),
    req("/api/v2/admin/queue?day=2026-12-15"),
    req("/api/v2/patient/ask", { method: "POST", body: PHI_TEXT }),
    req("/sub/api/v2/patient/p1/records"),
    req("/patient.html", { mode: "navigate" }), // pages are network first; the network copy is never kept
    req("/patient/records", { mode: "navigate" }),
    req("/doctor.html", { mode: "navigate" }),
    req("/favicon.svg"), // unhashed precached file: network first, never stored
    req("/assets/entry-abc.js"), // immutable: from the shell cache
    req("/assets/entry-abc.js?pid=p1"), // query string: passed through
    req("/assets/not-in-the-shell.json"), // unlisted: passed through
    req("/records/p1.json"),
    req("/api/v2/patient/p1/records", {}, "https://api.medbridge.test"), // the API on another origin
    req("/patient.html", { mode: "navigate" }, "https://evil.test"),
  ];

  async function snapshot(env: ReturnType<typeof fakeScope>) {
    const out: Record<string, Record<string, string>> = {};
    for (const n of await env.caches.keys()) {
      out[n] = {};
      for (const [k, res] of env.caches.m.get(n)!.store) out[n][k] = await res.clone().text();
    }
    return out;
  }
  async function expectShellOnly(env: ReturnType<typeof fakeScope>, before: Record<string, Record<string, string>>) {
    expect(env.caches.m.get("mb-shell-v1")!.puts).toEqual([]);
    const now = await snapshot(env);
    expect(now).toEqual(before); // the same keys and the same bodies as right after install
    expect(Object.keys(now["mb-shell-v1"]).sort()).toEqual([...M.files].sort());
    for (const body of Object.values(now["mb-shell-v1"])) for (const m of PHI_MARKERS) expect(body).not.toContain(m);
  }
  async function drive(env: ReturnType<typeof fakeScope>) {
    for (const r of requests()) {
      // the handler's answer, if it gave one (offline, a page outside the shell fails cleanly)
      const res = (await env.ext("fetch", { request: r }).catch(() => null)) as Response | null;
      if (res) await res.text();
    }
  }

  it("online, offline and back online: the cache keeps only the install-time static shell", async () => {
    const env = phiScope();
    serviceWorkerMain(env.scope, M);
    await env.ext("install");
    await env.ext("activate");
    const before = await snapshot(env);
    for (const body of Object.values(before["mb-shell-v1"])) expect(body).not.toContain("Zephyrine");
    await drive(env);
    await expectShellOnly(env, before);
    env.online.up = false;
    await drive(env);
    await expectShellOnly(env, before);
    env.online.up = true;
    await drive(env);
    await expectShellOnly(env, before);
    // the personal data did go through the handler (the pages got it), it simply was not kept
    expect(env.fetched.some((u) => u.endsWith("/patient.html"))).toBe(true);
  });

  it("an immutable asset missing from the cache is fetched, and the (personal) network copy is not stored", async () => {
    const env = phiScope();
    serviceWorkerMain(env.scope, M);
    await env.ext("install");
    env.caches.m.get("mb-shell-v1")!.store.delete("/assets/entry-abc.js");
    const res = await (await env.ext("fetch", { request: req("/assets/entry-abc.js") }))!;
    expect(await res.text()).toBe(PHI_TEXT); // served to the page from the network...
    expect(env.caches.m.get("mb-shell-v1")!.store.has("/assets/entry-abc.js")).toBe(false); // ...never kept
    expect(env.caches.m.get("mb-shell-v1")!.puts).toEqual([]);
  });

  it("the generated /sw.js keeps the same rule", async () => {
    const env = phiScope();
    new Function("self", swSource(M))(env.scope);
    await env.ext("install");
    await env.ext("activate");
    const before = await snapshot(env);
    await drive(env);
    env.online.up = false;
    await drive(env);
    await expectShellOnly(env, before);
  });
});
