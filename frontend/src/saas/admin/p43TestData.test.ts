// @vitest-environment jsdom
// P4.3 Platform Admin controlled test-data deletion (admin-lifecycle PLAN.md sections 5 and 7): the Test tag comes
// from the verified-test rule (never from the synthetic mark alone), Delete test data shows only on verified test
// accounts (with a one-line reason while the account is active), only where the server turns it on; the dialog
// shows the preview (every check and the counts), asks for the server's words for that number of accounts in the
// page language and a reason, then deletes, with the authenticator code on step_up_required; the bulk button is
// enabled only when every ticked row can be deleted (at most 10); the retention card; EN/TE/HI with the same keys.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { P43, P43_TABLES } from "./p43Copy";
import { type PlatformAdminApiP43, TEST_CHECKS, TEST_COUNTS, TEST_DELETE_MAX, type TestAccountRow, type TestPreview, canBulkDelete, testDeletePlan, testTag } from "./p43Model";
import { AccountsDirectory, PlatformListView } from "./PlatformLists";
import { RetentionCard, dayWords } from "./PlatformTestData";
import type { PlatformListKind, PlatformListParams, PlatformListResult } from "./platformModel";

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
const q = (id: string, within: ParentNode = document.body) => within.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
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
async function typeIn(id: string, value: string) {
  const input = q(id) as HTMLInputElement | HTMLTextAreaElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const rowOf = (id: string) => document.querySelector(`[data-testid="p41-accounts-row"][data-row-id="${id}"]`) as HTMLElement;

const acct = (id: string, status: string, extra: Partial<TestAccountRow> = {}): TestAccountRow => ({
  id,
  email: `${id}@example.test`,
  display_name: `Person ${id} (synthetic)`,
  status,
  is_synthetic: true,
  created_at: "2026-12-19T11:00:00Z",
  last_sign_in: null,
  roles: [],
  applying: [],
  pilot: null,
  joined: "email",
  protected: false,
  self: false,
  test: "example_test",
  deletable: status === "suspended",
  ...extra,
});
const PHRASES = { en: "DELETE 1 TEST ACCOUNT", te: "1 పరీక్ష ఖాతాలు తొలగించు", hi: "1 परीक्षण खाता हटाएं" };
const checks = (ok = true) => Object.fromEntries(TEST_CHECKS.map((k) => [k, ok])) as TestPreview["accounts"][number]["checks"];
const counts = () => Object.fromEntries(TEST_COUNTS.map((k, i) => [k, i])) as TestPreview["accounts"][number]["counts"];
const preview = (ids: string[], ok = true): TestPreview => ({
  accounts: ids.map((id) => ({ id, basis: "example_test", status: "suspended", verified: true, deletable: ok, checks: checks(true), counts: counts() })),
  rows: ids.length,
  deletable: ok,
  phrases: ids.length === 1 ? PHRASES : { en: `DELETE ${ids.length} TEST ACCOUNTS`, te: `${ids.length} పరీక్ష ఖాతాలు తొలగించు`, hi: `${ids.length} परीक्षण खाते हटाएं` },
  token: ok ? "1999999999.0123456789abcdef0123456789abcdef.sig" : null,
  expires_at: "2026-12-29T10:00:00Z",
});
const STEP = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null };
function fake(rows: TestAccountRow[], on = true, extra: Partial<PlatformAdminApiP43> = {}) {
  const api: PlatformAdminApiP43 = {
    list: vi.fn(async (_t: string, k: PlatformListKind, p: PlatformListParams): Promise<PlatformListResult> => ({ kind: k, status: p.status, items: rows, counts: { total: rows.length }, next_cursor: null, test_deletion: on }) as PlatformListResult),
    lifecycle: vi.fn(),
    testPreview: vi.fn(async (_t: string, ids: string[]) => preview(ids)),
    testDelete: vi.fn(async (_t: string, ids: string[]) => ({ ok: true, deleted: ids.length, counts: {}, left: 0 })),
    ...extra,
  };
  return api;
}
const view = (api: PlatformAdminApiP43, lang: "en" | "te" | "hi" = "en") => createElement(PlatformListView, { api, t: "plat", kind: "accounts", title: "Accounts", testId: "p41-accounts", lang, stepApi: STEP as never, canChange: true });

