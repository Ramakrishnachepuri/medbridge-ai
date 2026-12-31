// P4.3 Platform Admin controlled test-data deletion and the retention sweep (owner-approved consolidated assessment
// 2026-12-28, Platform Admin Phase 3 with the recommended options; admin-lifecycle PLAN.md sections 5, 7 and 9).
// The delete dialog first asks the server for the preview (every check and the counts per account, no personal
// detail), then asks for the words the server gives for that number of accounts in the page language and a reason;
// the authenticator code is asked for by the server's step-up. The retention card runs the existing sweep of
// records a clinic kept whose period has ended. Every target is at least 44 px; dates are plain words with IST.
// The server and the database check everything again. Shown only where the server turns it on.
import { useEffect, useRef, useState } from "react";
import { BTN, BTN_SMALL, CARD, INPUT } from "../ds";
import { ApiError } from "../types";
import type { Lang } from "./i18n";
import { p43Copy } from "./p43Copy";
import { type PlatformAdminApiP43, type RetentionView, TEST_CHECKS, TEST_COUNTS, type TestPreview } from "./p43Model";
import { ReasonDialog } from "./PlatformLifecycle";
import { p41 } from "./platformCopy";
import { p41Stamp } from "./platformModel";
import { type StepApi, errText, useStepUpRun } from "./stepUpRun";

