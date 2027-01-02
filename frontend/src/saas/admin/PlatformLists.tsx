// P4.1 Platform Admin dashboards (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 1,
// recommended options): the Accounts, Doctors, Clinics and Applications lists with server-side search, status
// chips (Active, Pending or Waiting by default), counts and paging; the Public registration card (an app-level
// switch the server setting always overrides; reason, authenticator code, audit); the Service status panel
// (F0 registry, no secrets). Every list read is audited by the server; the search text is never stored.
// P4.2 adds the row action panel, the reason dialog, the bulk archive bar and the Archived chip (PlatformLifecycle.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import { BTN, BTN_SMALL, CARD, INPUT, Segmented } from "../ds";
import { ApiError } from "../types";
import { useReveal } from "../ui/reveal";
import type { Lang } from "./i18n";
import { BulkBar, ReasonDialog, RowMenuButton, RowPanel } from "./PlatformLifecycle";
import { p41, p41Copy } from "./platformCopy";
import { p43Copy } from "./p43Copy";
import { type PlatformAdminApiP43, TEST_DELETE_MAX, type TestListResult, canBulkDelete, testDeletePlan, testTag } from "./p43Model";
import { DeleteTestDialog, RetentionCard, TestTag } from "./PlatformTestData";
import { BULK_MAX, DEFAULT_STATUS, type LifeAction, p41Stamp, type PlatformAdminApi, type PlatformListKind, type PlatformListResult, type PlatformRow, type PlatformSort, type ProviderStatusView, type RegistrationView, TONE, canBulkArchive, rowLines, rowPlan, statusWord, tilesFor } from "./platformModel";
import { type StepApi, errText, useStepUpRun } from "./stepUpRun";

export type { PlatformListKind, PlatformSort, PlatformListParams, AccountRow, DoctorListRow, ClinicListRow, ApplicationListRow, PlatformRow, PlatformListResult, RegistrationView, ProviderRow, ProviderStatusView, PlatformAdminApi } from "./platformModel";

const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;
const ROWBOX = "rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3";
const rowId = (r: PlatformRow) => (r as { id: string }).id;
/** The record's name as the dialogs and result lines say it. */
function nameOf(kind: PlatformListKind, r: PlatformRow): string {
  const x = r as { display_name?: string; name?: string | null; email?: string };
  return (kind === "accounts" || kind === "doctors" ? x.display_name : kind === "clinics" ? x.name : (x.name ?? x.email)) || x.email || "";
}

