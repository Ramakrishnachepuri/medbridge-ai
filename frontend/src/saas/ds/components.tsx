// M10 Phase 2a: the redesign's shared components (approved mockups m10/redesign, O1 to O11). The five
// workspaces and the sign-in screens build their pages from these, so every screen has the same buttons,
// rows, tiles, fields and states. No photos or AI images: people are shown as initials (O6).
// Results go through ui/reveal.tsx (Phase 1): a success or error line appears next to the control that
// caused it and is scrolled into view with focus (StatusLine below).
import { forwardRef, useEffect, useId, useRef, useState } from "react";
import type { Lang } from "../shell/i18n";
import { REVEAL_MARGIN, ResultLine } from "../ui/reveal";
import { dsT } from "./dsText";
import { emergencyEdu } from "../patient/emergency";
import { initialsOf } from "./initials";
import { DS_ICONS, type DsIconName, GOOGLE_G, type Shape } from "./iconPaths";
import { BTN, BTN_SMALL, type BtnKind, CARD, FOCUS, HINT, INPUT, INPUT_ERR, LABEL, ROW } from "./tokens";

function shapes(list: readonly Shape[]) {
  return list.map(([tag, a], i) => (tag === "path" ? <path key={i} {...a} /> : tag === "circle" ? <circle key={i} {...a} /> : <rect key={i} {...a} />));
}

export function DsIcon({ name, size = 24, stroke = 1.8, className = "" }: { name: DsIconName; size?: number; stroke?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      {shapes(DS_ICONS[name])}
    </svg>
  );
}

export function GoogleG({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="shrink-0">
      {shapes(GOOGLE_G)}
    </svg>
  );
}

/** The MedBridge mark: burgundy square with the heart and pulse line (no tagline, BRAND-01). */
export function BrandMark({ size = 60 }: { size?: number }) {
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-[14px] bg-[#800020] text-white" style={{ width: size, height: size }} aria-hidden="true">
      <DsIcon name="logo" size={Math.round(size * 0.6)} stroke={1.9} />
    </span>
  );
}

// ------------------------------------------------------------------ buttons
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BtnKind; small?: boolean; full?: boolean; icon?: DsIconName; lead?: React.ReactNode; testId?: string; busy?: boolean };

/** One button for every action. Primary is the one main action of a screen; secondary next to it. */
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ kind = "primary", small, full, icon, lead, testId, busy, className = "", children, type = "button", disabled, ...rest }, ref) {
  return (
    <button ref={ref} type={type} className={`${BTN[kind]} ${small ? BTN_SMALL : ""} ${full ? "w-full" : ""} ${className}`} data-testid={testId} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {lead}
      {icon ? <DsIcon name={icon} size={20} /> : null}
      {/* M10 final UI: every label is read whole. A long label (a person's name, a Telugu or Hindi word)
          wraps onto a second line inside the button, which grows past its 44/48 px minimum, instead of being
          cut with "..." or widening the page. */}
      <span className="min-w-0 whitespace-normal break-words text-center">{children}</span>
    </button>
  );
});

/** "Continue with Google": the plain button with Google's G, as the mockups and Google's guidelines draw it. */
export function GoogleButton({ label, onClick, disabled, testId = "auth-google" }: { label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <Button kind="plain" full lead={<GoogleG />} onClick={onClick} disabled={disabled} testId={testId}>
      {label}
    </Button>
  );
}

export function ButtonRow({ children, two = false }: { children: React.ReactNode; two?: boolean }) {
  return <div className={`mt-3.5 flex flex-wrap gap-2.5 ${two ? "[&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0" : ""}`}>{children}</div>;
}

