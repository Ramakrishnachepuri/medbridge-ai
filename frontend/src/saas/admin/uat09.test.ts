// @vitest-environment jsdom
// M17 UAT-09: Platform settings shows Email sending from the real sender (read only, EN/TE/HI, domain only)
// and never the obsolete adapter.email row ("Test mode"), even when an older API still lists it. Synthetic.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { AdminSection } from "./AdminWorkspace";
import type { AdminApi, Flags, Overview } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
});
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const OV = { tenant: { id: "p", name: "MedBridge platform", kind: "platform", status: "active", is_synthetic: true, parent_name: null }, roles: ["platform_admin"], platform: true } as unknown as Overview;
function api(fl: Flags): AdminApi {
  const base: Partial<AdminApi> = { offline: true, stepUpHint: () => null, flags: async () => fl, featureRequests: async () => [] };
  return new Proxy(base, { get: (o, k) => (k in o ? o[k as keyof AdminApi] : () => new Promise(() => {})) }) as AdminApi;
}
const item = (key: string, effective: unknown) => ({ key, description: `${key}: mock | other`, effective, default: effective, overrides: [] });
const FL = (st: Flags["email_sending"]): Flags => ({ environment: "prod", editable: true, items: [item("adapter.email", "mock"), item("adapter.video", "mock")] as unknown as Flags["items"], email_sending: st });

describe("UAT-09 Email sending status", () => {
  it("Resend on: shows On and the sender domain only; the obsolete adapter.email row is gone", async () => {
    await mount(createElement(AdminSection, { api: api(FL({ sender: "resend", on: true, domain: "mail.example.test" })), tenant: "p", tab: "flags", lang: "en", roles: ["platform_admin"], overview: OV }));
    expect(q("email-sending-state")!.textContent).toBe("On, sent through Resend");
    expect(q("email-sending-domain")!.textContent).toBe("Sender domain: mail.example.test");
    expect(document.body.textContent).not.toContain("adapter.email");
    expect(document.querySelectorAll('[data-testid="flag-row"]').length).toBe(1);
  });
  it("off and TE/HI words", async () => {
    for (const [lang, word] of [["en", "Off, nothing is sent"], ["te", "ఆఫ్, ఏదీ పంపడం లేదు"], ["hi", "बंद, कुछ नहीं भेजा जाता"]] as const) {
      await mount(createElement(AdminSection, { api: api(FL({ sender: "none", on: false, domain: null })), tenant: "p", tab: "flags", lang, roles: ["platform_admin"], overview: OV }));
      expect(q("email-sending-state")!.textContent).toBe(word);
      expect(q("email-sending-domain")).toBeNull();
      act(() => root?.unmount());
      el?.remove();
    }
    root = el = null;
  });
});
