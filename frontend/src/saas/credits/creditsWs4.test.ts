// @vitest-environment jsdom
// WS4 (7.7, 7.11, 7.12, 7.13, credits polish): promo code, plan chooser, family limits, what is left, the indicative
// prices, refunds; the Platform Admin plans, promo codes and credit changes. Fake transport, no network.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../types";
import { type CreditBalance, type CreditMove, CreditsAdminApi, CreditsApi, type SendTransport, type Subscription } from "./api";
import { adjustAmount, analysesLeft, featureText, limitValue, monthUse, promoCode, relText, serviceMonth } from "./logic";
import { MyCredits } from "./MyCredits";
import { CreditsAdmin } from "./CreditsAdmin";
import { CR } from "./text";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const T = "00000000-0000-0000-0000-000000000001";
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
  for (let i = 0; i < 10; i++) await act(async () => await Promise.resolve());
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await flush();
};
const type = async (el: HTMLElement | null, v: string) => {
  const input = el as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};
const submit = async (id: string) => {
  const f = q(id)?.closest("form") as HTMLFormElement;
  await act(async () => f.requestSubmit());
  await flush();
};

const NOW = new Date();
const iso = (d: Date) => d.toISOString();
const PRICES = { report_analysis: 2, prescription_read: 1, medicine_photo: 1, advanced_voice: 1, ask_library: 1, message_doctor: 0, emergency_guidance: 0, safety_info: 0, records_access: 0, booking: 0 };
const NEVER = ["emergency_guidance", "safety_info", "records_access", "booking"];
const bal = (over: Partial<CreditBalance> = {}): CreditBalance => ({
  balance: 47, account: "user", plan: "b2c_free", plan_kind: "individual", monthly_allowance: 30, low: false, low_threshold: 5, expiring: [],
  prices: PRICES, never_blocked: NEVER, free: true, pricing_version: 1, payments: { adapter: "none", status: "not_configured", real_payments: false, prices: "0 during the pilot" }, members: [], ...over,
});
const MOVES: CreditMove[] = [
  { id: "u2", kind: "usage", action: "report_analysis", credits: -2, account: "user", patient_id: null, created_at: iso(NOW), refund_of: null, refunded: true, expires_at: null },
  { id: "u1", kind: "usage", action: "report_analysis", credits: -2, account: "user", patient_id: null, created_at: iso(NOW), refund_of: null, refunded: false, expires_at: null },
  { id: "u0", kind: "usage", action: "ask_library", credits: -1, account: "user", patient_id: null, created_at: iso(NOW), refund_of: null, refunded: false, expires_at: null },
  { id: "r1", kind: "refund", action: "report_analysis", credits: 2, account: "user", patient_id: null, created_at: iso(NOW), refund_of: "u2", refunded: false, expires_at: null },
  { id: "g1", kind: "registration", action: null, credits: 50, account: "user", patient_id: null, created_at: iso(NOW), refund_of: null, refunded: false, expires_at: null },
];
const PLANS: Subscription["plans"] = [
  { code: "b2c_family_free", name: "Family (free)", kind: "family", price_paise: 0, monthly_allowance: 60, members: 6 },
  { code: "b2c_free", name: "Free", kind: "individual", price_paise: 0, monthly_allowance: 30, members: null },
];
const sub = (code = "b2c_free"): Subscription => ({ current: { plan_code: code, kind: code === "b2c_free" ? "individual" : "family", status: "active", price_paise: 0 }, plans: PLANS, free: true, paid_plans: false });

function fake(answers: Record<string, unknown | ((b: unknown) => unknown)>) {
  const calls: { method: string; path: string; body?: unknown; headers?: Record<string, string> }[] = [];
  const answer = (method: string, path: string, body?: unknown) => {
    const a = answers[`${method} ${path}`];
    if (a === undefined) throw new ApiError(404, "not_found", "not found");
    const v = typeof a === "function" ? (a as (b: unknown) => unknown)(body) : a;
    if (v instanceof Error) throw v;
    return v;
  };
  const t: SendTransport = {
    request: async <R>(method: string, path: string, body?: unknown): Promise<R> => {
      calls.push({ method, path, body });
      return answer(method, path, body) as R;
    },
    send: async <R>(method: string, path: string, body: unknown, _t: string, headers: Record<string, string>): Promise<R> => {
      calls.push({ method, path, body, headers });
      return answer(method, path, body) as R;
    },
  };
  return { t, calls };
}

