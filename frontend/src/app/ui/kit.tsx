// Small shared UI pieces. Large tap targets (48px), 17px body text, visible focus, no gradients.
import { useEffect, useId, useRef } from "react";
import type { Flag } from "../data/model";
import { useApp } from "../state";
import { href } from "../lib/router";

export const btn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] px-5 text-[17px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
export const btnPrimary = `${btn} bg-accent text-white hover:bg-[#6f2f39]`;
export const btnSecondary = `${btn} border-2 border-accent bg-white text-accent hover:bg-accent-soft`;
export const btnQuiet = `${btn} border border-ink/25 bg-white text-ink hover:border-accent hover:text-accent`;
export const btnDanger = `${btn} border-2 border-[#a3262a] bg-white text-[#a3262a] hover:bg-[#fbeaea]`;
export const inputCls = "min-h-12 w-full rounded-[10px] border border-ink/35 bg-white px-3 text-[17px] text-ink placeholder:text-muted focus:border-accent focus:outline-none aria-[invalid=true]:border-[#a3262a]";

export function PageTitle({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="mb-5">
      <h1 ref={ref} tabIndex={-1} className="text-[24px] font-semibold leading-tight text-ink outline-none md:text-[26px]">
        {children}
      </h1>
      {sub ? <p className="mt-1 text-[16px] text-muted">{sub}</p> : null}
    </div>
  );
}

export function BackLink({ to, label }: { to: string; label?: string }) {
  const { t } = useApp();
  return (
    <a href={href(to)} className="mb-3 inline-flex min-h-11 items-center gap-1 text-[16px] font-medium text-accent hover:underline">
      <span aria-hidden="true">←</span> {label ?? t("back")}
    </a>
  );
}

export function Field({ label, error, help, children, optional }: { label: string; error?: string; help?: string; optional?: boolean; children: (id: string, describedBy: string | undefined) => React.ReactNode }) {
  const id = useId();
  const { t } = useApp();
  const desc = [help ? `${id}-help` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-[16px] font-semibold text-ink">
        {label} {optional ? <span className="font-normal text-muted">({t("optional")})</span> : null}
      </label>
      {children(id, desc)}
      {help ? (
        <p id={`${id}-help`} className="mt-1 text-[16px] text-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-err`} className="mt-1 text-[16px] font-medium text-[#a3262a]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Notice({ kind = "info", children, testId }: { kind?: "info" | "success" | "warning" | "error"; children: React.ReactNode; testId?: string }) {
  const cls = {
    info: "border-line bg-panel text-ink",
    success: "border-[#2e6b3f]/40 bg-[#eef6f0] text-[#1f4d2c]",
    warning: "border-[#9a6b00]/40 bg-[#fff7e6] text-[#5c4000]",
    error: "border-[#a3262a]/40 bg-[#fbeaea] text-[#7a1c1f]",
  }[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`my-3 rounded-[12px] border px-4 py-3 text-[16px] leading-[1.55] ${cls}`} data-testid={testId}>
      {children}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <p role="status" aria-live="polite" className="my-4 flex items-center gap-3 text-[17px] text-ink">
      <span className="inline-block h-5 w-5 animate-spin rounded-full border-[3px] border-accent border-t-transparent" aria-hidden="true" />
      {label}
    </p>
  );
}

export function FlagPill({ flag, unreadable }: { flag: Flag; unreadable?: boolean }) {
  const { t } = useApp();
  if (unreadable)
    return <span className="inline-flex items-center rounded-[10px] border border-[#9a6b00] bg-[#fff7e6] px-3 py-0.5 text-[16px] font-semibold text-[#5c4000]">{t("flag_unreadable")}</span>;
  const map = {
    high: ["↑", "bg-accent text-white border-accent"],
    low: ["↓", "bg-[#1f4e79] text-white border-[#1f4e79]"],
    normal: ["✓", "bg-white text-[#1f4d2c] border-[#2e6b3f]"],
    unknown: ["?", "bg-white text-muted border-ink/30"],
  } as const;
  const [icon, cls] = map[flag];
  return (
    <span className={`inline-flex items-start gap-1 whitespace-normal rounded-[10px] border px-2.5 py-0.5 text-[16px] font-semibold leading-snug ${cls}`} data-flag={flag}>
      <span aria-hidden="true">{icon}</span>
      {t(`flag_${flag}`)}
    </span>
  );
}

/** Accessible confirm dialog using the native <dialog> element. */
export function Confirm({ open, message, confirmLabel, onConfirm, onCancel, danger = true, extra }: { open: boolean; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void; danger?: boolean; extra?: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useApp();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onCancel={(e) => (e.preventDefault(), onCancel())} className="m-auto w-[min(92vw,480px)] rounded-[16px] border border-line p-0 shadow-xl backdrop:bg-black/40" aria-labelledby="confirm-msg" data-testid="confirm-dialog">
      {open ? (
        <div className="p-5">
          <p id="confirm-msg" className="text-[18px] leading-[1.5] text-ink">
            {message}
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button type="button" className={btnQuiet} onClick={onCancel} data-testid="confirm-cancel">
              {t("cancel")}
            </button>
            {extra}
            <button type="button" className={danger ? btnDanger : btnPrimary} onClick={onConfirm} data-testid="confirm-ok">
              {confirmLabel}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

export function fmtDate(iso: string, lang: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  try {
    return new Intl.DateTimeFormat(lang === "en" ? "en-IN" : lang === "te" ? "te-IN" : "hi-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  } catch {
    return iso;
  }
}
