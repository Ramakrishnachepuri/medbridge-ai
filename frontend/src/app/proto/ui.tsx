// Shared UI for the v2 prototype screens: status badges (Prototype / future; functional screens carry no badge), titles,
// section cards and the service icons used on Home.
import { useEffect, useRef } from "react";
import { href } from "../lib/router";
import { useApp } from "../state";
import { confirmedCountry } from "../lib/country";
import { emergencyEdu, useCountryChoice } from "../lib/emergency";

export type Status = "functional" | "simulated" | "future";
export const STATUS_LABEL: Record<Status, string> = { functional: "Functional", simulated: "Prototype, simulated", future: "Requires future investment" };
export const STATUS_WORD: Record<Status, string> = { functional: "Functional", simulated: "Simulated", future: "Requires future investment" };

// Working screens carry no badge: Functional is only explained on About > What's real (legend).
export function Badge({ kind, label, small = false, legend = false }: { kind: Status; label?: string; small?: boolean; legend?: boolean }) {
  if (kind === "functional" && !legend) return null;
  const cls = {
    functional: "border-accent bg-accent text-white",
    simulated: "border-accent/50 bg-accent-soft text-accent",
    future: "border-ink/30 bg-white text-muted",
  }[kind];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-semibold ${small ? "px-2 py-0 text-[11px] leading-[18px] sm:px-2.5 sm:py-0.5 sm:text-[13px] sm:leading-5" : "px-2.5 py-0.5 text-[13px] leading-5"} ${cls}`} data-testid={legend && kind === "functional" ? "legend-functional" : `badge-${kind}`} data-status={kind}>
      <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 rounded-full ${kind === "functional" ? "bg-white" : kind === "simulated" ? "bg-accent" : "bg-muted"}`} />
      {label ?? STATUS_LABEL[kind]}
    </span>
  );
}

export function ProtoTitle({ title, sub, badges, testId }: { title: string; sub?: React.ReactNode; badges: Status[]; testId: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const shown = badges.filter((b) => b !== "functional");
  return (
    <div className="mb-5" data-testid={testId}>
      {shown.length ? (
        <div className="mb-2 flex flex-wrap gap-2" data-testid="screen-badges">
          {shown.map((b) => (
            <Badge key={b} kind={b} />
          ))}
        </div>
      ) : null}
      <h1 ref={ref} tabIndex={-1} className="text-[24px] font-semibold leading-tight tracking-[-0.01em] text-ink outline-none md:text-[28px]">
        {title}
      </h1>
      {sub ? <p className="mt-1 text-[16px] leading-[1.55] text-muted">{sub}</p> : null}
    </div>
  );
}

export function Card({ children, className = "", testId }: { children: React.ReactNode; className?: string; testId?: string }) {
  return (
    <section className={`min-w-0 rounded-[16px] border border-line bg-white p-4 md:p-5 ${className}`} data-testid={testId}>
      {children}
    </section>
  );
}

export function SectionHead({ title, badge, action }: { title: string; badge?: Status; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex flex-wrap items-center gap-2 text-[19px] font-semibold text-ink">
        {title} {badge ? <Badge kind={badge} /> : null}
      </h2>
      {action}
    </div>
  );
}

export function LinkTile({ to, title, desc, badge, testId }: { to: string; title: string; desc: string; badge: Status; testId: string }) {
  return (
    <a href={href(to)} data-testid={testId} className="flex min-h-[88px] flex-col gap-1 rounded-[14px] border border-line bg-white p-4 hover:border-accent hover:bg-accent-soft">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[17px] font-semibold text-ink">{title}</span>
        <Badge kind={badge} />
      </span>
      <span className="text-[15px] leading-[1.5] text-muted">{desc}</span>
    </a>
  );
}

/** Short medical safety line, only on screens where it matters (reports, medicines, consult, prescriptions, emergency info). */
export function SafetyNote() {
  const { t, lang } = useApp();
  // v1.1.1: the emergency sentence names only the confirmed country's numbers (none until confirmed)
  const country = confirmedCountry(useCountryChoice());
  return (
    <p className="mt-6 text-[14px] leading-[1.5] text-muted" role="note" data-testid="safety-note">
      <span data-testid="disclaimer">{t("disclaimer_short")}</span> <span className="font-semibold text-accent" data-testid="emergency-line">{emergencyEdu(country, lang)}</span>
      {lang !== "en" ? <span className="mt-1 block">{t("ai_translation_note")}</span> : null}
    </p>
  );
}

export const pill = "inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-[15px] font-semibold";
export const pillOn = `${pill} border-accent bg-accent text-white`;
export const pillOff = `${pill} border-ink/20 bg-white text-ink hover:border-accent`;

// Line icons for the service cards (24px grid, 1.75 stroke).
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const ic = (d: React.ReactNode) =>
  function Icon({ className = "h-7 w-7" }: { className?: string }) {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...P}>
        {d}
      </svg>
    );
  };
