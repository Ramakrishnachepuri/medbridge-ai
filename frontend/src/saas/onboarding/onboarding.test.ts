// @vitest-environment jsdom
// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): Google-first doctor and clinic onboarding on the web side.
//   * signin.html?join=doctor|clinic shows "Apply" with a terms tick box only while the server offers onboarding;
//     Continue with Google then sends the intent (redirect and script flows); without ?join nothing changes
//   * a role-less account sees its onboarding workspace instead of the no-access notice; a 404 hides it
//   * the draft is saved, sent with the terms, and the status timeline follows the application
// Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoAccess } from "../WorkspaceView";
import { AuthFlow, type AuthSession } from "../auth/AuthScreens";
import type { AccountsApi, SessionTokens, SignInOptions } from "../auth/accountsApi";
import { joinIntentFrom } from "../auth/join";
import { ApiError, type SaasClient } from "../types";
import type { Mine, OnboardingApi } from "./api";
import { Onboarding } from "./Onboarding";
import { stepsFor } from "./steps";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.unstubAllGlobals();
});
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function render(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await act(async () => {});
}
async function click(id: string) {
  await act(async () => q(id)!.click());
  await act(async () => {});
}
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const OPTS = (over: Partial<SignInOptions> = {}): SignInOptions => ({
  google: { enabled: true, client_id: "cid", mode: "redirect" },
  registration: "off",
  password_sign_in: true,
  password_reset: false,
  passkeys: { enabled: false, rp_id: null },
  google_calendar: false,
  professional_onboarding: true,
  ...over,
});
const tokens = (): SessionTokens => ({ access_token: "a", csrf_token: "c", aal: "aal1", mfa: "not_required" });
function fakeAccounts(over: Partial<AccountsApi> = {}): AccountsApi {
  const no = async () => Promise.reject(new Error("not expected"));
  return {
    options: async () => OPTS(),
    googleNonce: vi.fn(async () => ({ nonce: "n", client_id: "cid" })),
    googleSignIn: vi.fn(async () => ({ kind: "session" as const, tokens: tokens() })),
    googleStart: vi.fn(async () => ({ auth_url: "https://accounts.google.com/o/oauth2/v2/auth?state=" + "s".repeat(43) })),
    googleCallback: no,
    googleLink: no,
    passwordSignIn: no,
    ...over,
  } as unknown as AccountsApi;
}
async function signin(api: AccountsApi, options: SignInOptions, search: string, extra: Record<string, unknown> = {}) {
  const session: AuthSession = { adopt: () => {}, mfaEnrol: vi.fn(async () => ({ secret: "x" })), mfaVerify: vi.fn(async () => {}) } as unknown as AuthSession;
  await render(createElement(AuthFlow, { api, session, options, lang: "en", onLang: () => {}, onSignedIn: vi.fn(), search, navigate: vi.fn(), ...extra }));
}

