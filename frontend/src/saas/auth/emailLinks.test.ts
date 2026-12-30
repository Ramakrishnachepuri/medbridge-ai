// @vitest-environment jsdom
// M10 final, links track: the account email links open a SaaS workspace page (never the site root, the frozen
// v1.1.1 app on production). The page reads #/create/verify?t=, #/forgot/reset?t= or #/recovery/cancel?t= once,
// clears it from the address bar at once and sends the token only in a request body; the confirm and reset
// links get their flow id from the MedBridge tab that asked (same-origin channel, never storage, never the
// token). Also: a doctor invited as staff opens doctor.html after accepting the clinic's invitation.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ApiError } from "../types";
import { WorkspaceSignIn } from "../WorkspaceApp";
import { NoAccess } from "../WorkspaceView";
import { preloadWorkspace } from "../workspaceParts";
import { pageAfterAccept } from "../signinRoutes";
import { AuthFlow } from "./AuthScreens";
import { AUTH_TEXT } from "./authText";
import { answerFlow, askFlow, browserChannel, CHANNEL, type ChannelFactory, emailLinkFromHash, type LinkChannel, purposeOf } from "./emailLink";
import type { AccountsApi, SignInOptions } from "./accountsApi";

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
const render = async (node: React.ReactElement) => {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  return el;
};
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const type = async (id: string, v: string) => {
  const i = q(id) as HTMLInputElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(i, v);
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = async (id: string) => act(async () => q(id)!.click());
const flush = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
/** askFlow from a test "tab", inside act (the answering screen updates when it answers). */
const ask = async (purpose: "register" | "reset", ms: number, open: ChannelFactory) => {
  let got: string | undefined;
  await act(async () => {
    got = await askFlow(purpose, ms, open);
  });
  return got;
};
const until = async (id: string, tries = 40) => {
  for (let i = 0; i < tries && !q(id); i++) await flush(10);
  return q(id);
};

const TOKEN = "L1nk_" + "a".repeat(27); // like secrets.token_urlsafe(24)
const FLOW = "0f8fad5b-d9cb-469f-a165-70867728950e";

/** An in-memory BroadcastChannel bus: every channel but the sender gets each message; every message is kept. */
function bus() {
  const chans = new Set<LinkChannel>();
  const sent: unknown[] = [];
  const open = (): LinkChannel => {
    const ch: LinkChannel = {
      onmessage: null,
      postMessage(m) {
        sent.push(m);
        for (const o of chans) if (o !== ch) queueMicrotask(() => o.onmessage?.({ data: m }));
      },
      close() {
        chans.delete(ch);
      },
    };
    chans.add(ch);
    return ch;
  };
  return { open, sent, size: () => chans.size };
}

describe("reading the link from the page address", () => {
  it("reads only the three fixed paths with a plausible token", () => {
    expect(emailLinkFromHash(`#/create/verify?t=${TOKEN}`)).toEqual({ kind: "verify", token: TOKEN });
    expect(emailLinkFromHash(`#/forgot/reset?t=${TOKEN}`)).toEqual({ kind: "reset", token: TOKEN });
    expect(emailLinkFromHash(`#/recovery/cancel?t=${TOKEN}`)).toEqual({ kind: "recovery_cancel", token: TOKEN });
    for (const h of [
      "",
      "#",
      `#/create?t=${TOKEN}`, // the invitation (inviteFromHash), not this
      `#/staff/reset?t=${TOKEN}`, // SetupAccount
      `#/setup?t=${TOKEN}`,
      `#/create/verify?t=short`,
      `#/create/verify?t=${TOKEN}&next=https://evil.example`,
      `#/create/verify?x=${TOKEN}`,
      `#/forgot/reset?t=${TOKEN}#x`,
      `#/recovery/cancel?t=${"a".repeat(201)}`,
      `#/recovery/cancel?t=${TOKEN.replace("_", "%2F")}`,
      `#/__proto__?t=${TOKEN}`,
      `#//forgot/reset?t=${TOKEN}`,
      `?t=${TOKEN}`,
    ])
      expect(emailLinkFromHash(h), h).toBeUndefined();
    expect(purposeOf("verify")).toBe("register");
    expect(purposeOf("reset")).toBe("reset");
    expect(purposeOf("recovery_cancel")).toBeUndefined();
  });
  it("the sign-in screens and the link module never touch the address bar or browser storage themselves", () => {
    for (const f of ["auth/emailLink.ts", "auth/AuthScreens.tsx"]) {
      const src = readFileSync(join(import.meta.dirname, "..", f), "utf8");
      for (const banned of ["location.hash", "location.href", "replaceState", "pushState", "localStorage", "sessionStorage", "indexedDB", "document.referrer", "document.cookie"]) expect(src, `${f} uses ${banned}`).not.toContain(banned);
    }
  });
});

describe("the flow id comes from the tab that asked", () => {
  it("only the tab showing that kind of flow answers, and the token is never on the channel", async () => {
    const b = bus();
    const asked = vi.fn();
    const stop = answerFlow("reset", FLOW, asked, b.open);
    expect(await askFlow("register", 50, b.open)).toBeUndefined(); // a reset flow does not answer a confirm link
    expect(await askFlow("reset", 500, b.open)).toBe(FLOW);
    expect(asked).toHaveBeenCalledTimes(1);
    stop();
    expect(await askFlow("reset", 50, b.open)).toBeUndefined(); // stopped: nobody answers
    expect(JSON.stringify(b.sent)).not.toContain(TOKEN);
    expect(b.size()).toBe(0); // every channel is closed
  });
  it("forged answers are ignored: wrong request id, not a flow id, wrong purpose", async () => {
    const b = bus();
    const evil = b.open();
    evil.onmessage = (e) => {
      const d = e.data as { id: string };
      evil.postMessage({ type: "flow", purpose: "reset", id: "someone-else", flow_id: FLOW });
      evil.postMessage({ type: "flow", purpose: "reset", id: d.id, flow_id: "../../x" });
      evil.postMessage({ type: "flow", purpose: "register", id: d.id, flow_id: FLOW });
    };
    expect(await askFlow("reset", 80, b.open)).toBeUndefined();
    evil.close();
    // an ask with a malformed request id gets no answer
    const got: unknown[] = [];
    const stop = answerFlow("reset", FLOW, () => {}, b.open);
    const probe = b.open();
    probe.onmessage = (e) => got.push(e.data);
    probe.postMessage({ type: "ask", purpose: "reset", id: "<script>" });
    await flush(5);
    expect(got).toEqual([]);
    stop();
    probe.close();
    // a non-uuid flow id is never offered
    const before = b.size();
    expect(answerFlow("reset", "not-a-flow", () => {}, b.open)).toBeTypeOf("function");
    expect(b.size()).toBe(before);
  });
  it("works over the browser's own BroadcastChannel between two pages", async () => {
    expect(CHANNEL).toBe("medbridge-email-link");
    const stop = answerFlow("register", FLOW, () => {}, browserChannel);
    expect(await askFlow("register", 1000, browserChannel)).toBe(FLOW);
    stop();
  });
});

const OPTS: SignInOptions = {
  google: { enabled: false, client_id: null, mode: null },
  registration: "public",
  password_sign_in: true,
  password_reset: true,
  patient_onboarding: true,
  passkeys: { enabled: false, rp_id: null },
  google_calendar: false,
  google_meet: false,
  video_fallback: "none",
} as unknown as SignInOptions;
const TOKENS = { access_token: "at", token_type: "bearer", expires_in: 900, aal: "aal1", mfa: "not_required" };
type Call = [string, string, unknown];
const fakeClient = (calls: Call[], answer: (path: string, body: unknown) => unknown = () => ({})) => ({
  request: async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    if (path.includes("/auth/options")) return OPTS;
    return answer(path, body);
  },
  adopt: vi.fn(),
  mfaEnrol: async () => ({ secret: "S" }),
  mfaVerify: async () => ({}),
  me: async () => ({ user_id: "u1", memberships: [], workspaces: ["patient"] }),
});

