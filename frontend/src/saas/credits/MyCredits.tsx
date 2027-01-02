// P5.C: "My credits and plan" for the person (patient workspace; only while the server has credits on). The balance,
// the plan and its monthly credits, credits that end soon (dates in plain words, India time), what never needs
// credits, what uses credits, and the history. Every price is ₹0 in the pilot and payments are off, so Buy credits
// is drawn disabled with the reason beside it (no request is made). Words in English, Telugu and Hindi.
// WS4 (7.7, 7.11, 7.17 and the credits polish): what the balance still pays for, this month's use by action, a promo
// code field, the plan chooser (both pilot plans free), family sharing with each linked person's monthly limit, the
// indicative prices with purchases marked "not yet available", and how failed analyses are given back. Emergency
// guidance and the person's own records never depend on credits (the never-needs-credits list is near the top).
import { useCallback, useEffect, useState } from "react";
import { Button, LoadingState, Note, Row, Rows, SectionHeader, Tag, TextField } from "../ds";
import type { Lang } from "../shell/i18n";
import { Screen } from "../patient/v2/ui";
import { ApiError } from "../types";
import type { CreditBalance, CreditMove, CreditsApi, Subscription } from "./api";
import { actionText, analysesLeft, costText, creditsText, limitValue, monthUse, moveText, paymentsLive, planName, planText, plainDate, pricedActions, promoCode, relText, rupees } from "./logic";
import { ct } from "./text";

const SECTION = "grid gap-2 rounded-[14px] border border-[#ecdfe3] p-4";
const MUTED = "m-0 text-[15px] text-[#5f6166]";
const OK = "m-0 text-[16px] font-semibold text-[#1d6b3a]";
const BAD = "m-0 text-[15px] text-[#a3262a]";