describe("joining with Google from signin.html?join=", () => {
  it("reads only doctor or clinic from the address", () => {
    expect(joinIntentFrom("?join=doctor")).toBe("doctor");
    expect(joinIntentFrom("?x=1&join=clinic")).toBe("clinic");
    for (const bad of ["", "?join=platform_admin", "?join=DOCTOR", "?joined=doctor"]) expect(joinIntentFrom(bad), bad).toBeUndefined();
  });
  it("shows Apply with a terms tick box, and sends the intent only after the tick (redirect flow)", async () => {
    const api = fakeAccounts();
    await signin(api, OPTS(), "?join=doctor");
    expect(q("auth-join")?.dataset.join).toBe("doctor");
    // P2 (mockup 05): the dedicated doctor screen; its title is the page heading, and it has no password sign-in,
    // no Forgot password and no patient sign-up (owner section 4: too many options on one screen)
    expect(el!.querySelector("h1")!.textContent).toBe("Apply to join MedBridge as a doctor");
    for (const id of ["auth-password", "auth-email", "auth-forgot", "auth-create", "auth-submit"]) expect(q(id), id).toBeNull();
    const button = q("auth-join")!.querySelector("button:not([role=checkbox])") as HTMLButtonElement;
    await act(async () => button.click());
    expect(api.googleStart).not.toHaveBeenCalled();
    await click("auth-join-terms");
    await act(async () => button.click());
    expect(api.googleStart).toHaveBeenCalledWith(true, "", "doctor");
  });
  it("script flow: the intent goes with the Google credential", async () => {
    const api = fakeAccounts();
    await signin(api, OPTS({ google: { enabled: true, client_id: "cid", mode: "script" } }), "?join=clinic", { google: async () => "credential" });
    await click("auth-join-terms");
    const button = q("auth-join")!.querySelector("button:not([role=checkbox])") as HTMLButtonElement;
    await act(async () => button.click());
    await act(async () => {});
    expect(api.googleSignIn).toHaveBeenCalledWith("credential", "", true, "clinic");
  });
  it("M16 UAT-03: Apply with email sends the intent (an applicant account, never a patient); Google was on the step before (P2)", async () => {
    const registerStart = vi.fn(async () => ({ flow_id: "f1", expires_in: 600, message: "" }));
    const api = fakeAccounts({ registerStart } as Partial<AccountsApi>);
    await signin(api, OPTS({ registration: "off" }), "?join=clinic");
    await click("auth-join-email");
    expect(q("auth-join-email-lead")?.dataset.join).toBe("clinic");
    expect(el!.textContent).toContain("Apply to bring your clinic to MedBridge");
    expect(q("auth-invite-only")).toBeNull(); // registration off: the application still opens
    await type("auth-name", "Clinic Synthetic");
    await type("auth-create-email", "clinic.email@example.test");
    await type("auth-create-password", "long-password-1");
    await click("auth-terms");
    const form = q("auth-create-submit")!.closest("form")!;
    await act(async () => void form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => {});
    expect(registerStart).toHaveBeenCalledWith("clinic.email@example.test", "long-password-1", "Clinic Synthetic", "", true, "clinic");
  });
  it("M16 UAT-03: Work with Us > Apply with email (?join=doctor&with=email) opens the email application form", async () => {
    await signin(fakeAccounts(), OPTS(), "?join=doctor&with=email");
    expect(q("auth-join-email-lead")?.dataset.join).toBe("doctor");
    expect(q("auth-create-email")).not.toBeNull();
  });
  it("is not shown when the server does not offer onboarding, without ?join, or without Google", async () => {
    for (const [opts, search] of [[OPTS({ professional_onboarding: false }), "?join=doctor"], [OPTS(), ""], [OPTS({ google: { enabled: false, client_id: null, mode: null } }), "?join=doctor"]] as const) {
      await signin(fakeAccounts(), opts, search);
      expect(q("auth-join")).toBeNull();
      act(() => root?.unmount());
      el?.remove();
    }
    root = el = null;
  });
});

function fakeOnboarding(state: Partial<Mine> = {}, over: Partial<OnboardingApi> = {}) {
  const mine: Mine = { email: "dr.onb@example.test", mfa_enrolled: false, drafts: {}, applications: [], ...state };
  const base = {
    mine: vi.fn(async () => mine),
    save: vi.fn(async (kind: "doctor" | "clinic", details: Record<string, unknown>) => void (mine.drafts = { ...mine.drafts, [kind]: { details, updated_at: "2026-12-23T21:00:00Z" } })),
    submit: vi.fn(async (kind: "doctor" | "clinic") => {
      mine.applications = [{ id: "a1", kind, status: "pending", submitted_at: "2026-12-23T21:01:00Z", decided_at: null, role: null, doctor_status: null, membership: false, invitation_waiting: false }];
      mine.drafts = {};
    }),
  };
  return Object.assign(base, over) as typeof base;
}

