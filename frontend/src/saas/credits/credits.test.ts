// @vitest-environment jsdom
// P5.C web app: the credits feature is read from GET /auth/options (once per client; nothing else is asked while it is
// off, and the demo without HTTP never asks); the client calls the right routes; dates are plain words in India time;
// My credits and plan shows the balance, the plan at ₹0, Buy credits disabled with "payments off", credits that end
// soon, what never needs credits, what uses credits and the history; the Platform Admin pricing screen draws nothing
// while credits are off, lists the price lists, offers Approve only to a second admin, opens the code dialog on
// step_up_required, refuses numbers out of range, keeps the never-blocked actions at 0, and every button is 44 px.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../types";
import { type CreditBalance, type CreditMove, CreditsApi, creditsFor, creditsOn, PricingApi, type PricingConfig, type PricingVersion, type Subscription, type Transport } from "./api";
import { actionText, costText, creditsText, draftFrom, editOf, moveText, plainDate, pricedActions, rupees, wholeNumber } from "./logic";
import { MyCredits } from "./MyCredits";
import { PricingAdmin } from "./PricingAdmin";
import { FamilyProfile } from "../family/FamilyWorkspace";
import { CR, ct } from "./text";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PLATFORM = "00000000-0000-0000-0000-000000000001";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.scrollTo = () => undefined;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const qa = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => await Promise.resolve());
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await flush();
};
const type = async (el: HTMLElement | null, v: string) => {
  expect(el).not.toBeNull();
  const input = el as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};

const CONFIG: PricingConfig = {
  currency: "INR",
  registration_credits: 50,
  registration_expiry_days: 365,
  monthly_allowance: 30,
  daily_allowance: 0,
  promo_expiry_days: 90,
  low_credit_threshold: 5,
  actions: { report_analysis: 2, prescription_read: 1, medicine_photo: 1, advanced_voice: 1, ask_library: 1, message_doctor: 0, emergency_guidance: 0, safety_info: 0, records_access: 0, booking: 0 },
  never_blocked: ["emergency_guidance", "safety_info", "records_access", "booking"],
  plans: { b2c_free: { kind: "individual", price_paise: 0, monthly_allowance: 30 }, b2c_family_free: { kind: "family", price_paise: 0, monthly_allowance: 60, members: 6 } },
  topup_packs: [{ code: "pack_50", credits: 50, price_paise: 0 }],
  referral: { enabled: false, referrer_credits: 0, referred_credits: 0 },
};
const BALANCE: CreditBalance = {
  balance: 48,
  account: "user",
  plan: "b2c_free",
  plan_kind: "individual",
  monthly_allowance: 30,
  low: false,
  low_threshold: 5,
  expiring: [{ credits: 20, expires_at: "2027-01-31T18:30:00Z", source: "allowance" }],
  prices: CONFIG.actions,
  never_blocked: CONFIG.never_blocked,
  free: true,
  pricing_version: 1,
  payments: "mock_test_mode",
};
const MOVES: CreditMove[] = [
  { id: "j3", kind: "usage", action: "report_analysis", credits: -2, account: "user", patient_id: null, created_at: "2026-12-29T05:00:00Z", refund_of: null, refunded: false, expires_at: null },
  { id: "j2", kind: "allowance", action: null, credits: 30, account: "user", patient_id: null, created_at: "2026-12-01T00:00:00Z", refund_of: null, refunded: false, expires_at: "2027-01-31T18:30:00Z" },
  { id: "j1", kind: "registration", action: null, credits: 50, account: "user", patient_id: null, created_at: "2026-11-30T12:00:00Z", refund_of: null, refunded: false, expires_at: "2027-11-30T12:00:00Z" },
];
const SUB: Subscription = {
  current: { plan_code: "b2c_free", kind: "individual", status: "default", price_paise: 0 },
  plans: [{ code: "b2c_free", name: "Free", kind: "individual", price_paise: 0, monthly_allowance: 30, members: null }],
  free: true,
  paid_plans: false,
};

function fakeTransport(answers: Record<string, unknown | ((body: unknown) => unknown)>) {
  const calls: { method: string; path: string; body?: unknown; tenant?: string }[] = [];
  const t: Transport = {
    request: async <T>(method: string, path: string, body?: unknown, tenant?: string): Promise<T> => {
      calls.push({ method, path, body, tenant });
      const a = answers[`${method} ${path}`];
      if (a === undefined) throw new ApiError(404, "not_found", "not found");
      const v = typeof a === "function" ? (a as (b: unknown) => unknown)(body) : a;
      if (v instanceof Error) throw v;
      return v as T;
    },
  };
  return { t, calls };
}