describe("the page a link opens (WorkspaceSignIn)", () => {
  it("confirm link: the fragment leaves the address bar at once, the asking tab gives the flow, the token goes only in the body", async () => {
    const calls: Call[] = [];
    const stop = answerFlow("register", FLOW, () => {}, browserChannel); // the tab where the person asked
    window.history.replaceState(null, "", `/patient.html#/create/verify?t=${TOKEN}`);
    const done = vi.fn();
    const client = fakeClient(calls, (path) => (path.includes("/auth/register/verify") ? TOKENS : {}));
    await render(createElement(WorkspaceSignIn, { client: client as never, ws: "patient", onDone: done }));
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/patient.html");
    for (let i = 0; i < 50 && !done.mock.calls.length; i++) await flush(10);
    stop();
    expect(done).toHaveBeenCalledTimes(1);
    expect(client.adopt).toHaveBeenCalledWith(TOKENS);
    const withToken = calls.filter((c) => JSON.stringify(c).includes(TOKEN));
    expect(withToken).toEqual([["POST", "/auth/register/verify", { flow_id: FLOW, code: "", link: TOKEN }]]);
    expect(calls.every(([, p]) => !p.includes(TOKEN))).toBe(true); // never in a URL
  });
  it("reset link: the asking tab gives the flow, then a new password is set with the link (no code to type)", async () => {
    const calls: Call[] = [];
    const stop = answerFlow("reset", FLOW, () => {}, browserChannel);
    window.history.replaceState(null, "", `/family.html#/forgot/reset?t=${TOKEN}`);
    await render(createElement(WorkspaceSignIn, { client: fakeClient(calls, (p) => (p.includes("/password/reset") ? { ok: true } : {})) as never, ws: "family", onDone: () => {} }));
    expect(window.location.hash).toBe("");
    expect(await until("auth-reset-screen")).not.toBeNull();
    stop();
    expect(q("auth-reset-code")).toBeNull();
    expect(q("auth-info")!.textContent).toBe(AUTH_TEXT.linkReady[0]);
    await type("auth-new-password", "Brand new pass 2026");
    await type("auth-new-password2", "Brand new pass 2026");
    await press("auth-reset-submit");
    await flush();
    expect(q("auth-reset-done")).not.toBeNull();
    expect(calls.filter((c) => JSON.stringify(c).includes(TOKEN))).toEqual([
      ["POST", "/auth/password/reset", { flow_id: FLOW, code: "", link: TOKEN, new_password: "Brand new pass 2026", totp_code: "", lost_factor: false }],
    ]);
  });
  it("recovery cancel link: one press cancels, the token goes only in the body", async () => {
    const calls: Call[] = [];
    window.history.replaceState(null, "", `/patient.html#/recovery/cancel?t=${TOKEN}`);
    await render(createElement(WorkspaceSignIn, { client: fakeClient(calls, () => ({ ok: true })) as never, ws: "patient", onDone: () => {} }));
    expect(window.location.hash).toBe("");
    expect(await until("auth-rec-cancel-screen")).not.toBeNull();
    expect(calls.some((c) => JSON.stringify(c).includes(TOKEN))).toBe(false); // nothing is sent before the press
    await press("auth-rec-cancel");
    await flush();
    expect(q("auth-rec-cancelled")).not.toBeNull();
    expect(calls.filter((c) => JSON.stringify(c).includes(TOKEN))).toEqual([["POST", "/auth/recovery/cancel", { token: TOKEN }]]);
  });
  it("an unrelated fragment is left alone and opens the usual sign-in", async () => {
    window.history.replaceState(null, "", "/patient.html#/forgot/reset?t=bad");
    await render(createElement(WorkspaceSignIn, { client: fakeClient([]) as never, ws: "patient", onDone: () => {} }));
    await flush();
    expect(window.location.hash).toBe("#/forgot/reset?t=bad");
    expect(q("auth-signin")).not.toBeNull();
  });
});

