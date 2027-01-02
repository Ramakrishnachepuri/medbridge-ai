// P4.2 Platform Admin record lifecycle (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 2;
// admin-lifecycle PLAN.md sections 5 and 10): the inline row action panel (one open at a time, right under the row
// that was tapped), the reason dialog (the authenticator code is asked for by the server's step-up), the bulk
// archive bar (at most 25 rows), and View details and View activity for accounts. Protected and own accounts get
// no action and no checkbox. Every target is at least 44 px. The server and the database check everything again.
import { useEffect, useRef, useState } from "react";
import { BTN, BTN_SMALL, INPUT } from "../ds";
import { reveal } from "../ui/reveal";
import type { Lang } from "./i18n";
import { p41, p41Copy } from "./platformCopy";
import { type AccountActivity, type AccountDetails, type LifeAction, type PlatformAdminApi, type PlatformListKind, type RowPlan, p41Stamp, statusWord } from "./platformModel";
import { errText } from "./stepUpRun";

const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;
const bDanger = `${BTN.danger} ${BTN_SMALL}`;
const FOCUSABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** The kebab: a 44 x 44 px button that opens and closes the row's action panel. */
export function RowMenuButton({ open, name, panelId, onToggle, testId, lang }: { open: boolean; name: string; panelId: string; onToggle: () => void; testId: string; lang: Lang }) {
  return (
    <button
      type="button"
      className="inline-flex h-11 min-h-11 w-11 min-w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#d6cfd2] bg-white text-[20px] font-bold leading-none text-[#800020] hover:border-[#800020] focus:outline-none focus:ring-2 focus:ring-[#800020]"
      aria-expanded={open}
      aria-controls={panelId}
      aria-label={p41(p41Copy(lang).life.menu, { name })}
      onClick={onToggle}
      data-testid={testId}
    >
      <span aria-hidden="true">⋮</span>
    </button>
  );
}

/** The inline panel under one row: View details and View activity (accounts), then the lifecycle actions for the
 * row's state; a protected or own account shows one line and no action. Esc closes it and gives focus back. */
