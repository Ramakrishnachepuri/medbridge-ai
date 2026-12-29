// P4.1 Platform Admin dashboards (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 1,
// recommended options): the Accounts, Doctors, Clinics and Applications lists with server-side search, status
// chips (Active, Pending or Waiting by default), counts and paging; the Public registration card (an app-level
// switch the server setting always overrides; reason, authenticator code, audit); the Service status panel
// (F0 registry, no secrets). Every list read is audited by the server; the search text is never stored.
import { useCallback, useEffect, useRef, useState } from "react";
import { BTN, BTN_SMALL, CARD, INPUT, Segmented } from "../ds";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { ApiError } from "../types";
import { istStamp } from "./Applications";
import type { Lang } from "./i18n";
import { p41, p41Copy } from "./platformCopy";
import { DEFAULT_STATUS, type PlatformAdminApi, type PlatformListKind, type PlatformListResult, type PlatformRow, type PlatformSort, type ProviderStatusView, type RegistrationView, TONE, rowLines, statusWord, tilesFor } from "./platformModel";

export type { PlatformListKind, PlatformSort, PlatformListParams, AccountRow, DoctorListRow, ClinicListRow, ApplicationListRow, PlatformRow, PlatformListResult, RegistrationView, ProviderRow, ProviderStatusView, PlatformAdminApi } from "./platformModel";
type StepApi = Parameters<typeof StepUpDialog>[0]["api"];

const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;
const ROWBOX = "rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3";
const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