describe("the onboarding workspace", () => {
  it("is hidden when the server answers 404 (onboarding off)", async () => {
    const onAvailable = vi.fn();
    await render(createElement(Onboarding, { api: fakeOnboarding({}, { mine: vi.fn(async () => Promise.reject(new ApiError(404, "not_found", ""))) }), onAvailable }));
    expect(q("onb-workspace")).toBeNull();
    expect(onAvailable).toHaveBeenCalledWith(false);
  });
  it("saves the doctor's draft, sends it with the terms, then shows the status", async () => {
    const api = fakeOnboarding();
    await render(createElement(Onboarding, { api }));
    expect(q("onb-workspace")?.dataset.kind).toBe("doctor");
    expect(q("onb-timeline")?.dataset.status).toBe("new");
    await type("onb-full_name", "Dr Onboarda Synthetica");
    await type("onb-qual-degree-0", "MBBS");
    await type("onb-consultation_fee_inr", "500");
    await click("onb-save");
    expect(api.save).toHaveBeenCalledTimes(1);
    const [kind, details] = api.save.mock.calls[0];
    expect(kind).toBe("doctor");
    expect(details).toMatchObject({ full_name: "Dr Onboarda Synthetica", consultation_fee_inr: 500, qualifications: [{ degree: "MBBS", institution: "", year: null }], availability: [{ day: "mon", start: "09:00", end: "13:00" }] });
    expect(q("onb-info")?.textContent).toContain("Saved");
    // sending without the tick is refused on the page; with it, the application goes and the form closes
    await act(async () => (q("onb-submit") as HTMLButtonElement).click());
    await act(async () => {});
    expect(api.submit).not.toHaveBeenCalled();
    expect(q("onb-error")?.textContent).toContain("Terms");
    await click("onb-terms");
    await act(async () => (q("onb-submit") as HTMLButtonElement).click());
    await act(async () => {});
    expect(api.submit).toHaveBeenCalledWith("doctor", true);
    expect(q("onb-form")).toBeNull();
    expect(q("onb-timeline")?.dataset.status).toBe("pending");
    expect(q("onb-step-review")?.dataset.state).toBe("now");
  });
  it("clinic: services and doctors are lists; doctor-only steps are not shown", async () => {
    const api = fakeOnboarding();
    await render(createElement(Onboarding, { api }));
    await click("onb-kind-clinic");
    expect(q("onb-workspace")?.dataset.kind).toBe("clinic");
    expect(q("onb-step-checks")).toBeNull();
    await type("onb-services", "General medicine, Paediatrics");
    await type("onb-doc-name-0", "Dr One Synthetic");
    await click("onb-save");
    expect(api.save.mock.calls[0][1]).toMatchObject({ services: ["General medicine", "Paediatrics"], doctors: [{ name: "Dr One Synthetic", registration_number: "" }] });
  });
  it("the timeline: approval leaves the two-reviewer checks and the authenticator to do", () => {
    const approved = { id: "a", kind: "doctor" as const, status: "approved" as const, submitted_at: "", decided_at: "", role: "doctor", doctor_status: "under_review", membership: true, invitation_waiting: false };
    expect(stepsFor("doctor", approved, false, false).map((s) => [s.id, s.state])).toEqual([["draft", "done"], ["sent", "done"], ["review", "done"], ["checks", "now"], ["mfa", "now"]]);
    expect(stepsFor("doctor", { ...approved, doctor_status: "verified" }, false, true).map((s) => s.state)).toEqual(["done", "done", "done", "done", "done"]);
    expect(stepsFor("doctor", { ...approved, status: "rejected", doctor_status: null }, false, false).find((s) => s.id === "review")?.state).toBe("stopped");
    expect(stepsFor("clinic", undefined, true, false).map((s) => s.id)).toEqual(["draft", "sent", "review", "mfa"]);
  });
});

describe("a role-less account on the no-access page", () => {
  const client = (onboarding: OnboardingApi) => ({ kind: "http", admin: { myInvitations: async () => [], acceptInvitation: async () => {}, onboarding } }) as unknown as SaasClient;
  it("sees its onboarding workspace and not the no-access notice", async () => {
    await render(createElement(NoAccess, { ws: "patient", client: client(fakeOnboarding()), me: { memberships: [] } }));
    expect(q("onb-workspace")).not.toBeNull();
    expect(q("ws-no-access")!.textContent).not.toContain("You have no access");
  });
  it("with onboarding off (404) the notice is back; an account with a role never gets the workspace", async () => {
    await render(createElement(NoAccess, { ws: "patient", client: client(fakeOnboarding({}, { mine: async () => Promise.reject(new ApiError(404, "not_found", "")) })), me: { memberships: [] } }));
    // UAT P1: the invitation list (admin screens' chunk, lazyPart.tsx) answers before the notice can show;
    // on patient.html that chunk loads on first use, so the page shows Loading until it has answered
    for (let i = 0; i < 100 && q("ws-no-access")?.dataset.waiting === "loading"; i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(q("ws-no-access")?.dataset.waiting).toBe("0");
    expect(q("onb-workspace")).toBeNull();
    expect(q("ws-no-access")!.textContent).toContain("You have no access");
    act(() => root?.unmount());
    el?.remove();
    const api = fakeOnboarding();
    await render(createElement(NoAccess, { ws: "doctor", client: client(api), me: { memberships: [{ tenant_id: "t", role: "patient" }] as never } }));
    expect(q("onb-workspace")).toBeNull();
    expect(api.mine).not.toHaveBeenCalled();
  });
});
