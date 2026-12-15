// M9 WP-D security rule: the confirm-it-is-you code is shown on screen only in the in-browser demo
// (PGlite) build. The review and production builds talk to the API through HttpRestore, which never
// passes a code on, even if a response were to carry one; the screen draws a code only when
// __DEMO_ENV__ is true, and check-bundle fails a review or production build that still has it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { HttpClient } from "../http";
import { HttpRestore } from "./restoreHttp";

const fake = (body: unknown) => ({ request: async () => body }) as unknown as HttpClient;

describe("HttpRestore confirm it is you", () => {
  it("never passes a code from a response to the screen", async () => {
    const leaky = { method: "email_code", challenge_id: "c-1", expires_in: 600, demo_code: "123456", code: "123456" };
    expect(await new HttpRestore(fake(leaky)).reauthStart()).toEqual({ method: "email_code", challenge_id: "c-1" });
    expect(await new HttpRestore(fake({ method: "authenticator", demo_code: "654321" })).reauthStart()).toEqual({ method: "authenticator" });
  });
  it("this build is not the demo build, and the screen shows a code only in the demo build", () => {
    expect(__DEMO_ENV__).toBe(false);
    const src = readFileSync(new URL("./DeleteFlow.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/\{__DEMO_ENV__ && start\.demo_code \? <p[^>]*data-testid="dr-reauth-demo-code"/);
    // every use of the code is on that one gated line
    expect(src.split("\n").filter((l) => l.includes("demo_code") && !l.includes("__DEMO_ENV__ && start.demo_code"))).toEqual([]);
    const guard = readFileSync(new URL("../../../scripts/check-bundle.mjs", import.meta.url), "utf8");
    expect(guard).toContain('["dr-reauth-demo-code"');
  });
});
