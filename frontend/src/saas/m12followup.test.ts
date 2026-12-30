// @vitest-environment jsdom
// M12 follow-up (local end-to-end demo, 2026-12-23): the six UI fixes found in the demo, each checked here.
//   a. an approved applicant sees the waiting invitation and Accept first, no access-denied notice while one waits
//   b. the Applications card shows the consultation type in words ("In person and video"), not the stored code
//   c. a new patient's footer reads the profile again once the first profile exists (same 112 or 108 line)
//   d. the sign-in page fills the window (no white band under the card on 1440x900)
//   e. the platform admin's Home says how many applications wait and opens them (P4.1: their own Applications page)
//   f. a staff account with no authenticator yet: Google is not linked silently; the enrol screen says what to do
// Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NoAccess } from "./WorkspaceView";
import { Applications, detailText, type ApplicationsApi, type ApplicationRow } from "./admin/Applications";
import { AdminOverview } from "./admin/AdminWorkspace";
import type { Overview } from "./admin/types";
import { SafetyFooter } from "./patient/SafetyFooter";
import type { PatientApi } from "./patient/types";
import { AuthFlow, type AuthSession } from "./auth/AuthScreens";
import type { AccountsApi, SessionTokens, SignInOptions } from "./auth/accountsApi";
import { AUTH_TEXT } from "./auth/authText";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.unstubAllGlobals();
  localStorage.clear();
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
async function rerender(node: React.ReactElement) {
  await act(async () => root!.render(node));
  await flush();
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(id: string) {
  const b = q(id);
  if (!b) throw new Error(`no ${id}`);
  await act(async () => b.click());
  await flush();
}
const DASH = /[\u2013\u2014]/;
const INV = { id: "inv1", tenant_id: "t1", tenant_name: "Dr Meera Practice (synthetic)", role: "doctor", expires_at: "Fri 2026-12-25 6:00 PM CST (UTC-06:00)" };

describe("a. approved applicant: the invitation comes first", () => {
  it("an invitation waiting: Accept is shown and no access-denied notice", async () => {
    const admin = { myInvitations: async () => [INV], acceptInvitation: async () => {} };
    await mount(createElement(NoAccess, { ws: "admin", client: { admin } as never, go: { assign: vi.fn(), reload: vi.fn() } }));
    expect(q("my-invite-accept")).not.toBeNull();
    expect(q("ws-no-access")!.textContent).not.toContain("You have no access");
    expect(q("ws-no-access")!.dataset.waiting).toBe("1");
  });
  it("while the list loads nothing alarming shows; no invitation (or a failed list): the notice as before", async () => {
    let answer: (x: (typeof INV)[]) => void = () => {};
    const admin = { myInvitations: () => new Promise<(typeof INV)[]>((r) => (answer = r)), acceptInvitation: async () => {} };
    await mount(createElement(NoAccess, { ws: "doctor", client: { admin } as never }));
    expect(q("ws-no-access")!.textContent).not.toContain("You have no access");
    await act(async () => answer([]));
    await flush();
    expect(q("ws-no-access")!.textContent).toContain("You have no access to the");
    act(() => root?.unmount());
    el?.remove();
    await mount(createElement(NoAccess, { ws: "doctor", client: { admin: { myInvitations: async () => Promise.reject(new Error("x")) } } as never }));
    expect(q("ws-no-access")!.textContent).toContain("You have no access to the");
    act(() => root?.unmount());
    el?.remove();
    await mount(createElement(NoAccess, { ws: "doctor" }));
    expect(q("ws-no-access")!.textContent).toContain("You have no access to the");
  });
});

describe("b. Applications card: consultation type in words", () => {
  it("online, in person and both read as people say them, in every language, without dashes", async () => {
    expect(detailText("en", "consultation_type", "both")).toBe("In person and video");
    expect(detailText("en", "consultation_type", "online")).toBe("Video");
    expect(detailText("en", "consultation_type", "in_person")).toBe("In person");
    expect(detailText("en", "city", "Hyderabad")).toBe("Hyderabad");
    for (const l of ["te", "hi"] as const) for (const v of ["both", "online", "in_person"]) {
      expect(detailText(l, "consultation_type", v)).not.toBe(v);
      expect(detailText(l, "consultation_type", v)).not.toMatch(DASH);
    }
    const row: ApplicationRow = { id: "a1", kind: "doctor", email: "dr.meera@example.test", details: { full_name: "Dr Meera Synthetic", consultation_type: "both" }, status: "pending", created_at: "2026-12-22" };
    const api: ApplicationsApi = { available: async () => true, list: async () => [row], decide: async () => ({ next: null }) };
    await mount(createElement(Applications, { api, t: "t1", lang: "en" }));
    const card = q("application-a1")!.textContent!;
    expect(card).toContain("In person and video");
    expect(card).not.toContain("both");
  });
});

describe("c. patient footer: the same India line once the first profile exists", () => {
  it("reads the profile country again when the person's profiles change", async () => {
    let country: string | null = null;
    const emergency = vi.fn(async () => ({ country, numbers: country ? ["112", "108"] : [] }));
    const api = { emergency } as unknown as PatientApi;
    await mount(createElement(SafetyFooter, { api, lang: "en", profiles: 0 }));
    expect(q("ws-footer-safety")!.dataset.country).toBe("unknown");
    country = "IN"; // the first profile was saved (in India, the form's default)
    await rerender(createElement(SafetyFooter, { api, lang: "en", profiles: 1 }));
    expect(emergency).toHaveBeenCalledTimes(2);
    expect(q("ws-footer-safety")!.dataset.country).toBe("IN");
    expect(q("ws-footer-emergency")!.textContent).toBe("In an emergency, call 112 or 108 straight away.");
  });
  it("the workspace passes the profile count to the footer", () => {
    const src = readFileSync(resolve(__dirname, "WorkspaceView.tsx"), "utf8");
    expect(src).toContain("profiles={people?.length ?? home?.profiles?.length ?? 0}");
  });
});

describe("d. sign-in page fills the window", () => {
  it("min-h-screen outside the review build (which keeps 40 px for its banner)", async () => {
    const api = { options: async () => OPTS } as unknown as AccountsApi;
    await mount(createElement(AuthFlow, { api, session: fakeSession(), options: OPTS, lang: "en", onLang: () => {}, onSignedIn: () => {} }));
    const main = q("auth-page")!;
    expect(main.className).toContain("min-h-screen");
    expect(main.className).not.toContain("100vh-40px");
  });
});

describe("e. platform admin Home: pending applications", () => {
  const O: Overview = { tenant: { id: "p1", name: "MedBridge platform", kind: "platform", status: "active", is_synthetic: true, parent_name: null }, roles: ["platform_admin"], platform: true, members: 2, open_invites: 0, clinics: 0, doctors: { verified: 0 }, appointments_today: 0, checked_in_today: 0, break_glass_waiting: 0, break_glass_to_review: 0, tenants: 1 };
  const rows = (n: number): ApplicationRow[] => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, kind: "doctor", email: `d${i}@example.test`, details: {}, status: "pending", created_at: "2026-12-22" }));
  it("a count card and a Needs you row that open Applications (P4.1: Directory > Applications, not Platform team)", async () => {
    const onNav = vi.fn();
    const api: ApplicationsApi = { available: async () => true, list: vi.fn(async () => rows(2)), decide: async () => ({ next: null }) };
    await mount(createElement(AdminOverview, { o: O, lang: "en", onNav, apps: api, tenant: "p1" }));
    expect(q("kpi-applications")!.textContent).toContain("2");
    expect(q("adm-needs-applications")!.textContent).toContain("2 applications are waiting for you");
    await click("adm-needs-applications");
    expect(onNav).toHaveBeenCalledWith("applications");
    expect(onNav).not.toHaveBeenCalledWith("members");
    // the count card's button itself (its test id is on the wrapper, so press the button inside it)
    await act(async () => q("kpi-applications")!.querySelector("button")!.click());
    expect(onNav).toHaveBeenLastCalledWith("applications");
    expect(onNav).toHaveBeenCalledTimes(2);
  });
  it("one waiting reads in the singular; none: a zero card and no row; forms off: no card at all", async () => {
    const one: ApplicationsApi = { available: async () => true, list: async () => rows(1), decide: async () => ({ next: null }) };
    await mount(createElement(AdminOverview, { o: O, lang: "en", apps: one, tenant: "p1" }));
    expect(q("adm-needs-applications")!.textContent).toContain("1 application is waiting for you");
    const none: ApplicationsApi = { available: async () => true, list: async () => [], decide: async () => ({ next: null }) };
    await rerender(createElement(AdminOverview, { key: "none", o: O, lang: "en", apps: none, tenant: "p1" }));
    expect(q("kpi-applications")!.textContent).toContain("0");
    expect(q("adm-needs-applications")).toBeNull();
    const off: ApplicationsApi = { available: async () => false, list: vi.fn(async () => []), decide: async () => ({ next: null }) };
    await rerender(createElement(AdminOverview, { key: "off", o: O, lang: "en", apps: off, tenant: "p1" }));
    expect(q("kpi-applications")).toBeNull();
    expect(off.list).not.toHaveBeenCalled();
  });
  it("a clinic's Home never asks for applications", async () => {
    const api: ApplicationsApi = { available: vi.fn(async () => true), list: vi.fn(async () => rows(3)), decide: async () => ({ next: null }) };
    await mount(createElement(AdminOverview, { o: { ...O, platform: false }, lang: "en", apps: api, tenant: "c1" }));
    expect(api.available).not.toHaveBeenCalled();
    expect(q("kpi-applications")).toBeNull();
  });
});

