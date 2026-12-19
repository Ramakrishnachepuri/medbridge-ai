// M9 UI design system parts (owner design direction, 14 Dec 2026; m9/DESIGN-GAP-ANALYSIS.md section 3):
// card, stat card, quick action tile, mode chip, a hand-drawn SVG bar chart and line chart (no chart
// library: a few hundred bytes instead of 50 to 200 KB), and the soft wave used behind headers. Every
// chart also renders its numbers as a table for screen readers, and shows only the data it is given.
import { useEffect, useRef, useState } from "react";
import { ShellIcon, type ShellIconName } from "./icons";
import { HelpTip } from "./parts";
import type { Lang } from "./i18n";
import { type BarDatum, niceMax } from "./chart";

export type { BarDatum };

export const cardCls = "rounded-[18px] border border-brand-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(128,0,32,0.05),0_10px_28px_-18px_rgba(128,0,32,0.35)] md:p-5";

/** White card with an optional title row (icon, title, one action on the right). */
export function Card({ title, icon, action, children, testId, className = "" }: { title?: string; icon?: ShellIconName; action?: React.ReactNode; children: React.ReactNode; testId?: string; className?: string }) {
  return (
    <section className={`${cardCls} grid content-start gap-3 ${className}`} data-testid={testId}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 flex items-center gap-2 text-[18px] font-bold text-brand-600">
            {icon ? <ShellIcon name={icon} /> : null}
            {title}
          </h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** A number that matters, with its icon and label. A button when it leads somewhere; M10 Phase 1 (FUNC-21):
 * a number that leads nowhere is plain text, never a button that does nothing. */
export function StatCard({ label, value, sub, icon, onClick, testId, help, lang, disabled }: { label: string; value: React.ReactNode; sub?: React.ReactNode; icon: ShellIconName; onClick?: () => void; testId: string; help?: string; lang: Lang; disabled?: boolean }) {
  const Tag = onClick ? "button" : "div";
  return (
    <div className="relative min-w-0">
      <Tag {...(onClick ? { type: "button" as const, onClick, disabled } : {})} className={`${cardCls} group flex h-full w-full min-w-0 flex-col items-start gap-2 !p-3 text-left sm:flex-row sm:gap-3 sm:!p-4 md:!p-5 transition ${onClick ? "enabled:hover:-translate-y-0.5 enabled:hover:border-brand-500 disabled:cursor-default" : ""}`} data-testid={testId}>
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] bg-brand-100 sm:h-11 sm:w-11 text-brand-600 group-enabled:group-hover:bg-brand-600 group-enabled:group-hover:text-white">
          <ShellIcon name={icon} size={22} />
        </span>
        <span className={`flex min-w-0 flex-col ${help ? "pr-8" : ""}`}>
          <span className="text-[14px] font-semibold leading-snug text-muted">{label}</span>
          <span className="text-[26px] font-bold leading-tight text-ink">{value}</span>
          {sub ? <span className="hidden text-[14px] leading-snug text-muted sm:block">{sub}</span> : null}
        </span>
      </Tag>
      {help ? <span className="absolute right-1 top-1"><HelpTip text={help} lang={lang} /></span> : null}
    </div>
  );
}

/** Quick action tile: a big icon over a short label (and an optional one-line hint). */
export function ActionTile({ label, sub, icon, onClick, href, testId }: { label: string; sub?: string; icon: ShellIconName; onClick?: () => void; href?: string; testId: string }) {
  const body = (
    <>
      <span className="inline-flex h-12 w-12 items-center justify-center rounded-[16px] bg-brand-100 text-brand-600 transition group-hover:bg-brand-600 group-hover:text-white">
        <ShellIcon name={icon} size={24} />
      </span>
      <span className="text-[15px] font-bold leading-tight text-ink">{label}</span>
      {sub ? <span className="text-[14px] leading-snug text-muted">{sub}</span> : null}
    </>
  );
  const cls = `${cardCls} group flex min-h-[132px] min-w-0 flex-col items-center justify-start gap-2 !p-3 text-center transition hover:-translate-y-0.5 hover:border-brand-500`;
  return href ? (
    <a className={cls} href={href} data-testid={testId}>{body}</a>
  ) : (
    <button type="button" className={cls} onClick={onClick} data-testid={testId}>{body}</button>
  );
}

/** In clinic or Video, in the same two colours everywhere (text 7:1 or better on its tint). */
export function ModeChip({ mode, label, testId }: { mode: string; label: string; testId?: string }) {
  const online = !["in_person", "in_clinic"].includes(mode);
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[14px] font-semibold ${online ? "bg-[#e8f3ec] text-[#1d5a37]" : "bg-brand-100 text-brand-600"}`} data-testid={testId}>
      <ShellIcon name={mode === "video" ? "video" : online ? "chat" : "clinic"} size={14} />
      {label}
    </span>
  );
}

/** Grouped bars (two series per day), drawn in SVG. The numbers are also given as a table for screen readers. */
export function BarChart({ data, aLabel, bLabel, caption, testId = "bar-chart", highlight, highlightLabel, values = false }: { data: BarDatum[]; aLabel: string; bLabel: string; caption: string; testId?: string; highlight?: number; highlightLabel?: string; values?: boolean }) {
  // M9 UI-2: `highlight` shades one column (today) and `values` writes each bar's number over it, so a
  // week with very few visits still reads clearly; a zero stays a zero (a short grey mark on the axis).
  // M9 UI-2: the drawing is as wide as its box (1 unit = 1 px), so day names and numbers stay 12 px on a phone
  const ref = useRef<HTMLElement>(null);
  const [boxW, setBoxW] = useState(560);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBoxW(Math.round(Math.max(280, Math.min(900, el.clientWidth || 560)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = boxW, H = 200, L = 30, B = highlight === undefined ? 26 : 40, T = values ? 22 : 10;
  const top = Math.max(0, ...data.map((d) => Math.max(d.a, d.b)));
  // with numbers on the bars (a quiet week) the axis stops just above the busiest day: 1 visit is half the height, not a sliver
  const max = values ? Math.max(2, top + 1) : niceMax(top);
  const step = (W - L) / Math.max(1, data.length);
  const bw = Math.min(18, step / 3);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = values ? Array.from({ length: max + 1 }, (_, i) => i) : [0, max / 2, max];
  return (
    <figure ref={ref} className="m-0 grid gap-2" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-4 text-[14px] text-ink" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-brand-600" />{aLabel}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#d98ca0]" />{bLabel}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={caption}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#e6ccd2" strokeDasharray={t ? "3 4" : undefined} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill="#5f5458">{Number.isInteger(t) ? t : t.toFixed(1)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = L + step * i + step / 2;
          const on = i === highlight;
          return (
            <g key={d.label} data-today={on ? "true" : undefined}>
              {on ? <rect x={cx - step / 2 + 3} y={2} width={step - 6} height={H - 4} rx="8" fill="#f5ebed" /> : null}
              {values && !d.a && !d.b ? <rect x={cx - bw} y={H - B - 3} width={bw * 2 + 1} height={3} rx="1.5" fill="#c9b3b9" /> : null}
              <rect x={cx - bw - 1} y={y(d.a)} width={bw} height={Math.max(0, H - B - y(d.a))} rx="4" fill="#800020" />
              <rect x={cx + 1} y={y(d.b)} width={bw} height={Math.max(0, H - B - y(d.b))} rx="4" fill="#d98ca0" />
              {values && d.a ? <text x={cx - bw / 2 - 1} y={y(d.a) - 5} textAnchor="middle" fontSize="12" fontWeight="700" fill="#800020">{d.a}</text> : null}
              {values && d.b ? <text x={cx + bw / 2 + 1} y={y(d.b) - 5} textAnchor="middle" fontSize="12" fontWeight="700" fill="#6d001b">{d.b}</text> : null}
              <text x={cx} y={highlight === undefined ? H - 8 : H - 22} textAnchor="middle" fontSize="12" fontWeight={on ? "700" : undefined} fill={on ? "#800020" : "#5f5458"}>{d.label}</text>
              {on && highlightLabel ? <text x={cx} y={H - 6} textAnchor="middle" fontSize="12" fontWeight="700" fill="#800020">{highlightLabel}</text> : null}
            </g>
          );
        })}
      </svg>
      <figcaption className="sr-only">
        <table>
          <caption>{caption}</caption>
          <tbody>
            {data.map((d) => (
              <tr key={d.label}><th scope="row">{d.label}</th><td>{aLabel}: {d.a}</td><td>{bLabel}: {d.b}</td></tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}

export interface LinePoint {
  label: string;
  value: number;
}

/** One line series in SVG (for trends). Needs at least two points; the caller shows an empty state otherwise. */
export function LineChart({ points, caption, unit = "", testId = "line-chart" }: { points: LinePoint[]; caption: string; unit?: string; testId?: string }) {
  if (points.length < 2) return null;
  const W = 560, H = 180, L = 36, B = 24, T = 12;
  const vals = points.map((p) => p.value);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.2;
  const min = lo - pad, max = hi + pad;
  const x = (i: number) => L + ((W - L - 12) * i) / (points.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min));
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(" ");
  return (
    <figure className="m-0" data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={caption}>
        {[min, (min + max) / 2, max].map((t) => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#e6ccd2" strokeDasharray="3 4" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill="#5f5458">{Math.round(t)}</text>
          </g>
        ))}
        <path d={`${d} L${x(points.length - 1)} ${H - B} L${x(0)} ${H - B}Z`} fill="#800020" opacity="0.07" />
        <path d={d} fill="none" stroke="#800020" strokeWidth="2.5" strokeLinejoin="round" />
        {points.map((p, i) => (
          <g key={`${p.label}-${i}`}>
            <circle cx={x(i)} cy={y(p.value)} r="4" fill="#fff" stroke="#800020" strokeWidth="2" />
            <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="12" fill="#5f5458">{p.label}</text>
          </g>
        ))}
      </svg>
      <figcaption className="sr-only">
        {caption}: {points.map((p) => `${p.label} ${p.value}${unit ? ` ${unit}` : ""}`).join(", ")}
      </figcaption>
    </figure>
  );
}

/** Soft burgundy waves (pure SVG shapes, no picture of anyone), used behind the landing hero and sign-in. */
export function Waves({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 800 400" preserveAspectRatio="none" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="mbw1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#800020" />
          <stop offset="1" stopColor="#b3455f" />
        </linearGradient>
        <linearGradient id="mbw2" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f5ebed" />
          <stop offset="1" stopColor="#e6ccd2" />
        </linearGradient>
      </defs>
      <path d="M0 260 C 160 180 300 360 480 270 S 720 140 800 200 V400 H0Z" fill="url(#mbw2)" />
      <path d="M260 0 C 360 120 520 40 600 150 S 760 330 800 300 V0Z" fill="url(#mbw1)" opacity="0.95" />
      <path d="M380 0 C 470 90 600 20 680 110 S 780 250 800 230 V0Z" fill="#ffffff" opacity="0.12" />
    </svg>
  );
}

/** Chat bubble for Ask MedBridge (M9 design; used by the Ask section when it is split out). */
export function ChatBubble({ from, children, testId }: { from: "you" | "medbridge"; children: React.ReactNode; testId?: string }) {
  return from === "you" ? (
    <div className="max-w-[85%] justify-self-end rounded-[16px] rounded-br-[4px] bg-brand-600 px-3 py-2 text-[15px] text-white" data-testid={testId}>{children}</div>
  ) : (
    <div className="flex items-start gap-2" data-testid={testId}>
      <span className="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white" aria-hidden="true"><ShellIcon name="heartPulse" size={18} /></span>
      <div className="grid min-w-0 max-w-[92%] gap-2 rounded-[16px] rounded-tl-[4px] border border-brand-200 bg-white p-3 shadow-[0_1px_2px_rgba(128,0,32,0.06)]">{children}</div>
    </div>
  );
}

/** Numbered sources under an answer, each a link (MedlinePlus, CDC, and so on). */
export function SourceList({ title, items, testId }: { title: string; items: { n: number; title: string; url: string; source?: string }[]; testId?: string }) {
  if (!items.length) return null;
  return (
    <div className="grid gap-1">
      <span className="text-[14px] font-bold text-muted">{title}</span>
      <ol className="m-0 grid list-none gap-1.5 p-0 text-[14px]" data-testid={testId}>
        {items.map((c) => (
          <li key={c.n} className="flex items-start gap-2">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-100 px-1 text-[14px] font-bold text-brand-600">{c.n}</span>
            <a className="font-semibold text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.title}</a>
            {c.source ? <span className="text-muted">({c.source})</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