describe("P4.3 rules (PLAN.md sections 5.2 and 7)", () => {
  it("the Test tag comes from the verified rule only", () => {
    expect(testTag(acct("a", "active"))).toBe("example_test");
    expect(testTag(acct("a", "active", { test: null, is_synthetic: true }))).toBeNull();
  });
  it("Delete test data: hidden unless verified test, blocked while active, never on protected or own accounts", () => {
    expect(testDeletePlan(acct("a", "suspended"))).toEqual({ blocked: null });
    expect(testDeletePlan(acct("a", "active"))).toEqual({ blocked: "needSuspended" });
    expect(testDeletePlan(acct("a", "suspended", { test: null }))).toBeNull();
    expect(testDeletePlan(acct("a", "suspended", { protected: true }))).toBeNull();
    expect(testDeletePlan(acct("a", "suspended", { self: true }))).toBeNull();
  });
  it("bulk delete only when every ticked row can be deleted, 1 to 10 rows", () => {
    expect(canBulkDelete([])).toBe(false);
    expect(canBulkDelete([acct("a", "suspended"), acct("b", "suspended")])).toBe(true);
    expect(canBulkDelete([acct("a", "suspended"), acct("b", "active")])).toBe(false);
    expect(canBulkDelete([acct("a", "suspended"), acct("b", "suspended", { test: null })])).toBe(false);
    expect(canBulkDelete(Array.from({ length: TEST_DELETE_MAX }, (_, i) => acct(`s${i}`, "suspended")))).toBe(true);
    expect(canBulkDelete(Array.from({ length: TEST_DELETE_MAX + 1 }, (_, i) => acct(`s${i}`, "suspended")))).toBe(false);
  });
  it("EN, TE and HI carry the same keys, every check and count has words, and no em or en dash or code", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((x) => `${k}.${x}`) : [k]));
    for (const lang of ["te", "hi"] as const) expect(keys(P43_TABLES[lang]).sort()).toEqual(keys(P43).sort());
    for (const lang of ["en", "te", "hi"] as const) {
      const T = P43_TABLES[lang];
      for (const k of TEST_CHECKS) expect(T.check[k].length).toBeGreaterThan(0);
      for (const k of TEST_COUNTS) expect(T.count[k].length).toBeGreaterThan(0);
      const s = JSON.stringify(T);
      expect(s).not.toMatch(/[\u2013\u2014]/);
      expect(s).not.toMatch(/step_up|adm_|preview_expired|digest/);
    }
  });
  it("a calendar day in plain words in the page language, never ISO", () => {
    expect(dayWords("2027-01-26", "en")).toBe("26 Jan 2027");
    expect(dayWords("2027-01-26", "hi")).not.toMatch(/2027-01-26/);
    expect(dayWords(null)).toBe("");
  });
});

