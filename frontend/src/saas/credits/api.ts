// P5.C credits, plans and payments (migrations 0064 to 0066, backend medbridge/saas/credits.py): the web app's client
// for the person's routes (My credits and plan) and the Platform Admin pricing routes. The credits routes exist only
// while the server has credits on, so the web app first reads GET /auth/options ("credits") and asks nothing else
// when it is off (a flag-off route answers 404, which a browser reports as a console error).

export interface CreditLot {
  credits: number;
  expires_at: string;
  source: string;
}
export interface CreditBalance {
  balance: number;
  account: "user" | "family";
  plan: string;
  plan_kind: "individual" | "family";
  monthly_allowance: number | null;
  low: boolean;
  low_threshold: number;
  expiring: CreditLot[];
  prices: Record<string, number>;
  never_blocked: string[];
  free: boolean;
  pricing_version: number;
  payments?: string | PaymentsInfo;
  /** the plan's features (ai_credits, family_pool with its people limit, messaging_paid) */
  entitlements?: Record<string, { enabled: boolean; limit: number | null }>;
  /** WS4 7.11: the people linked to this person (family links they own) and their monthly limits on a family plan */
  members?: FamilyMemberLimit[];
}
export interface PaymentsInfo {
  adapter: string;
  status: string;
  real_payments: boolean;
  prices: string;
}
export interface FamilyMemberLimit {
  link_id: string;
  patient_id: string;
  relationship: string | null;
  limit: number | null;
  used: number;
}
export interface PromoResult {
  credits: number;
  expires_at: string;
  balance: number;
}
export interface CreditMove {
  id: string;
  kind: "registration" | "allowance" | "usage" | "refund" | "expiry" | "promo" | "referral" | "purchase" | "adjustment" | "subscription";
  action: string | null;
  credits: number;
  account: "user" | "family";
  patient_id: string | null;
  created_at: string;
  refund_of: string | null;
  refunded: boolean;
  expires_at: string | null;
}
export interface PlanInfo {
  code: string;
  name: string;
  kind: "individual" | "family";
  price_paise: number;
  monthly_allowance: number | null;
  members: number | null;
  features?: Record<string, { enabled: boolean; limit: number | null }>;
}
export interface Subscription {
  current: { plan_code: string; kind: string; status: string; price_paise: number; started_at?: string };
  plans: PlanInfo[];
  free: boolean;
  paid_plans: boolean;
  payments?: string | PaymentsInfo;
}
export interface PricingConfig {
  currency: string;
  registration_credits: number;
  registration_expiry_days: number;
  monthly_allowance: number;
  daily_allowance: number;
  promo_expiry_days: number;
  low_credit_threshold: number;
  actions: Record<string, number>;
  never_blocked: string[];
  plans: Record<string, { kind: string; price_paise: number; monthly_allowance: number; members?: number }>;
  topup_packs: { code: string; credits: number; price_paise: number }[];
  referral: { enabled: boolean; referrer_credits: number; referred_credits: number };
}
export interface PricingVersion {
  id: string;
  version: number;
  status: "draft" | "live" | "retired";
  config: PricingConfig;
  note: string | null;
  created_at: string;
  approved_at: string | null;
  retired_at: string | null;
  mine: boolean;
}

/** The part of the HTTP client this module uses (HttpClient.request). */
export interface Transport {
  request<T>(method: string, path: string, body?: unknown, tenantId?: string): Promise<T>;
}

const asTransport = (client: unknown): Transport | null => {
  const t = client as Partial<Transport> | null;
  return t && typeof t.request === "function" ? (t as Transport) : null;
};

// One GET /auth/options per client (the answer does not change while the page is open).
const seen = new WeakMap<object, Promise<boolean>>();

/** True when this server has credits on (GET /auth/options says "credits": true). False for the demo (no HTTP). */
export function creditsOn(client: unknown): Promise<boolean> {
  const t = asTransport(client);
  if (!t) return Promise.resolve(false);
  let p = seen.get(t as object);
  if (!p) {
    p = t.request<{ credits?: boolean }>("GET", "/auth/options").then(
      (o) => o?.credits === true,
      () => false,
    );
    seen.set(t as object, p);
  }
  return p;
}