export function RowPanel({ api, t, kind, rowId, name, plan, lang, panelId, onAct, onClose }: { api: PlatformAdminApi; t: string; kind: PlatformListKind; rowId: string; name: string; plan: RowPlan; lang: Lang; panelId: string; onAct: (a: LifeAction) => void; onClose: () => void }) {
  const L = p41Copy(lang).life;
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<null | "details" | "activity">(null);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus({ preventScroll: true });
    reveal(ref.current, { focus: false, block: "nearest" });
  }, []);
  return (
    <div
      ref={ref}
      id={panelId}
      role="group"
      aria-label={p41(L.menu, { name })}
      className="grid gap-2 rounded-[12px] border border-[#d6cfd2] bg-[#faf7f8] p-3 scroll-mt-4 scroll-mb-[104px]"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
      data-testid={`p42-${kind}-panel`}
    >
      {plan.locked ? (
        <p className="m-0 text-[15px] font-semibold text-[#3d3d42]" data-testid={`p42-${kind}-locked`}>
          {plan.locked === "protected" ? L.protectedLine : L.selfLine}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {plan.views && api.details ? (
          <button type="button" className={bSecondary} aria-pressed={view === "details"} onClick={() => setView(view === "details" ? null : "details")} data-testid={`p42-${kind}-details`}>
            {L.details}
          </button>
        ) : null}
        {plan.views && api.activity ? (
          <button type="button" className={bSecondary} aria-pressed={view === "activity"} onClick={() => setView(view === "activity" ? null : "activity")} data-testid={`p42-${kind}-activity`}>
            {L.activity}
          </button>
        ) : null}
        {plan.actions.map((a) => (
          <button
            key={a.id}
            type="button"
            className={a.id === "suspend" || a.id === "archive" ? bSecondary : bPrimary}
            disabled={!!a.blocked}
            aria-describedby={a.blocked ? `${panelId}-why` : undefined}
            onClick={() => onAct(a.id)}
            data-testid={`p42-${kind}-act-${a.id}`}
          >
            {L[a.id]}
          </button>
        ))}
        <button type="button" className={`${BTN.ghost} ${BTN_SMALL}`} onClick={onClose} data-testid={`p42-${kind}-panel-close`}>
          {L.close}
        </button>
      </div>
      {plan.actions.find((a) => a.blocked) ? (
        <p id={`${panelId}-why`} className="m-0 text-[14px] text-[#5f6166]" data-testid={`p42-${kind}-blocked`}>
          {L[plan.actions.find((a) => a.blocked)!.blocked!]}
        </p>
      ) : null}
      {plan.actions.length ? (
        // WS3 (N16.2): what each action here does, and how to undo it, before anything is pressed
        <section className="grid gap-1 text-[14px] text-[#3d3d42]" aria-label={L.helpTitle} data-testid={`p42-${kind}-help`}>
          <p className="m-0 font-semibold">{L.helpTitle}</p>
          <ul className="m-0 grid list-none gap-1 p-0">
            {plan.actions.map((a) => (
              <li key={a.id} data-testid={`p42-${kind}-help-${a.id}`}>
                <b>{L[a.id]}</b>: {L.help[a.id]}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view === "details" && api.details ? <DetailsView api={api} t={t} id={rowId} lang={lang} /> : null}
      {view === "activity" && api.activity ? <ActivityView api={api} t={t} id={rowId} lang={lang} /> : null}
    </div>
  );
}

function DetailsView({ api, t, id, lang }: { api: PlatformAdminApi; t: string; id: string; lang: Lang }) {
  const P41 = p41Copy(lang);
  const L = P41.life;
  const [d, setD] = useState<AccountDetails | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.details!(t, id).then(
      (x) => live && setD(x),
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [api, t, id]);
  const role = (r: { role: string; tenant_name: string; tenant_kind: string; status: string }) =>
    `${(P41.role as Record<string, string>)[r.role] ?? r.role}${r.tenant_kind === "platform" ? "" : `, ${r.tenant_name}`}${r.status !== "active" ? ` (${statusWord(r.status, lang)})` : ""}`;
  return (
    <section className="grid gap-1 rounded-[12px] border border-[#e4dfe1] bg-white p-3" aria-label={L.detailsTitle} data-testid="p42-details">
      <h3 className="m-0 text-[16px] font-semibold">{L.detailsTitle}</h3>
      {err ? <p className="m-0 text-[#800020]" role="alert">{err}</p> : null}
      {d ? (
        <dl className="m-0 grid gap-1 text-[15px]">
          <Item k={L.dEmail} v={d.email} />
          <Item k={L.dStatus} v={statusWord(d.status, lang)} testId="p42-details-status" />
          <Item k={L.dCreated} v={p41Stamp(d.created_at, lang)} />
          <Item k={L.dLastSignIn} v={d.last_sign_in ? p41Stamp(d.last_sign_in, lang) : P41.noSignIn} />
          <Item k={L.dTwoStep} v={d.mfa_enrolled ? L.twoStepOn : L.twoStepOff} />
          <Item k={L.dRoles} v={d.roles.length ? d.roles.map(role).join(" · ") : P41.noRole} />
          {d.pilot ? <Item k={L.dPilot} v={d.pilot.revoked_at ? P41.revoked : ((P41.pilot as Record<string, string>)[d.pilot.kind] ?? d.pilot.kind)} /> : null}
          <Item k={L.dLinked} v={p41(L.linked, { patients: d.linked.patient_profiles, doctors: d.linked.doctor_records, apps: d.linked.applications })} />
          {d.archived_at ? <Item k={L.dArchived} v={p41Stamp(d.archived_at, lang)} testId="p42-details-archived" /> : null}
        </dl>
      ) : null}
    </section>
  );
}

function Item({ k, v, testId }: { k: string; v: string; testId?: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-[#5f6166]">{k}</dt>
      <dd className="m-0 min-w-0 break-words font-semibold" data-testid={testId}>
        {v}
      </dd>
    </div>
  );
}

function ActivityView({ api, t, id, lang }: { api: PlatformAdminApi; t: string; id: string; lang: Lang }) {
  const P41 = p41Copy(lang);
  const L = P41.life;
  const [items, setItems] = useState<AccountActivity["items"] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async (cursor?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.activity!(t, id, cursor);
      setItems((old) => (cursor && old ? [...old, ...r.items] : r.items));
      setNext(r.next_cursor);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, t, id]);
  return (
    <section className="grid gap-2 rounded-[12px] border border-[#e4dfe1] bg-white p-3" aria-label={L.activityTitle} data-testid="p42-activity">
      <h3 className="m-0 text-[16px] font-semibold">{L.activityTitle}</h3>
      {err ? <p className="m-0 text-[#800020]" role="alert">{err}</p> : null}
      {items && items.length === 0 ? <p className="m-0 text-[#5f6166]" data-testid="p42-activity-none">{L.activityNone}</p> : null}
      {items && items.length ? (
        <ul className="m-0 grid list-none gap-1 p-0 text-[15px]" aria-busy={busy}>
          {items.map((x, i) => (
            <li key={`${x.occurred_at}-${i}`} className="grid gap-0.5 border-b border-[#efeaec] pb-1 last:border-0" data-testid="p42-activity-row">
              <span className="break-words font-semibold">{x.action}</span>
              <span className="text-[14px] text-[#5f6166]">
                {[(L.outcome as Record<string, string>)[x.outcome] ?? x.outcome, x.by_self ? L.activitySelf : x.actor ? p41(L.activityBy, { actor: x.actor }) : L.activitySystem, p41Stamp(x.occurred_at, lang)].join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {next ? (
        <button type="button" className={bSecondary} disabled={busy} onClick={() => void load(next)} data-testid="p42-activity-more">
          {P41.more}
        </button>
      ) : null}
      <p className="m-0 text-[14px] text-[#5f6166]">{L.activityNote}</p>
    </section>
  );
}

/** The reason dialog for one change or a bulk archive: modal, focus kept inside, Esc cancels. */
export function ReasonDialog({ title, text, danger, busy, err, lang, onConfirm, onCancel, testId }: { title: string; text: string; danger: boolean; busy: boolean; err: string | null; lang: Lang; onConfirm: (reason: string) => void; onCancel: () => void; testId: string }) {
  const L = p41Copy(lang).life;
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== "Tab" || !box.current) return;
    const els = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${testId}-title`} className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4" data-testid={testId}>
      <form
        ref={box}
        className="grid w-full max-w-md gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4"
        onKeyDown={trap}
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const r = reason.trim();
          if (r.length < 5 || r.length > 200) {
            // the field to fix gets the focus back, with its message read out (role alert)
            setBad(true);
            field.current?.focus();
            return;
          }
          setBad(false);
          onConfirm(r);
        }}
      >
        <h2 id={`${testId}-title`} className="m-0 break-words text-[18px] font-semibold text-[#800020]" data-testid={`${testId}-title`}>
          {title}
        </h2>
        <p className="m-0 text-[15px]">{text}</p>
        <label className="grid gap-1 text-[15px] font-semibold">
          {L.reasonLabel}
          <textarea ref={field} className={INPUT} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={bad} data-testid={`${testId}-reason`} />
        </label>
        {bad ? (
          <p className="m-0 text-[#800020]" role="alert" data-testid={`${testId}-short`}>
            {L.reasonShort}
          </p>
        ) : null}
        {err ? (
          <p className="m-0 break-words text-[#800020]" role="alert" data-testid={`${testId}-error`}>
            {err}
          </p>
        ) : null}
        <p className="m-0 text-[14px] text-[#5f6166]">{L.stepNote}</p>
        <span className="flex flex-wrap gap-2">
          <button type="submit" className={danger ? bDanger : bPrimary} disabled={busy} aria-busy={busy || undefined} data-testid={`${testId}-yes`}>
            {L.confirm}
          </button>
          <button type="button" className={bSecondary} onClick={onCancel} data-testid={`${testId}-no`}>
            {p41Copy(lang).cancel}
          </button>
        </span>
      </form>
    </div>
  );
}

/** Shown while at least one row is ticked: how many, Archive selected (only when every ticked row can be
 * archived), Clear. Sticks to the bottom of the screen above the phone's bottom bar. */
export function BulkBar({ kind, n, can, lang, onArchive, onClear }: { kind: PlatformListKind; n: number; can: boolean; lang: Lang; onArchive: () => void; onClear: () => void }) {
  const L = p41Copy(lang).life;
  return (
    <div role="region" aria-label={p41(L.selected, { n })} className="sticky bottom-[96px] z-10 grid gap-1 rounded-[12px] border border-[#800020] bg-white p-3 shadow-[0_2px_12px_rgba(0,0,0,0.12)] lg:bottom-3" data-testid={`p42-${kind}-bulk`}>
      <span className="flex flex-wrap items-center gap-2">
        <b className="text-[15px]" data-testid={`p42-${kind}-bulk-count`}>
          {p41(L.selected, { n })}
        </b>
        <button type="button" className={bSecondary} disabled={!can} aria-describedby={can ? undefined : `p42-${kind}-bulk-why`} onClick={onArchive} data-testid={`p42-${kind}-bulk-archive`}>
          {L.bulkArchive}
        </button>
        <button type="button" className={`${BTN.ghost} ${BTN_SMALL}`} onClick={onClear} data-testid={`p42-${kind}-bulk-clear`}>
          {L.bulkClear}
        </button>
      </span>
      <span id={`p42-${kind}-bulk-why`} className="text-[14px] text-[#5f6166]">
        {can ? L.bulkMax : L.bulkNeed}
      </span>
    </div>
  );
}