describe("credits feature from GET /auth/options", () => {
  it("is on only when the options say credits: true, and asks once per client", async () => {
    const on = fakeTransport({ "GET /auth/options": { credits: true } });
    expect(await creditsOn(on.t)).toBe(true);
    expect(await creditsOn(on.t)).toBe(true);
    expect(on.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /auth/options"]);
    const off = fakeTransport({ "GET /auth/options": { records_library: true } });
    expect(await creditsOn(off.t)).toBe(false);
    const falseFlag = fakeTransport({ "GET /auth/options": { credits: false } });
    expect(await creditsOn(falseFlag.t)).toBe(false);
    const broken = fakeTransport({});
    expect(await creditsOn(broken.t)).toBe(false);
  });
  it("is off for a client without HTTP (the in-browser demo), with no client at all", async () => {
    expect(await creditsOn({})).toBe(false);
    expect(await creditsOn(null)).toBe(false);
    expect(creditsFor({}, PLATFORM)).toBeUndefined();
  });
});

describe("the credits client", () => {
  it("calls the person's routes on the platform tenant", async () => {
    const f = fakeTransport({ "GET /credits/balance": BALANCE, "GET /credits/transactions?limit=50": { items: MOVES }, "GET /subscriptions": SUB });
    const api = new CreditsApi(f.t, PLATFORM);
    expect((await api.balance()).balance).toBe(48);
    expect(await api.history()).toHaveLength(3);
    expect((await api.subscription()).current.price_paise).toBe(0);
    expect(f.calls.every((c) => c.tenant === PLATFORM && c.method === "GET")).toBe(true);
  });
  it("calls the Platform Admin pricing routes", async () => {
    const f = fakeTransport({
      "GET /admin/pricing/versions": { items: [] },
      "POST /admin/pricing/versions": { id: "v2", version: 2, status: "draft" },
      "POST /admin/pricing/versions/v%2F2/approve": { id: "v/2", version: 2, status: "live", retired: 1 },
    });
    const api = new PricingApi(f.t);
    expect(await api.versions(PLATFORM)).toEqual([]);
    await api.create(PLATFORM, CONFIG, "note");
    expect(f.calls[1].body).toEqual({ config: CONFIG, note: "note" });
    expect((await api.approve(PLATFORM, "v/2")).status).toBe("live");
  });
});

describe("words and numbers", () => {
  it("dates are plain words in India time", () => {
    expect(plainDate("2027-01-31T18:30:00Z", "en")).toBe("1 February 2027"); // midnight in India
    expect(plainDate("2027-01-31T18:29:00Z", "en")).toBe("31 January 2027");
    for (const l of ["te", "hi"] as const) expect(plainDate("2027-01-12T06:00:00Z", l)).toMatch(/2027/);
    expect(plainDate(null, "en")).toBe("");
    expect(plainDate("soon", "en")).toBe("soon");
  });
  it("credits, costs, actions and history rows", () => {
    expect(creditsText(1, "en")).toBe("1 credit");
    expect(creditsText(48, "en")).toBe("48 credits");
    expect(costText(0, "en")).toBe("No credits");
    expect(costText(1, "en")).toBe("1 credit each time");
    expect(costText(2, "en")).toBe("2 credits each time");
    expect(actionText("records_access", "en")).toBe("Opening your health records");
    expect(actionText("something_new", "en")).toBe("AI help");
    expect(moveText(MOVES[0], "en")).toEqual({ title: "Used for Report explained", amount: "-2" });
    expect(moveText(MOVES[2], "en")).toEqual({ title: "Welcome credits", amount: "+50" });
    expect(moveText({ ...MOVES[0], kind: "refund", credits: 2 }, "hi").amount).toBe("+2");
    expect(rupees(0)).toBe("0");
    expect(rupees(4950)).toBe("49.50");
  });
  it("what uses credits leaves out free and never-blocked actions", () => {
    expect(pricedActions({ ...CONFIG.actions, booking: 3 }, CONFIG.never_blocked).map(([a]) => a)).toEqual(["report_analysis", "advanced_voice", "ask_library", "medicine_photo", "prescription_read"]);
  });
  it("the text table has the same words in English, Telugu and Hindi and no dashes", () => {
    for (const [k, v] of Object.entries(CR)) {
      expect(v.every((s) => s.trim() !== ""), k).toBe(true);
      expect(v.join(" "), k).not.toMatch(/[\u2013\u2014]/);
    }
    expect(ct("te", "credits", { n: 5 })).toContain("5");
  });
});

describe("a new price list", () => {
  it("whole numbers only, in range", () => {
    expect(wholeNumber("12", 1000)).toBe(12);
    expect(wholeNumber("1001", 1000)).toBeNull();
    expect(wholeNumber("-1", 1000)).toBeNull();
    expect(wholeNumber("1.5", 1000)).toBeNull();
    expect(wholeNumber("", 1000)).toBeNull();
  });
  it("starts from the live list; never-blocked actions stay 0; plan and pack prices are untouched", () => {
    const e = editOf(CONFIG);
    expect(Object.keys(e.actions).sort()).toEqual(["advanced_voice", "ask_library", "medicine_photo", "message_doctor", "prescription_read", "report_analysis"]);
    const d = draftFrom(CONFIG, { ...e, monthly_allowance: "40", actions: { ...e.actions, report_analysis: "3" } });
    expect(d.bad).toEqual([]);
    expect(d.config.monthly_allowance).toBe(40);
    expect(d.config.actions.report_analysis).toBe(3);
    for (const a of CONFIG.never_blocked) expect(d.config.actions[a]).toBe(0);
    expect(d.config.plans).toEqual(CONFIG.plans);
    expect(d.config.topup_packs).toEqual(CONFIG.topup_packs);
    expect(draftFrom(CONFIG, { ...e, registration_credits: "x", actions: { ...e.actions, ask_library: "5000" } }).bad.sort()).toEqual(["action:ask_library", "registration_credits"]);
  });
});

describe("My credits and plan", () => {
  it("shows the balance, the plan at ₹0, Buy disabled with payments off, expiry, never needs credits, prices and history", async () => {
    const f = fakeTransport({ "GET /credits/balance": BALANCE, "GET /credits/transactions?limit=50": { items: MOVES }, "GET /subscriptions": SUB });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(f.t, PLATFORM), lang: "en" })));
    await flush();
    expect(q("cr-balance-value")?.textContent).toBe("48 credits");
    expect(q("cr-plan-row")?.textContent).toContain("Free plan");
    expect(q("cr-plan-row")?.textContent).toContain("30 credits each month");
    expect(q("cr-plan-price")?.textContent).toBe("Price: ₹0");
    expect(q("cr-pilot-free")?.textContent).toBe("Everything is free during the pilot.");
    const buy = q("cr-buy") as HTMLButtonElement;
    expect(buy.disabled).toBe(true);
    expect(buy.getAttribute("aria-describedby")).toBe("cr-payments-off");
    expect(q("cr-payments-off")?.textContent).toContain("Payments are off during the pilot.");
    expect(qa("cr-expiring").map((e) => e.textContent)).toEqual(["20 credits end on 1 February 2027"]);
    expect(qa("cr-never-item").map((e) => e.getAttribute("data-action"))).toEqual(["emergency_guidance", "safety_info", "records_access", "booking"]);
    expect(qa("cr-price").map((e) => e.getAttribute("data-action"))).not.toContain("booking");
    expect(qa("cr-move-amount").map((e) => e.textContent)).toEqual(["-2", "+30", "+50"]);
    expect(qa("cr-move")[0].textContent).toContain("29 December 2026");
    expect(q("cr-low")).toBeNull();
    expect(host.textContent).not.toMatch(/[\u2013\u2014]/);
    // nothing but reads: no top-up, no subscription change
    expect(f.calls.every((c) => c.method === "GET")).toBe(true);
  });
  it("says when credits are low and when they are a family pool; Telugu and Hindi words", async () => {
    const f = fakeTransport({ "GET /credits/balance": { ...BALANCE, balance: 1, low: true, account: "family", plan: "b2c_family_free", expiring: [] }, "GET /credits/transactions?limit=50": { items: [] }, "GET /subscriptions": SUB });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(f.t, PLATFORM), lang: "hi" })));
    await flush();
    expect(q("cr-balance-value")?.textContent).toBe(ct("hi", "credit1"));
    expect(q("cr-low")).not.toBeNull();
    expect(q("cr-family-pool")?.textContent).toBe(ct("hi", "familyPool"));
    expect(q("cr-no-expiry")?.textContent).toBe(ct("hi", "noExpiry"));
    expect(q("cr-no-history")?.textContent).toBe(ct("hi", "noHistory"));
    expect(q("cr-plan-row")?.textContent).toContain(ct("hi", "planFamily"));
  });
  it("a failed balance says so", async () => {
    const f = fakeTransport({ "GET /subscriptions": SUB });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(f.t, PLATFORM), lang: "te" })));
    await flush();
    expect(q("cr-error")?.textContent).toBe(ct("te", "failed"));
  });
});

