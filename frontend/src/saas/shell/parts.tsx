// M7 shell building blocks: help tip, empty state, "you can see" line. Presentational only; not wired
// into any page yet (phase 2 wires them on the integrated M5/M6 tip).
import { useId, useState } from "react";
import { SHELL } from "./copy";
import { ShellIcon, type ShellIconName } from "./icons";

/** Small (i) button that opens a short explanation on tap or keyboard (not hover only). Esc closes it. */
export function HelpTip({ text, label = SHELL.tipButton, testId }: { text: string; label?: string; testId?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex align-middle" onKeyDown={(e) => e.key === "Escape" && setOpen(false)} data-testid={testId}>
      <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-full text-brand-600 hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500" aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined} onClick={() => setOpen((o) => !o)} onBlur={() => setOpen(false)}>
        <ShellIcon name="info" size={16} />
      </button>
      {open ? (
        <span role="tooltip" id={id} className="absolute right-0 top-9 z-50 w-[min(260px,calc(100vw-32px))] rounded-[10px] bg-ink px-3 py-2 text-left text-[14px] font-normal leading-snug text-white shadow-lg">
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
        <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-[12px] border-2 border-brand-600 bg-white px-4 font-semibold text-brand-600 hover:bg-brand-100" onClick={onAction}>
          {action}
        </button>
      ) : null}
    </div>
  );
}

/** "You can see: Reports, Visits. Not shared: Medicines" in the same words in every workspace. */
export function CanSee({ items, notShared = [], testId = "can-see" }: { items: string[]; notShared?: string[]; testId?: string }) {
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]" data-testid={testId}>
      <span className="font-bold">{SHELL.canSee}</span>
      {items.map((x) => (
        <span key={x} className="inline-flex items-center gap-1 text-[#1d6b3a]">
          <ShellIcon name="check" size={14} />
          {x}
        </span>
      ))}
      {notShared.length ? <span className="text-muted">{`${SHELL.notShared} ${notShared.join(", ")}`}</span> : null}
    </p>
  );
}