export const IStethoscope = ic(<><path d="M5 3v5a4 4 0 0 0 8 0V3" /><path d="M9 12v2a5 5 0 0 0 10 0v-2" /><circle cx="19" cy="10" r="2" /></>);
export const IBot = ic(<><rect x="4" y="7" width="16" height="11" rx="3" /><path d="M12 7V4" /><circle cx="9" cy="12.5" r="1" /><circle cx="15" cy="12.5" r="1" /><path d="M2 12v2M22 12v2" /></>);
export const IHeartPulse = ic(<><path d="M20.8 8.6a5 5 0 0 0-8.8-3.2A5 5 0 0 0 3.2 8.6c0 5.4 8.8 11 8.8 11s8.8-5.6 8.8-11z" /><path d="M3.5 12h4l1.5-2.5 2.5 5 1.5-2.5h7.5" /></>);
export const IPassport = ic(<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></>);
export const IPill = ic(<><rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-40 12 12)" /><path d="M9.3 8.3l5.4 7.4" /></>);
export const IFlask = ic(<><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" /><path d="M7.5 15h9" /></>);
export const IFamily = ic(<><circle cx="8" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20c0-3 2.5-5 5-5s5 2 5 5" /><path d="M14 20c0-2.2 1.3-4 3-4s3 1.8 3 4" /></>);
export const IMic = ic(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>);
export const IGlobe = ic(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>);
export const IBell = ic(<><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" /><path d="M10 20a2 2 0 0 0 4 0" /></>);
export const IUser = ic(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="10" r="3" /><path d="M6.5 18.5c1.2-2 3.2-3 5.5-3s4.3 1 5.5 3" /></>);
export const ISearch = ic(<><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>);
export const ILogo = ic(<><path d="M20.8 8.6a5 5 0 0 0-8.8-3.2A5 5 0 0 0 3.2 8.6c0 5.4 8.8 11 8.8 11s8.8-5.6 8.8-11z" /><path d="M5 11.5h3.5l1.5-2.5 2.5 4.5 1.5-2h5" /></>);
export const IVideo = ic(<><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3" /></>);
export const IMail = ic(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>);
export const IShield = ic(<><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>);
export const IHome = ic(<><path d="M4 11l8-7 8 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" /></>);
export const ICalendar = ic(<><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /><path d="M8 14h2M14 14h2M8 17h2" /></>);
export const IChat = ic(<><path d="M5 18.5l1-3.2A7.5 7.5 0 1 1 9 18.2z" /></>);
export const IPerson = ic(<><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c1-3.6 4-5.5 7.5-5.5s6.5 1.9 7.5 5.5" /></>);
/** The logo mark on a filled burgundy tile (header). */
export function LogoTile() {
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-accent text-white" aria-hidden="true">
      <ILogo className="h-6 w-6" />
    </span>
  );
}
