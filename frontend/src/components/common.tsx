import type { Flag, Lang } from "../lib/types";
import { t } from "../demo/i18n";
import { ui } from "./ui-strings";

const FLAG_STYLE: Record<Flag, string> = {
  high: "border-accent bg-accent text-white",
  low: "border-[#1f4e79] bg-[#1f4e79] text-white",
  normal: "border-ink/20 bg-white text-ink",
  unknown: "border-dashed border-ink/30 bg-white text-muted",
};
const FLAG_ICON: Record<Flag, string> = { high: "↑", low: "↓", normal: "✓", unknown: "?" };

export function FlagBadge({ flag, lang }: { flag: Flag; lang: Lang }) {
  return (
    <span data-testid={`flag-${flag}`} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[13.5px] font-medium ${FLAG_STYLE[flag]}`}>
      <span aria-hidden>{FLAG_ICON[flag]}</span>
      {t(`flag_${flag}`, lang)}
    </span>
  );
}

export function MachineNote({ lang }: { lang: Lang }) {
  if (lang === "en") return null;
  return (
    <p className="mt-2 inline-block rounded-md bg-panel px-2.5 py-1 text-[13px] text-muted" data-testid="machine-note">
      {ui("machine_note", lang)}
    </p>
  );
}

export function ErrorBox({ message, lang }: { message: string; lang: Lang }) {
  return (
    <div role="alert" className="rounded-[12px] border border-accent/40 bg-accent-soft p-4 text-[15px] text-ink">
      <p className="font-medium text-accent">{ui("error", lang)}</p>
      <p className="mt-1">{message}</p>
    </div>
  );
}

export function Loading({ text }: { text: string }) {
  return (
    <p role="status" aria-live="polite" className="flex items-center gap-3 py-4 text-[15px] text-muted">
      <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
      {text}
    </p>
  );
}

export function SectionTitle({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h2 id={id} className="text-[20px] font-semibold tracking-[-0.01em] text-ink md:text-[22px]">
      {children}
    </h2>
  );
}

export const btnPrimary =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-accent px-6 text-[16px] font-medium text-white transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-ink/20 bg-white px-4 text-[15px] font-medium text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50";
export const inputCls = "min-h-12 w-full rounded-[12px] border border-ink/25 bg-white px-4 text-[16px] text-ink placeholder:text-muted focus:border-accent focus:outline-none";
