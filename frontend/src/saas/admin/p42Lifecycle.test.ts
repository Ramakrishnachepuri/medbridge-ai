// @vitest-environment jsdom
// P4.2 Platform Admin record lifecycle (admin-lifecycle PLAN.md sections 5 and 10): which actions each row offers
// (hidden on protected and own accounts, a one-line reason where a step is missing), the inline row panel, the
// reason dialog with the authenticator code on step_up_required, the bulk archive bar (at most 25 rows, enabled
// only when every ticked row can be archived), View details and View activity, the Archived chip, EN/TE/HI.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { PlatformListView } from "./PlatformLists";
import { P41, P41_TABLES } from "./platformCopy";
import { type AccountActivity, type AccountDetails, type AccountRow, type ApplicationListRow, BULK_MAX, type ClinicListRow, type DoctorListRow, type PlatformAdminApi, type PlatformListKind, type PlatformListParams, type PlatformListResult, type PlatformRow, canBulkArchive, rowLines, rowPlan, tilesFor } from "./platformModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
  vi.unstubAllGlobals();
});
const q = (id: string, within: ParentNode = el!) => within.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const all = (id: string) => [...el!.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
  await flush();
}
async function press(b: HTMLElement | null) {
  if (!b) throw new Error("no such button");
  await act(async () => b.click());
  await flush();
}
const click = (id: string) => press(q(id));
async function typeIn(id: string, value: string) {
  const input = q(id) as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(id: string) {
  await act(async () => (q(id)!.querySelector("form") as HTMLFormElement).requestSubmit());
  await flush();
}
const rowOf = (kind: string, id: string) => el!.querySelector(`[data-testid="p41-${kind}-row"][data-row-id="${id}"]`) as HTMLElement;

const acct = (id: string, status: string, extra: Partial<AccountRow> & { archived?: boolean } = {}): AccountRow & { archived?: boolean } => ({
  id,
  email: `${id}@example.test`,
  display_name: `Person ${id} (synthetic)`,
  status,
  is_synthetic: true,
  created_at: "2026-12-20T05:00:00Z",
  last_sign_in: null,
  roles: [],
  applying: [],
  pilot: null,
  joined: "email",
  protected: false,
  self: false,
  ...extra,
});
const DOC = (status: string, tenant_status = "active"): DoctorListRow => ({ id: `d-${status}-${tenant_status}`, display_name: "Dr Test (synthetic)", tenant_name: "City Clinic", tenant_kind: "clinic", council: null, registration_number: null, status, verified_at: null, paused_at: null, is_synthetic: true, created_at: "2026-12-20T05:00:00Z", tenant_status });
const CLIN = (status: string): ClinicListRow => ({ id: `c-${status}`, kind: "clinic", name: "City Clinic", slug: "city", status, is_synthetic: true, created_at: "2026-12-20T05:00:00Z", parent_name: null, members: 0, doctors: 0 });
const APP = (status: string): ApplicationListRow => ({ id: `a-${status}`, kind: "doctor", email: "a@example.test", name: "Ravi", clinic_name: null, status, created_at: "2026-12-20T05:00:00Z", reviewed_at: null, first_approval: false });
const ids = (kind: PlatformListKind, r: PlatformRow) => rowPlan(kind, r).actions.map((a) => (a.blocked ? `${a.id}:${a.blocked}` : a.id));

describe("P4.2 actions per row (PLAN.md section 5.2)", () => {
  it("accounts: Active can be suspended (archive waits for it), Suspended can be reactivated or archived, Archived only unarchived", () => {
    expect(ids("accounts", acct("u1", "active"))).toEqual(["suspend", "archive:needSuspend"]);
    expect(ids("accounts", acct("u1", "suspended"))).toEqual(["reactivate", "archive"]);
    expect(ids("accounts", acct("u1", "suspended", { archived: true }))).toEqual(["unarchive"]);
    expect(rowPlan("accounts", acct("u1", "active")).views).toBe(true);
    expect(rowPlan("accounts", acct("u1", "active")).selectable).toBe(true);
    expect(rowPlan("accounts", acct("u1", "suspended", { archived: true })).selectable).toBe(false);
  });
  it("protected platform admin and your own account: no action, no checkbox, details and activity still open", () => {
    for (const [r, why] of [[acct("p", "active", { protected: true }), "protected"], [acct("me", "active", { self: true }), "self"]] as const) {
      const plan = rowPlan("accounts", r);
      expect(plan).toMatchObject({ locked: why, actions: [], selectable: false, views: true });
    }
  });
  it("organisations as accounts; doctors archived when rejected, suspended or the practice is closed; applications once decided", () => {
    expect(ids("clinics", CLIN("active"))).toEqual(["suspend", "archive:needSuspend"]);
    expect(ids("clinics", CLIN("suspended"))).toEqual(["reactivate", "archive"]);
    expect(rowPlan("clinics", CLIN("active")).views).toBe(false);
    expect(ids("doctors", DOC("verified"))).toEqual(["archive:needDoctor"]);
    expect(ids("doctors", DOC("under_review"))).toEqual(["archive:needDoctor"]);
    for (const d of [DOC("rejected"), DOC("suspended"), DOC("verified", "suspended")]) expect(ids("doctors", d)).toEqual(["archive"]);
    expect(ids("applications", APP("pending"))).toEqual(["archive:needDecision"]);
    for (const s of ["approved", "rejected"]) expect(ids("applications", APP(s))).toEqual(["archive"]);
    expect(ids("doctors", { ...DOC("rejected"), archived: true })).toEqual(["unarchive"]);
  });
  it("bulk archive is enabled only when every ticked row can be archived, 1 to 25 rows", () => {
    expect(canBulkArchive("accounts", [])).toBe(false);
    expect(canBulkArchive("accounts", [acct("a", "suspended"), acct("b", "suspended")])).toBe(true);
    expect(canBulkArchive("accounts", [acct("a", "suspended"), acct("b", "active")])).toBe(false);
    expect(canBulkArchive("accounts", Array.from({ length: BULK_MAX }, (_, i) => acct(`s${i}`, "suspended")))).toBe(true);
    expect(canBulkArchive("accounts", Array.from({ length: BULK_MAX + 1 }, (_, i) => acct(`s${i}`, "suspended")))).toBe(false);
  });
  it("an archived row says Archived; Inactive counts suspended and archived; every list has the Archived chip in all three languages", () => {
    expect(rowLines("accounts", acct("u1", "suspended", { archived: true })).status).toBe("archived");
    expect(rowLines("accounts", acct("u1", "suspended")).status).toBe("suspended");
    expect(rowLines("applications", { ...APP("rejected"), archived: true }).status).toBe("archived");
    expect(tilesFor("accounts", { total: 9, active: 5, suspended: 2, archived: 2 }).find((x) => x.id === "inactive")!.value).toBe(4);
    for (const lang of ["en", "te", "hi"] as const) {
      const T = P41_TABLES[lang];
      for (const k of ["accounts", "doctors", "clinics", "applications"] as const) {
        expect(Object.keys(T.chips[k]).slice(-2)).toEqual(["archived", "all"]);
        expect(T.chips[k].archived.length).toBeGreaterThan(0);
      }
      expect(T.status.archived.length).toBeGreaterThan(0);
    }
    expect(P41.chips.accounts.archived).toBe("Archived");
  });
  it("the new words carry no em or en dash and no code", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      const s = JSON.stringify(P41_TABLES[lang].life);
      expect(s).not.toMatch(/[\u2013\u2014]/);
      expect(s).not.toMatch(/protected_account|step_up|adm_|owner_terminal/);
    }
  });
});

