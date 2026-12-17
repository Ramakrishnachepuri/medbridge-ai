// @vitest-environment jsdom
// M10 Phase 2a (FR-19): step_up_required everywhere it can occur. The API client asks "Confirm it is you"
// only for the listed calls (consent changes in both APIs, the export, account changes), repeats the call
// exactly once after the person confirms, never loops, and leaves every other refusal (and every call
// with no host) as it was. The sheet confirms with a code (authenticator or email) or a passkey.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpClient } from "../http";
import type { AccountSecurityApi } from "../shell/accountSecurity";
import { ApiError } from "../types";
import { AUTH_TEXT } from "./authText";
import { StepUpHost } from "./StepUp";
import { isStepUpRoute } from "./stepUpRoutes";

describe("which refused calls ask to confirm", () => {
  it("consent changes in both APIs, the export and account changes", () => {
    for (const [m, p] of [
      ["POST", "/patient/p1/consents"],
      ["POST", "/patient/consents/c1/withdraw"],
      ["POST", "/patient/grants/g1/revoke"],
      ["POST", "/patient/p1/family/invite"],
      ["POST", "/patient/family/l1/scopes"],
      ["POST", "/patient/family/l1/revoke"],
      ["POST", "/consents"],
      ["POST", "/consents/c1/withdraw"],
      ["POST", "/family-links"],
      ["POST", "/family-links/l1/scopes"],
      ["POST", "/family-links/l1/revoke"],
      ["POST", "/grants/g1/revoke"],
      ["GET", "/patients/p1/fhir"],
      ["POST", "/auth/password/change"],
      ["POST", "/auth/email/change/start"],
      ["POST", "/auth/email/change/verify"],
      ["POST", "/auth/mfa/enrol"],
      ["POST", "/auth/mfa/remove"],
      ["POST", "/auth/passkeys/register/options"],
      ["POST", "/auth/passkeys/k1/remove"],
    ])
      expect(isStepUpRoute(m, p), `${m} ${p}`).toBe(true);
  });
  it("not doctor or admin actions (their screens keep their own confirm step), not reads, not other paths", () => {
    for (const [m, p] of [
      ["GET", "/patient/p1/consents"],
      ["POST", "/clinical/notes/n1/sign"],
      ["POST", "/admin/flags/x"],
      ["POST", "/auth/sessions/revoke-others"],
      ["POST", "/auth/google/link"],
      ["POST", "/patient/p1/consents/extra"],
      ["POST", "/patient/a/b/family/invite"],
      ["DELETE", "/consents/c1/withdraw"],
    ])
      expect(isStepUpRoute(m, p), `${m} ${p}`).toBe(false);
    expect(isStepUpRoute("post", "/consents/c1/withdraw?x=1")).toBe(true);
  });
});

type Answer = { status: number; body: Record<string, unknown> };
const stale: Answer = { status: 403, body: { error: "step_up_required", message: "Please confirm it is you again first." } };
const ok: Answer = { status: 200, body: { ok: true } };
let calls: { url: string; method: string; tenant?: string }[] = [];
function serve(...answers: Answer[]) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), tenant: (init.headers as Record<string, string>)["X-MB-Tenant"] });
      const a = answers.shift() ?? ok;
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
    }),
  );
}
beforeEach(() => vi.unstubAllGlobals());

describe("the API client", () => {
  it("asks once, then repeats the refused consent change once", async () => {
    serve(stale, ok);
    const c = new HttpClient("http://api.test");
    const ask = vi.fn(async () => true);
    c.setStepUp(ask);
    await expect(c.patient.withdrawConsent("c1")).resolves.toBeUndefined();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith({ method: "POST", path: "/patient/consents/c1/withdraw", tenantId: undefined });
    expect(calls.map((x) => x.url)).toEqual(["http://api.test/api/v2/patient/consents/c1/withdraw", "http://api.test/api/v2/patient/consents/c1/withdraw"]);
  });
  it("never loops: a second refusal after confirming goes to the screen", async () => {
    serve(stale, stale, ok);
    const c = new HttpClient("http://api.test");
    const ask = vi.fn(async () => true);
    c.setStepUp(ask);
    await expect(c.exportRecord!("p1")).rejects.toMatchObject({ code: "step_up_required", status: 403 });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });
  it("Cancel: the call is not repeated and the refusal reaches the screen as before", async () => {
    serve(stale);
    const c = new HttpClient("http://api.test");
    c.setStepUp(async () => false);
    await expect(c.patient.revokeGrant("g1")).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
  it("other refusals and other calls are untouched; with no host the refusal goes to the caller (today's behaviour)", async () => {
    const ask = vi.fn(async () => true);
    serve(stale);
    const c = new HttpClient("http://api.test");
    c.setStepUp(ask);
    await expect(c.request("POST", "/clinical/notes/n1/sign", {}, "t1")).rejects.toMatchObject({ code: "step_up_required" });
    serve({ status: 403, body: { error: "forbidden" } });
    await expect(c.patient.withdrawConsent("c1")).rejects.toMatchObject({ code: "forbidden" });
    expect(ask).not.toHaveBeenCalled();
    serve(stale);
    const bare = new HttpClient("http://api.test");
    await expect(bare.patient.withdrawConsent("c1")).rejects.toMatchObject({ code: "step_up_required" });
    expect(calls).toHaveLength(1);
  });
  it("the confirm step runs in the organisation of the refused call", async () => {
    serve(stale, ok);
    const c = new HttpClient("http://api.test");
    const ask = vi.fn(async () => true);
    c.setStepUp(ask);
    await c.request("POST", "/grants/g1/revoke", undefined, "clinic-1");
    expect(ask).toHaveBeenCalledWith({ method: "POST", path: "/grants/g1/revoke", tenantId: "clinic-1" });
    expect(calls.map((x) => x.tenant)).toEqual(["clinic-1", "clinic-1"]);
  });
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  document.documentElement.lang = "en";
});
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function security(over: Partial<AccountSecurityApi> = {}): AccountSecurityApi & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    revokeOthers: vi.fn(async () => 0),
    reauthStart: vi.fn(async (t?: string) => (log.push(`start:${t ?? ""}`), { method: "authenticator" as const })),
    reauthVerify: vi.fn(async (_c: string, code: string, t?: string) => void log.push(`verify:${code}:${t ?? ""}`)),
    ...over,
  };
}
async function host(sec: AccountSecurityApi, passkeyConfirm?: () => Promise<void>) {
  let ask: ((ctx: { method: string; path: string; tenantId?: string }) => Promise<boolean>) | null = null;
  const target = { setStepUp: (f: typeof ask) => void (ask = f) };
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(StepUpHost, { target, security: sec, passkeyConfirm })));
  return () => ask!;
}

