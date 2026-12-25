// @vitest-environment jsdom
// M17 UAT-06: Pilot accounts Revoke and the registration invitation send open the authenticator code dialog
// when the server answers step_up_required, and run once more after a valid code; a pilot list that fails to
// load shows an error line. Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { AccountInvites } from "./AccountInvites";
import { type ApplicationsApi, PilotAccounts, type PilotRow } from "./Applications";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
const q = <T extends Element = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
async function click(b: Element | null) {
  expect(b, "button to press").not.toBeNull();
  await act(async () => (b as HTMLElement).click());
  await flush();
}
async function type(input: HTMLInputElement | null, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input!, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const ROW: PilotRow = { id: "u1", email: "pilot.doctor@example.test", display_name: "Dr Pilot", status: "active", kind: "pilot", notice_current: true, revoked_at: null };
const stepRefused = () => new ApiError(403, "step_up_required", "Please enter your authenticator code again.");

describe("UAT-06 Pilot accounts Revoke", () => {
  it("step_up_required opens the code dialog; a valid code revokes without signing out", async () => {
    let revoked = false;
    const pilotRevoke = vi.fn(async () => {
      if (pilotRevoke.mock.calls.length === 1) throw stepRefused();
      revoked = true;
      return { ok: true };
    });
    const api = { pilotList: async () => [{ ...ROW, status: revoked ? "suspended" : "active" }], pilotRevoke } as unknown as ApplicationsApi;
    const stepUp = vi.fn(async () => undefined);
    await mount(createElement(PilotAccounts, { api, t: "t", lang: "en", stepApi: { stepUp, stepUpHint: () => null } }));
    await click(q("pilot-revoke-u1"));
    expect(q("stepup-dialog")).not.toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await type(q<HTMLInputElement>("stepup-code"), "123456");
    await act(async () => q<HTMLFormElement>("stepup-dialog")!.querySelector("form")!.requestSubmit());
    await flush();
    expect(stepUp).toHaveBeenCalledWith("123456");
    expect(pilotRevoke).toHaveBeenCalledTimes(2);
    expect(q("stepup-dialog")).toBeNull();
    expect(q("pilot-accounts")!.textContent).toContain("Revoked. This account can no longer sign in.");
    expect(q("pilot-revoke-u1")).toBeNull();
  });
  it("Cancel in the dialog leaves the account active and revokes nothing more", async () => {
    const pilotRevoke = vi.fn(async () => Promise.reject(stepRefused()));
    const api = { pilotList: async () => [ROW], pilotRevoke } as unknown as ApplicationsApi;
    await mount(createElement(PilotAccounts, { api, t: "t", lang: "en", stepApi: { stepUp: vi.fn(), stepUpHint: () => null } }));
    await click(q("pilot-revoke-u1"));
    const cancel = [...q("stepup-dialog")!.querySelectorAll("button")].find((b) => b.type === "button");
    await click(cancel!);
    expect(q("stepup-dialog")).toBeNull();
    expect(pilotRevoke).toHaveBeenCalledTimes(1);
    expect(q("pilot-revoke-u1")).not.toBeNull();
  });
  it("a list that fails to load shows an error line (EN/TE/HI) instead of hiding", async () => {
    for (const [lang, word] of [["en", "could not be loaded"], ["te", "చూపలేకపోయాము"], ["hi", "नहीं दिखा सके"]] as const) {
      const api = { pilotList: async () => Promise.reject(new Error("offline")) } as unknown as ApplicationsApi;
      await mount(createElement(PilotAccounts, { api, t: "t", lang }));
      expect(q("pilot-load-error")!.textContent).toContain(word);
      act(() => root?.unmount());
      el?.remove();
    }
    root = el = null;
  });
  it("an empty list outside a pilot still shows nothing", async () => {
    await mount(createElement(PilotAccounts, { api: { pilotList: async () => [] } as unknown as ApplicationsApi, t: "t", lang: "en" }));
    expect(q("pilot-accounts")).toBeNull();
  });
});

describe("UAT-06 audit: registration invitation send", () => {
  it("step_up_required opens the code dialog and sends once more after a valid code", async () => {
    const send = vi.fn(async () => {
      if (send.mock.calls.length === 1) throw stepRefused();
      return { expires_in_days: 7 };
    });
    const stepUp = vi.fn(async () => undefined);
    await mount(createElement(AccountInvites, { api: { available: async () => ({ invites: true, patients: false }), send }, t: "t", lang: "en", patients: false, stepApi: { stepUp, stepUpHint: () => null } }));
    await type(q<HTMLInputElement>("account-invite-email"), "new.staff@example.test");
    await click(q("account-invite-send"));
    expect(q("stepup-dialog")).not.toBeNull();
    expect(q("account-invite-error")).toBeNull();
    await type(q<HTMLInputElement>("stepup-code"), "654321");
    await act(async () => q<HTMLFormElement>("stepup-dialog")!.querySelector("form")!.requestSubmit());
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith("t", "new.staff@example.test", "staff");
    expect(q("account-invite-sent")).not.toBeNull();
  });
});