const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;
const bDanger = `${BTN.danger} ${BTN_SMALL}`;
const FOCUSABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** A calendar day (YYYY-MM-DD) in plain words in the page language, such as "26 Jan 2027". */
export function dayWords(day: string | null | undefined, lang: Lang = "en"): string {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return "";
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const loc = lang === "te" ? "te-IN" : lang === "hi" ? "hi-IN" : "en-IN";
  return new Intl.DateTimeFormat(loc, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** The Test tag: 14 px, text and border (never colour alone); the basis shows on pointer hover; the preview names it. */
export function TestTag({ basis, lang }: { basis: string; lang: Lang }) {
  const T = p43Copy(lang);
  const why = (T.basis as Record<string, string>)[basis] ?? T.testTagHint;
  return (
    <span className="ml-2 inline-block rounded-full border border-[#800020] px-2 text-[14px] font-semibold text-[#800020]" title={why} data-testid="p43-test-tag">
      {T.testTag}
    </span>
  );
}

/** The delete dialog for 1 to 10 accounts: preview, typed words, reason, then the delete. */
export function DeleteTestDialog({ api, t, ids, names, lang, stepApi, onDone, onCancel }: { api: PlatformAdminApiP43; t: string; ids: string[]; names: Record<string, string>; lang: Lang; stepApi?: StepApi; onDone: (n: number) => void; onCancel: () => void }) {
  const T = p43Copy(lang);
  const [pv, setPv] = useState<TestPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [bad, setBad] = useState<null | "phrase" | "reason">(null);
  const [busy, setBusy] = useState(false);
  const { run, dialog, asking } = useStepUpRun(stepApi, lang);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    api.testPreview!(t, ids).then(
      (x) => live && setPv(x),
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [api, t, ids]);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, [pv]);
  const phrase = pv ? pv.phrases[lang] ?? pv.phrases.en : "";
  const title = ids.length === 1 ? p41(T.dialogTitle.one, { name: names[ids[0]] ?? "" }) : p41(T.dialogTitle.many, { n: ids.length });
  const trap = (e: React.KeyboardEvent) => {
    if (asking) return; // the authenticator dialog on top handles its own keys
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
  const submit = () => {
    if (!pv?.token || busy) return;
    if (typed.trim() !== phrase) return setBad("phrase");
    const r = reason.trim();
    if (r.length < 5 || r.length > 200) return setBad("reason");
    setBad(null);
    setErr(null);
    void run(
      async () => {
        setBusy(true);
        try {
          const out = await api.testDelete!(t, ids, pv.token!, typed.trim(), r);
          onDone(out.deleted);
        } catch (e) {
          if (e instanceof ApiError && e.code !== "step_up_required") setErr(errText(e));
          else throw e;
        } finally {
          setBusy(false);
        }
      },
      (m) => setErr(m),
    );
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="p43-delete-title" className="fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/40 p-4" data-testid="p43-delete-dialog">
      <div ref={box} className="grid max-h-[calc(100dvh-2rem)] w-full max-w-lg gap-3 overflow-y-auto rounded-[14px] border border-[#e4dfe1] bg-white p-4" onKeyDown={trap}>
        <h2 id="p43-delete-title" className="m-0 break-words text-[18px] font-semibold text-[#800020]" data-testid="p43-delete-title">
          {title}
        </h2>
        <p className="m-0 text-[15px]">{T.dialogIntro}</p>
        <section className="grid gap-2" aria-label={T.previewTitle}>
          <h3 className="m-0 text-[16px] font-semibold">{T.previewTitle}</h3>
          {!pv && !err ? <p className="m-0 text-[#5f6166]">{T.previewLoading}</p> : null}
          {pv ? (
            <>
              <p className={`m-0 font-semibold ${pv.deletable ? "text-[#1d6b3a]" : "text-[#800020]"}`} role="status" data-testid="p43-preview-verdict">
                {pv.deletable ? T.previewOk : T.previewRefused}
              </p>
              <ul className="m-0 grid list-none gap-2 p-0">
                {pv.accounts.map((a) => {
                  const failed = TEST_CHECKS.filter((k) => !a.checks[k]);
                  return (
                    <li key={a.id} className="grid gap-1 rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]" data-testid="p43-preview-row">
                      <b className="break-words">{names[a.id] ?? a.id}</b>
                      <span className="text-[14px] text-[#3d3d42]">{a.basis ? (T.basis as Record<string, string>)[a.basis] : T.notVerified}</span>
                      {failed.length ? (
                        <ul className="m-0 grid list-none gap-0.5 p-0 text-[14px] text-[#800020]" data-testid="p43-preview-failed">
                          {failed.map((k) => (
                            <li key={k}>{`${T.check[k]}: ${T.fail}`}</li>
                          ))}
                        </ul>
                      ) : null}
                      {a.verified && !a.deletable ? <span className="text-[14px] text-[#800020]">{T.needSuspended}</span> : null}
                      <span className="text-[14px] text-[#5f6166]" data-testid="p43-preview-counts">
                        {TEST_COUNTS.map((k) => `${T.count[k]} ${a.counts[k] ?? 0}`).join(" · ")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </section>
        {pv?.token ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label className="grid gap-1 text-[15px] font-semibold">
              <span className="break-words">{p41(T.typeLabel, { phrase })}</span>
              <input className={INPUT} value={typed} maxLength={80} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} aria-invalid={bad === "phrase"} data-testid="p43-delete-phrase" />
            </label>
            {bad === "phrase" ? (
              <p className="m-0 text-[#800020]" role="alert" data-testid="p43-delete-phrase-wrong">
                {T.typeWrong}
              </p>
            ) : null}
            <label className="grid gap-1 text-[15px] font-semibold">
              {T.reasonLabel}
              <textarea className={INPUT} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={bad === "reason"} data-testid="p43-delete-reason" />
            </label>
            {bad === "reason" ? (
              <p className="m-0 text-[#800020]" role="alert" data-testid="p43-delete-reason-short">
                {T.reasonShort}
              </p>
            ) : null}
            <p className="m-0 text-[14px] text-[#5f6166]">{`${p41(T.expires, { when: p41Stamp(pv.expires_at, lang) })} ${T.stepNote}`}</p>
            {err ? (
              <p className="m-0 break-words text-[#800020]" role="alert" data-testid="p43-delete-error">
                {err}
              </p>
            ) : null}
            <span className="flex flex-wrap gap-2">
              <button type="submit" className={bDanger} disabled={busy} aria-busy={busy || undefined} data-testid="p43-delete-yes">
                {T.confirm}
              </button>
              <button type="button" className={bSecondary} onClick={onCancel} data-testid="p43-delete-no">
                {T.cancel}
              </button>
            </span>
          </form>
        ) : (
          <>
            {err ? (
              <p className="m-0 break-words text-[#800020]" role="alert" data-testid="p43-delete-error">
                {err}
              </p>
            ) : null}
            <span className="flex flex-wrap gap-2">
              <button type="button" className={bSecondary} onClick={onCancel} data-testid="p43-delete-no">
                {T.close}
              </button>
            </span>
          </>
        )}
      </div>
      {dialog}
    </div>
  );
}

/** Records kept by clinics: how many are ready to erase, and the button that runs the sweep (step-up, reason). */
export function RetentionCard({ api, t, stepApi, lang = "en" }: { api: PlatformAdminApiP43; t: string; stepApi?: StepApi; lang?: Lang }) {
  const T = p43Copy(lang);
  const [v, setV] = useState<RetentionView | null>(null);
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [askErr, setAskErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  const load = () =>
    api.retention!(t).then(setV, (e) => {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setGone(true);
      else setErr(errText(e));
    });
  useEffect(() => {
    if (!api.retention) return setGone(true);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, t]);
  if (gone) return null;
  return (
    <section className={`${CARD} grid gap-3 p-4`} aria-labelledby="p43-retention-title" data-testid="p43-retention">
      <h2 id="p43-retention-title" className="m-0 text-[20px] font-semibold">
        {T.sweepTitle}
      </h2>
      <p className="m-0 text-[15px] text-[#3d3d42]">{T.sweepIntro}</p>
      {err ? (
        <p className="m-0 text-[#800020]" role="alert">
          {err}
        </p>
      ) : null}
      {v ? (
        <dl className="m-0 grid gap-1 text-[15px]">
          {(
            [
              [T.sweepDue, String(v.due), "p43-retention-due"],
              [T.sweepKept, String(v.kept), "p43-retention-kept"],
              [T.sweepNext, v.next_end ? dayWords(v.next_end, lang) : T.sweepNone, "p43-retention-next"],
              [T.sweepLast, v.last_run ? p41Stamp(v.last_run, lang) : T.sweepNever, "p43-retention-last"],
              // WS4 10.16: the $0 production trigger is this button, once a month (the job runner refuses production)
              [T.sweepEvery, nextMonthly(v.last_run) ? dayWords(nextMonthly(v.last_run)!, lang) : T.sweepDueNow, "p43-retention-every"],
            ] as const
          ).map(([k, val, id]) => (
            <div key={id} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-[#5f6166]">{k}</dt>
              <dd className="m-0 font-semibold" data-testid={id}>
                {val}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p className="m-0 text-[14.5px] text-[#5f6166]" data-testid="p43-retention-manual">{T.sweepManual}</p>
      {done ? (
        <p className="m-0 font-semibold text-[#1d6b3a]" role="status" data-testid="p43-retention-done">
          {done}
        </p>
      ) : null}
      <span>
        <button type="button" className={bPrimary} disabled={!v} onClick={() => (setAskErr(null), setAsk(true))} data-testid="p43-retention-run">
          {T.sweepRun}
        </button>
      </span>
      {ask ? (
        <ReasonDialog
          testId="p43-retention-dialog"
          lang={lang}
          title={T.sweepDialogTitle}
          text={T.sweepDialogText}
          danger
          busy={busy}
          err={askErr}
          onCancel={() => setAsk(false)}
          onConfirm={(reason) => {
            setBusy(true);
            setAskErr(null);
            void run(
              async () => {
                try {
                  const r = await api.retentionSweep!(t, reason);
                  setDone(p41(T.sweepDone, { n: r.erased }));
                  setAsk(false);
                  void load();
                } finally {
                  setBusy(false);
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

/** WS4 10.16: the day the next monthly sweep is due (30 days after the last one), or null when none ran or it is due. */
export function nextMonthly(lastRun: string | null | undefined, now: number = Date.now()): string | null {
  const t = lastRun ? Date.parse(lastRun) : NaN;
  if (Number.isNaN(t)) return null;
  const due = t + 30 * 86_400_000;
  return due > now ? new Date(due).toISOString().slice(0, 10) : null;
}
