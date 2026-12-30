// @vitest-environment jsdom
// GAPS (a), requirements audit row P3-5: Work with Us / Partner with Us started with Continue with Google (redirect
// flow). The server keeps the journey ("doctor" or "clinic") with the one-time state and answers it back from
// /auth/google/callback; the workspace page then opens the application as after the email sign-in: on this page
// when it is one of the person's pages without an admin section (or they have none yet), else on their first such
// page, else the patient page. Only the two fixed values are read; nothing comes from the URL. Synthetic data only.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSignIn } from "../WorkspaceApp";
import { pageForApply } from "../signinRoutes";
import type { Me } from "../types";
import { httpAccounts, type Requester, type SignInOptions } from "./accountsApi";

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
  window.history.replaceState(null, "", "/");
});
const flush = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));

const STATE = "gApp_" + "s".repeat(38);
const OPTS: SignInOptions = { google: { enabled: true, client_id: "cid", mode: "redirect" }, registration: "off", password_sign_in: true, password_reset: true, passkeys: { enabled: false, rp_id: null }, google_calendar: false, google_meet: false, video_fallback: "none" };
const TOKENS = { access_token: "at", csrf_token: "cs", aal: "aal1", mfa: "not_required" };
const member = (role: string) => ({ tenant_id: "t1", tenant_name: "Synthetic Clinic", tenant_kind: "clinic", role, scope: "tenant" });
const ME = {
  patient: { user_id: "u1", memberships: [member("patient")], workspaces: ["patient"] },
  doctor: { user_id: "u2", memberships: [member("doctor")], workspaces: ["doctor"] },
  both: { user_id: "u3", memberships: [member("doctor"), member("patient")], workspaces: ["doctor", "patient"] },
  platform: { user_id: "u4", memberships: [member("platform_admin")], workspaces: ["admin"] },
  none: { user_id: "u5", memberships: [], workspaces: [] },
  clinicAdmin: { user_id: "u6", memberships: [member("tenant_admin"), member("family_member")], workspaces: ["admin", "family"] },
} as unknown as Record<string, Me>;

async function open(me: Me, apply: unknown, ws: "patient" | "family" = "patient") {
  window.history.replaceState(null, "", `/${ws}.html?code=one-time-code&state=${STATE}`);
  const calls: string[] = [];
  const client = {
    request: async (_m: string, path: string) => {
      calls.push(path);
      if (path.includes("/auth/options")) return OPTS;
      if (path.includes("/auth/google/callback")) return apply === undefined ? TOKENS : { ...TOKENS, apply };
      return {};
    },
    adopt: vi.fn(),
    mfaEnrol: async () => ({ secret: "S" }),
    mfaVerify: async () => ({}),
    me: vi.fn(async () => me),
  };
  const onDone = vi.fn();
  const go = vi.fn();
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(createElement(WorkspaceSignIn, { client: client as never, ws, onDone, go })));
  for (let i = 0; i < 50 && !onDone.mock.calls.length && !go.mock.calls.length; i++) await flush(10);
  return { calls, onDone, go };
}

