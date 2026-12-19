// M7 shell building blocks: help tip, empty state, "you can see" line, step indicator.
import { useId, useState } from "react";
import { type Lang, ts } from "./i18n";
import { ShellIcon, type ShellIconName } from "./icons";

/** Small (i) button that opens a short explanation on tap or keyboard (not hover only). Esc closes it. */
export function HelpTip({ text, label, lang = "en", testId }: { text: string; label?: string; lang?: Lang; testId?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle" onKeyDown={(e) => e.key === "Escape" && setOpen(false)} data-testid={testId}>
      <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-full text-brand-600 hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={label ?? ts(lang, "tip")} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen((o) => !o)} onBlur={() => setOpen(false)}>
        <ShellIcon name="info" size={18} />
      </button>
      {open ? (
        <span role="tooltip" id={id} className="absolute left-1/2 top-11 z-50 w-[min(280px,calc(100vw-32px))] -translate-x-1/2 rounded-[10px] bg-ink px-3 py-2 text-left text-[14px] font-normal leading-snug text-white shadow-lg" data-testid={testId ? `${testId}-text` : undefined}>
          {text}
        </span>
      ) : null}
    </span>
  );
}

/** Empty state: an icon, one sentence on what will appear and why it is empty, at most one action. */
export function EmptyState({ icon, text, action, onAction, testId = "empty-state" }: { icon: ShellIconName; text: string; action?: string; onAction?: () => void; testId?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[16px] border border-dashed border-brand-200 bg-white px-4 py-7 text-center" data-testid={testId}>
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-brand-100 text-brand-600">
        <ShellIcon name={icon} size={28} />
      </span>
      <p className="m-0 max-w-[460px] text-[16px] text-muted">{text}</p>
      {action && onAction ? (
        <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-[12px] border-2 border-brand-600 bg-white px-4 font-semibold text-brand-600 hover:bg-brand-100" onClick={onAction} data-testid={`${testId}-action`}>
          {action}
        </button>
      ) : null}
    </div>
  );
}

/** "You can see: Reports, Visits. Not shared: Medicines" in the same words in every workspace. */
export function CanSee({ items, notShared = [], lang = "en", testId = "can-see" }: { items: string[]; notShared?: string[]; lang?: Lang; testId?: string }) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]" data-testid={testId}>
      <span className="font-bold">{ts(lang, "canSee")}</span>
      {items.map((x) => (
        <span key={x} className="inline-flex items-center gap-1 text-[#1d6b3a]" data-testid={`${testId}-item`}>
          <ShellIcon name="check" size={14} />
          {x}
        </span>
      ))}
      {notShared.length ? <span className="text-muted">{`${ts(lang, "notShared")} ${notShared.join(", ")}`}</span> : null}
    </p>
  );
}

/** "Step 2 of 5" with the step names; the current one is marked for screen readers too. Steps are
 * buttons only when the person may jump between them (the consultation); otherwise they are plain
 * text, so a screen reader never hears a second, disabled "Send for approval" button. */
export function Steps({ steps, current, onPick, testId = "steps" }: { steps: string[]; current: number; onPick?: (i: number) => void; testId?: string }) {
  return (
    <ol className="m-0 grid list-none gap-1 p-0" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} aria-label={`Step ${current + 1} of ${steps.length}`} data-testid={testId}>
      {steps.map((s, i) => {
        const cls = `flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-center text-[14px] font-semibold leading-tight ${i === current ? "bg-brand-600 text-white" : i < current ? "bg-brand-100 text-brand-600" : "bg-white text-muted"} border border-brand-200`;
        const body = (
          <>
            <span className="text-[15px]" aria-hidden={i < current ? true : undefined}>{i < current ? "\u2713" : i + 1}</span>
            <span className="hidden sm:block">{s}</span>
            <span className="sr-only sm:hidden">{s}</span>
          </>
        );
        return (
          <li key={s} className="min-w-0" aria-current={!onPick && i === current ? "step" : undefined}>
            {onPick ? (
              <button type="button" onClick={() => onPick(i)} aria-current={i === current ? "step" : undefined} className={cls} data-testid={`${testId}-${i + 1}`}>
                {body}
              </button>
            ) : (
              <span className={cls} data-testid={`${testId}-${i + 1}`}>
                {body}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