/** A text link that does something (not a page change): looks like a link, behaves like a button. */
export function LinkButton({ children, onClick, testId, className = "", disabled = false }: { children: React.ReactNode; onClick: () => void; testId?: string; className?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-busy={disabled || undefined} className={`inline-flex min-h-11 items-center rounded-[6px] px-1 text-[15px] font-semibold text-[#800020] hover:underline disabled:cursor-not-allowed disabled:text-[#8a6b72] disabled:no-underline ${FOCUS} ${className}`} data-testid={testId}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ cards, rows, tiles
export function Card({ children, className = "", testId }: { children: React.ReactNode; className?: string; testId?: string }) {
  return <section className={`${CARD} p-4 ${className}`} data-testid={testId}>{children}</section>;
}

export interface RowProps {
  title: React.ReactNode;
  sub?: React.ReactNode;
  icon?: DsIconName;
  /** A leading element instead of an icon (an initials avatar). */
  lead?: React.ReactNode;
  /** Right side: nothing, the chevron (default when the row opens something), or own content. */
  end?: React.ReactNode;
  onClick?: () => void;
  selected?: boolean;
  dim?: boolean;
  testId?: string;
}

/** A list row (.row): leading icon or avatar, title, one muted line, chevron when it opens something. */
export function Row({ title, sub, icon, lead, end, onClick, selected, dim, testId }: RowProps) {
  const inner = (
    <>
      {lead ?? (icon ? <span className="text-[#800020]"><DsIcon name={icon} /></span> : null)}
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold leading-snug">{title}</span>
        {sub ? <span className="mt-0.5 block text-[14px] leading-snug text-[#5f6166]">{sub}</span> : null}
      </span>
      {end !== undefined ? <span className="flex shrink-0 items-center gap-2">{end}</span> : onClick ? <span className="text-[#5f6166]"><DsIcon name="chevr" size={22} /></span> : null}
    </>
  );
  const cls = `${ROW} ${selected ? "border-[#800020] shadow-[inset_0_0_0_1px_#800020]" : ""} ${dim ? "opacity-60" : ""}`;
  return onClick ? (
    <button type="button" className={`${cls} hover:border-[#800020]`} onClick={onClick} aria-pressed={selected === undefined ? undefined : selected} data-testid={testId}>
      {inner}
    </button>
  ) : (
    <div className={cls} data-testid={testId}>
      {inner}
    </div>
  );
}

export function Rows({ children, label, testId }: { children: React.ReactNode; label?: string; testId?: string }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2.5 p-0" aria-label={label} data-testid={testId}>
      {(Array.isArray(children) ? children : [children]).filter(Boolean).map((c, i) => (
        <li key={i} className="min-w-0">{c}</li>
      ))}
    </ul>
  );
}

/** A Home tile (.tile): big icon on a tint, a short label. Six of them on patient Home (O1).
 * rc2 (iPhone 13, 390x664): on a screen shorter than 700 px (and at least 360 px wide) the tile lies on its side (icon left, label right, two
 * per row) so every Home module is on the first screen above the phone's bottom bar; taller screens are unchanged. */
export function Tile({ icon, label, onClick, testId }: { icon: DsIconName; label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" onClick={onClick} className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-[14px] border border-[#e4dfe1] bg-white px-1.5 pb-3 pt-3.5 text-center text-[14px] font-semibold leading-tight text-[#1f1f22] hover:border-[#800020] xl:min-h-32 xl:text-[17px] [@media(max-height:699px)_and_(min-width:360px)]:min-h-14 [@media(max-height:699px)_and_(min-width:360px)]:flex-row [@media(max-height:699px)_and_(min-width:360px)]:justify-start [@media(max-height:699px)_and_(min-width:360px)]:px-2.5 [@media(max-height:699px)_and_(min-width:360px)]:py-1.5 [@media(max-height:699px)_and_(min-width:360px)]:text-left ${FOCUS}`} data-testid={testId}>
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] bg-[#f8edf0] text-[#800020] xl:h-14 xl:w-14 [@media(max-height:699px)_and_(min-width:360px)]:h-10 [@media(max-height:699px)_and_(min-width:360px)]:w-10">
        <DsIcon name={icon} size={26} />
      </span>
      <span className="max-w-full break-words">{label}</span>
    </button>
  );
}

export function Tiles({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return <div className="grid grid-cols-3 gap-2.5 xl:grid-cols-2 xl:gap-3.5 [@media(max-height:699px)_and_(min-width:360px)]:grid-cols-2 [@media(max-height:699px)_and_(min-width:360px)]:gap-2" data-testid={testId}>{children}</div>;
}

/** A section heading with an optional link on the right ("View all"), as the mockups' h2 rows. */
export function SectionHeader({ title, action, onAction, id, testId }: { title: string; action?: string; onAction?: () => void; id?: string; testId?: string }) {
  return (
    <div className="mb-2.5 mt-6 flex items-baseline justify-between gap-2.5 first:mt-0" data-testid={testId}>
      <h2 id={id} className="m-0 text-[18px] font-bold leading-tight text-[#1f1f22]">{title}</h2>
      {action && onAction ? <LinkButton onClick={onAction} testId={testId ? `${testId}-action` : undefined}>{action}</LinkButton> : null}
    </div>
  );
}

/** One of the three short summary rows under Home (next visit, recent report, medicines today, O1). */
// Integration 2026-12-20 (owner item 6): `loading` marks a summary still on its way. It shows the same
// Loading row, marked busy, under `<testId>-loading`; `<testId>-row` appears only once the row holds its
// data (and opens what it names), so nothing can press a placeholder that does nothing (an e2e press on
// the Home "next visit" row landed on the placeholder while Home was still reading: CI-like run r1).
export function SummaryRow({ heading, action, onAction, empty, testId, loading, ...row }: RowProps & { heading: string; action?: string; onAction?: () => void; empty?: string; loading?: boolean }) {
  return (
    <section aria-label={heading} aria-busy={loading || undefined} data-testid={testId}>
      <SectionHeader title={heading} action={action} onAction={onAction} testId={testId ? `${testId}-head` : undefined} />
      {empty ? <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid={testId ? `${testId}-empty` : undefined}>{empty}</p> : <Row {...row} onClick={loading ? undefined : row.onClick} testId={testId ? `${testId}-${loading ? "loading" : "row"}` : undefined} />}
    </section>
  );
}

/** Numbers for staff Home pages (.kpi). */
export function Kpi({ value, label, testId }: { value: React.ReactNode; label: string; testId?: string }) {
  return (
    <div className="rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid={testId}>
      <b className="block text-[26px] leading-tight text-[#800020]">{value}</b>
      <span className="text-[14px] text-[#5f6166]">{label}</span>
    </div>
  );
}

// ------------------------------------------------------------------ chips, tags, switches, notes
export function Chip({ children, on, onClick, testId, lang }: { children: React.ReactNode; on?: boolean; onClick?: () => void; testId?: string; lang?: string }) {
  return (
    <button type="button" lang={lang} onClick={onClick} aria-pressed={on} className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[14px] ${on ? "border-[#800020] bg-[#800020] font-semibold text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} ${FOCUS}`} data-testid={testId}>
      {children}
    </button>
  );
}

/** A level-2 switch (two or more options on one page, never tabs inside tabs): .seg in the mockups. */
export function Segmented<T extends string>({ options, value, onChange, label, testId, nav = false }: { options: readonly { id: T; label: string; testId?: string }[]; value: T; onChange: (v: T) => void; label: string; testId?: string; nav?: boolean }) {
  // nav: the options are pages of one menu item (aria-current); otherwise a choice (aria-pressed)
  return (
    <div role={nav ? "navigation" : "group"} aria-label={label} className="mb-4 flex flex-wrap gap-2" data-testid={testId}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={nav ? undefined : o.id === value} aria-current={nav && o.id === value ? "page" : undefined} onClick={() => onChange(o.id)} className={`inline-flex min-h-11 min-w-24 items-center justify-center rounded-full border px-3.5 text-[14px] font-semibold ${o.id === value ? "border-[#800020] bg-[#800020] text-white" : "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]"} ${FOCUS}`} data-testid={o.testId}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tag({ children, kind = "plain" }: { children: React.ReactNode; kind?: "plain" | "brand" | "ok" | "warn" }) {
  const k = { plain: "bg-[#f0eeef] text-[#4a474b]", brand: "bg-[#fbe7ec] text-[#800020]", ok: "bg-[#e8f4ec] text-[#1d6b3a]", warn: "bg-[#fff4e0] text-[#8a5300]" }[kind];
  return <span className={`inline-block whitespace-nowrap rounded-[10px] px-2 py-0.5 align-[1px] text-[14px] font-semibold ${k}`}>{children}</span>;
}

/** A short notice (.note): info by default, `alert` for the burgundy emergency notice. */
export function Note({ children, icon = "info", alert = false, testId }: { children: React.ReactNode; icon?: DsIconName; alert?: boolean; testId?: string }) {
  return (
    <div className={`flex items-start gap-2.5 rounded-[12px] px-3.5 py-3 text-[14.5px] ${alert ? "bg-[#800020] text-white" : "bg-[#faf3f5] text-[#1f1f22]"}`} data-testid={testId}>
      <span className={alert ? "mt-px text-white" : "mt-px text-[#800020]"}><DsIcon name={icon} size={20} /></span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The safety line at the foot of every patient and family page (medical safety disclosure, kept by O10). */
/** M10 UAT 2026-12-17: the numbers follow the confirmed country of the person (data/emergency.json); null =
 * not known, and the line names no number, only "contact your local emergency services". */
export function SafetyLine({ lang, country, testId = "ds-safety" }: { lang: Lang; country: string | null; testId?: string }) {
  return (
    <p className="mt-6 flex items-start gap-1.5 text-[14px] text-[#5f6166]" data-testid={testId} data-country={country ?? "unknown"}>
      <span className="mt-px"><DsIcon name="info" size={16} /></span>
      <span>{dsT(lang, "safety", emergencyEdu(country, lang))}</span>
    </p>
  );
}

// ------------------------------------------------------------------ avatar
export function InitialsAvatar({ name, initials, size = 42, light = false, testId = "ds-avatar" }: { name: string; initials?: string; size?: number; light?: boolean; testId?: string }) {
  return (
    <span className={`inline-grid shrink-0 place-items-center rounded-full font-bold ${light ? "bg-[#f8edf0] text-[#800020]" : "bg-[#800020] text-white"}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-hidden="true" data-testid={testId}>
      {initials ?? initialsOf(name)}
    </span>
  );
}

// ------------------------------------------------------------------ form fields
export function TextField({ label, hint, error, optional, lang = "en", testId, className = "", ...input }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; optional?: boolean; lang?: Lang; testId?: string }) {
  const id = useId();
  const desc = [hint ? `${id}-h` : "", error ? `${id}-e` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`mb-3.5 ${className}`}>
      <label htmlFor={id} className={LABEL}>
        {label} {optional ? <span className="font-normal text-[#5f6166]">({dsT(lang, "optional")})</span> : null}
      </label>
      <input id={id} className={`${INPUT} ${error ? INPUT_ERR : ""}`} aria-invalid={error ? true : undefined} aria-describedby={desc} data-testid={testId} {...input} />
      {hint ? <p id={`${id}-h`} className={HINT}>{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="mt-1.5 text-[14px] font-semibold text-[#800020]" role="alert">{error}</p> : null}
    </div>
  );
}

/** Password with the eye button (show / hide), as every mockup draws it. */
export function PasswordField({ label, hint, error, lang = "en", testId, ...input }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; lang?: Lang; testId?: string }) {
  const id = useId();
  const [show, setShow] = useState(false);
  const desc = [hint ? `${id}-h` : "", error ? `${id}-e` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="mb-3.5">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className="relative">
        <input id={id} type={show ? "text" : "password"} className={`${INPUT} pr-12 ${error ? INPUT_ERR : ""}`} aria-invalid={error ? true : undefined} aria-describedby={desc} data-testid={testId} {...input} />
        <button type="button" className={`absolute right-1 top-1/2 inline-grid h-11 w-11 -translate-y-1/2 place-items-center rounded-[10px] text-[#5f6166] hover:text-[#800020] ${FOCUS}`} aria-label={dsT(lang, show ? "hidePassword" : "showPassword")} aria-pressed={show} onClick={() => setShow((s) => !s)} data-testid={testId ? `${testId}-eye` : undefined}>
          <DsIcon name="eye" size={20} />
        </button>
      </div>
      {hint ? <p id={`${id}-h`} className={HINT}>{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="mt-1.5 text-[14px] font-semibold text-[#800020]" role="alert">{error}</p> : null}
    </div>
  );
}

/**
 * The 6-digit code (.code): one field (so paste, autofill and screen readers work as for any input),
 * drawn as six boxes. Digits only; anything else is dropped.
 */
export function CodeField({ label, value, onChange, lang = "en", testId, autoFocus, error }: { label?: string; value: string; onChange: (v: string) => void; lang?: Lang; testId?: string; autoFocus?: boolean; error?: string | null }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const digits = value.replace(/\D/g, "").slice(0, 6);
  return (
    <div className="mb-1">
      <label htmlFor={id} className={label ? LABEL : "sr-only"}>{label ?? dsT(lang, "codeDigits")}</label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          className="absolute inset-0 h-full w-full cursor-text rounded-[10px] opacity-0"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          value={digits}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          aria-invalid={error ? true : undefined}
          data-testid={testId}
        />
        <div className="pointer-events-none grid grid-cols-6 gap-2" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={`grid h-[52px] place-items-center rounded-[10px] border text-[22px] font-semibold ${error ? "border-[#800020]" : i === digits.length ? "border-[#800020] ring-1 ring-[#800020]" : "border-[#cdc6c9]"}`}>
              {digits[i] ?? ""}
            </span>
          ))}
        </div>
      </div>
      {error ? <p className="mt-1.5 text-[14px] font-semibold text-[#800020]" role="alert">{error}</p> : null}
    </div>
  );
}

export function Checkbox({ checked, onChange, children, testId, sub }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; testId?: string; sub?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5 py-1.5 text-[15px]">
      <input id={id} type="checkbox" className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-[#800020]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <label htmlFor={id} className="min-w-0">
        {children}
        {sub ? <span className={`${HINT} block`}>{sub}</span> : null}
      </label>
    </div>
  );
}

/** "or continue with email": the line with words in the middle. */
export function OrDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-4 flex items-center gap-2.5 text-[14px] text-[#5f6166]" role="separator">
      <span className="h-px flex-1 bg-[#e4dfe1]" />
      <span>{children}</span>
      <span className="h-px flex-1 bg-[#e4dfe1]" />
    </div>
  );
}

// ------------------------------------------------------------------ states
export function EmptyState({ icon = "info", text, action, onAction, testId = "ds-empty" }: { icon?: DsIconName; text: string; action?: string; onAction?: () => void; testId?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[14px] border border-dashed border-[#e4dfe1] bg-white px-4 py-7 text-center" data-testid={testId}>
      <span className="grid h-14 w-14 place-items-center rounded-full bg-[#f8edf0] text-[#800020]"><DsIcon name={icon} size={28} /></span>
      <p className="m-0 max-w-[460px] text-[16px] text-[#5f6166]">{text}</p>
      {action && onAction ? <Button kind="secondary" onClick={onAction} testId={`${testId}-action`}>{action}</Button> : null}
    </div>
  );
}

export function LoadingState({ text, lang = "en", testId = "ds-loading" }: { text?: string; lang?: Lang; testId?: string }) {
  return (
    <p className="m-0 flex items-center gap-2 text-[15px] text-[#5f6166]" role="status" aria-live="polite" data-testid={testId}>
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-[#e4dfe1] border-t-[#800020] motion-reduce:animate-none" aria-hidden="true" />
      {text ?? dsT(lang, "loading")}
    </p>
  );
}

/**
 * The success or error line next to the control that caused it (Phase 1 reveal): scrolled into view with
 * focus every time `seq` grows. Use one per form or row, right under its button.
 */
export function StatusLine(p: { ok?: string | null; err?: string | null; seq: number; okId: string; errId: string; className?: string }) {
  return <ResultLine {...p} />;
}

/** A finished step (account created, link sent): big tick or icon, a heading, one line. Revealed on mount. */
export function SuccessState({ title, text, icon = "checkc", testId = "ds-success", children }: { title: string; text?: string; icon?: DsIconName; testId?: string; children?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} role="status" className={`grid justify-items-center gap-2 text-center outline-none ${REVEAL_MARGIN}`} data-testid={testId}>
      <span className="text-[#800020]"><DsIcon name={icon} size={52} stroke={1.5} /></span>
      <h2 className="m-0 text-[20px] font-bold">{title}</h2>
      {text ? <p className="m-0 text-[15px] text-[#1f1f22]">{text}</p> : null}
      {children}
    </div>
  );
}

/** A failed load with one way forward ("Try again"). */
export function ErrorState({ text, onRetry, lang = "en", testId = "ds-error" }: { text: string; onRetry?: () => void; lang?: Lang; testId?: string }) {
  return (
    <div className="grid gap-2 rounded-[12px] bg-[#fbeaea] p-3.5 text-[15px] text-[#a3262a]" role="alert" data-testid={testId}>
      <p className="m-0">{text}</p>
      {onRetry ? <Button kind="secondary" small onClick={onRetry} className="justify-self-start" testId={`${testId}-retry`}>{dsT(lang, "tryAgain")}</Button> : null}
    </div>
  );
}

// ------------------------------------------------------------------ page parts
/** Subpage header: back arrow and a short title (every level-2 page in the mockups). */
export function BackHeader({ title, onBack, action, lang = "en", id = "ws-page-title", testId = "ds-back-header" }: { title: string; onBack?: () => void; action?: React.ReactNode; lang?: Lang; id?: string; testId?: string }) {
  return (
    <div className="mb-3.5 flex items-center gap-1.5" data-testid={testId}>
      {onBack ? (
        <button type="button" onClick={onBack} aria-label={dsT(lang, "back")} className={`-ml-2 inline-grid h-11 w-11 place-items-center rounded-full text-[#1f1f22] hover:bg-[#f8edf0] ${FOCUS}`} data-testid={`${testId}-back`}>
          <DsIcon name="chevl" size={26} />
        </button>
      ) : null}
      <h1 id={id} tabIndex={-1} className="m-0 text-[23px] font-bold leading-tight outline-none">{title}</h1>
      {action ? <div className="ml-auto">{action}</div> : null}
    </div>
  );
}

const SHEET_FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
/** The controls Tab reaches inside a sheet, in page order (hidden ones left out). */
function sheetFocusables(b: HTMLElement): HTMLElement[] {
  return [...b.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE)].filter((el) => !el.closest("[hidden],[inert]") && el.getAttribute("aria-hidden") !== "true");
}

/** A confirmation sheet over the page (.sheet): bottom sheet on phones, centred dialog on wider screens. Focus
 * stays inside while it is open (Tab and Shift+Tab go round), Escape closes it, and focus goes back to the opener. */
export function Sheet({ title, children, onClose, lang = "en", testId = "ds-sheet" }: { title: string; children: React.ReactNode; onClose: () => void; lang?: Lang; testId?: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("input,button:not([data-sheet-close]),[tabindex]");
    (first ?? box.current)?.focus({ preventScroll: true });
    // UAT N2 (2026-12-18): focus stays in the sheet while it is open (a focus that lands outside comes back)
    const keepIn = (e: FocusEvent) => {
      const b = box.current;
      if (b && e.target instanceof Node && !b.contains(e.target)) (sheetFocusables(b)[0] ?? b).focus({ preventScroll: true });
    };
    document.addEventListener("focusin", keepIn);
    return () => {
      document.removeEventListener("focusin", keepIn);
      prev?.focus?.({ preventScroll: true }); // back to the button that opened it
    };
  }, []);
  // UAT N2: Tab and Shift+Tab go round the sheet's own controls; Escape closes it
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !box.current) return;
    const f = sheetFocusables(box.current);
    if (!f.length) return e.preventDefault();
    const at = document.activeElement;
    if (e.shiftKey && (at === f[0] || at === box.current)) {
      e.preventDefault();
      f[f.length - 1].focus();
    } else if (!e.shiftKey && at === f[f.length - 1]) {
      e.preventDefault();
      f[0].focus();
    }
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[rgba(20,10,12,0.42)] md:items-center md:p-4" onClick={(e) => e.target === e.currentTarget && onClose()} data-testid={`${testId}-scrim`}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={onKey} className="max-h-[90vh] w-full max-w-[520px] overflow-auto rounded-t-[20px] bg-white px-[18px] pb-[26px] pt-5 outline-none md:rounded-[18px]" data-testid={testId}>
        <div className="mb-2 flex items-start gap-2">
          <h2 id={id} className="m-0 flex-1 text-[19px] font-bold leading-tight">{title}</h2>
          <button type="button" data-sheet-close onClick={onClose} aria-label={dsT(lang, "close")} className={`-mr-2 -mt-2 inline-grid h-11 w-11 place-items-center rounded-full text-[#5f6166] hover:bg-[#f8edf0] ${FOCUS}`} data-testid={`${testId}-close`}>
            <DsIcon name="x" size={22} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