const OPTS: SignInOptions = { google: { enabled: true, client_id: "cid" }, registration: "invite", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false };
const tokens = (mfa: SessionTokens["mfa"]): SessionTokens => ({ access_token: "a", csrf_token: "c", aal: "aal1", mfa });
function fakeSession(): AuthSession {
  return { adopt: () => {}, mfaEnrol: vi.fn(async () => ({ secret: "JBSWY3DPEHPK3PXP" })), mfaVerify: vi.fn(async () => {}) };
}
function googleApi(mfa: SessionTokens["mfa"], googleLink = vi.fn(async () => {})): AccountsApi {
  return {
    options: async () => OPTS,
    googleNonce: async () => ({ nonce: "n1", client_id: "cid" }),
    googleSignIn: async () => ({ kind: "link_required" as const, link: { step: "link_required" as const, link_ticket: "ticket-1", message: "" } }),
    passwordSignIn: async () => ({ kind: "session" as const, tokens: tokens(mfa) }),
    googleLink,
  } as unknown as AccountsApi;
}

describe("f. Google for a staff account with no authenticator yet", () => {
  const signInAfterGoogle = async (api: AccountsApi) => {
    await mount(createElement(AuthFlow, { api, session: fakeSession(), options: OPTS, lang: "en", onLang: () => {}, onSignedIn: vi.fn(), google: vi.fn(async () => "id-token") }));
    await click("auth-google");
    await type("auth-email", "new.doctor@example.test");
    await type("auth-password", "pw-1234567890");
    await click("auth-submit");
  };
  it("no link is tried before enrolment; the enrol screen says to set up the authenticator, then Google again", async () => {
    const link = vi.fn(async () => {});
    await signInAfterGoogle(googleApi("enrol_required", link));
    expect(link).not.toHaveBeenCalled();
    expect(q("auth-enrol-secret")).not.toBeNull();
    expect(q("auth-google-enrol-first")!.textContent).toBe(AUTH_TEXT.googleLinkAfterEnrol[0]);
    for (const v of AUTH_TEXT.googleLinkAfterEnrol) expect(v).not.toMatch(DASH);
  });
  it("an account that already has its authenticator still links after its own sign-in, as before", async () => {
    const link = vi.fn(async () => {});
    await signInAfterGoogle(googleApi("not_required", link));
    expect(link).toHaveBeenCalledWith("ticket-1");
    expect(q("auth-google-enrol-first")).toBeNull();
  });
});