describe("My credits in the family workspace", () => {
  it("Profile opens My credits for a family member when credits are on, with a back arrow; no entry when off", async () => {
    const f = fakeTransport({ "GET /credits/balance": { ...BALANCE, account: "family", plan: "b2c_family_free" }, "GET /credits/transactions?limit=50": { items: [] }, "GET /subscriptions": SUB });
    await act(async () => root.render(createElement(FamilyProfile, { name: "Meena", lang: "en", onLang: () => undefined, credits: new CreditsApi(f.t, PLATFORM) })));
    await flush();
    expect(f.calls).toEqual([]); // nothing is read until the person opens it
    expect(q("fam-profile-credits")?.textContent).toContain("My credits");
    await click(q("fam-profile-credits"));
    expect(q("cr-screen")).not.toBeNull();
    expect(q("cr-family-pool")?.textContent).toBe(ct("en", "familyPool"));
    expect(f.calls.every((c) => c.method === "GET" && c.tenant === PLATFORM)).toBe(true);
    await click(q("pa-back"));
    expect(q("fam-profile")).not.toBeNull();
    await act(async () => root.render(createElement(FamilyProfile, { name: "Meena", lang: "en", onLang: () => undefined })));
    await flush();
    expect(q("fam-profile-credits")).toBeNull();
  });
});