export function MyCredits({ api, lang, onBack }: { api: CreditsApi; lang: Lang; onBack?: () => void }) {
  const [bal, setBal] = useState<CreditBalance | null>(null);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [moves, setMoves] = useState<CreditMove[] | null>(null);
  const [err, setErr] = useState(false);
  const [gen, setGen] = useState(0);
  const reload = useCallback(() => setGen((g) => g + 1), []);
  useEffect(() => {
    let live = true;
    // the balance first: it opens the person's account (and the welcome credits) on the first visit
    api.balance().then(
      (b) => {
        if (!live) return;
        setBal(b);
        setErr(false);
        api.history().then((h) => live && setMoves(h), () => live && setMoves([]));
      },
      () => live && (setErr(true), setMoves([])),
    );
    api.subscription().then((s) => live && setSub(s), () => live && setSub(null));
    return () => {
      live = false;
    };
  }, [api, gen]);
  const price = sub?.current.price_paise ?? 0;
  const left = bal ? analysesLeft(bal.balance, bal.prices) : null;
  const use = moves ? monthUse(moves) : null;
  const payOn = paymentsLive(bal?.payments);
  return (
    <Screen title={ct(lang, "title")} lead={ct(lang, "lead")} onBack={onBack} lang={lang} testId="cr-screen" tab="credits">
      {err ? (
        <p className="m-0 mb-3 rounded-[12px] bg-[#fbeaea] p-3 text-[16px] text-[#a3262a]" role="alert" data-testid="cr-error">
          {ct(lang, "failed")}
        </p>
      ) : null}
      {bal === null && !err ? <LoadingState lang={lang} testId="cr-loading" /> : null}
      {bal ? (
        <div className="grid gap-6">
          <section aria-labelledby="cr-balance-title" className={SECTION} data-testid="cr-balance">
            <h2 id="cr-balance-title" className="m-0 text-[16px] font-semibold text-[#5f6166]">{ct(lang, "balance")}</h2>
            <p className="m-0 text-[28px] font-bold text-[#800020]" data-testid="cr-balance-value" data-n={bal.balance}>
              {creditsText(bal.balance, lang)}
            </p>
            {left !== null ? (
              <p className="m-0 text-[16px]" data-testid="cr-left" data-n={left}>
                {left > 0 ? ct(lang, "enoughFor", { n: left }) : ct(lang, "enoughNone")}
              </p>
            ) : null}
            {use ? (
              <p className={MUTED} data-testid="cr-month">
                <span data-testid="cr-month-used" data-n={use.used}>{ct(lang, "usedMonth", { n: creditsText(use.used, lang) })}</span>
                {" · "}
                <span data-testid="cr-month-added" data-n={use.added}>{ct(lang, "addedMonth", { n: creditsText(use.added, lang) })}</span>
              </p>
            ) : null}
            {bal.account === "family" ? <p className={MUTED} data-testid="cr-family-pool">{ct(lang, "familyPool")}</p> : null}
            {bal.low ? (
              <Note icon="alert" testId="cr-low">
                {ct(lang, "low")}
              </Note>
            ) : null}
          </section>

          <section aria-labelledby="cr-never-title" className="rounded-[14px] bg-[#f3f8f4] p-4" data-testid="cr-never">
            <h2 id="cr-never-title" className="m-0 text-[18px] font-semibold">{ct(lang, "neverTitle")}</h2>
            <p className="m-0 mt-1 text-[15px] text-[#3d4a40]">{ct(lang, "neverLead")}</p>
            <ul className="m-0 mt-2 grid list-disc gap-1 pl-5 text-[16px]">
              {bal.never_blocked.map((a) => (
                <li key={a} data-testid="cr-never-item" data-action={a}>
                  {actionText(a, lang)}
                </li>
              ))}
            </ul>
          </section>

          <PromoCard api={api} lang={lang} onAdded={reload} />

          <section aria-labelledby="cr-plan-title" data-testid="cr-plan">
            <SectionHeader id="cr-plan-title" title={ct(lang, "plan")} />
            <Rows label={ct(lang, "plan")}>
              <Row
                icon="star"
                title={planText(bal.plan, lang)}
                sub={bal.monthly_allowance ? ct(lang, "monthly", { n: bal.monthly_allowance }) : undefined}
                end={<span data-testid="cr-plan-price">{ct(lang, "price", { n: rupees(price) })}</span>}
                testId="cr-plan-row"
              />
            </Rows>
            {bal.free ? <p className="m-0 mt-2 text-[15px] text-[#5f6166]" data-testid="cr-pilot-free">{ct(lang, "pilotFree")}</p> : null}
            <div className="mt-3 grid gap-2">
              <Button kind="secondary" disabled={!payOn} aria-describedby="cr-payments-off" testId="cr-buy">
                {ct(lang, "buy")}
              </Button>
              <p id="cr-payments-off" className="m-0 text-[15px] text-[#5f6166]" data-testid="cr-payments-off">
                <span data-testid="cr-not-yet">
                  <Tag kind="warn">{ct(lang, "notYet")}</Tag>
                </span>{" "}
                {ct(lang, "paymentsOff")}
              </p>
            </div>
          </section>

          {sub ? <PlanChooser api={api} lang={lang} sub={sub} onChanged={reload} /> : null}

          <FamilySharing api={api} lang={lang} bal={bal} planCode={sub?.current.plan_code ?? bal.plan} onSaved={reload} />

          <section aria-labelledby="cr-expiry-title" data-testid="cr-expiry">
            <SectionHeader id="cr-expiry-title" title={ct(lang, "expiry")} />
            {bal.expiring.length === 0 ? (
              <p className="m-0 text-[16px] text-[#5f6166]" data-testid="cr-no-expiry">{ct(lang, "noExpiry")}</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {bal.expiring.map((l, i) => (
                  <li key={`${l.expires_at}-${i}`} className="text-[16px]" data-testid="cr-expiring">
                    {ct(lang, "expires", { n: l.credits, d: plainDate(l.expires_at, lang) })}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="cr-prices-title" data-testid="cr-prices">
            <SectionHeader id="cr-prices-title" title={ct(lang, "pricesTitle")} />
            <ul className="m-0 grid list-none gap-2 p-0">
              {pricedActions(bal.prices, bal.never_blocked).map(([a, n]) => (
                <li key={a} className="flex flex-wrap justify-between gap-2 text-[16px]" data-testid="cr-price" data-action={a}>
                  <span>{actionText(a, lang)}</span>
                  <span className="text-[#5f6166]">{costText(n, lang)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="cr-pricing-title" className={SECTION} data-testid="cr-pricing">
            <h2 id="cr-pricing-title" className="m-0 text-[18px] font-semibold">{ct(lang, "pricingTitle")}</h2>
            <p className={MUTED} data-testid="cr-pricing-indicative">{ct(lang, "pricingIndicative")}</p>
            <ul className="m-0 grid list-none gap-1 p-0 text-[16px]">
              {(sub?.plans ?? []).map((p) => (
                <li key={p.code} data-testid="cr-pricing-plan" data-plan={p.code}>
                  {ct(lang, "pricingPlan", { p: planName(p.code, p.name, lang), n: rupees(p.price_paise) })}
                </li>
              ))}
              {!payOn ? <li data-testid="cr-pricing-pack">{ct(lang, "pricingPack", { n: 50 })}</li> : null}
              <li data-testid="cr-referral-off">{ct(lang, "referralOff")}</li>
            </ul>
          </section>

          <section aria-labelledby="cr-refund-title" className={SECTION} data-testid="cr-refund">
            <h2 id="cr-refund-title" className="m-0 text-[18px] font-semibold">{ct(lang, "refundTitle")}</h2>
            <p className="m-0 text-[16px]">{ct(lang, "refundBody")}</p>
            <p className={MUTED}>{ct(lang, "refundExpiry")}</p>
          </section>

          <section aria-labelledby="cr-usage-title" data-testid="cr-usage">
            <SectionHeader id="cr-usage-title" title={ct(lang, "usageTitle")} />
            {use === null ? (
              <LoadingState lang={lang} />
            ) : use.byAction.length === 0 ? (
              <p className="m-0 text-[16px] text-[#5f6166]" data-testid="cr-usage-none">{ct(lang, "usageNone")}</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {use.byAction.map((u) => (
                  <li key={u.action} className="text-[16px]" data-testid="cr-usage-row" data-action={u.action}>
                    {ct(lang, "usageRow", { a: actionText(u.action, lang), n: u.times, c: u.credits })}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="cr-history-title" data-testid="cr-history">
            <SectionHeader id="cr-history-title" title={ct(lang, "history")} />
            {moves === null ? (
              <LoadingState lang={lang} />
            ) : moves.length === 0 ? (
              <p className="m-0 text-[16px] text-[#5f6166]" data-testid="cr-no-history">{ct(lang, "noHistory")}</p>
            ) : (
              <Rows label={ct(lang, "history")} testId="cr-moves">
                {moves.map((m) => {
                  const t = moveText(m, lang);
                  return (
                    <Row
                      key={m.id}
                      title={t.title}
                      sub={plainDate(m.created_at, lang)}
                      end={
                        <span className="flex items-center gap-2">
                          {m.refunded ? <Tag kind="ok">{ct(lang, "refundedTag")}</Tag> : null}
                          <strong className={m.credits > 0 ? "text-[#1d6b3a]" : "text-[#5f6166]"} data-testid="cr-move-amount">{t.amount}</strong>
                        </span>
                      }
                      testId="cr-move"
                    />
                  );
                })}
              </Rows>
            )}
          </section>
        </div>
      ) : null}
    </Screen>
  );
}

/** WS4 7.7: redeem a promo code (once per person; wrong codes are limited per hour by the server). */
function PromoCard({ api, lang, onAdded }: { api: CreditsApi; lang: Lang; onAdded: () => void }) {
  const [raw, setRaw] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setMsg(null);
    const code = promoCode(raw);
    if (!code) return setBad(ct(lang, "promoBad"));
    setBad(null);
    setBusy(true);
    try {
      const r = await api.redeem(code);
      setRaw("");
      setMsg(ct(lang, "promoDone", { n: r.credits, d: plainDate(r.expires_at, lang) }));
      onAdded();
    } catch (e) {
      const st = e instanceof ApiError ? e.status : 0;
      setBad(ct(lang, st === 404 ? "promoInvalid" : st === 409 ? "promoUsed" : st === 429 ? "promoLimited" : "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="cr-promo-title" className={SECTION} data-testid="cr-promo">
      <h2 id="cr-promo-title" className="m-0 text-[18px] font-semibold">{ct(lang, "promoTitle")}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <TextField label={ct(lang, "promoLabel")} hint={ct(lang, "promoHint")} error={bad} lang={lang} value={raw} onChange={(e) => setRaw(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} testId="cr-promo-input" />
        <Button type="submit" busy={busy} testId="cr-promo-apply">
          {ct(lang, "promoApply")}
        </Button>
      </form>
      {msg ? (
        <p className={OK} role="status" data-testid="cr-promo-done">
          {msg}
        </p>
      ) : null}
    </section>
  );
}

/** WS4 7.11: choose one of the free plans the server offers (individual or family). */
function PlanChooser({ api, lang, sub, onChanged }: { api: CreditsApi; lang: Lang; sub: Subscription; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (sub.plans.length === 0) return null;
  const choose = async (code: string, name: string) => {
    if (busy) return;
    setBusy(code);
    setErr(null);
    setMsg(null);
    try {
      await api.choosePlan(code);
      setMsg(ct(lang, "planChosen", { p: name }));
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError && e.message ? e.message : ct(lang, "failed"));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-labelledby="cr-plans-title" data-testid="cr-plans">
      <SectionHeader id="cr-plans-title" title={ct(lang, "plansTitle")} />
      <p className="m-0 mb-2 text-[15px] text-[#5f6166]">{ct(lang, "plansLead")}</p>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {sub.plans.map((p) => {
          const name = planName(p.code, p.name, lang);
          const current = sub.current.plan_code === p.code;
          return (
            <li key={p.code} className="grid gap-1.5 rounded-[14px] border border-[#ecdfe3] p-3.5" data-testid="cr-plan-option" data-plan={p.code} data-current={current ? "true" : "false"}>
              <span className="flex flex-wrap items-center gap-2 text-[17px] font-semibold">
                {name}
                {current ? <Tag kind="brand">{ct(lang, "planCurrent")}</Tag> : null}
              </span>
              <span className="text-[15px] text-[#5f6166]">
                {p.monthly_allowance ? ct(lang, "monthly", { n: p.monthly_allowance }) : null}
                {p.members ? ` · ${ct(lang, "planMembers", { n: p.members })}` : null}
                {` · ${ct(lang, "price", { n: rupees(p.price_paise) })}`}
              </span>
              {!current ? (
                <Button kind="secondary" busy={busy === p.code} onClick={() => void choose(p.code, name)} testId={`cr-choose-${p.code}`}>
                  {ct(lang, "planChoose", { p: name })}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {msg ? (
        <p className={`${OK} mt-2`} role="status" data-testid="cr-plan-done">
          {msg}
        </p>
      ) : null}
      {err ? (
        <p className={`${BAD} mt-2`} role="alert" data-testid="cr-plan-error">
          {err}
        </p>
      ) : null}
    </section>
  );
}

/** WS4 7.11: on a family plan, each linked person's credits used this month and their monthly limit. */
function FamilySharing({ api, lang, bal, planCode, onSaved }: { api: CreditsApi; lang: Lang; bal: CreditBalance; planCode: string; onSaved: () => void }) {
  const members = bal.members ?? [];
  const family = bal.plan_kind === "family";
  const [vals, setVals] = useState<Record<string, string>>({});
  const [bad, setBad] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setVals(Object.fromEntries((bal.members ?? []).map((m) => [m.link_id, m.limit === null ? "" : String(m.limit)])));
  }, [bal]);
  const save = async () => {
    if (busy) return;
    setMsg(null);
    setErr(null);
    const out: Record<string, number | null> = {};
    const wrong: string[] = [];
    for (const m of members) {
      const v = limitValue(vals[m.link_id] ?? "");
      if (v === undefined) wrong.push(m.link_id);
      else out[m.link_id] = v;
    }
    setBad(wrong);
    if (wrong.length) return;
    setBusy(true);
    try {
      await api.choosePlan(planCode, out);
      setMsg(ct(lang, "familySaved"));
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError && e.message ? e.message : ct(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="cr-family-title" className={SECTION} data-testid="cr-family">
      <h2 id="cr-family-title" className="m-0 text-[18px] font-semibold">{ct(lang, "familyTitle")}</h2>
      {!family ? (
        <p className="m-0 text-[16px]" data-testid="cr-family-individual">{ct(lang, "familyIndividual")}</p>
      ) : members.length === 0 ? (
        <p className="m-0 text-[16px]" data-testid="cr-family-none">{ct(lang, "familyNone")}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          noValidate
        >
          <p className="m-0 mb-3 text-[15px] text-[#5f6166]">{ct(lang, "familyLead")}</p>
          {members.map((m) => {
            const r = relText(m.relationship, lang);
            return (
              <div key={m.link_id} data-testid="cr-family-member" data-link={m.link_id} data-used={m.used}>
                <p className="m-0 mb-1 text-[16px] font-semibold">{ct(lang, "familyMember", { r, u: creditsText(m.used, lang) })}</p>
                <TextField
                  label={ct(lang, "familyLimit", { r })}
                  hint={ct(lang, "familyLimitHint")}
                  error={bad.includes(m.link_id) ? ct(lang, "familyBad") : null}
                  lang={lang}
                  inputMode="numeric"
                  value={vals[m.link_id] ?? ""}
                  onChange={(e) => setVals({ ...vals, [m.link_id]: e.target.value })}
                  testId="cr-family-limit"
                />
              </div>
            );
          })}
          <Button type="submit" busy={busy} testId="cr-family-save">
            {ct(lang, "familySave")}
          </Button>
        </form>
      )}
      {msg ? (
        <p className={OK} role="status" data-testid="cr-family-done">
          {msg}
        </p>
      ) : null}
      {err ? (
        <p className={BAD} role="alert" data-testid="cr-family-error">
          {err}
        </p>
      ) : null}
    </section>
  );
}
