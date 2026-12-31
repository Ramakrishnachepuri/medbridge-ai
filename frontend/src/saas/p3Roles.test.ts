// @vitest-environment jsdom
// P3 (consolidated assessment 2026-12-28, section 6): one account, several workspaces, on the web side.
//   * My roles lists the workspaces, the paused roles and the doctor and clinic applications with their state
//   * Add a role opens the application; people with two workspaces get the same rows under Switch workspace
//   * Work with Us / Partner with Us with an existing account: the kept application kind (tab only, fixed values)
//   * the clinic owner adds themself as a doctor (fresh identity check, the server's words on a refusal)
// Synthetic @example.test data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SelfDoctorCard } from "./admin/SelfDoctor";
import { isStepUpRoute } from "./auth/stepUpRoutes";
import type { Mine, MyApplication, OnboardingApi } from "./onboarding/api";
import { applyHash, applyKindFrom, dropApplyIntent, peekApplyIntent } from "./shell/applyIntent";
import { roleRows } from "./shell/roles";
import { OPEN_PROFILE_EVENT, openProfileSettings, ProfileSettingsButton } from "./shell/RolesSheet";
import { ROLES_TEXT, rt3 } from "./shell/rolesText";
import { WorkspaceSwitcher } from "./shell/WorkspaceShell";
import { ApiError, type Me, type Membership } from "./types";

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

async function draw(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
}
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const click = (id: string) => act(async () => q(id)!.click());

const PT: Membership = { tenant_id: "t-plat", tenant_name: "MedBridge", tenant_kind: "platform", role: "patient", scope: "tenant" };
const DR: Membership = { tenant_id: "t-solo", tenant_name: "Synthetic practice", tenant_kind: "independent_doctor", role: "doctor", scope: "tenant" };
const ADM: Membership = { tenant_id: "t-clinic", tenant_name: "Synthetic Clinic", tenant_kind: "clinic", role: "tenant_admin", scope: "tenant" };
const me = (ms: Membership[], extra: Partial<Me> = {}): Me => ({
  user_id: "u1",
  display_name: "Asha (synthetic)",
  aal: "aal2",
  mfa_required: false,
  mfa_satisfied: true,
  workspaces: [...new Set(ms.map((m) => (m.role === "patient" ? "patient" : m.role === "doctor" ? "doctor" : "admin")))] as Me["workspaces"],
  memberships: ms,
  ...extra,
});
const app = (kind: "doctor" | "clinic", status: MyApplication["status"], extra: Partial<MyApplication> = {}): MyApplication => ({
  id: `a-${kind}`,
  kind,
  status,
  submitted_at: "2027-01-04T05:30:00.000Z",
  decided_at: null,
  role: null,
  doctor_status: null,
  membership: false,
  invitation_waiting: false,
  ...extra,
});
const mine = (applications: MyApplication[] = [], drafts: Mine["drafts"] = {}): Mine => ({ email: "asha.patient@example.test", mfa_enrolled: false, drafts, applications });
const api = (m: Mine | Error): OnboardingApi => ({
  mine: vi.fn(() => (m instanceof Error ? Promise.reject(m) : Promise.resolve(m))),
  save: vi.fn(async () => undefined),
  submit: vi.fn(async () => undefined),
});