describe("Confirm it is you", () => {
  it("shows nothing until a call asks; a code from the authenticator confirms and the call goes ahead", async () => {
    const sec = security();
    const ask = await host(sec);
    expect(q("stepup-sheet")).toBeNull();
    let answer: Promise<boolean> = Promise.resolve(false);
    await act(async () => void (answer = ask()({ method: "POST", path: "/consents/c1/withdraw", tenantId: "t9" })));
    expect(q("stepup-sheet")!.textContent).toContain(AUTH_TEXT.stepTitle[0]);
    expect(q("stepup-passkey")).toBeNull(); // no passkey offered when the flag is off
    await act(async () => q("stepup-code")!.click());
    expect(q("stepup-sheet")!.textContent).toContain(AUTH_TEXT.codeTotp[0]);
    // M10 Phase 2b: pressable; pressed early it asks for the code under the field and checks nothing
    expect((q("stepup-check") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => q("stepup-check")!.click());
    expect(q("stepup-sheet")!.textContent).toContain(AUTH_TEXT.needCode[0]);
    await type("stepup-code-input", "123456");
    expect(q("stepup-sheet")!.textContent).not.toContain(AUTH_TEXT.needCode[0]);
    await act(async () => q("stepup-check")!.click());
    await expect(answer).resolves.toBe(true);
    expect(sec.log).toEqual(["start:t9", "verify:123456:t9"]);
    expect(q("stepup-sheet")).toBeNull();
  });
  it("a wrong code says so and lets the person try again; Cancel answers no", async () => {
    const sec = security({ reauthVerify: vi.fn(async () => Promise.reject(new ApiError(400, "code_invalid", "x"))) });
    const ask = await host(sec);
    let answer: Promise<boolean> = Promise.resolve(true);
    await act(async () => void (answer = ask()({ method: "POST", path: "/consents" })));
    await act(async () => q("stepup-code")!.click());
    await type("stepup-code-input", "000000");
    await act(async () => q("stepup-check")!.click());
    expect(q("stepup-error")!.textContent).toContain(AUTH_TEXT.codeBad[0]);
    await act(async () => q("stepup-cancel")!.click());
    await expect(answer).resolves.toBe(false);
  });
  it("two refusals at once share one sheet and one answer", async () => {
    const ask = await host(security());
    let a: Promise<boolean> = Promise.resolve(false);
    let b: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      a = ask()({ method: "POST", path: "/consents" });
      b = ask()({ method: "POST", path: "/grants/g/revoke" });
    });
    expect(document.querySelectorAll('[data-testid="stepup-sheet"]')).toHaveLength(1);
    await act(async () => q("stepup-cancel")!.click());
    await expect(a).resolves.toBe(false);
    await expect(b).resolves.toBe(false);
  });
  it("in Telugu, with a passkey offered when the browser has passkeys", async () => {
    document.documentElement.lang = "te";
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    Object.defineProperty(navigator, "credentials", { value: {}, configurable: true });
    const confirm = vi.fn(async () => {});
    const ask = await host(security(), confirm);
    let answer: Promise<boolean> = Promise.resolve(false);
    await act(async () => void (answer = ask()({ method: "GET", path: "/patients/p/fhir" })));
    expect(q("stepup-sheet")!.textContent).toContain(AUTH_TEXT.stepTitle[1]);
    await act(async () => q("stepup-passkey")!.click());
    await expect(answer).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete (navigator as { credentials?: unknown }).credentials;
  });
});