/** One searchable, filterable, paged list (server-side), as in the owner's Pilot accounts mockup. */
export function PlatformListView({ api, t, kind, title, testId, lang = "en" }: { api: PlatformAdminApi; t: string; kind: PlatformListKind; title: string; testId: string; lang?: Lang }) {
  const P41 = p41Copy(lang);
  const [status, setStatus] = useState(DEFAULT_STATUS[kind]);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<PlatformSort>("newest");
  const [res, setRes] = useState<PlatformListResult | null>(null);
  const [rows, setRows] = useState<PlatformRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a server without the P4.1 routes answers 404: the list is not drawn (the page below it stays)
  const [gone, setGone] = useState(false);
  const seq = useRef(0);
  // the search goes to the server 300 ms after typing stops, and only with 2 or more characters
  useEffect(() => {
    const v = typed.trim();
    const id = setTimeout(() => setQ(v.length >= 2 ? v : ""), 300);
    return () => clearTimeout(id);
  }, [typed]);
  const load = useCallback(
    async (cursor?: string) => {
      const n = ++seq.current;
      setBusy(true);
      setErr(null);
      try {
        const r = await api.list(t, kind, { status, q, sort, cursor });
        if (n !== seq.current) return;
        setRes(r);
        setRows((old) => (cursor ? [...old, ...r.items] : r.items));
      } catch (e) {
        if (n !== seq.current) return;
        if (e instanceof ApiError && e.status === 404) setGone(true);
        else setErr(errText(e));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    },
    [api, t, kind, status, q, sort],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (gone) return null;
  const chips = Object.entries(P41.chips[kind]).map(([id, label]) => ({ id, label: `${label}${res && id !== "all" ? ` ${res.counts[id] ?? 0}` : ""}`, testId: `p41-${kind}-chip-${id}` }));
  return (
    <section className={`${CARD} grid gap-3 p-4`} data-testid={testId} aria-label={title}>
      <h2 className="m-0 text-[20px] font-semibold">{title}</h2>
      {res ? (
        <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0" data-testid={`p41-${kind}-tiles`}>
          {tilesFor(kind, res.counts, lang).map((x) => (
            <li key={x.id} className="rounded-[12px] border border-[#e4dfe1] px-3 py-2 text-center" data-testid={`p41-${kind}-tile-${x.id}`}>
              <b className="block text-[22px] leading-tight text-[#800020]">{x.value}</b>
              <span className="block text-[14px] text-[#5f6166]">{x.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="grid gap-1 text-[15px] font-semibold">
        {P41.searchLabel}
        <input type="search" className={INPUT} value={typed} maxLength={64} placeholder={P41.searchHint[kind]} onChange={(e) => setTyped(e.target.value)} data-testid={`p41-${kind}-search`} />
      </label>
      {typed.trim().length === 1 ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid={`p41-${kind}-search-short`}>{P41.searchShort}</p> : null}
      <div className="-mx-1 overflow-x-auto px-1">
        <Segmented label={P41.statusLabel} options={chips} value={status} onChange={setStatus} testId={`p41-${kind}-chips`} />
      </div>
      <label className="flex items-center gap-2 text-[15px]">
        {P41.sortLabel}
        <select className={`${INPUT} w-auto`} value={sort} onChange={(e) => setSort(e.target.value as PlatformSort)} data-testid={`p41-${kind}-sort`}>
          {(Object.keys(P41.sort) as PlatformSort[]).map((s) => (
            <option key={s} value={s}>
              {P41.sort[s]}
            </option>
          ))}
        </select>
      </label>
      {err ? <p className="m-0 text-[#800020]" role="alert" data-testid={`p41-${kind}-error`}>{err}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0" aria-busy={busy} data-testid={`p41-${kind}-rows`}>
        {rows.map((r) => {
          const l = rowLines(kind, r, lang);
          return (
            <li key={(r as { id: string }).id} className={`${ROWBOX} grid gap-1 text-[15px]`} data-testid={`p41-${kind}-row`}>
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 break-words font-semibold">{l.title}</span>
                <span className={`font-semibold ${TONE[l.status] ?? ""}`} data-testid={`p41-${kind}-status`}>{statusWord(l.status, lang)}</span>
              </span>
              <span className="text-[#3d3d42]">
                {l.sub}
                {l.test ? <span className="ml-2 rounded-full border border-[#d6cfd2] px-2 text-[13px]">{P41.synthetic}</span> : null}
              </span>
              <span className="text-[14px] text-[#5f6166]">{l.dates}</span>
            </li>
          );
        })}
      </ul>
      {res && !busy && rows.length === 0 && !err ? <p className="m-0 text-[#5f6166]" data-testid={`p41-${kind}-none`}>{P41.none}</p> : null}
      {busy && rows.length === 0 ? <p className="m-0 text-[#5f6166]">{P41.loading}</p> : null}
      {res?.next_cursor ? (
        <button type="button" className={bSecondary} disabled={busy} onClick={() => void load(res.next_cursor ?? undefined)} data-testid={`p41-${kind}-more`}>
          {P41.more}
        </button>
      ) : null}
      <p className="m-0 text-[14px] text-[#5f6166]">{P41.privacy}</p>
    </section>
  );
}

/** Runs a change; a "step_up_required" answer opens the authenticator dialog, then runs it once more. */
function useStepUpRun(stepApi: StepApi | undefined, lang: Lang) {
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);
  const run = useCallback(async (f: () => Promise<void>, onErr: (m: string) => void) => {
    try {
      await f();
    } catch (e) {
      if (e instanceof ApiError && e.code === "step_up_required" && stepApi) setRetry(() => f);
      else onErr(errText(e));
    }
  }, [stepApi]);
  const dialog =
    retry && stepApi ? (
      <StepUpDialog
        api={stepApi}
        lang={lang}
        onCancel={() => setRetry(null)}
        onDone={() => {
          const f = retry;
          setRetry(null);
          void f();
        }}
      />
    ) : null;
  return { run, dialog };
}

/** The owner's mockup card: server setting, admin switch and what the homepage shows (effective). */
export function RegistrationCard({ api, t, stepApi, lang = "en" }: { api: PlatformAdminApi; t: string; stepApi?: StepApi; lang?: Lang }) {
  const P41 = p41Copy(lang);
  const [v, setV] = useState<RegistrationView | null>(null);
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  useEffect(() => {
    if (!api.registration) return;
    let live = true;
    api.registration(t).then(
      (x) => live && setV(x),
      (e) => live && (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))),
    );
    return () => {
      live = false;
    };
  }, [api, t]);
  if (!api.registration || gone) return null;
  const want = v ? !v.switch : false;
  const confirm = () => {
    if (!v || !api.setRegistration) return;
    const r = reason.trim();
    if (r.length < 5 || r.length > 200) return setBad(true);
    setBad(false);
    setErr(null);
    void run(async () => {
      const nv = await api.setRegistration!(t, want, r);
      setV(nv);
      setAsking(false);
      setReason("");
      setOk(P41.regDone[String(nv.switch) as "true" | "false"]);
    }, setErr);
  };
  const until = v?.server.ends_at ? istStamp(v.server.ends_at) : "";
  return (
    <section className={`${CARD} grid gap-3 p-4`} data-testid="p41-registration" aria-label={P41.regTitle}>
      <h2 className="m-0 text-[20px] font-semibold">{P41.regTitle}</h2>
      <p className="m-0 text-[15px] text-[#3d3d42]">{P41.regIntro}</p>
      {v ? (
        <>
          <dl className="m-0 grid gap-1 text-[15px]">
            <div className="flex justify-between gap-2"><dt>{P41.regServer}</dt><dd className="m-0 font-semibold" data-testid="p41-reg-server">{v.server.open_pilot ? P41.on : P41.off}</dd></div>
            <div className="flex justify-between gap-2"><dt>{P41.regSwitch}</dt><dd className="m-0 font-semibold" data-testid="p41-reg-switch">{v.switch ? P41.on : P41.off}</dd></div>
            <div className="flex justify-between gap-2"><dt>{P41.regEffective}</dt><dd className={`m-0 font-semibold ${v.effective ? "text-[#1d6b3a]" : "text-[#8a4b00]"}`} data-testid="p41-reg-effective">{v.effective ? P41.open : P41.closed}</dd></div>
          </dl>
          <p className="m-0 text-[15px]" data-testid="p41-reg-reason">{p41(P41.regReason[v.reason], { until })}</p>
          <ul className="m-0 grid list-none gap-1 p-0 text-[15px] text-[#3d3d42]" data-testid="p41-reg-limits">
            <li>{p41(P41.regAccounts, { total: v.limits.total, max: v.limits.max })}</li>
            <li>{p41(P41.regToday, { today: v.limits.today, daily: v.limits.daily_max })}</li>
            {v.email && (v.email.daily_budget ?? v.email.daily_cap) ? <li>{p41(P41.regEmails, { sent: v.email.today, budget: v.email.daily_budget ?? v.email.daily_cap ?? 0 })}</li> : null}
          </ul>
          {v.editable && api.setRegistration ? (
            asking ? (
              <div className="grid gap-2 rounded-[12px] border border-[#d6cfd2] p-3" data-testid="p41-reg-confirm">
                <p className="m-0 text-[15px] font-semibold">{want ? P41.regConfirmOpen : P41.regConfirmClose}</p>
                <label className="grid gap-1 text-[15px]">
                  {P41.regReasonLabel}
                  <textarea className={INPUT} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={bad} data-testid="p41-reg-reason-input" />
                </label>
                {bad ? <p className="m-0 text-[#800020]" role="alert" data-testid="p41-reg-reason-error">{P41.regReasonShort}</p> : null}
                <span className="flex flex-wrap gap-2">
                  <button type="button" className={bPrimary} onClick={confirm} data-testid="p41-reg-yes">{P41.regConfirm}</button>
                  <button type="button" className={bSecondary} onClick={() => (setAsking(false), setBad(false))} data-testid="p41-reg-no">{P41.cancel}</button>
                </span>
              </div>
            ) : (
              <button type="button" className={v.switch ? bSecondary : bPrimary} onClick={() => (setAsking(true), setOk(null))} data-testid="p41-reg-toggle">
                {v.switch ? P41.regClose : P41.regOpen}
              </button>
            )
          ) : (
            <p className="m-0 text-[14px] text-[#5f6166]" data-testid="p41-reg-readonly">{P41.regReadOnly}</p>
          )}
          <p className="m-0 text-[14px] text-[#5f6166]">{P41.regNote}</p>
        </>
      ) : null}
      {ok ? <p className="m-0 font-semibold text-[#1d6b3a]" role="status" data-testid="p41-reg-ok">{ok}</p> : null}
      {err ? <p className="m-0 text-[#800020]" role="alert" data-testid="p41-reg-error">{err}</p> : null}
      {dialog}
    </section>
  );
}

/** F0 registry: which service runs each part of MedBridge here, and whether it is available. No secrets. */
export function ProviderStatus({ api, t, lang = "en" }: { api: PlatformAdminApi; t: string; lang?: Lang }) {
  const P41 = p41Copy(lang);
  const [v, setV] = useState<ProviderStatusView | null>(null);
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!api.providers) return;
    let live = true;
    api.providers(t).then(
      (x) => live && setV(x),
      (e) => live && (e instanceof ApiError && e.status === 404 ? setGone(true) : setErr(errText(e))),
    );
    return () => {
      live = false;
    };
  }, [api, t]);
  if (!api.providers || gone) return null;
  return (
    <section className={`${CARD} grid gap-3 p-4`} data-testid="p41-providers" aria-label={P41.provTitle}>
      <h2 className="m-0 text-[20px] font-semibold">{P41.provTitle}</h2>
      <p className="m-0 text-[15px] text-[#3d3d42]">{P41.provIntro}</p>
      {err ? <p className="m-0 text-[#800020]" role="alert" data-testid="p41-providers-error">{err}</p> : null}
      {v ? (
        <>
          <p className="m-0 text-[15px] font-semibold" data-testid="p41-providers-summary">
            {p41(P41.provSummary, { working: v.counts.working ?? 0, mock: v.counts.mock ?? 0, paid: v.counts.needs_paid_activation ?? 0, down: v.unavailable })}
          </p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {v.items.map((p) => (
              <li key={p.slot} className={`${ROWBOX} grid gap-1 text-[15px]`} data-testid="p41-provider-row">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="min-w-0 break-words font-semibold">{p.service_name}</span>
                  <span className={`font-semibold ${p.available ? "text-[#1d6b3a]" : "text-[#8a4b00]"}`} data-testid={`p41-provider-${p.slot}`}>{p.available ? P41.provAvailable : P41.provUnavailable}</span>
                </span>
                <span className="text-[#3d3d42]">
                  {p.adapter} · {P41.provStatus[p.status] ?? p.status}
                  {p.capabilities.runs_on ? ` · ${(P41.provRuns as Record<string, string>)[p.capabilities.runs_on] ?? p.capabilities.runs_on}` : ""}
                </span>
                {!p.available && p.reason ? <span className="text-[14px] text-[#5f6166]">{p.reason}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