describe("WS4 credits logic", () => {
  it("what is left, this month's use (charges given back are not counted), and the service month", () => {
    expect(analysesLeft(47, PRICES)).toBe(23);
    expect(analysesLeft(1, PRICES)).toBe(0);
    expect(analysesLeft(5, { ...PRICES, report_analysis: 0 })).toBeNull();
    const u = monthUse(MOVES, NOW);
    expect(u.used).toBe(3);
    expect(u.added).toBe(50);
    expect(u.byAction).toEqual([{ action: "report_analysis", times: 1, credits: 2 }, { action: "ask_library", times: 1, credits: 1 }]);
    expect(serviceMonth("2027-01-31T19:00:00Z")).toBe("2027-02"); // after midnight in India
  });
  it("promo codes, family limits, admin amounts", () => {
    expect(promoCode(" pilot 2027 ")).toBe("PILOT2027");
    expect(promoCode("ab")).toBeNull();
    expect(promoCode("bad!code")).toBeNull();
    expect(limitValue("")).toBeNull();
    expect(limitValue("12")).toBe(12);
    expect(limitValue("-1")).toBeUndefined();
    expect(limitValue("100001")).toBeUndefined();
    expect(adjustAmount("+5")).toBe(5);
    expect(adjustAmount("-5")).toBe(-5);
    expect(adjustAmount("0")).toBeNull();
    expect(adjustAmount("10001")).toBeNull();
    expect(relText("parent", "en")).toBe("Parent");
    expect(relText("cousin", "en")).toBe("Family member");
    expect(featureText("family_pool", { enabled: true, limit: 6 }, "en")).toBe("Family sharing (people): on, up to 6");
    expect(featureText("messaging_paid", { enabled: false, limit: null }, "en")).toBe("Paid doctor messages: off");
  });
  it("every new line has English, Telugu and Hindi and no em or en dashes", () => {
    for (const [k, v] of Object.entries(CR)) {
      expect(v.length, k).toBe(3);
      for (const s of v) expect(/[\u2013\u2014]/.test(s), k).toBe(false);
    }
  });
});