const STEP = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null };
function fake(kind: PlatformListKind, rows: PlatformRow[], extra: Partial<PlatformAdminApi> = {}) {
  const calls: PlatformListParams[] = [];
  const api: PlatformAdminApi = {
    list: vi.fn(async (_t: string, k: PlatformListKind, p: PlatformListParams): Promise<PlatformListResult> => {
      calls.push(p);
      return { kind: k, status: p.status, items: rows, counts: { total: rows.length, active: rows.length }, next_cursor: null };
    }),
    lifecycle: vi.fn(async () => ({ ok: true, status: "suspended", archived: false, changed: true })),
    bulkArchive: vi.fn(async (_t: string, _k: PlatformListKind, ids: string[]) => ({ ok: true, rows: ids.length, changed: ids.length })),
    ...extra,
  };
  return { api, calls, kind };
}

describe("P4.2 row panel and reason dialog", () => {
  it("only a platform admin gets the actions, and only where the server has the lifecycle routes", async () => {
    const { api } = fake("accounts", [acct("u1", "active")]);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP }));
    expect(all("p42-accounts-menu")).toHaveLength(0);
    expect(all("p42-accounts-pick")).toHaveLength(0);
    act(() => root?.unmount());
    el?.remove();
    root = el = null;
    const { lifecycle: _drop, ...noLife } = api;
    void _drop;
    await mount(createElement(PlatformListView, { api: noLife as PlatformAdminApi, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    expect(all("p42-accounts-menu")).toHaveLength(0);
  });

  it("protected and own rows have no checkbox and their panel has one line and no action", async () => {
    const { api } = fake("accounts", [acct("p", "active", { protected: true }), acct("me", "active", { self: true }), acct("u1", "active")], { details: vi.fn(), activity: vi.fn() });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    expect(q("p42-accounts-pick", rowOf("accounts", "p"))).toBeNull();
    expect(q("p42-accounts-pick", rowOf("accounts", "me"))).toBeNull();
    expect(q("p42-accounts-pick", rowOf("accounts", "u1"))).not.toBeNull();
    await press(q("p42-accounts-menu", rowOf("accounts", "p")));
    expect(q("p42-accounts-locked")!.textContent).toBe(P41.life.protectedLine);
    expect(el!.querySelectorAll('[data-testid^="p42-accounts-act-"]')).toHaveLength(0);
    expect(q("p42-accounts-details")).not.toBeNull();
    await press(q("p42-accounts-menu", rowOf("accounts", "me")));
    // one panel open at a time
    expect(all("p42-accounts-panel")).toHaveLength(1);
    expect(q("p42-accounts-locked")!.textContent).toBe(P41.life.selfLine);
  });

  it("the kebab opens the panel right under its row (aria-expanded), Esc closes it and gives focus back", async () => {
    const { api } = fake("accounts", [acct("u1", "active"), acct("u2", "active")]);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    const menu = q("p42-accounts-menu", rowOf("accounts", "u2"))!;
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(menu.getAttribute("aria-label")).toBe("Actions for Person u2 (synthetic)");
    await press(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    const panel = q("p42-accounts-panel")!;
    expect(rowOf("accounts", "u2").contains(panel)).toBe(true);
    expect(panel.id).toBe(menu.getAttribute("aria-controls"));
    expect(panel.contains(document.activeElement)).toBe(true);
    // Active: Suspend, and Archive shown disabled with the reason
    expect((q("p42-accounts-act-archive") as HTMLButtonElement).disabled).toBe(true);
    expect(q("p42-accounts-blocked")!.textContent).toBe(P41.life.needSuspend);
    await act(async () => panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await flush();
    expect(q("p42-accounts-panel")).toBeNull();
    expect(document.activeElement).toBe(menu);
  });

  it("WS3 N16.2: the open panel says what each of its actions does and how to undo it, in EN, TE and HI", async () => {
    for (const lang of ["en", "te", "hi"] as const) {
      const { api } = fake("accounts", [acct("u1", "suspended")]);
      await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true, lang }));
      await press(q("p42-accounts-menu", rowOf("accounts", "u1"))!);
      const L = P41_TABLES[lang].life;
      expect(q("p42-accounts-help")!.textContent).toContain(L.helpTitle);
      expect(q("p42-accounts-help-reactivate")!.textContent).toBe(`${L.reactivate}: ${L.help.reactivate}`);
      expect(q("p42-accounts-help-archive")!.textContent).toBe(`${L.archive}: ${L.help.archive}`);
      expect(q("p42-accounts-help-suspend")).toBeNull(); // only the actions this row has
      for (const h of Object.values(L.help)) expect(h).not.toMatch(/[\u2013\u2014]/);
      expect(new Set(Object.values(L.help)).size).toBe(4);
    }
    // Suspend and Archive never say they delete; only Delete test data does (p43Copy deleteHelp)
    expect(P41.life.help.suspend).toContain("Nothing is deleted");
    expect(P41.life.help.archive).toContain("Nothing is deleted");
  });

  it("a fresh answer for the same list keeps the open panel and the ticks of rows still on it (e2e: late search answer)", async () => {
    const { api, calls } = fake("accounts", [acct("u1", "suspended"), acct("u2", "suspended")]);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    await press(rowOf("accounts", "u1").querySelector("input[type=checkbox]") as HTMLElement);
    await press(q("p42-accounts-menu", rowOf("accounts", "u2")));
    const n = calls.length;
    const sort = q("p41-accounts-sort") as HTMLSelectElement;
    await act(async () => {
      sort.value = "name";
      sort.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(calls.length).toBe(n + 1);
    expect(rowOf("accounts", "u2").contains(q("p42-accounts-panel"))).toBe(true);
    expect(q("p42-accounts-bulk-count")!.textContent).toBe("1 selected");
  });

  it("Suspend: a reason of 5 to 200 characters, then the authenticator code, then the result line and a fresh list", async () => {
    let n = 0;
    const lifecycle = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new ApiError(403, "step_up_required", "Confirm it is you.");
      return { ok: true, status: "suspended", archived: false, changed: true };
    });
    const { api, calls } = fake("accounts", [acct("u1", "active")], { lifecycle });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    await press(q("p42-accounts-menu", rowOf("accounts", "u1")));
    await click("p42-accounts-act-suspend");
    const dlg = q("p42-accounts-dialog")!;
    expect(dlg.getAttribute("role")).toBe("dialog");
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect(q("p42-accounts-dialog-title")!.textContent).toBe("Suspend Person u1 (synthetic)?");
    expect(document.activeElement).toBe(q("p42-accounts-dialog-reason"));
    await typeIn("p42-accounts-dialog-reason", "abc");
    await submit("p42-accounts-dialog");
    expect(q("p42-accounts-dialog-short")).not.toBeNull();
    expect(document.activeElement).toBe(q("p42-accounts-dialog-reason"));
    expect(lifecycle).not.toHaveBeenCalled();
    await typeIn("p42-accounts-dialog-reason", "  synthetic test account  ");
    await submit("p42-accounts-dialog");
    expect(lifecycle).toHaveBeenCalledWith("p1", "accounts", "u1", "suspend", "synthetic test account");
    expect(q("stepup-dialog")).not.toBeNull();
    const before = calls.length;
    await act(async () => {
      const c = q("stepup-code") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(c, "123456");
      c.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit("stepup-dialog");
    expect(STEP.stepUp).toHaveBeenCalledWith("123456");
    expect(lifecycle).toHaveBeenCalledTimes(2);
    expect(q("p42-accounts-dialog")).toBeNull();
    expect(q("p42-accounts-panel")).toBeNull();
    expect(q("p42-accounts-done")!.textContent).toBe("Person u1 (synthetic) is suspended.");
    expect(q("p42-accounts-done")!.getAttribute("role")).toBe("status");
    expect(calls.length).toBe(before + 1);
  });

  it("a refusal (protected account, wrong state) stays in the dialog in the server's words; Cancel closes it", async () => {
    const lifecycle = vi.fn(async () => {
      throw new ApiError(409, "protected_account", "This platform admin account is protected.");
    });
    const { api } = fake("accounts", [acct("u1", "suspended")], { lifecycle });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    await press(q("p42-accounts-menu", rowOf("accounts", "u1")));
    await click("p42-accounts-act-archive");
    expect(q("p42-accounts-dialog-title")!.textContent).toBe("Archive Person u1 (synthetic)?");
    await typeIn("p42-accounts-dialog-reason", "closing a test account");
    await submit("p42-accounts-dialog");
    expect(q("p42-accounts-dialog-error")!.textContent).toBe("This platform admin account is protected.");
    expect(q("p42-accounts-done")).toBeNull();
    await click("p42-accounts-dialog-no");
    expect(q("p42-accounts-dialog")).toBeNull();
  });

  it("Tab stays inside the dialog", async () => {
    const { api } = fake("accounts", [acct("u1", "suspended")]);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    await press(q("p42-accounts-menu", rowOf("accounts", "u1")));
    await click("p42-accounts-act-reactivate");
    const no = q("p42-accounts-dialog-no")!;
    no.focus();
    await act(async () => no.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(q("p42-accounts-dialog-reason"));
  });
});

describe("P4.2 bulk archive bar", () => {
  it("counts the ticked rows; Archive selected only when every ticked row can be archived; one reason for all", async () => {
    const { api } = fake("accounts", [acct("s1", "suspended"), acct("s2", "suspended"), acct("a1", "active")]);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    expect(q("p42-accounts-bulk")).toBeNull();
    const tick = (id: string) => press(rowOf("accounts", id).querySelector("input[type=checkbox]") as HTMLElement);
    await tick("s1");
    await tick("s2");
    expect(q("p42-accounts-bulk-count")!.textContent).toBe("2 selected");
    expect((q("p42-accounts-bulk-archive") as HTMLButtonElement).disabled).toBe(false);
    await tick("a1");
    expect((q("p42-accounts-bulk-archive") as HTMLButtonElement).disabled).toBe(true);
    expect(q("p42-accounts-bulk")!.textContent).toContain(P41.life.bulkNeed);
    await tick("a1");
    await click("p42-accounts-bulk-archive");
    expect(q("p42-accounts-dialog-title")!.textContent).toBe("Archive 2 records?");
    await typeIn("p42-accounts-dialog-reason", "closing test accounts");
    await submit("p42-accounts-dialog");
    expect(api.bulkArchive).toHaveBeenCalledWith("p1", "accounts", ["s1", "s2"], "closing test accounts");
    expect(q("p42-accounts-done")!.textContent).toBe("2 archived.");
    expect(q("p42-accounts-bulk")).toBeNull();
  });

  it("at most 25 rows can be ticked; Clear empties the selection", async () => {
    const rows = Array.from({ length: BULK_MAX + 1 }, (_, i) => acct(`s${i}`, "suspended"));
    const { api } = fake("accounts", rows);
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    const boxes = [...el!.querySelectorAll('[data-testid="p41-accounts-rows"] input[type=checkbox]')] as HTMLInputElement[];
    expect(boxes).toHaveLength(BULK_MAX + 1);
    for (const b of boxes.slice(0, BULK_MAX)) await press(b);
    expect(q("p42-accounts-bulk-count")!.textContent).toBe("25 selected");
    expect(boxes[BULK_MAX].disabled).toBe(true);
    await click("p42-accounts-bulk-clear");
    expect(q("p42-accounts-bulk")).toBeNull();
    expect(boxes.every((b) => !b.checked && !b.disabled)).toBe(true);
  });
});

describe("P4.2 View details and View activity", () => {
  const D: AccountDetails = {
    id: "u1",
    email: "u1@example.test",
    display_name: "Person u1 (synthetic)",
    status: "suspended",
    is_synthetic: true,
    language: "en",
    created_at: "2026-12-20T05:00:00Z",
    mfa_enrolled: true,
    last_sign_in: null,
    archived_at: null,
    archive_reason: null,
    protected: false,
    self: false,
    roles: [{ role: "patient", tenant_name: "MedBridge platform", tenant_kind: "platform", status: "active" }],
    pilot: null,
    linked: { patient_profiles: 1, doctor_records: 0, applications: 2 },
  };
  it("details show the account summary only; activity shows action, outcome, who and when, and pages", async () => {
    const pages: AccountActivity[] = [
      { items: [{ action: "account.suspend", outcome: "success", occurred_at: "2026-12-29T08:00:00Z", actor: "Platform Admin", by_self: false }], next_cursor: "25" },
      { items: [{ action: "auth.sign_in", outcome: "success", occurred_at: "2026-12-28T08:00:00Z", actor: "Person u1", by_self: true }], next_cursor: null },
    ];
    const activity = vi.fn(async (_t: string, _id: string, cursor?: string) => pages[cursor ? 1 : 0]);
    const details = vi.fn(async () => D);
    const { api } = fake("accounts", [acct("u1", "suspended")], { details, activity });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true }));
    await press(q("p42-accounts-menu", rowOf("accounts", "u1")));
    await click("p42-accounts-details");
    expect(details).toHaveBeenCalledWith("p1", "u1");
    const d = q("p42-details")!;
    expect(d.textContent).toContain("u1@example.test");
    expect(q("p42-details-status")!.textContent).toBe("Suspended");
    expect(d.textContent).toContain("1 patient profiles · 0 doctor records · 2 applications");
    expect(d.textContent).toContain("Set up");
    expect(d.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    await click("p42-accounts-activity");
    expect(q("p42-details")).toBeNull();
    expect(all("p42-activity-row")).toHaveLength(1);
    expect(all("p42-activity-row")[0].textContent).toContain("account.suspend");
    expect(all("p42-activity-row")[0].textContent).toContain("Done · by Platform Admin");
    await click("p42-activity-more");
    expect(activity).toHaveBeenLastCalledWith("p1", "u1", "25");
    expect(all("p42-activity-row")).toHaveLength(2);
    expect(all("p42-activity-row")[1].textContent).toContain("by this account");
    expect(q("p42-activity-more")).toBeNull();
  });
  it("organisations, doctors and applications have no details or activity buttons", async () => {
    const { api } = fake("clinics", [CLIN("suspended")], { details: vi.fn(), activity: vi.fn() });
    await mount(createElement(PlatformListView, { api, t: "p1", kind: "clinics", title: "Organisations", testId: "p41-clinics", stepApi: STEP, canChange: true }));
    await press(q("p42-clinics-menu"));
    expect(q("p42-clinics-details")).toBeNull();
    expect(q("p42-clinics-act-reactivate")).not.toBeNull();
    expect(q("p42-clinics-act-archive")).not.toBeNull();
  });
  it("draws in Telugu and Hindi", async () => {
    for (const lang of ["te", "hi"] as const) {
      const { api } = fake("accounts", [acct("u1", "suspended", { archived: true })]);
      await mount(createElement(PlatformListView, { api, t: "p1", kind: "accounts", title: "Accounts", testId: "p41-accounts", stepApi: STEP, canChange: true, lang }));
      expect(q("p41-accounts-status")!.textContent).toBe(P41_TABLES[lang].status.archived);
      await press(q("p42-accounts-menu"));
      expect(q("p42-accounts-act-unarchive")!.textContent).toBe(P41_TABLES[lang].life.unarchive);
      act(() => root?.unmount());
      el?.remove();
      root = el = null;
    }
  });
});