describe("P4.3 on the Accounts list", () => {
  it("shows the Test tag at 14 px from the verified rule, not the old synthetic tag", async () => {
    await mount(view(fake([acct("u1", "active"), acct("u2", "active", { test: null })])));
    expect(q("p43-test-tag", rowOf("u1"))!.textContent).toBe(P43.testTag);
    expect(q("p43-test-tag", rowOf("u1"))!.title).toBe(P43.basis.example_test);
    expect(q("p43-test-tag", rowOf("u1"))!.className).toContain("text-[14px]");
    expect(q("p43-test-tag", rowOf("u2"))).toBeNull();
    expect(rowOf("u2").textContent).not.toContain("Test data");
  });
  it("Delete test data is not offered when the server has it off", async () => {
    await mount(view(fake([acct("u1", "suspended")], false)));
    await press(q("p42-accounts-menu", rowOf("u1")));
    expect(q("p43-act-delete")).toBeNull();
  });
  it("an active test account: the button is disabled with the reason", async () => {
    await mount(view(fake([acct("u1", "active")])));
    await press(q("p42-accounts-menu", rowOf("u1")));
    expect((q("p43-act-delete") as HTMLButtonElement).disabled).toBe(true);
    expect(q("p43-delete-blocked")!.textContent).toBe(P43.needSuspended);
  });
  it("WS3 N16.2: Delete test data says who it is for and that it cannot be undone, unlike Suspend and Archive", async () => {
    await mount(view(fake([acct("u1", "suspended")])));
    await press(q("p42-accounts-menu", rowOf("u1")));
    expect(q("p43-delete-help")!.textContent).toBe(P43.deleteHelp);
    expect(P43.deleteHelp).toContain("This cannot be undone.");
    for (const lang of ["en", "te", "hi"] as const) expect(P43_TABLES[lang].deleteHelp).not.toMatch(/[\u2013\u2014]/);
    expect(new Set((["en", "te", "hi"] as const).map((l) => P43_TABLES[l].deleteHelp)).size).toBe(3);
  });
  it("preview, wrong words, then the delete with a fresh code; the list reloads and says what happened", async () => {
    let first = true;
    const api = fake([acct("u1", "suspended")], true, {
      testDelete: vi.fn(async (_t: string, ids: string[]) => {
        if (first) {
          first = false;
          throw new ApiError(403, "step_up_required", "Please confirm it is you.");
        }
        return { ok: true, deleted: ids.length, counts: {}, left: 0 };
      }),
    });
    await mount(view(api));
    await press(q("p42-accounts-menu", rowOf("u1")));
    await press(q("p43-act-delete"));
    expect(api.testPreview).toHaveBeenCalledWith("plat", ["u1"]);
    expect(q("p43-delete-dialog")!.getAttribute("aria-modal")).toBe("true");
    expect(q("p43-preview-verdict")!.textContent).toBe(P43.previewOk);
    expect(q("p43-preview-counts")!.textContent).toContain(P43.count.patient_profiles);
    expect(q("p43-delete-dialog")!.textContent).toContain(PHRASES.en);
    await typeIn("p43-delete-phrase", "DELETE");
    await typeIn("p43-delete-reason", "synthetic cleanup");
    await press(q("p43-delete-yes"));
    expect(q("p43-delete-phrase-wrong")).not.toBeNull();
    expect(api.testDelete).not.toHaveBeenCalled();
    await typeIn("p43-delete-phrase", PHRASES.en);
    await press(q("p43-delete-yes"));
    expect(api.testDelete).toHaveBeenCalledTimes(1);
    // the authenticator dialog opened; finishing it runs the same delete once more
    expect(q("stepup-dialog")).not.toBeNull();
    await act(async () => {
      const c = q("stepup-code") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(c, "123456");
      c.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      const d = q("stepup-dialog")!;
      ((d.tagName === "FORM" ? d : d.querySelector("form")) as HTMLFormElement).requestSubmit();
    });
    await flush();
    expect(STEP.stepUp).toHaveBeenCalledWith("123456");
    expect(api.testDelete).toHaveBeenCalledTimes(2);
    expect(api.testDelete).toHaveBeenLastCalledWith("plat", ["u1"], preview(["u1"]).token, PHRASES.en, "synthetic cleanup");
    expect(q("p43-delete-dialog")).toBeNull();
    expect(q("p42-accounts-done")!.textContent).toBe(P43.doneOne);
  });
  it("a refused preview: no form, the failing checks are named, only Close", async () => {
    const api = fake([acct("u1", "suspended")], true, {
      testPreview: vi.fn(async (_t: string, ids: string[]) => ({ ...preview(ids, false), accounts: [{ ...preview(ids, false).accounts[0], checks: { ...checks(true), no_real_share: false } }] })),
    });
    await mount(view(api));
    await press(q("p42-accounts-menu", rowOf("u1")));
    await press(q("p43-act-delete"));
    expect(q("p43-preview-verdict")!.textContent).toBe(P43.previewRefused);
    expect(q("p43-preview-failed")!.textContent).toContain(P43.check.no_real_share);
    expect(q("p43-delete-phrase")).toBeNull();
    await press(q("p43-delete-no"));
    expect(q("p43-delete-dialog")).toBeNull();
  });
  it("bulk: enabled only when every ticked row can be deleted; the server's words for 2 accounts in Hindi", async () => {
    const api = fake([acct("u1", "suspended"), acct("u2", "suspended"), acct("u3", "active")]);
    await mount(view(api, "hi"));
    const tick = async (id: string) => press(q("p42-accounts-pick", rowOf(id))!.querySelector("input"));
    await tick("u1");
    await tick("u3");
    expect((q("p43-bulk-delete") as HTMLButtonElement).disabled).toBe(true);
    await tick("u3");
    await tick("u2");
    expect((q("p43-bulk-delete") as HTMLButtonElement).disabled).toBe(false);
    await press(q("p43-bulk-delete"));
    expect(api.testPreview).toHaveBeenCalledWith("plat", ["u1", "u2"]);
    expect(q("p43-delete-dialog")!.textContent).toContain("2 परीक्षण खाते हटाएं");
    expect(q("p43-delete-title")!.textContent).toContain("2");
  });
});

