// @vitest-environment jsdom
// M9 DEC-7: "Sign out on other devices" in every workspace header. The API calls (revoke-others and the
// existing confirm step, in the workspace's own organisation), the dialog flow (fresh identity: one call;
// stale identity: confirm step first, then the call; a wrong code ends nothing), the three languages
// (no em dashes, nothing left in English) and where the button is drawn (only with the API provided).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Me } from "../types";
import { type AccountSecurityApi, AccountSecurityCtx, httpAccountSecurity } from "./accountSecurity";
import { DEVICES_TEXT, type Lang, pick } from "./i18n";
import { navFor } from "./navConfig";
import { devicesError, doneText, OtherDevicesDialog } from "./OtherDevices";
import { WorkspaceShell } from "./WorkspaceShell";
import { copyProblems } from "./copy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CLINIC = "20000000-0000-0000-0000-000000000001";
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = null;
  el = null;
});

async function mount(api: AccountSecurityApi, lang: Lang = "en", tenantId?: string) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  const onClose = vi.fn();
  await act(async () => root!.render(createElement(OtherDevicesDialog, { api, lang, tenantId, onClose })));
  return onClose;
}
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function click(id: string) {
  await act(async () => q(id)!.click());
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const stepUp = () => new ApiError(403, "step_up_required", "Please confirm it is you again first.");

function fakeApi(over: Partial<AccountSecurityApi> = {}): AccountSecurityApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    revokeOthers: vi.fn(async () => (calls.push("revoke"), 2)),
    reauthStart: vi.fn(async (t?: string) => (calls.push(`start:${t ?? ""}`), { method: "authenticator" as const })),
    reauthVerify: vi.fn(async (_c: string, code: string, t?: string) => void calls.push(`verify:${code}:${t ?? ""}`)),
    ...over,
  };
}

describe("API calls", () => {
  it("revoke-others, and the existing confirm step in the workspace's organisation; no code taken from a response", async () => {
    const seen: { method: string; path: string; body?: unknown; tenant?: string }[] = [];
    const h = {
      request: async <T,>(method: string, path: string, body?: unknown, tenant?: string): Promise<T> => {
        seen.push({ method, path, body, tenant });
        if (path === "/auth/sessions/revoke-others") return { ok: true, revoked: 3 } as T;
        if (path === "/auth/reauth/start") return { method: "email_code", challenge_id: "c1", code: "123456", demo_code: "123456" } as T;
        return { ok: true } as T;
      },
    };
    const api = httpAccountSecurity(h);
    expect(await api.revokeOthers()).toBe(3);
    expect(await api.reauthStart(CLINIC)).toEqual({ method: "email_code", challenge_id: "c1" });
    await api.reauthVerify("c1", " 654321 ", CLINIC);
    expect(seen).toEqual([
      { method: "POST", path: "/auth/sessions/revoke-others", body: undefined, tenant: undefined },
      { method: "POST", path: "/auth/reauth/start", body: undefined, tenant: CLINIC },
      { method: "POST", path: "/auth/reauth/verify", body: { challenge_id: "c1", code: "654321" }, tenant: CLINIC },
    ]);
  });
});