const api = (over: Partial<AccountsApi> = {}) =>
  ({
    registerVerify: vi.fn(async () => TOKENS),
    reset: vi.fn(async () => ({ ok: true })),
    recoveryCancel: vi.fn(async () => {}),
    registerStart: vi.fn(async () => ({ flow_id: FLOW, expires_in: 600, message: "" })),
    forgot: vi.fn(async () => ({ flow_id: FLOW, expires_in: 600, message: "" })),
    ...over,
  }) as unknown as AccountsApi;
const session = () => ({ adopt: vi.fn(), mfaEnrol: async () => ({ secret: "S" }), mfaVerify: async () => {} });

describe("the link screens (AuthFlow)", () => {
  it("with no tab to answer, the person is told to open the link where they asked, in all three languages", async () => {
    const b = bus();
    const a = api();
    await render(createElement(AuthFlow, { api: a, session: session(), options: OPTS, lang: "te", onLang: () => {}, onSignedIn: () => {}, emailLink: { kind: "verify", token: TOKEN }, linkChannel: b.open, linkWaitMs: 30 }));
    expect(q("auth-link-wait")!.textContent).toBe(AUTH_TEXT.linkOpening[1]);
    expect(await until("auth-link-elsewhere-screen")).not.toBeNull();
    expect(q("auth-link-elsewhere-body")!.textContent).toBe(AUTH_TEXT.linkElsewhere[1]);
    expect(a.registerVerify).not.toHaveBeenCalled();
    await press("auth-back");
    expect(q("auth-signin")).not.toBeNull();
  });
  it("a used or expired link says so on the sign-in screen", async () => {
    const b = bus();
    const stop = answerFlow("register", FLOW, () => {}, b.open);
    const a = api({ registerVerify: vi.fn(async () => Promise.reject(new ApiError(400, "code_expired", "x"))) });
    await render(createElement(AuthFlow, { api: a, session: session(), options: OPTS, lang: "en", onLang: () => {}, onSignedIn: () => {}, emailLink: { kind: "verify", token: TOKEN }, linkChannel: b.open, linkWaitMs: 500 }));
    expect(await until("auth-signin-error")).not.toBeNull();
    stop();
    expect(a.registerVerify).toHaveBeenCalledWith(FLOW, { link: TOKEN });
  });
  it("the tab that asked answers while it shows the confirm code screen, and says the link was opened elsewhere", async () => {
    const b = bus();
    await render(createElement(AuthFlow, { api: api(), session: session(), options: OPTS, lang: "hi", onLang: () => {}, onSignedIn: () => {}, linkChannel: b.open }));
    await press("auth-create");
    await type("auth-create-email", "new.one@example.test");
    await type("auth-create-password", "long-password-1");
    await press("auth-terms");
    await press("auth-create-submit");
    await flush();
    expect(q("auth-verify-screen")).not.toBeNull();
    expect(await ask("reset", 30, b.open)).toBeUndefined(); // not a reset flow
    expect(await ask("register", 500, b.open)).toBe(FLOW);
    await flush();
    expect(q("auth-link-elsewhere")!.textContent).toBe(AUTH_TEXT.linkOpenedElsewhere[2]);
  });
  it("the tab that asked for a reset answers on the 'check your email' screen", async () => {
    const b = bus();
    await render(createElement(AuthFlow, { api: api(), session: session(), options: OPTS, lang: "en", onLang: () => {}, onSignedIn: () => {}, linkChannel: b.open }));
    await press("auth-forgot");
    await type("auth-forgot-email", "asha.patient@example.test");
    await press("auth-forgot-submit");
    await flush();
    expect(q("auth-sent-screen")).not.toBeNull();
    expect(await ask("reset", 500, b.open)).toBe(FLOW);
    await flush();
    expect(q("auth-link-elsewhere")).not.toBeNull();
  });
  it("the new words are in English, Telugu and Hindi, different scripts, with no dashes", () => {
    for (const k of ["linkOpening", "linkElsewhereTitle", "linkElsewhere", "linkOpenedElsewhere", "linkReady", "recCancelTitle", "recCancelBody", "recCancelBtn", "recCancelled", "recCancelledShort"] as const) {
      const [en, te, hi] = AUTH_TEXT[k];
      expect(en && te && hi, k).toBeTruthy();
      expect(new Set([en, te, hi]).size, k).toBe(3);
      expect(te, k).toMatch(/[\u0C00-\u0C7F]/);
      expect(hi, k).toMatch(/[\u0900-\u097F]/);
      for (const v of [en, te, hi]) expect(v, k).not.toMatch(/[\u2013\u2014]/);
    }
  });
  it("buttons on the link screens keep 44 px tap targets", async () => {
    await render(createElement(AuthFlow, { api: api(), session: session(), options: OPTS, lang: "en", onLang: () => {}, onSignedIn: () => {}, emailLink: { kind: "recovery_cancel", token: TOKEN } }));
    expect(q("auth-rec-cancel")!.className).toMatch(/min-h-(11|\[44px\]|12)/);
    expect(q("auth-back")!.className).toMatch(/min-h-(11|\[44px\]|12)/);
  });
});