describe("P4.3 retention card", () => {
  it("shows the counts in plain words and runs the sweep with a reason", async () => {
    const api = fake([], true, {
      retention: vi.fn(async () => ({ due: 2, kept: 5, next_end: "2027-02-01", last_run: null })),
      retentionSweep: vi.fn(async () => ({ ok: true, erased: 2 })),
    });
    await mount(createElement(RetentionCard, { api, t: "plat", stepApi: STEP as never, lang: "en" }));
    expect(q("p43-retention-due")!.textContent).toBe("2");
    expect(q("p43-retention-next")!.textContent).toBe("1 Feb 2027");
    expect(q("p43-retention-last")!.textContent).toBe(P43.sweepNever);
    await press(q("p43-retention-run"));
    await typeIn("p43-retention-dialog-reason", "monthly retention sweep");
    await act(async () => (q("p43-retention-dialog")!.querySelector("form") as HTMLFormElement).requestSubmit());
    await flush();
    expect(api.retentionSweep).toHaveBeenCalledWith("plat", "monthly retention sweep");
    expect(q("p43-retention-done")!.textContent).toBe("Retention sweep done: 2 records erased.");
  });
  it("under the Accounts list: drawn only when the list says the server has it on, and never asked for otherwise", async () => {
    const off = fake([acct("a", "suspended")], false, { retention: vi.fn(async () => ({ due: 0, kept: 0, next_end: null, last_run: null })) });
    await mount(createElement(AccountsDirectory, { api: off, t: "plat", title: "Accounts", testId: "p41-accounts", lang: "en", stepApi: STEP as never, canChange: true, retention: true }));
    expect(q("p41-accounts")).not.toBeNull();
    expect(q("p43-retention")).toBeNull();
    expect(off.retention).not.toHaveBeenCalled();
    act(() => root?.unmount());
    el?.remove();
    root = el = null;
    const on = fake([acct("a", "suspended")], true, { retention: vi.fn(async () => ({ due: 1, kept: 3, next_end: null, last_run: null })) });
    await mount(createElement(AccountsDirectory, { api: on, t: "plat", title: "Accounts", testId: "p41-accounts", lang: "en", stepApi: STEP as never, canChange: true, retention: true }));
    expect(q("p43-retention-due")!.textContent).toBe("1");
    expect(on.retention).toHaveBeenCalledTimes(1);
  });
  it("is not drawn where the server has it off", async () => {
    const api = fake([], false, { retention: vi.fn(async () => Promise.reject(new ApiError(404, "not_found", "x"))) });
    await mount(createElement(RetentionCard, { api, t: "plat", stepApi: STEP as never, lang: "en" }));
    expect(q("p43-retention")).toBeNull();
  });
});


describe("WS4 10.16: the monthly retention sweep is run by hand on production", () => {
  it("says when the next monthly sweep is due, or that it is due now", async () => {
    const { nextMonthly } = await import("./PlatformTestData");
    const now = Date.parse("2027-01-01T12:00:00Z");
    expect(nextMonthly(null, now)).toBeNull();
    expect(nextMonthly("not a date", now)).toBeNull();
    expect(nextMonthly("2026-12-20T10:00:00Z", now)).toBe("2027-01-19");
    expect(nextMonthly("2026-11-20T10:00:00Z", now)).toBeNull(); // more than 30 days ago: due now
    for (const lang of ["en", "te", "hi"] as const) {
      expect(P43_TABLES[lang].sweepManual.length).toBeGreaterThan(20);
      expect(P43_TABLES[lang].sweepManual).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
