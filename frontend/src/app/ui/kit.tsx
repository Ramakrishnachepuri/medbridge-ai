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

export function Field({ label, error, help, children, optional, compact = false }: { label: string; error?: string; help?: string; optional?: boolean; compact?: boolean; children: (id: string, describedBy: string | undefined) => React.ReactNode }) {
  const id = useId();
  const { t } = useApp();
  const desc = [help ? `${id}-help` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={compact ? "mb-3 min-w-0" : "mb-4"}>
      <label htmlFor={id} className={`mb-1 block font-semibold text-ink ${compact ? "text-[15px]" : "text-[16px]"}`}>
        {label} {optional ? <span className="font-normal text-muted">({t("optional")})</span> : null}
      </label>
      {children(id, desc)}
      {help ? (
        <p id={`${id}-help`} className={`mt-1 text-muted ${compact ? "text-[14px]" : "text-[16px]"}`}>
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
    success: "border-accent/30 bg-accent-soft text-ink",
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
    low: ["↓", "bg-white text-accent border-accent border-2"],
    normal: ["✓", "bg-white text-ink border-ink/30"],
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

/**
 * Modal dialog on the native <dialog> element (showModal), so it sits in the browser's top layer above
 * everything (the header, the saving overlay) and the page behind it is inert: Tab stays inside it.
 * It is fixed to the visible viewport (dvh, so the phone's URL bar does not push it below the fold),
 * centred, and never taller than the screen: the title and the buttons always stay on screen and only
 * the text in between scrolls. Escape closes it (as Cancel), focus starts on the first button (the
 * safe choice) and goes back to the element that opened it.
 */
// The element that last had focus. A button that opens a dialog after an async step (Save, which is
// disabled while it saves) has lost focus by the time the dialog opens; focus goes back to it anyway.
let lastFocused: HTMLElement | null = null;
if (typeof document !== "undefined")
  document.addEventListener("focusin", (e) => {
    if (e.target instanceof HTMLElement && !e.target.closest("dialog")) lastFocused = e.target;
  });

export function Modal({ open, onClose, title, titleId, children, buttons, testId, wide = false, labelledByBody = false }: { open: boolean; onClose: () => void; title?: React.ReactNode; titleId?: string; children?: React.ReactNode; buttons: React.ReactNode; testId: string; wide?: boolean; labelledByBody?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const autoId = useId();
  const id = titleId ?? `${autoId}-title`;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const now = document.activeElement;
      opener.current = now instanceof HTMLElement && now !== document.body ? now : lastFocused;
      d.showModal?.();
      d.scrollTop = 0;
      d.querySelector<HTMLElement>("[data-modal-body]")?.scrollTo?.(0, 0);
      d.querySelector<HTMLElement>("[data-modal-buttons] button")?.focus();
    }
    if (!open && d.open) {
      d.close();
      const el = opener.current;
      opener.current = null;
      if (el && el.isConnected) {
        // a button disabled while it worked (Save) is enabled again on the next render
        if ((el as HTMLButtonElement).disabled) setTimeout(() => el.isConnected && el.focus(), 0);
        else el.focus();
      }
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onKeyDown={(e) => {
        // keep Tab inside the dialog in every browser (some let it move to the address bar)
        if (e.key !== "Tab") return;
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])") ?? [])].filter((x) => !x.hasAttribute("disabled"));
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }}
      className={`fixed inset-0 z-[100] m-auto flex h-fit max-h-[calc(100dvh_-_24px)] ${wide ? "w-[min(calc(100vw_-_24px),560px)]" : "w-[min(calc(100vw_-_24px),480px)]"} max-w-none flex-col overflow-hidden rounded-[16px] border border-line bg-white p-0 shadow-xl backdrop:bg-black/40 [&:not([open])]:hidden`}
      aria-labelledby={id}
      aria-modal="true"
      data-testid={testId}
    >
      {open ? (
        <>
          {title ? (
            <h2 id={id} className="shrink-0 px-5 pt-5 text-[20px] font-semibold leading-snug text-ink" data-testid="modal-title">
              {title}
            </h2>
          ) : null}
          <div className={`min-h-0 flex-1 overflow-y-auto px-5 ${title ? "pt-3" : "pt-5"}`} data-modal-body data-testid="modal-body">
            {labelledByBody && !title ? <div id={id}>{children}</div> : children}
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-3 border-t border-line/60 px-5 py-4" data-modal-buttons data-testid="modal-buttons">
            {buttons}
          </div>
        </>
      ) : null}
    </dialog>
  );
}

/** Confirm dialog (delete, clear...). The message is the dialog's title. */
export function Confirm({ open, message, confirmLabel, onConfirm, onCancel, danger = true, extra }: { open: boolean; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void; danger?: boolean; extra?: React.ReactNode }) {
  const { t } = useApp();
  const id = useId();
  return (
    <Modal
      open={open}
      onClose={onCancel}
      testId="confirm-dialog"
      titleId={`${id}-msg`}
      labelledByBody
      buttons={
        <>
          <button type="button" className={btnQuiet} onClick={onCancel} data-testid="confirm-cancel">
            {t("cancel")}
          </button>
          {extra}
          <button type="button" className={danger ? btnDanger : btnPrimary} onClick={onConfirm} data-testid="confirm-ok">
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-[18px] leading-[1.5] text-ink" data-testid="modal-title">
        {message}
      </p>
    </Modal>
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