describe("accepting a clinic invitation on a workspace page", () => {
  it("opens the accepted role's own page, or reloads when it is this page", () => {
    expect(pageAfterAccept("doctor", "admin")).toBe("/doctor.html");
    expect(pageAfterAccept("tenant_admin", "admin")).toBeUndefined();
    expect(pageAfterAccept("front_desk", "admin")).toBeUndefined(); // other staff roles work on admin.html
    expect(pageAfterAccept("patient", "admin")).toBe("/patient.html");
    expect(pageAfterAccept("tenant_admin", "doctor")).toBe("/admin.html#clinic");
    for (const r of ["__proto__", "constructor", "https://evil.example/", "//evil", ""]) expect(pageAfterAccept(r, "admin")).toBeUndefined();
  });
  it("a doctor invited as staff opens doctor.html after Accept instead of reloading admin.html", async () => {
    const accept = vi.fn(async () => {});
    const admin = { myInvitations: async () => [{ id: "inv1", tenant_id: "t1", tenant_name: "Sunrise Clinic (synthetic)", role: "doctor", expires_at: "2026-12-26T00:00:00Z" }], acceptInvitation: accept };
    const go = { assign: vi.fn(), reload: vi.fn() };
    await preloadWorkspace("admin"); // UAT P1: the admin screens' chunk, as admin.html starts it before the first paint
    await render(createElement(NoAccess, { ws: "admin", client: { admin } as never, go }));
    // UAT P1: the invitation list is in the admin screens' chunk (lazyPart.tsx); wait until it has drawn
    expect(await until("my-invite-accept")).not.toBeNull();
    await press("my-invite-accept");
    await flush();
    expect(accept).toHaveBeenCalledWith("inv1");
    expect(go.assign).toHaveBeenCalledWith("./doctor.html");
    expect(go.reload).not.toHaveBeenCalled();
  });
  it("a clinic admin invitation accepted on admin.html reloads admin.html", async () => {
    const admin = { myInvitations: async () => [{ id: "inv2", tenant_id: "t1", tenant_name: "Sunrise Clinic (synthetic)", role: "tenant_admin", expires_at: "2026-12-26T00:00:00Z" }], acceptInvitation: async () => {} };
    const go = { assign: vi.fn(), reload: vi.fn() };
    await preloadWorkspace("admin"); // UAT P1: the admin screens' chunk, as admin.html starts it before the first paint
    await render(createElement(NoAccess, { ws: "admin", client: { admin } as never, go }));
    // UAT P1: the invitation list is in the admin screens' chunk (lazyPart.tsx); wait until it has drawn
    expect(await until("my-invite-accept")).not.toBeNull();
    await press("my-invite-accept");
    await flush();
    expect(go.reload).toHaveBeenCalledTimes(1);
    expect(go.assign).not.toHaveBeenCalled();
  });
});