const V1: PricingVersion = { id: "v1", version: 1, status: "live", config: CONFIG, note: "Pilot price list (all prices 0)", created_at: "2026-12-28T13:00:00Z", approved_at: "2026-12-28T13:00:00Z", retired_at: null, mine: false };

describe("Platform Admin pricing", () => {
  const stepApi = { stepUp: vi.fn(async () => undefined), stepUpHint: () => null };
  it("draws nothing and asks nothing else while credits are off", async () => {
    const f = fakeTransport({ "GET /auth/options": { credits: false } });
    await act(async () => root.render(createElement(PricingAdmin, { api: new PricingApi(f.t), t: PLATFORM, lang: "en", stepApi })));
    await flush();
    expect(q("prc-admin")).toBeNull();
    expect(f.calls.map((c) => c.path)).toEqual(["/auth/options"]);
  });
  it("lists the price lists; Approve only for another admin's draft; the author waits", async () => {
    const mineDraft: PricingVersion = { ...V1, id: "v2", version: 2, status: "draft", approved_at: null, mine: true, note: "mine" };
    const otherDraft: PricingVersion = { ...V1, id: "v3", version: 3, status: "draft", approved_at: null, mine: false, note: "other" };
    let approved = 0;
    const f = fakeTransport({
      "GET /auth/options": { credits: true },
      "GET /admin/pricing/versions": () => ({ items: [otherDraft, mineDraft, V1] }),
      "POST /admin/pricing/versions/v3/approve": () => (approved++ === 0 ? new ApiError(403, "step_up_required", "Confirm it is you") : { id: "v3", version: 3, status: "live", retired: 1 }),
    });
    await act(async () => root.render(createElement(PricingAdmin, { api: new PricingApi(f.t), t: PLATFORM, lang: "en", stepApi })));
    await flush();
    expect(q("prc-pilot")?.textContent).toContain("₹0");
    expect(q("prc-status-1")?.textContent).toBe("Live");
    expect(q("prc-v-1")?.textContent).toContain("Made on 28 December 2026");
    expect(q("prc-approve-2")).toBeNull();
    expect(q("prc-waiting-2")).not.toBeNull();
    for (const b of [...host.querySelectorAll("button")]) expect(b.className).toContain("min-h-11");
    await click(q("prc-approve-3"));
    expect(q("stepup-dialog")).not.toBeNull(); // a fresh code first
    await type(q("stepup-code"), "123456");
    await click(q("stepup-submit"));
    expect(stepApi.stepUp).toHaveBeenCalledWith("123456");
    expect(q("prc-msg")?.textContent).toBe("Price list 3 is live.");
    expect(approved).toBe(2);
  });
  it("a new draft refuses numbers out of range and saves the live list with the change", async () => {
    const created: unknown[] = [];
    const f = fakeTransport({
      "GET /auth/options": { credits: true },
      "GET /admin/pricing/versions": { items: [V1] },
      "POST /admin/pricing/versions": (b: unknown) => (created.push(b), { id: "v2", version: 2, status: "draft" }),
    });
    await act(async () => root.render(createElement(PricingAdmin, { api: new PricingApi(f.t), t: PLATFORM, lang: "en", stepApi })));
    await flush();
    await click(q("prc-new"));
    expect(q("prc-input-action:booking")).toBeNull(); // never-blocked actions are not editable
    await type(q("prc-input-action:report_analysis"), "5000");
    await click(q("prc-save"));
    expect(created).toEqual([]);
    expect(q("prc-field-action:report_analysis")?.textContent).toContain("Use a whole number from 0 to 1000.");
    await type(q("prc-input-action:report_analysis"), "3");
    await type(q("prc-note"), "Report help costs 3");
    await click(q("prc-save"));
    expect(created).toHaveLength(1);
    const body = created[0] as { config: PricingConfig; note: string };
    expect(body.note).toBe("Report help costs 3");
    expect(body.config.actions.report_analysis).toBe(3);
    expect(body.config.actions.booking).toBe(0);
    expect(Object.values(body.config.plans).every((p) => p.price_paise === 0)).toBe(true);
    expect(q("prc-msg")?.textContent).toBe("Draft 2 saved. A second Platform Admin must approve it.");
  });
});