describe("dialog", () => {
  it("identity checked in the last 5 minutes: one call ends the other sign-ins; this device stays", async () => {
    const api = fakeApi();
    await mount(api);
    expect(q("ws-devices-dialog")!.getAttribute("role")).toBe("dialog");
    expect(q("ws-devices-reauth")).toBeNull();
    await click("ws-devices-go");
    expect(api.calls).toEqual(["revoke"]);
    expect(q("ws-devices-done")!.textContent).toBe("Done. 2 other sign-ins were ended. You are still signed in here.");
  });

  it("identity not checked recently: the confirm step comes first (authenticator code), then the sign-out", async () => {
    let first = true;
    const api = fakeApi({ revokeOthers: vi.fn(async () => (first ? ((first = false), Promise.reject(stepUp())) : 1)) });
    await mount(api, "en", CLINIC);
    await click("ws-devices-go");
    expect(q("ws-devices-reauth")).not.toBeNull();
    expect(q("ws-devices-done")).toBeNull();
    await click("ws-devices-reauth-send");
    expect(api.reauthStart).toHaveBeenCalledWith(CLINIC);
    expect(el!.textContent).toContain(pick(DEVICES_TEXT.codeApp, "en"));
    expect((q("ws-devices-reauth-check") as HTMLButtonElement).disabled).toBe(true);
    await type("ws-devices-reauth-code", "123456");
    await click("ws-devices-reauth-check");
    expect(api.reauthVerify).toHaveBeenCalledWith("", "123456", CLINIC);
    expect(api.revokeOthers).toHaveBeenCalledTimes(2);
    expect(q("ws-devices-done")!.textContent).toBe(pick(DEVICES_TEXT.doneOne, "en"));
  });

  it("email code: says the code went to the email; a wrong code ends nothing and says so in Telugu", async () => {
    const api = fakeApi({
      revokeOthers: vi.fn(async () => Promise.reject(stepUp())),
      reauthStart: vi.fn(async () => ({ method: "email_code" as const, challenge_id: "c9" })),
      reauthVerify: vi.fn(async () => Promise.reject(new ApiError(400, "code_invalid", "That code is not right."))),
    });
    await mount(api, "te");
    await click("ws-devices-go");
    await click("ws-devices-reauth-send");
    expect(el!.textContent).toContain(pick(DEVICES_TEXT.codeEmail, "te"));
    await type("ws-devices-reauth-code", "000000");
    await click("ws-devices-reauth-check");
    expect(api.reauthVerify).toHaveBeenCalledWith("c9", "000000", undefined);
    expect(api.revokeOthers).toHaveBeenCalledTimes(1); // only the first, refused call
    expect(q("ws-devices-error")!.textContent).toBe(pick(DEVICES_TEXT.badCode, "te"));
    expect(q("ws-devices-done")).toBeNull();
  });

  it("other errors get plain words, never the server's English or a code", () => {
    expect(devicesError(new ApiError(400, "code_expired", "x"))).toBe("oldCode");
    expect(devicesError(new ApiError(400, "code_locked", "x"))).toBe("oldCode");
    expect(devicesError(new ApiError(429, "rate_limited", "x"))).toBe("tooMany");
    expect(devicesError(new ApiError(409, "reauth_unavailable", "x"))).toBe("noApp");
    expect(devicesError(new TypeError("network"))).toBe("failed");
    expect(doneText("en", 0)).toBe(pick(DEVICES_TEXT.doneNone, "en"));
    expect(doneText("hi", 4)).toContain("4");
  });

  it("Escape and Cancel close it", async () => {
    const onClose = await mount(fakeApi());
    await act(async () => q("ws-devices-dialog")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await click("ws-devices-cancel");
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("English, Telugu and Hindi", () => {
  it("every string in all three languages, Telugu and Hindi in their own script, no em dash or banned word", () => {
    for (const [k, t] of Object.entries(DEVICES_TEXT)) {
      expect(t.length, k).toBe(3);
      expect(t[1], k).not.toBe(t[0]);
      expect(t[2], k).not.toBe(t[0]);
      expect(/[\u0C00-\u0C7F]/.test(t[1]), k).toBe(true);
      expect(/[\u0900-\u097F]/.test(t[2]), k).toBe(true);
      for (const s of t) expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
    }
  });

  it("the drawn dialog in each language: burgundy action, no em dash", async () => {
    for (const lang of ["en", "te", "hi"] as const) {
      await mount(fakeApi(), lang);
      expect(el!.textContent).toContain(pick(DEVICES_TEXT.title, lang));
      expect(el!.textContent).not.toContain("\u2014");
      expect(q("ws-devices-go")!.className).toContain("bg-[#800020]");
      act(() => root!.unmount());
      el!.remove();
      root = null;
    }
  });
});

describe("every workspace header", () => {
  const me = { user_id: "u1", display_name: "Asha Rao (synthetic)", email: "asha.patient@example.test", memberships: [], workspaces: ["patient"] } as unknown as Me;
  const shell = (ws: "patient" | "family" | "doctor" | "clinic_admin" | "platform_admin", withApi: boolean, signedIn = true) => {
    const page = ws === "clinic_admin" || ws === "platform_admin" ? "admin" : ws;
    const node = createElement(WorkspaceShell, { me, ws, page, lang: "en", onLang: () => {}, langIds: { bar: "b", select: "s", note: "n" }, places: [], onTenant: () => {}, items: navFor(ws, [], "en"), tab: navFor(ws, [])[0]?.id ?? "", onTab: () => {}, onSignOut: signedIn ? () => {} : undefined, children: "content" });
    return renderToStaticMarkup(withApi ? createElement(AccountSecurityCtx.Provider, { value: fakeApi() }, node) : node);
  };
  it("is drawn next to Sign out in all five workspaces when the page talks to the API", () => {
    for (const ws of ["patient", "family", "doctor", "clinic_admin", "platform_admin"] as const) {
      const html = shell(ws, true);
      expect(html, ws).toContain('data-testid="ws-devices"');
      expect(html.indexOf('data-testid="ws-devices"'), ws).toBeLessThan(html.indexOf('data-testid="ws-signout"'));
    }
  });
  it("on a phone it sits in the second header row (which wraps), so the top bar keeps its width", async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      el = document.createElement("div");
      document.body.appendChild(el);
      root = createRoot(el);
      const node = createElement(WorkspaceShell, { me, ws: "patient", page: "patient", lang: "en", onLang: () => {}, langIds: { bar: "b", select: "s", note: "n" }, places: [], onTenant: () => {}, items: navFor("patient", [], "en"), tab: navFor("patient", [])[0].id, onTab: () => {}, onSignOut: () => {}, children: "content" });
      await act(async () => root!.render(createElement(AccountSecurityCtx.Provider, { value: fakeApi() }, node)));
      const btns = el.querySelectorAll('[data-testid="ws-devices"]');
      expect(btns.length).toBe(1);
      expect(btns[0].closest('[data-testid="ws-context"]')).not.toBeNull();
      expect(btns[0].querySelector("span")!.className).toBe("sr-only");
    } finally {
      window.matchMedia = mm;
    }
  });
  it("is not drawn without the API (the in-browser practice site) or when nobody is signed in", () => {
    expect(shell("patient", false)).not.toContain('data-testid="ws-devices"');
    expect(shell("doctor", true, false)).not.toContain('data-testid="ws-devices"');
  });
});