describe("P3 roleRows: what My roles lists", () => {
  it("a patient with no application: the patient workspace open, then Apply for doctor and clinic", () => {
    expect(roleRows(me([PT]), "patient", mine()).map((r) => [r.id, r.state])).toEqual([["patient", "open"], ["apply-doctor", "none"], ["apply-clinic", "none"]]);
  });
  it("without the applications answer (server offers none, or this account may not apply): no application rows", () => {
    expect(roleRows(me([PT]), "patient").map((r) => r.id)).toEqual(["patient"]);
  });
  it("each application kind shows its own state; a rejected or pending one never touches the patient row", () => {
    const rows = roleRows(me([PT]), "patient", mine([app("doctor", "pending"), app("clinic", "rejected")]));
    expect(rows.map((r) => [r.id, r.state])).toEqual([["patient", "open"], ["apply-doctor", "review"], ["apply-clinic", "rejected"]]);
    expect(rows[1].date).toBe("2027-01-04T05:30:00.000Z");
    expect(roleRows(me([PT]), "patient", mine([], { clinic: { details: {}, updated_at: "2027-01-04T05:30:00.000Z" } }))[2].state).toBe("draft");
  });
  it("an approved doctor is a workspace, marked as being verified while two reviewers check the registration", () => {
    const rows = roleRows(me([PT, DR]), "doctor", mine([app("doctor", "approved", { doctor_status: "under_review", membership: true, role: "doctor" })]));
    expect(rows.map((r) => [r.id, r.state, !!r.verifying])).toEqual([["patient", "active", false], ["doctor", "open", true], ["apply-clinic", "none", false]]);
  });
  it("a role the clinic paused is listed as paused, and no Apply is offered for it", () => {
    const rows = roleRows(me([PT], { suspended_roles: [{ tenant_name: "Synthetic practice", role: "doctor" }] }), "patient", mine());
    expect(rows.map((r) => [r.id, r.state])).toEqual([["patient", "open"], ["paused-doctor", "paused"], ["apply-clinic", "none"]]);
    expect(rows[1].clinic).toBe("Synthetic practice");
  });
  it("a clinic admin is offered no clinic application; roles never come from the browser (only the server's list)", () => {
    expect(roleRows(me([ADM]), "clinic_admin", mine()).map((r) => r.id)).toEqual(["clinic_admin", "apply-doctor"]);
    const forged = me([PT], { suspended_roles: [{ role: "platform_admin" }] });
    expect(roleRows(forged, "patient", mine()).some((r) => r.ws === "platform_admin")).toBe(false);
  });
});

describe("P3 apply intent (Work with Us / Partner with Us with an existing account)", () => {
  it("two fixed fragments only, nothing in browser storage", () => {
    expect(applyHash("doctor")).toBe("#apply-doctor");
    expect(applyHash("clinic")).toBe("#apply-clinic");
    expect(applyHash("platform_admin")).toBe("");
    expect(applyHash(undefined)).toBe("");
    expect(applyKindFrom("#apply-clinic")).toBe("clinic");
    for (const h of ["#apply-tenant_admin", "#apply-doctor&x=1", "#/create?t=x", "", "#clinic"]) expect(applyKindFrom(h), h).toBeUndefined();
  });
  it("the workspace page reads it once and takes it out of the address", () => {
    window.history.replaceState(null, "", "/patient.html?x=1#apply-doctor");
    expect(peekApplyIntent()).toBe("doctor");
    dropApplyIntent();
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("?x=1");
    expect(peekApplyIntent()).toBeUndefined();
    window.history.replaceState(null, "", "/patient.html#/create?t=abc");
    dropApplyIntent(); // another page's fragment is left alone
    expect(window.location.hash).toBe("#/create?t=abc");
    window.history.replaceState(null, "", "/");
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });
});