/** One searchable, filterable, paged list (server-side), as in the owner's Pilot accounts mockup. */
export function PlatformListView({ api, t, kind, title, testId, lang = "en", stepApi, canChange = false, onTestDeletion }: { api: PlatformAdminApi; t: string; kind: PlatformListKind; title: string; testId: string; lang?: Lang; stepApi?: StepApi; canChange?: boolean; onTestDeletion?: (on: boolean) => void }) {
  const P41 = p41Copy(lang);
  const L = P41.life;
  // P4.2: row actions only for a platform admin and only where the server has the lifecycle routes
  const life = canChange && !!api.lifecycle;
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [ask, setAsk] = useState<null | { action: LifeAction | "bulk"; ids: string[]; name: string }>(null);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [done, setDone] = useState<null | { text: string; n: number }>(null);
  const doneRef = useReveal<HTMLParagraphElement>(done?.n ?? null);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  // P4.3: Delete test data (accounts), only where the server turns it on (SAAS_FLAG_ADMIN_DELETION)
  const T43 = p43Copy(lang);
  const api43 = api as PlatformAdminApiP43;
  const [del, setDel] = useState<string[] | null>(null);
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
        if (kind === "accounts") onTestDeletion?.(!!(r as TestListResult).test_deletion);
        setRows((old) => (cursor ? [...old, ...r.items] : r.items));
        if (!cursor) {
          // a fresh first page keeps the open panel and the ticks only for rows still on it (a late search
          // answer must not close the panel the person just opened)
          const here = new Set(r.items.map(rowId));
          setPicked((old) => new Set([...old].filter((x) => here.has(x))));
          setOpen((o) => (o && here.has(o) ? o : null));
        }
      } catch (e) {
        if (n !== seq.current) return;
        if (e instanceof ApiError && e.status === 404) setGone(true);
        else setErr(errText(e));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    },
    [api, t, kind, status, q, sort, onTestDeletion],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (gone) return null;
  const testOn = kind === "accounts" && life && !!(res as TestListResult | null)?.test_deletion && !!api43.testPreview && !!api43.testDelete;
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
      {done ? (
        <p ref={doneRef} className="m-0 font-semibold text-[#1d6b3a] scroll-mt-4 scroll-mb-[104px]" role="status" data-testid={`p42-${kind}-done`}>
          {done.text}
        </p>
      ) : null}
      <ul className="m-0 grid list-none gap-2 p-0" aria-busy={busy} data-testid={`p41-${kind}-rows`}>
        {rows.map((r) => {
          const l = rowLines(kind, r, lang);
          const id = rowId(r);
          const plan = rowPlan(kind, r);
          const nm = nameOf(kind, r);
          const panelId = `p42-${kind}-panel-${id}`;
          const on = picked.has(id);
          return (
            <li key={id} className={`${ROWBOX} grid gap-2 text-[15px] scroll-mt-4 scroll-mb-[104px]`} data-testid={`p41-${kind}-row`} data-row-id={id}>
              <div className="flex items-start gap-2">
                {life ? (
                  plan.selectable ? (
                    <label className="-my-1 -ml-1 inline-flex h-11 min-h-11 w-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px]" data-testid={`p42-${kind}-pick`}>
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-[#800020]"
                        checked={on}
                        disabled={!on && picked.size >= BULK_MAX}
                        aria-label={p41(L.select, { name: nm })}
                        onChange={() =>
                          setPicked((old) => {
                            const nx = new Set(old);
                            if (nx.has(id)) nx.delete(id);
                            else if (nx.size < BULK_MAX) nx.add(id);
                            return nx;
                          })
                        }
                      />
                    </label>
                  ) : (
                    <span className="w-11 shrink-0" aria-hidden="true" />
                  )
                ) : null}
                <div className="grid min-w-0 flex-1 gap-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words font-semibold">{l.title}</span>
                    <span className={`font-semibold ${TONE[l.status] ?? ""}`} data-testid={`p41-${kind}-status`}>{statusWord(l.status, lang)}</span>
                  </span>
                  <span className="text-[#3d3d42]">
                    {l.sub}
                    {kind === "accounts" ? (
                      testTag(r) ? <TestTag basis={testTag(r)!} lang={lang} /> : null
                    ) : l.test ? (
                      <span className="ml-2 rounded-full border border-[#d6cfd2] px-2 text-[14px]">{P41.synthetic}</span>
                    ) : null}
                  </span>
                  <span className="text-[14px] text-[#5f6166]">{l.dates}</span>
                </div>
                {life ? <RowMenuButton open={open === id} name={nm} panelId={panelId} lang={lang} onToggle={() => setOpen((o) => (o === id ? null : id))} testId={`p42-${kind}-menu`} /> : null}
              </div>
              {life && open === id ? (
                <RowPanel
                  api={api}
                  t={t}
                  kind={kind}
                  rowId={id}
                  name={nm}
                  plan={plan}
                  lang={lang}
                  panelId={panelId}
                  onAct={(action) => {
                    setAskErr(null);
                    setAsk({ action, ids: [id], name: nm });
                  }}
                  onClose={() => {
                    setOpen(null);
                    document.querySelector<HTMLElement>(`[data-row-id="${id}"] [aria-controls="${panelId}"]`)?.focus();
                  }}
                />
              ) : null}
              {testOn && open === id && testDeletePlan(r) ? (
                <div className="grid gap-1 rounded-[12px] border border-[#d6cfd2] bg-[#faf7f8] p-3" data-testid="p43-row-delete">
                  <span>
                    <button type="button" className={`${BTN.danger} ${BTN_SMALL}`} disabled={!!testDeletePlan(r)!.blocked} aria-describedby={testDeletePlan(r)!.blocked ? `p43-why-${id}` : undefined} onClick={() => setDel([id])} data-testid="p43-act-delete">
                      {T43.deleteAction}
                    </button>
                  </span>
                  {/* WS3 (N16.2): how Delete test data differs from Suspend and Archive */}
                  <span className="text-[14px] text-[#3d3d42]" data-testid="p43-delete-help">{T43.deleteHelp}</span>
                  {testDeletePlan(r)!.blocked ? (
                    <span id={`p43-why-${id}`} className="text-[14px] text-[#5f6166]" data-testid="p43-delete-blocked">
                      {T43.needSuspended}
                    </span>
                  ) : null}
                </div>
              ) : null}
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
      {life && picked.size > 0 ? (
        <BulkBar
          kind={kind}
          n={picked.size}
          can={canBulkArchive(kind, rows.filter((r) => picked.has(rowId(r))))}
          lang={lang}
          onArchive={() => {
            setAskErr(null);
            setAsk({ action: "bulk", ids: rows.filter((r) => picked.has(rowId(r))).map(rowId), name: "" });
          }}
          onClear={() => setPicked(new Set())}
        />
      ) : null}
      {testOn && picked.size > 0 ? (
        <div className="grid gap-1 rounded-[12px] border border-[#d6cfd2] bg-white p-3" role="group" aria-label={T43.bulkDelete} data-testid="p43-bulk">
          <span>
            <button
              type="button"
              className={`${BTN.danger} ${BTN_SMALL}`}
              disabled={!canBulkDelete(rows.filter((r) => picked.has(rowId(r))))}
              aria-describedby="p43-bulk-why"
              onClick={() => setDel(rows.filter((r) => picked.has(rowId(r))).map(rowId))}
              data-testid="p43-bulk-delete"
            >
              {T43.bulkDelete}
            </button>
          </span>
          <span id="p43-bulk-why" className="text-[14px] text-[#5f6166]">
            {canBulkDelete(rows.filter((r) => picked.has(rowId(r)))) ? p41(T43.bulkDeleteMax, { n: TEST_DELETE_MAX }) : `${T43.bulkDeleteNeed} ${p41(T43.bulkDeleteMax, { n: TEST_DELETE_MAX })}`}
          </span>
        </div>
      ) : null}
      {del ? (
        <DeleteTestDialog
          api={api43}
          t={t}
          ids={del}
          names={Object.fromEntries(rows.filter((r) => del.includes(rowId(r))).map((r) => [rowId(r), nameOf(kind, r)]))}
          lang={lang}
          stepApi={stepApi}
          onCancel={() => setDel(null)}
          onDone={(n) => {
            setDel(null);
            setOpen(null);
            setPicked(new Set());
            setDone((d) => ({ text: n === 1 ? T43.doneOne : p41(T43.done, { n }), n: (d?.n ?? 0) + 1 }));
            void load();
          }}
        />
      ) : null}
      {ask ? (
        <ReasonDialog
          testId={`p42-${kind}-dialog`}
          lang={lang}
          title={ask.action === "bulk" ? p41(L.bulkTitle, { n: ask.ids.length }) : p41(L.confirmTitle[ask.action], { name: ask.name })}
          text={ask.action === "bulk" ? L.bulkText : L.confirmText[ask.action]}
          danger={ask.action === "suspend" || ask.action === "archive" || ask.action === "bulk"}
          busy={askBusy}
          err={askErr}
          onCancel={() => setAsk(null)}
          onConfirm={(reason) => {
            const a = ask;
            setAskBusy(true);
            setAskErr(null);
            void run(
              async () => {
                try {
                  if (a.action === "bulk") {
                    const r = await api.bulkArchive!(t, kind, a.ids, reason);
                    setDone((d) => ({ text: p41(L.bulkDone, { n: r.changed }), n: (d?.n ?? 0) + 1 }));
                  } else {
                    await api.lifecycle!(t, kind, a.ids[0], a.action, reason);
                    setDone((d) => ({ text: p41(L.done[a.action as LifeAction], { name: a.name }), n: (d?.n ?? 0) + 1 }));
                  }
                  setAsk(null);
                  setOpen(null);
                  setPicked(new Set());
                  void load();
                } finally {
                  setAskBusy(false);
                }
              },
              (m) => setAskErr(m),
            );
          }}
        />
      ) : null}
      {dialog}
    </section>
  );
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
  const until = v?.server.ends_at ? p41Stamp(v.server.ends_at, lang) : "";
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

/** P4.3: the Accounts list and, for a platform admin, the retention card under it. The card is drawn only once the
 * accounts list says the server has Delete test data and the retention sweep on (`test_deletion`), so a server
 * with them off (the review site, the flag off) is never asked for a route it answers 404. */
export function AccountsDirectory({ retention, ...props }: Omit<Parameters<typeof PlatformListView>[0], "kind" | "onTestDeletion"> & { retention: boolean }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <PlatformListView {...props} kind="accounts" onTestDeletion={setOn} />
      {retention && on ? <RetentionCard api={props.api as PlatformAdminApiP43} t={props.t} stepApi={props.stepApi} lang={props.lang} /> : null}
    </>
  );
}
