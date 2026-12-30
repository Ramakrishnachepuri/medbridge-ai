// P5.C: "My credits and plan" for the person (patient workspace; only while the server has credits on). The balance,
// the plan and its monthly credits, credits that end soon (dates in plain words, India time), what never needs
// credits, what uses credits, and the history. Every price is ₹0 in the pilot and payments are off, so Buy credits
// is drawn disabled with the reason beside it (no request is made). Words in English, Telugu and Hindi.
import { useEffect, useState } from "react";
import { Button, LoadingState, Note, Row, Rows, SectionHeader, Tag } from "../ds";
import type { Lang } from "../shell/i18n";
import { Screen } from "../patient/v2/ui";
import type { CreditBalance, CreditMove, CreditsApi, Subscription } from "./api";
import { actionText, costText, creditsText, moveText, planText, plainDate, pricedActions, rupees } from "./logic";
import { ct } from "./text";

export function MyCredits({ api, lang, onBack }: { api: CreditsApi; lang: Lang; onBack?: () => void }) {
  const [bal, setBal] = useState<CreditBalance | null>(null);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [moves, setMoves] = useState<CreditMove[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    // the balance first: it opens the person's account (and the welcome credits) on the first visit
    api.balance().then(
      (b) => {
        if (!live) return;
        setBal(b);
        api.history().then((h) => live && setMoves(h), () => live && setMoves([]));
      },
      () => live && (setErr(true), setMoves([])),
    );
    api.subscription().then((s) => live && setSub(s), () => live && setSub(null));
    return () => {
      live = false;
    };
  }, [api]);
  const price = sub?.current.price_paise ?? 0;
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
          <section aria-labelledby="cr-balance-title" className="grid gap-2 rounded-[14px] border border-[#ecdfe3] p-4" data-testid="cr-balance">
            <h2 id="cr-balance-title" className="m-0 text-[16px] font-semibold text-[#5f6166]">{ct(lang, "balance")}</h2>
            <p className="m-0 text-[28px] font-bold text-[#800020]" data-testid="cr-balance-value" data-n={bal.balance}>
              {creditsText(bal.balance, lang)}
            </p>
            {bal.account === "family" ? <p className="m-0 text-[15px] text-[#5f6166]" data-testid="cr-family-pool">{ct(lang, "familyPool")}</p> : null}
            {bal.low ? (
              <Note icon="alert" testId="cr-low">
                {ct(lang, "low")}
              </Note>
            ) : null}
          </section>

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
              <Button kind="secondary" disabled aria-describedby="cr-payments-off" testId="cr-buy">
                {ct(lang, "buy")}
              </Button>
              <p id="cr-payments-off" className="m-0 text-[15px] text-[#5f6166]" data-testid="cr-payments-off">{ct(lang, "paymentsOff")}</p>
            </div>
          </section>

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