describe("P3 My roles (WS3 N4.1: in Profile and settings) and Switch workspace", () => {
  it("one workspace: My roles lists it, the applications, and Apply opens the form of that kind", async () => {
    const onApply = vi.fn();
    const a = api(mine([app("clinic", "pending")]));
    await draw(createElement(ProfileSettingsButton, { me: me([PT]), current: "patient", api: a, lang: "en", onApply, desktop: false, badgeName: "Patient" }));
    expect(a.mine).not.toHaveBeenCalled(); // read only when the list opens
    expect(q("ws-roles-button")).toBeNull(); // WS3 (N4.1): no My roles button of its own any more
    await click("ws-profile-button");
    await flush();
    expect(a.mine).toHaveBeenCalledTimes(1);
    expect(q("ws-role-patient")!.dataset.state).toBe("open");
    expect(q("ws-role-apply-clinic-state")!.textContent).toBe("Under review");
    expect(q("ws-roles-family")).not.toBeNull();
    await click("ws-role-apply-doctor-action");
    expect(onApply).toHaveBeenCalledWith("doctor");
    expect(q("ws-profile-menu")).toBeNull(); // the sheet closes
  });
  it("Profile and settings: the profile pages open the same sheet (My roles row), with the name and role words for screen readers", async () => {
    await draw(createElement(ProfileSettingsButton, { me: me([PT]), current: "patient", api: api(mine([])), lang: "en", onApply: vi.fn(), desktop: false, badgeName: "Patient" }));
    const b = q("ws-profile-button")!;
    expect(b.textContent).toContain("Profile and settings");
    expect(b.textContent).toContain("Asha (synthetic)");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.className).toContain("min-h-11");
    expect(b.className).toContain("min-w-11");
    expect(OPEN_PROFILE_EVENT).toBe("mb:open-profile");
    await act(async () => openProfileSettings());
    await flush();
    expect(q("ws-profile-menu")).not.toBeNull();
    expect(q("ws-roles")!.textContent).toContain(rt3("en", "rolesButton"));
  });
  it("two workspaces: Profile and settings opens the other workspace from its row; the current one is marked open", async () => {
    const onSwitch = vi.fn();
    await draw(createElement(ProfileSettingsButton, { me: me([PT, DR]), current: "patient", api: api(mine([])), lang: "en", onApply: vi.fn(), onSwitch, desktop: true, badgeName: "Patient" }));
    await click("ws-profile-button");
    await flush();
    expect(q("ws-role-patient")!.dataset.state).toBe("open");
    expect(q("ws-role-patient-open")).toBeNull();
    await click("ws-role-doctor-open");
    expect(onSwitch).toHaveBeenCalledWith("doctor");
    expect(q("ws-profile-menu")).toBeNull();
  });
  it("applications could not be read: the error says so and Try again reads them once more (N17.4)", async () => {
    const mineFn = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(mine([]));
    await draw(createElement(ProfileSettingsButton, { me: me([PT]), current: "patient", api: { mine: mineFn } as unknown as OnboardingApi, lang: "hi", onApply: vi.fn(), desktop: false, badgeName: "Patient" }));
    await click("ws-profile-button");
    await flush();
    expect(q("ws-roles-error")!.textContent).toBe(rt3("hi", "loadFailed"));
    expect(q("ws-roles-retry")!.textContent).toBe(rt3("hi", "tryAgain"));
    await click("ws-roles-retry");
    await flush();
    expect(mineFn).toHaveBeenCalledTimes(2);
    expect(q("ws-roles-error")).toBeNull();
  });
  it("applications closed on the server: a plain line, no Apply buttons; Telugu and Hindi words", async () => {
    await draw(createElement(ProfileSettingsButton, { me: me([PT]), current: "patient", api: api(new ApiError(404, "not_found", "")), lang: "te", onApply: vi.fn(), desktop: false, badgeName: "Patient" }));
    expect(q("ws-profile-button")!.textContent).toContain(rt3("te", "profileButton"));
    await click("ws-profile-button");
    await flush();
    expect(q("ws-roles")!.textContent).toContain(rt3("te", "rolesButton"));
    expect(q("ws-roles-closed")!.textContent).toBe(rt3("te", "closedNote"));
    expect(document.querySelector('[data-testid$="-action"]')).toBeNull();
  });
  it("two workspaces: Switch workspace keeps its rows and points to Profile and settings for the applications (WS3 N4.1)", async () => {
    const onApply = vi.fn();
    const onSwitch = vi.fn();
    const a = api(mine([app("clinic", "rejected")]));
    await draw(createElement(WorkspaceSwitcher, { me: me([PT, DR]), current: "patient", onSwitch, lang: "hi", rolesApi: a, onApply }));
    await click("switch-workspace-button");
    await flush();
    expect(q("switch-to-doctor")).not.toBeNull();
    expect(q("ws-role-apply-clinic")).toBeNull();
    expect(q("switch-roles-in-profile")!.textContent).toBe(rt3("hi", "rolesInProfile"));
    expect(a.mine).not.toHaveBeenCalled();
    expect(onSwitch).not.toHaveBeenCalled();
  });
  it("two workspaces: the application rows (state and Apply again) are in Profile and settings", async () => {
    const onApply = vi.fn();
    await draw(createElement(ProfileSettingsButton, { me: me([PT, DR]), current: "patient", api: api(mine([app("clinic", "rejected")])), lang: "hi", onApply, onSwitch: vi.fn(), desktop: false, badgeName: "Patient" }));
    await click("ws-profile-button");
    await flush();
    expect(q("ws-role-apply-clinic-state")!.textContent).toBe(rt3("hi", "stRejected"));
    expect(q("ws-role-apply-clinic-action")!.textContent).toBe(rt3("hi", "applyAgain"));
    await click("ws-role-apply-clinic-action");
    expect(onApply).toHaveBeenCalledWith("clinic");
  });
  it("no Switch workspace and no rows for one workspace without the roles API (the in-browser demo)", async () => {
    await draw(createElement(WorkspaceSwitcher, { me: me([PT]), current: "patient", onSwitch: vi.fn() }));
    expect(q("switch-workspace")).toBeNull();
  });
});

