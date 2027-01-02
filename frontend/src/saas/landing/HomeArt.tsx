// WS2 (owner 2026-12-31 15:41 CST): the home page's own drawings. The MedBridge wordmark and a small set of healthcare
// icons, drawn for MedBridge (original artwork, part of this repository; see uat-prod/ws2/IMAGE-LICENSES.md). They
// replace the generic icons and letter avatars of the earlier home page. Every icon is decorative (aria-hidden): the
// words next to it carry the meaning. Burgundy #800020 on white.
import type { ReactNode } from "react";

/** The MedBridge mark: a bridge arch over two pillars, with a small medical cross at the keystone. */
export function BrandMark({ size = 34, light = false }: { size?: number; light?: boolean }) {
  const bg = light ? "#ffffff" : "#800020";
  const fg = light ? "#800020" : "#ffffff";
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false" className="shrink-0">
      <rect x="0" y="0" width="40" height="40" rx="11" fill={bg} />
      <path d="M9 29.5V22.5C9 16.4 13.9 11.5 20 11.5C26.1 11.5 31 16.4 31 22.5V29.5" fill="none" stroke={fg} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M15 29.5V23.5C15 20.7 17.2 18.5 20 18.5C22.8 18.5 25 20.7 25 23.5V29.5" fill="none" stroke={fg} strokeWidth="2.6" strokeLinecap="round" opacity="0.55" />
      <path d="M20 5.5V10M17.75 7.75H22.25" stroke={fg} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M6.5 29.5H33.5" stroke={fg} strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

/** The mark and the name "MedBridge" (the brand is the name alone, no tagline). compact: a smaller name on the
 * narrowest phones (under 360 px), so the header's language choice and Sign in still fit at 320 px. */
export function BrandWordmark({ light = false, size = 34, compact = false }: { light?: boolean; size?: number; compact?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${compact ? "max-[359px]:gap-1.5" : ""}`} data-testid="brand-wordmark">
      <BrandMark size={size} light={light} />
      <span className={`text-[21px] ${compact ? "max-[359px]:text-[17px]" : ""} font-[650] leading-none tracking-[-0.02em] ${light ? "text-white" : "text-[#1f1f22]"}`}>
        Med<span className={light ? "text-white" : "text-[#800020]"}>Bridge</span>
      </span>
    </span>
  );
}

export type HomeIconName = "account" | "report" | "share" | "steth" | "clinic" | "family" | "shieldkey" | "badge" | "lock" | "log" | "calendar" | "check" | "arrow" | "close" | "globe" | "menu" | "chevron";

const PATHS: Record<HomeIconName, ReactNode> = {
  // a person with a plus: create your account
  account: (<><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c.6-3.6 3.3-6 6.5-6 1.6 0 3 .5 4.2 1.4" /><path d="M18 14.5v6M15 17.5h6" /></>),
  // a clipboard with a heartbeat line: add your reports
  report: (<><rect x="5" y="4.5" width="14" height="16.5" rx="2.5" /><path d="M9 3h6v3H9z" /><path d="M7.8 13.5h2.2l1.4-2.6 2 5 1.3-2.4h1.5" /></>),
  // two people joined by a heart: share with family and doctors
  share: (<><circle cx="7" cy="8.5" r="2.6" /><circle cx="17" cy="8.5" r="2.6" /><path d="M2.8 18.5c.5-2.6 2.2-4.2 4.2-4.2M21.2 18.5c-.5-2.6-2.2-4.2-4.2-4.2" /><path d="M12 19.2s-3-1.8-3-3.9c0-1 .8-1.8 1.7-1.8.6 0 1 .3 1.3.7.3-.4.7-.7 1.3-.7.9 0 1.7.8 1.7 1.8 0 2.1-3 3.9-3 3.9z" /></>),
  // a stethoscope: for doctors
  steth: (<><path d="M6 3.5v5a4.5 4.5 0 0 0 9 0v-5" /><path d="M10.5 13v2.5a4.5 4.5 0 0 0 9 0v-1.5" /><circle cx="19.5" cy="12" r="2" /><path d="M5 3.5h2M14 3.5h2" /></>),
  // a clinic with a cross: for clinics
  clinic: (<><path d="M3.5 20.5h17" /><path d="M5.5 20.5V9.5L12 5l6.5 4.5v11" /><path d="M12 10.5v5M9.5 13h5" /><path d="M10 20.5v-2.5h4v2.5" /></>),
  // an adult and a child: patients and families
  family: (<><circle cx="8.5" cy="7" r="3" /><circle cx="16.5" cy="10" r="2.2" /><path d="M3 20c.4-3.6 2.7-6 5.5-6s5.1 2.4 5.5 6" /><path d="M13.6 20c.3-2.4 1.5-4 2.9-4s2.6 1.6 2.9 4" /></>),
  // a shield with a key hole: the second check at sign in
  shieldkey: (<><path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.7 7 9 4.1-1.3 7-4.7 7-9V6z" /><circle cx="12" cy="11" r="2" /><path d="M12 13v3" /></>),
  // an identity badge with a cross: doctors are checked first
  badge: (<><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><circle cx="9" cy="11" r="2" /><path d="M6 15.5c.5-1.4 1.6-2.2 3-2.2s2.5.8 3 2.2" /><path d="M16.5 9.5v4M14.5 11.5h4" /></>),
  // a padlock: records stay private
  lock: (<><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /><path d="M12 14.5v2" /></>),
  // a list with a clock: important actions are written down
  log: (<><path d="M4 6h9M4 11h7M4 16h5" /><circle cx="16.5" cy="15" r="4.5" /><path d="M16.5 12.8V15l1.6 1.2" /></>),
  calendar: (<><rect x="4" y="5.5" width="16" height="15" rx="2.5" /><path d="M8 3.5v4M16 3.5v4M4 10h16" /><path d="m9 15 2 2 4-4" /></>),
  check: (<path d="m5 12.5 4.2 4.2L19 7" />),
  arrow: (<path d="M5 12h14M13 6l6 6-6 6" />),
  close: (<path d="M6 6l12 12M18 6 6 18" />),
  globe: (<><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5s1.1-5.9 3.6-8.5z" /></>),
  menu: (<path d="M4 7h16M4 12h16M4 17h16" />),
  chevron: (<path d="m6 9 6 6 6-6" />),
};

/** WS2 refinement (owner 2026-12-31 17:33 CST): every line icon draws the same 1.75 px stroke on screen, whatever its
 * size (the stroke is set in the 24-unit drawing grid, so it is scaled back by the icon's size). No per-use stroke. */
export const ICON_STROKE_PX = 1.75;
export const iconStroke = (size: number): number => Math.round(((ICON_STROKE_PX * 24) / size) * 100) / 100;

export function HomeIcon({ name, size = 24, className = "" }: { name: HomeIconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={iconStroke(size)} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={`shrink-0 ${className}`} data-icon={name}>
      {PATHS[name]}
    </svg>
  );
}