describe("Google's return with an application journey", () => {
  it("a new applicant (no page yet) on patient.html: stays, the address gets #apply-doctor, the code is gone", async () => {
    const { onDone, go } = await open(ME.none, "doctor");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#apply-doctor");
    expect(onDone).toHaveBeenCalledWith(ME.none);
    expect(go).not.toHaveBeenCalled();
  });
  it("a patient applying as a clinic stays on patient.html with #apply-clinic", async () => {
    const { onDone, go } = await open(ME.patient, "clinic");
    expect(window.location.hash).toBe("#apply-clinic");
    expect(onDone).toHaveBeenCalledWith(ME.patient);
    expect(go).not.toHaveBeenCalled();
  });
  it("a person with two workspaces is not sent to a role chooser: this page (theirs) opens the application", async () => {
    const { onDone } = await open(ME.both, "clinic");
    expect(window.location.hash).toBe("#apply-clinic");
    expect(onDone).toHaveBeenCalledWith(ME.both);
  });
  it("a doctor returned to patient.html opens doctor.html with the fixed fragment", async () => {
    const { onDone, go } = await open(ME.doctor, "clinic");
    expect(go).toHaveBeenCalledWith("./doctor.html#apply-clinic");
    expect(onDone).not.toHaveBeenCalled();
  });
  it("a clinic admin who is also a family member opens family.html (never the admin section)", async () => {
    const { go } = await open(ME.clinicAdmin, "doctor");
    expect(go).toHaveBeenCalledWith("./family.html#apply-doctor");
  });
  it("a platform admin (admin pages only) gets the patient page, here the page they are on", async () => {
    const { onDone, go } = await open(ME.platform, "doctor");
    expect(window.location.hash).toBe("#apply-doctor");
    expect(onDone).toHaveBeenCalledWith(ME.platform);
    expect(go).not.toHaveBeenCalled();
  });
  it("any other value is ignored: the return routes as before (pageAfterGoogle), no fragment", async () => {
    for (const forged of ["admin", "platform", "#apply-doctor", "doctor ", 1, null]) {
      const { go } = await open(ME.doctor, forged);
      expect(go).toHaveBeenCalledWith("./doctor.html");
      expect(window.location.hash).toBe("");
      act(() => root?.unmount());
      el?.remove();
    }
  });
  it("no journey: unchanged (a patient stays, nothing in the address)", async () => {
    const { onDone } = await open(ME.patient, undefined);
    expect(window.location.hash).toBe("");
    expect(onDone).toHaveBeenCalledWith(ME.patient);
  });
});

describe("pageForApply", () => {
  it("returns only allowlisted pages without an admin section", () => {
    expect(pageForApply(ME.none, "patient")).toBe("/patient.html");
    expect(pageForApply(ME.none, "family")).toBe("/family.html");
    expect(pageForApply(ME.patient, "patient")).toBe("/patient.html");
    expect(pageForApply(ME.patient, "family")).toBe("/patient.html");
    expect(pageForApply(ME.both, "patient")).toBe("/patient.html");
    expect(pageForApply(ME.both, "family")).toBe("/patient.html"); // the fixed DESTINATIONS order (as pageAfterGoogle)
    expect(pageForApply(ME.doctor)).toBe("/doctor.html");
    expect(pageForApply(ME.platform, "patient")).toBe("/patient.html");
    expect(pageForApply(ME.platform)).toBe("/patient.html");
    expect(pageForApply(ME.clinicAdmin, "patient")).toBe("/family.html");
  });
});

describe("accounts client: the journey answered back", () => {
  const h = (answer: unknown): Requester => ({ request: async <T>() => answer as T });
  it("keeps apply only for doctor or clinic, on every kind of answer", async () => {
    expect(await httpAccounts(h({ ...TOKENS, apply: "doctor" })).googleCallback("c", "s")).toEqual({ kind: "session", tokens: TOKENS, apply: "doctor" });
    const step = await httpAccounts(h({ step: "verify", flow_id: "f", methods: ["totp"], reasons: [], expires_in: 600, apply: "clinic" })).googleCallback("c", "s");
    expect(step.kind).toBe("second_step");
    expect(step.apply).toBe("clinic");
    const link = await httpAccounts(h({ step: "link_required", link_ticket: "t", message: "m", apply: "doctor" })).googleCallback("c", "s");
    expect(link.kind === "link_required" && link.apply).toBe("doctor");
    for (const forged of ["admin", "Doctor", "", 7, { x: 1 }]) {
      const r = await httpAccounts(h({ ...TOKENS, apply: forged })).googleCallback("c", "s");
      expect(r).toEqual({ kind: "session", tokens: TOKENS });
    }
  });
});