describe("P3 Add yourself as a doctor of this clinic", () => {
  it("asks for the council and registration number, sends them for this clinic, then offers the doctor workspace", async () => {
    const selfDoctor = vi.fn(async () => ({ status: "under_review" }));
    const go = { assign: vi.fn() };
    await draw(createElement(SelfDoctorCard, { api: { selfDoctor }, tenant: "t-clinic", lang: "en", go }));
    expect(q("self-doctor")!.dataset.state).toBe("offer");
    await click("self-doctor-open");
    await click("self-doctor-add");
    expect(q("self-doctor-error")!.textContent).toBe(rt3("en", "sdNeed"));
    expect(selfDoctor).not.toHaveBeenCalled();
    const type = (id: string, v: string) =>
      act(async () => {
        const i = q(id)!.querySelector("input") ?? (q(id) as HTMLInputElement);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v);
        i.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("self-doctor-council", "SYNTH");
    await type("self-doctor-reg", "SYN-P3-SELF");
    await click("self-doctor-add");
    await flush();
    expect(selfDoctor).toHaveBeenCalledWith("t-clinic", "SYNTH", "SYN-P3-SELF");
    expect(q("self-doctor-done")!.textContent).toContain(rt3("en", "sdDone"));
    await click("self-doctor-go");
    expect(go.assign.mock.calls[0][0]).toMatch(/\/doctor\.html$/);
  });
  it("a refusal shows the server's words; an unconfirmed identity check shows the plain retry line", async () => {
    let n = 0;
    const selfDoctor = vi.fn(async () => {
      n += 1;
      throw n === 1 ? new ApiError(409, "refused", "This person already has that role here.") : new ApiError(403, "step_up_required", "Please enter your authenticator code again.");
    });
    await draw(createElement(SelfDoctorCard, { api: { selfDoctor }, tenant: "t-clinic", lang: "en" }));
    await click("self-doctor-open");
    const set = (id: string, v: string) =>
      act(async () => {
        const i = q(id)!.querySelector("input") ?? (q(id) as HTMLInputElement);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v);
        i.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await set("self-doctor-council", "SYNTH");
    await set("self-doctor-reg", "SYN-1");
    await click("self-doctor-add");
    await flush();
    expect(q("self-doctor-error")!.textContent).toBe("This person already has that role here.");
    await click("self-doctor-add");
    await flush();
    expect(q("self-doctor-error")!.textContent).toBe(rt3("en", "sdFailed"));
  });
  it("needs a fresh identity check: the API client confirms it is you and repeats the call once", () => {
    expect(isStepUpRoute("POST", "/admin/members/self-doctor")).toBe(true);
    expect(isStepUpRoute("GET", "/admin/members/self-doctor")).toBe(false);
  });
});

describe("P3 words", () => {
  it("every new string has English, Telugu and Hindi, the same placeholders, and no em or en dash", () => {
    for (const [k, v] of Object.entries(ROLES_TEXT)) {
      expect(v.every((s) => s.trim().length > 0), k).toBe(true);
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(v[1]), k).toBe(ph(v[0]));
      expect(ph(v[2]), k).toBe(ph(v[0]));
      expect(v.join(" "), k).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