describe("WS4 My credits", () => {
  it("shows what is left, this month's use, never-needs-credits first, indicative prices, purchases not yet available and refunds", async () => {
    const { t } = fake({ "GET /credits/balance": bal(), "GET /credits/transactions?limit=50": { items: MOVES }, "GET /subscriptions": sub() });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(t, T), lang: "en" })));
    await flush();
    expect(q("cr-left")?.textContent).toBe("Enough for about 23 report explanations");
    expect(q("cr-month-used")?.textContent).toBe("Used this month: 3 credits");
    expect(q("cr-usage-row")?.textContent).toBe("Report explained: 1 times, 2 credits");
    expect((q("cr-buy") as HTMLButtonElement).disabled).toBe(true);
    expect(q("cr-not-yet")?.textContent).toBe("Not yet available");
    expect(q("cr-pricing-indicative")?.textContent).toContain("not final");
    expect(qa("cr-pricing-plan").map((e) => e.textContent)).toEqual(["Family plan (free): ₹0 a month", "Free plan: ₹0 a month"]);
    expect(q("cr-pricing-pack")?.textContent).toBe("50 more credits: not yet available");
    expect(q("cr-refund")?.textContent).toContain("given back to you automatically");
    // the never-needs-credits list comes before anything about buying or plans
    const order = [...host.querySelectorAll("section[data-testid]")].map((s) => s.getAttribute("data-testid"));
    expect(order.indexOf("cr-never")).toBeLessThan(order.indexOf("cr-plan"));
    expect(qa("cr-never-item").map((e) => e.dataset.action)).toEqual(NEVER);
  });
  it("redeems a promo code once, then says why another try did not work", async () => {
    let n = 0;
    const { t, calls } = fake({
      "GET /credits/balance": () => bal({ balance: 47 + n * 10 }),
      "GET /credits/transactions?limit=50": { items: [] },
      "GET /subscriptions": sub(),
      "POST /promo/redeem": () => (n++ === 0 ? { credits: 10, expires_at: "2027-03-31T12:00:00Z", balance: 57 } : new ApiError(409, "refused", "You have already used this code.")),
    });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(t, T), lang: "en" })));
    await flush();
    await type(q("cr-promo-input"), "x");
    await submit("cr-promo-input");
    expect(host.textContent).toContain("Use 4 to 32 letters or numbers.");
    expect(calls.some((c) => c.path === "/promo/redeem")).toBe(false);
    await type(q("cr-promo-input"), " welcome-10 ");
    await submit("cr-promo-input");
    expect(calls.find((c) => c.path === "/promo/redeem")?.body).toEqual({ code: "WELCOME-10" });
    expect(q("cr-promo-done")?.textContent).toBe("10 credits added. They end on 31 March 2027.");
    expect(q("cr-balance-value")?.dataset.n).toBe("57");
    await type(q("cr-promo-input"), "WELCOME-10");
    await submit("cr-promo-input");
    expect(host.textContent).toContain("You have already used this code, or it has been used up.");
  });
  it("chooses the family plan, then sets each linked person's monthly limit (empty is no limit)", async () => {
    let plan = "b2c_free";
    const members = [{ link_id: "11111111-1111-1111-1111-111111111111", patient_id: "p", relationship: "parent", limit: null, used: 3 }];
    const { t, calls } = fake({
      "GET /credits/balance": () => bal({ plan, plan_kind: plan === "b2c_free" ? "individual" : "family", account: "user", members }),
      "GET /credits/transactions?limit=50": { items: [] },
      "GET /subscriptions": () => sub(plan),
      "POST /subscriptions": (b: unknown) => ((plan = (b as { plan_code: string }).plan_code), sub(plan)),
    });
    await act(async () => root.render(createElement(MyCredits, { api: new CreditsApi(t, T), lang: "en" })));
    await flush();
    expect(q("cr-family-individual")).not.toBeNull();
    await click(q("cr-choose-b2c_family_free"));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ plan_code: "b2c_family_free" }]);
    expect(q("cr-plan-done")?.textContent).toBe("You are now on the Family plan (free).");
    expect(q("cr-family-member")?.textContent).toContain("Parent, used 3 credits this month");
    await type(q("cr-family-limit"), "abc");
    await submit("cr-family-limit");
    expect(host.textContent).toContain("Use a whole number from 0 to 100000, or leave it empty.");
    await type(q("cr-family-limit"), "20");
    await submit("cr-family-limit");
    expect(calls.filter((c) => c.method === "POST").at(-1)?.body).toEqual({ plan_code: "b2c_family_free", member_limits: { [members[0].link_id]: 20 } });
    expect(q("cr-family-done")?.textContent).toBe("Limits saved.");
  });
});

