// @vitest-environment jsdom
// M10 batch, track RX: the QR address (https://<web>/#v=<code>) opens the public check on BOTH site roots: the
// production root (index.html -> src/main.tsx) and the review root (signin-entry.tsx). Without a code, or with
// anything else in the hash, the production root draws the app exactly as before.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewIndexHtml } from "../../build/reviewHtml";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = "AbCdEfGhIjKlMnOpQrStUv.0123456789abcdef";
vi.mock("@fontsource-variable/inter", () => ({}));
vi.mock("@fontsource/noto-sans-telugu/400.css", () => ({}));
vi.mock("@fontsource/noto-sans-telugu/600.css", () => ({}));
vi.mock("@fontsource/noto-sans-devanagari/400.css", () => ({}));
vi.mock("@fontsource/noto-sans-devanagari/600.css", () => ({}));
vi.mock("../../index.css", () => ({}));
vi.mock("../../app/App", () => ({ default: () => "v1-app" }));
vi.mock("../../app/state", () => ({ AppProvider: ({ children }: { children: unknown }) => children }));

const ROOT = join(import.meta.dirname, "..", "..", "..");
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  document.title = "MedBridge";
  fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ result: "valid", signed_on: "2026-12-18", doctor: { name: "Dr Kiran", council: "SYNTH", registration: "SYN-D1" }, clinic: "Demo Clinic" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.location.hash = "";
});
async function boot() {
  await act(async () => {
    await import("../../main");
  });
  // settle: the lazy page chunk, then its one fetch (the app path draws at once)
  const settled = () => document.querySelector('[data-testid="rx-verify-result"]') || document.getElementById("root")!.textContent === "v1-app";
  for (let i = 0; i < 50 && !settled(); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
}

describe("production root entry (src/main.tsx)", () => {
  it("index.html loads src/main.tsx (the production root) and the review build swaps in the sign-in entry", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    expect(html).toContain('src="/src/main.tsx"');
    expect(reviewIndexHtml(html)).toContain('src="/src/saas/signin-entry.tsx"');
  });
  it("#v=<code> draws the public check page, asks only for the code, and never the app", async () => {
    window.location.hash = `#v=${CODE}`;
    await boot();
    expect(document.querySelector('[data-testid="rx-verify-page"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="rx-verify-result"]')?.getAttribute("data-result")).toBe("valid");
    expect(document.getElementById("root")!.textContent).not.toContain("v1-app");
    expect(document.title).toBe("MedBridge: Check a prescription");
    expect(String(fetchMock.mock.calls[0][0])).toContain(`/api/v2/verify/rx/${encodeURIComponent(CODE)}`);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "omit" });
  });
  it("no code, or a hash that is not a check code, draws the app as before", async () => {
    for (const h of ["", "#/home", "#v=not-a-code", `#v=${CODE}&x=1`]) {
      vi.resetModules();
      document.body.innerHTML = '<div id="root"></div>';
      window.location.hash = h;
      await boot();
      expect(document.getElementById("root")!.textContent, h).toBe("v1-app");
      expect(document.querySelector('[data-testid="rx-verify-page"]'), h).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("the static demo build (VITE_DEMO=1, no backend) keeps the app even with a code", async () => {
    vi.stubEnv("VITE_DEMO", "1");
    window.location.hash = `#v=${CODE}`;
    await boot();
    expect(document.getElementById("root")!.textContent).toBe("v1-app");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("review root entry (signin-entry.tsx)", () => {
  it("reads the same code with the same reader and draws the same page", () => {
    const src = readFileSync(join(ROOT, "src", "saas", "signin-entry.tsx"), "utf8");
    expect(src).toContain("verifyCodeOfPage()");
    expect(src).toContain("<VerifyPage code={verifyCode} />");
    const main = readFileSync(join(ROOT, "src", "main.tsx"), "utf8");
    expect(main).toContain('from "./saas/clinical/verifyCode"');
    expect(main).toContain('import("./saas/clinical/verifyEntry")'); // loaded only for a check code: the app bundle stays as it was
  });
});