export class CreditsApi {
  constructor(
    private t: Transport,
    private tenant: string,
  ) {}
  balance() {
    return this.t.request<CreditBalance>("GET", "/credits/balance", undefined, this.tenant);
  }
  async history(limit = 50): Promise<CreditMove[]> {
    return (await this.t.request<{ items: CreditMove[] }>("GET", `/credits/transactions?limit=${limit}`, undefined, this.tenant)).items;
  }
  subscription() {
    return this.t.request<Subscription>("GET", "/subscriptions", undefined, this.tenant);
  }
  /** WS4 7.7: a promo code adds credits once per person (404 not valid, 409 used, 429 too many wrong codes). */
  redeem(code: string) {
    return this.t.request<PromoResult>("POST", "/promo/redeem", { code }, this.tenant);
  }
  /** WS4 7.11: choose a free plan; on a family plan, the monthly limit of each linked person (null is no limit). */
  choosePlan(plan_code: string, member_limits?: Record<string, number | null>) {
    return this.t.request<Subscription>("POST", "/subscriptions", member_limits ? { plan_code, member_limits } : { plan_code }, this.tenant);
  }
}

/** A credits client for this client and tenant, or undefined when the client cannot make HTTP calls (demo). */
export function creditsFor(client: unknown, tenant: string): CreditsApi | undefined {
  const t = asTransport(client);
  return t ? new CreditsApi(t, tenant) : undefined;
}

/** The Platform Admin pricing routes (draft, then live once a second Platform Admin approves; step-up on writes). */
export class PricingApi {
  constructor(private t: Transport) {}
  available(): Promise<boolean> {
    return creditsOn(this.t);
  }
  async versions(tenant: string): Promise<PricingVersion[]> {
    return (await this.t.request<{ items: PricingVersion[] }>("GET", "/admin/pricing/versions", undefined, tenant)).items;
  }
  create(tenant: string, config: PricingConfig, note: string) {
    return this.t.request<{ id: string; version: number; status: string }>("POST", "/admin/pricing/versions", { config, note }, tenant);
  }
  approve(tenant: string, id: string) {
    return this.t.request<{ id: string; version: number; status: string; retired: number | null }>("POST", `/admin/pricing/versions/${encodeURIComponent(id)}/approve`, undefined, tenant);
  }
}

// ---------------- WS4 7.12, 7.13: Platform Admin plans, promo codes and credit changes ----------------
export interface AdminPlan {
  code: string;
  name: string;
  is_public: boolean;
  price_paise: number | null;
  in_live_price_list: boolean;
  features: Record<string, { enabled: boolean; limit: number | null }>;
}
export interface AdminPlanIn {
  code: string;
  name: string;
  is_public: boolean;
  price_paise: 0;
  features: Record<string, { enabled: boolean; limit: number | null }>;
}
export interface AdminPromo {
  id: string;
  code: string;
  kind: "promo" | "referral";
  credits: number;
  expiry_days: number;
  max_redemptions: number;
  redeemed: number;
  valid_until: string | null;
  active: boolean;
  created_at: string;
}
export interface AdminPromoIn {
  code: string;
  credits?: number;
  expiry_days?: number;
  max_redemptions?: number;
  valid_until?: string | null;
  active?: boolean;
  kind?: "promo";
}
export type AdjustReason = "goodwill" | "correction" | "support" | "test";
export const ADJUST_REASONS: readonly AdjustReason[] = ["goodwill", "correction", "support", "test"];

/** The part of the HTTP client the credit change needs: a call with an Idempotency-Key header (HttpClient.send). */
export interface SendTransport extends Transport {
  send<T>(method: string, path: string, body: unknown, tenantId: string, headers: Record<string, string>): Promise<T>;
}

/** Platform Admin plans, promo codes and credit changes (every change asks for a fresh authenticator code). */
export class CreditsAdminApi {
  constructor(private t: SendTransport) {}
  available(): Promise<boolean> {
    return creditsOn(this.t);
  }
  async plans(tenant: string): Promise<AdminPlan[]> {
    return (await this.t.request<{ items: AdminPlan[] }>("GET", "/admin/plans", undefined, tenant)).items;
  }
  setPlan(tenant: string, p: AdminPlanIn) {
    return this.t.request<AdminPlan>("POST", "/admin/plans", p, tenant);
  }
  async promos(tenant: string): Promise<AdminPromo[]> {
    return (await this.t.request<{ items: AdminPromo[] }>("GET", "/admin/promos", undefined, tenant)).items;
  }
  setPromo(tenant: string, p: AdminPromoIn) {
    return this.t.request<AdminPromo>("POST", "/admin/promos", p, tenant);
  }
  /** Add (a positive number) or remove (negative) credits; the key makes a repeated press count once. */
  adjust(tenant: string, user_id: string, credits: number, reason: AdjustReason, key: string) {
    return this.t.send<{ journal_id: string; balance: number }>("POST", "/admin/credits/adjust", { user_id, credits, reason }, tenant, { "Idempotency-Key": key });
  }
}