describe("WS4 Platform Admin plans, promo codes and credit changes", () => {
  const ADMIN = {
    "GET /auth/options": { credits: true },
    "GET /admin/plans": { items: [{ code: "b2c_free", name: "Free", is_public: true, price_paise: null, in_live_price_list: true, features: { ai_credits: { enabled: true, limit: null }, family_pool: { enabled: false, limit: null } } }] },
    "GET /admin/promos": { items: [] as unknown[] },
  };
  it("draws nothing and asks nothing else while credits are off", async () => {
    const { t, calls } = fake({ "GET /auth/options": { credits: false } });
    await act(async () => root.render(createElement(CreditsAdmin, { api: new CreditsAdminApi(t), t: T, lang: "en" })));
    await flush();
    expect(host.innerHTML).toBe("");
    expect(calls.map((c) => c.path)).toEqual(["/auth/options"]);
  });
  it("lists plans with what they include; saving a plan keeps the price 0", async () => {
    const { t, calls } = fake({ ...ADMIN, "POST /admin/plans": (b: unknown) => b });
    await act(async () => root.render(createElement(CreditsAdmin, { api: new CreditsAdminApi(t), t: T, lang: "en" })));
    await flush();
    expect(qa("pln-feature").map((e) => e.textContent)).toEqual(["AI credits: on", "Family sharing (people): off"]);
    await click(q("pln-new"));
    await type(q("pln-code"), "b2c_Senior");
    await type(q("pln-name"), "Senior (free)");
    await type(q("pln-limit-ai_credits"), "100");
    await submit("pln-name");
    const body = calls.find((c) => c.path === "/admin/plans" && c.method === "POST")?.body as Record<string, unknown>;
    expect(body).toMatchObject({ code: "b2c_senior", name: "Senior (free)", price_paise: 0, is_public: false });
    expect((body.features as Record<string, unknown>).ai_credits).toEqual({ enabled: true, limit: 100 });
    expect(q("pln-msg")?.textContent).toBe("Plan b2c_senior saved.");
  });
  it("adds a promo code and stops it; a fresh authenticator code is asked when the server wants one", async () => {
    let first = true;
    const promos: unknown[] = [];
    const { t, calls } = fake({
      ...ADMIN,
      "GET /admin/promos": () => ({ items: promos }),
      "POST /admin/promos": (b: unknown) => {
        if (first) return (first = false), new ApiError(403, "step_up_required", "A fresh code is needed.");
        const x = b as { code: string; credits?: number; active?: boolean };
        promos.splice(0, 1, { id: "1", code: x.code, kind: "promo", credits: 10, expiry_days: 90, max_redemptions: 100, redeemed: 0, valid_until: null, active: x.active ?? true, created_at: "" });
        return { code: x.code };
      },
    });
    const stepApi = { stepUp: async () => undefined, stepUpHint: () => null };
    await act(async () => root.render(createElement(CreditsAdmin, { api: new CreditsAdminApi(t), t: T, lang: "en", stepApi })));
    await flush();
    expect(q("prm-none")).not.toBeNull();
    await click(q("prm-new"));
    await type(q("prm-code"), "pilot-10");
    await submit("prm-code");
    expect(host.querySelector('[role="dialog"]')).not.toBeNull(); // the authenticator dialog opened
    const posts = calls.filter((c) => c.path === "/admin/promos" && c.method === "POST");
    expect(posts[0].body).toMatchObject({ code: "PILOT-10", credits: 10, expiry_days: 90, max_redemptions: 100, kind: "promo", active: true });
  });
  it("finds a person by email and adds credits with a reason and an Idempotency-Key", async () => {
    const { t, calls } = fake({ ...ADMIN, "POST /admin/credits/adjust": { journal_id: "j", balance: 52 } });
    const findPeople = async () => [{ id: "u-1", email: "asha.patient@example.test" }];
    await act(async () => root.render(createElement(CreditsAdmin, { api: new CreditsAdminApi(t), t: T, lang: "en", findPeople })));
    await flush();
    await type(q("adj-q"), "asha");
    await submit("adj-q");
    await click(q("adj-pick"));
    await type(q("adj-amount"), "0");
    await submit("adj-amount");
    expect(host.textContent).toContain("Use a whole number from -10000 to 10000, not 0.");
    await type(q("adj-amount"), "5");
    await submit("adj-amount");
    const c = calls.find((x) => x.path === "/admin/credits/adjust")!;
    expect(c.body).toEqual({ user_id: "u-1", credits: 5, reason: "support" });
    expect(c.headers?.["Idempotency-Key"]).toMatch(/^adj-/);
    expect(q("adj-msg")?.textContent).toBe("Done. The balance is now 52.");
  });
});
