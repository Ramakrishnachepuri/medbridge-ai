// M7 shared workspace shell (M7-IA-SPEC.md section 1): brand once, role badge with a one-line
// explanation, Switch workspace only for people with two or more authorised workspaces, clinic picker
// only for two or more clinics, one language picker for the whole workspace, burgundy sidebar on
// desktop, bottom bar (4 tabs + More) on phones. The caller owns the data and routing.
import { useEffect, useRef, useState } from "react";
import { revealPageTop } from "../ui/reveal";
import { useDesktop, useTablet } from "./useDesktop";
import { tu } from "./ui2Text";
import { PRODUCT_NAME } from "../../app/lib/brandName";
import type { Me } from "../types";
import { type Lang, pick, ts, WS_TEXT } from "./i18n";
import { ShellIcon } from "./icons";
import { mobileSplit, type NavItem } from "./navConfig";
import { OtherDevicesButton } from "./OtherDevices";
import { HelpTip } from "./parts";
import { roleBadgeText } from "./roleBadge";
import { authorisedWorkspaces, type ShellWs, showSwitch } from "./workspaces";
import { OfflineGate } from "../offline/OfflineGate";
import { offlineAllowed } from "../offline/rules";

export function Initials({ name, size = 36 }: { name: string; size?: number }) {
  const words = name.replace(/\(.*?\)/g, "").replace(/^Dr\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  const s = ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-600 font-semibold text-white" style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true" data-testid="avatar">
      {s}
    </span>
  );
}

export function RoleBadge({ me, ws, tenantId, lang = "en" }: { me: Pick<Me, "memberships">; ws: ShellWs; tenantId?: string; lang?: Lang }) {
  const t = roleBadgeText(me, ws, tenantId, lang);
  return (
    <span className="inline-flex min-h-11 max-w-full items-center gap-0.5 rounded-full border border-brand-200 bg-brand-100 py-0.5 pl-3 pr-0" data-testid="role-badge">
      <span className="whitespace-nowrap text-[15px] font-bold text-brand-600" data-testid="ws-chip">{t.name}</span>
      <HelpTip text={t.info} label={ts(lang, "roleInfo")} lang={lang} testId="role-badge-info" />
    </span>
  );
}

/** Renders nothing for single-workspace users: the switch is never offered when there is nowhere to go. */
export function WorkspaceSwitcher({ me, current, onSwitch, lang = "en" }: { me: Pick<Me, "memberships" | "workspaces">; current: ShellWs; onSwitch: (ws: ShellWs) => void; lang?: Lang }) {
  const [open, setOpen] = useState(false);
  if (!showSwitch(me)) return null;
  const list = authorisedWorkspaces(me);
  return (
    <div className="relative" data-testid="switch-workspace" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-[12px] border-2 border-brand-600 bg-white px-3 text-[15px] font-semibold text-brand-600 hover:bg-brand-100" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)} data-testid="switch-workspace-button">
        <ShellIcon name="swap" size={18} />
        {ts(lang, "switchWorkspace")}
      </button>
      {open ? (
        <div role="menu" aria-label={ts(lang, "switchWorkspace")} className="absolute left-0 top-12 z-40 w-[min(330px,calc(100vw-24px))] rounded-[14px] border border-brand-200 bg-white p-2 shadow-lg sm:left-auto sm:right-0" data-testid="switch-workspace-menu">
          {list.map((w) => {
            const b = roleBadgeText(me, w, undefined, lang);
            return (
              <button key={w} type="button" role="menuitemradio" aria-checked={w === current} className={`flex min-h-11 w-full items-start gap-2 rounded-[10px] p-2 text-left hover:bg-brand-100 ${w === current ? "bg-brand-100" : ""}`} onClick={() => (setOpen(false), w !== current && onSwitch(w))} data-testid={`switch-to-${w}`}>
                <span className="mt-0.5 w-4 text-brand-600">{w === current ? <ShellIcon name="check" size={16} /> : null}</span>
                <span className="min-w-0">
                  <span className="block font-semibold">{pick(WS_TEXT[w].name, lang)}{w === current ? <span className="ml-2 text-[13px] font-normal text-muted">{ts(lang, "youAreHere")}</span> : null}</span>
                  <span className="block text-[13px] text-muted">{w === "clinic_admin" && b.solo ? ts(lang, "soloOwner") : pick(WS_TEXT[w].purpose, lang)}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Desktop sidebar (icon and label; the purpose is the tooltip and the page subtitle) or the phone bottom
 * bar with "More". Every tab is one button with the test id ws-nav-<id>, in either layout. */
export function WorkspaceNav({ items, current, onTab, label, lang = "en", compact = false, toggle }: { items: NavItem[]; current: string; onTab: (id: string) => void; label: string; lang?: Lang; compact?: boolean; toggle?: React.ReactNode }) {
  const desktop = useDesktop();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [current, desktop]);
  // M9 UI-2: on a tablet the menu is a compact column of icons (each keeps its full name for screen
  // readers and as its tooltip); the toggle at the top widens it to icons and names.
  if (desktop)
    return (
      <nav aria-label={label} className={`sticky top-0 flex max-h-screen flex-col gap-1 overflow-y-auto py-5 text-white ${compact ? "items-center px-2" : "px-3"}`} data-testid="ws-nav" data-compact={compact ? "true" : undefined}>
        {toggle}
        {items.map((n) => (
          <button key={n.id} type="button" title={compact ? n.label : n.purpose} aria-label={n.label} aria-current={n.id === current ? "page" : undefined} onClick={() => onTab(n.id)} className={`flex min-h-11 items-center rounded-[12px] py-2 text-left text-[15px] font-semibold ${compact ? "w-12 min-w-11 justify-center px-0" : "gap-3 px-3"} ${n.id === current ? "bg-white text-brand-600 shadow-[0_6px_16px_-8px_rgba(0,0,0,0.45)]" : "text-white hover:bg-white/10"}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id}>
            <ShellIcon name={n.icon} />
            <span className={compact ? "sr-only" : "min-w-0 leading-snug"}>{n.label}</span>
          </button>
        ))}
      </nav>
    );
  const { bar, more: rest } = mobileSplit(items);
  const inMore = rest.some((n) => n.id === current);
  const tiny = lang !== "en" ? "text-[11px]" : "text-[12px]";
  return (
    <nav aria-label={label} className="fixed inset-x-0 bottom-0 z-30 border-t border-brand-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-16px_rgba(128,0,32,0.45)]" data-testid="ws-nav">
      <div className="flex gap-0.5 p-1">
        {bar.map((n) => (
          <button key={n.id} type="button" aria-label={n.label} aria-current={n.id === current ? "page" : undefined} onClick={() => onTab(n.id)} className={`flex min-h-[58px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-[12px] px-0.5 ${tiny} font-semibold leading-tight ${n.id === current ? "text-brand-600" : "text-muted"}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id}>
            <span className={`inline-flex h-8 w-12 items-center justify-center rounded-full ${n.id === current ? "bg-brand-100" : ""}`}><ShellIcon name={n.icon} size={22} /></span>
            <span className="max-w-full whitespace-nowrap">{n.short}</span>
          </button>
        ))}
        {rest.length ? (
          <button type="button" aria-expanded={more} aria-controls="ws-more" onClick={() => setMore((m) => !m)} className={`flex min-h-[58px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-[12px] px-0.5 ${tiny} font-semibold leading-tight ${inMore || more ? "text-brand-600" : "text-muted"}`} data-testid="ws-nav-more">
            <span className={`inline-flex h-8 w-12 items-center justify-center rounded-full ${inMore || more ? "bg-brand-100" : ""}`}><ShellIcon name="more" size={22} /></span>
            <span className="whitespace-nowrap">{ts(lang, "more")}</span>
          </button>
        ) : null}
      </div>
      <div className={`fixed inset-x-2 bottom-[72px] z-40 max-h-[65vh] overflow-auto rounded-[16px] border border-brand-200 bg-white p-2 shadow-lg ${more ? "" : "hidden"}`} id="ws-more" data-testid="ws-more-sheet">
        {rest.map((n) => (
          <button key={n.id} type="button" aria-label={n.label} aria-current={n.id === current ? "page" : undefined} onClick={() => (setMore(false), onTab(n.id))} className={`flex min-h-12 w-full items-start gap-3 rounded-[10px] p-2 text-left hover:bg-brand-100 ${n.id === current ? "bg-brand-100" : ""}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id}>
            <ShellIcon name={n.icon} className="mt-0.5 text-brand-600" />
            <span className="min-w-0">
              <span className="block font-semibold">{n.label}</span>
              <span className="block text-[13px] text-muted">{n.purpose}</span>
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Page header: title, one-line purpose, at most one primary action. */
export function PageHeader({ title, purpose, action }: { title: string; purpose: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3" data-testid="page-header">
      <div className="min-w-0">
        <h1 id="ws-page-title" tabIndex={-1} className="m-0 text-[26px] font-bold leading-tight tracking-[-0.01em] text-ink outline-none md:text-[30px]" data-testid="page-title">{title}</h1>
        <p className="m-0 mt-1 text-[15px] text-muted md:text-[16px]" data-testid="page-purpose">{purpose}</p>
      </div>
      {action}
    </div>
  );
}

export interface ShellProps {
  me: Me;
  ws: ShellWs;
  /** The page the workspace lives on (patient, family, doctor, admin): root test id ws-<page>. */
  page: string;
  lang: Lang;
  onLang: (l: Lang) => void;
  /** Test ids of the language picker parts, per page (kept from M2/M4/M5). */
  langIds: { bar: string; select: string; note: string };
  tenantId?: string;
  places: { id: string; name: string }[];
  onTenant: (id: string) => void;
  items: NavItem[];
  tab: string;
  onTab: (id: string) => void;
  /** M10 Phase 1: grows with every move to a tab; each change opens the page at its top, focus on its heading. */
  navKey?: number;
  onSwitch?: (ws: ShellWs) => void;
  onSignOut?: () => void;
  /** Buttons in the top bar before the name (Medical reference, Updates). */
  topActions?: React.ReactNode;
  /** Anything the page puts under the top bar (review banner extras). */
  extraHeader?: React.ReactNode;
  /** M9: a dashboard's own heading ("Good evening, Asha") in place of the tab name. */
  heading?: { title: string; purpose: string };
  /** Shown under the page title (for example the privacy line of the clinic queue). */
  children: React.ReactNode;
  /** M9 parity #4: the line at the foot of every page (disclaimer and emergency numbers). */
  footer?: React.ReactNode;
}

export function WorkspaceShell(p: ShellProps) {
  const cur = p.items.find((n) => n.id === p.tab) ?? p.items[0];
  const badge = roleBadgeText(p.me, p.ws, p.tenantId, p.lang);
  const place = p.places.find((x) => x.id === p.tenantId) ?? p.places[0];
  const desktop = useDesktop();
  const tablet = useTablet();
  const [wideMenu, setWideMenu] = useState(false);
  const firstNav = useRef(p.navKey);
  useEffect(() => {
    if (p.navKey === undefined || p.navKey === firstNav.current) return;
    revealPageTop(document.getElementById("ws-page-title") ? "ws-page-title" : "ws-main");
  }, [p.navKey]);
  const rail = desktop && tablet && !wideMenu;
  // M9 UI-2: on a tablet with a clinic picker, the role and the picker get their own row under the brand (one row would wrap unevenly)
  const splitHeader = desktop && tablet && p.places.length > 1;
  const menuToggle = desktop && tablet ? (
    <button type="button" aria-expanded={wideMenu} aria-controls="ws-sidebar" aria-label={tu(p.lang, wideMenu ? "menuHide" : "menuShow")} title={tu(p.lang, wideMenu ? "menuHide" : "menuShow")} onClick={() => setWideMenu((w) => !w)} className={`mb-2 flex min-h-11 items-center rounded-[12px] border border-white/40 text-[14px] font-semibold text-white hover:bg-white/10 ${wideMenu ? "gap-2 self-start px-3" : "w-12 justify-center"}`} data-testid="ws-menu-toggle">
      <ShellIcon name={wideMenu ? "arrowLeft" : "arrowRight"} size={18} />
      {wideMenu ? <span>{tu(p.lang, "menuHide")}</span> : null}
    </button>
  ) : null;
  const clinicWord = ts(p.lang, p.ws === "doctor" || p.ws === "clinic_admin" ? "clinic" : "organisation");
  const lang = (
    <span className="flex items-center gap-1 text-[15px]" data-testid={p.langIds.bar}>
      <label className="flex items-center gap-1">
        <ShellIcon name="globe" size={18} className="text-muted" />
        <span className="sr-only">{ts(p.lang, "language")}</span>
        <select className="min-h-11 rounded-[12px] border border-brand-200 bg-white px-2 font-semibold text-ink hover:border-brand-600" value={p.lang} onChange={(e) => p.onLang(e.target.value as Lang)} data-testid={p.langIds.select}>
          <option value="en">English</option>
          <option value="te">తెలుగు</option>
          <option value="hi">हिंदी</option>
        </select>
      </label>
    </span>
  );
  const placePicker =
    p.places.length > 1 ? (
      <label className="flex min-w-0 max-w-full items-center gap-1 text-[15px] max-md:w-full">
        <ShellIcon name={p.ws === "doctor" || p.ws === "clinic_admin" ? "clinic" : "building"} size={18} className="text-brand-600" />
        <span className="text-muted">{clinicWord}</span>
        <select className="min-h-11 min-w-0 flex-1 rounded-[12px] border border-brand-200 bg-white px-2 font-semibold hover:border-brand-600 md:max-w-[16rem] md:flex-none" value={p.tenantId} onChange={(e) => p.onTenant(e.target.value)} aria-label={clinicWord} data-testid="ws-tenant">
          {p.places.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <HelpTip text={ts(p.lang, "clinicHelp")} lang={p.lang} testId="ws-tenant-help" />
      </label>
    ) : place && (p.ws === "doctor" || p.ws === "clinic_admin") ? (
      <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-ink" data-testid="ws-tenant-name">
        <ShellIcon name="clinic" size={18} className="text-brand-600" />
        {place.name}
      </span>
    ) : null;
  const brand = (
    <span className="flex min-w-0 items-center gap-2.5" data-testid="mb-brand">
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-[0_6px_14px_-8px_rgba(128,0,32,0.8)]">
        <ShellIcon name="heartPulse" size={24} />
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="text-[20px] font-bold tracking-[-0.01em] text-brand-600" data-testid="ws-brand">{PRODUCT_NAME}</span>
      </span>
    </span>
  );
  const user = (
    <span className={`items-center gap-2 text-[15px] ${desktop ? "flex" : "sr-only"}`} data-testid="ws-user">
      <Initials name={p.me.display_name} size={36} />
      <span className="hidden max-w-[14rem] leading-tight xl:grid">
        <span className="truncate font-semibold">{p.me.display_name}</span>
        <span className="truncate text-[13px] text-muted">{badge.name}</span>
      </span>
    </span>
  );
  const signOut = p.onSignOut ? (
    <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-[12px] border border-brand-200 bg-white px-2 text-[15px] font-semibold text-ink hover:border-brand-600 hover:text-brand-600 md:px-3" onClick={p.onSignOut} aria-label={ts(p.lang, "signOut")} data-testid="ws-signout">
      <ShellIcon name="logout" size={18} />
      <span className={desktop ? "sr-only lg:not-sr-only" : "sr-only"}>{ts(p.lang, "signOut")}</span>
    </button>
  ) : null;
  const heading = cur ? p.heading ?? { title: cur.label, purpose: cur.purpose } : null;
  return (
    <div className={`min-h-screen bg-[#fbf7f8] ${desktop ? "" : "pb-[88px]"}`} data-testid={`ws-${p.page}`} data-workspace={p.ws} lang={p.lang === "en" ? undefined : p.lang}>
      <a href="#ws-main" onClick={(e) => (e.preventDefault(), document.getElementById("ws-main")?.focus())} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        {ts(p.lang, "skip")}
      </a>
      <header className="relative z-20 border-b border-brand-200/80 bg-white shadow-[0_4px_18px_-14px_rgba(128,0,32,0.5)]" data-testid="ws-header">
        <div className="flex items-center gap-2 px-3 py-2.5 md:gap-3 md:px-5">
          <span className={desktop ? "shrink-0 lg:w-[224px]" : "min-w-0"}>{brand}</span>
          {desktop && !splitHeader ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2" data-testid="ws-context">
              <RoleBadge me={p.me} ws={p.ws} tenantId={p.tenantId} lang={p.lang} />
              {p.onSwitch ? <WorkspaceSwitcher me={p.me} current={p.ws} onSwitch={p.onSwitch} lang={p.lang} /> : null}
              {placePicker}
            </div>
          ) : (
            <span className="flex-1" />
          )}
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {p.topActions}
            {desktop ? lang : null}
            {user}
            {desktop && p.onSignOut ? <OtherDevicesButton lang={p.lang} tenantId={p.tenantId} wide /> : null}
            {signOut}
          </span>
        </div>
        {!desktop || splitHeader ? (
          <div className={`flex flex-wrap items-center gap-2 px-3 pb-2 ${splitHeader ? "md:px-5" : ""}`} data-testid="ws-context">
            <RoleBadge me={p.me} ws={p.ws} tenantId={p.tenantId} lang={p.lang} />
            {p.onSwitch ? <WorkspaceSwitcher me={p.me} current={p.ws} onSwitch={p.onSwitch} lang={p.lang} /> : null}
            {splitHeader ? null : <span className="ml-auto">{lang}</span>}
            {/* M9 DEC-7: on phones in this row (it wraps), so the top bar keeps its width; the split tablet
                header (ui2) already has it in the top bar */}
            {p.onSignOut && !desktop ? <OtherDevicesButton lang={p.lang} tenantId={p.tenantId} wide={false} /> : null}
            {placePicker}
          </div>
        ) : null}
        {badge.solo ? (
          <p className="m-0 px-3 pb-2 text-[14px] font-semibold text-brand-600 md:px-5" data-testid="role-solo-note">
            {ts(p.lang, "soloOwner")}
          </p>
        ) : null}
        {p.lang !== "en" ? (
          <p className="m-0 px-3 pb-2 text-[13px] text-muted md:px-5" data-testid={p.langIds.note}>
            {ts(p.lang, "aiNote")}
          </p>
        ) : null}
        {p.extraHeader}
      </header>
      <div className={desktop ? "flex min-h-[calc(100vh-66px)] items-stretch" : ""}>
        {desktop ? (
          <aside id="ws-sidebar" className={`${rail ? "w-[76px]" : "w-[232px] lg:w-[248px]"} shrink-0 bg-brand-600 bg-gradient-to-b from-brand-600 via-brand-600 to-brand-700`} data-testid="ws-sidebar">
            <WorkspaceNav items={p.items} current={cur?.id ?? ""} onTab={p.onTab} label={`${pick(WS_TEXT[p.ws].name, p.lang)}`} lang={p.lang} compact={rail} toggle={menuToggle} />
          </aside>
        ) : null}
        <main className="mx-auto flex w-full min-w-0 max-w-[1240px] flex-col gap-5 px-3 py-4 outline-none md:px-6 md:py-6" id="ws-main" tabIndex={-1} data-testid="shell-main">
          {heading ? <PageHeader title={heading.title} purpose={heading.purpose} /> : null}
          {/* M9 WP-O: offline, everything here that needs the network is disabled (Ask stays) */}
          <OfflineGate allow={offlineAllowed(p.ws, p.tab)} lang={p.lang}>{p.children}</OfflineGate>
          {/* M10 Phase 1 (CI #176): never the scroll anchor. Scrolled to the end of a short page (Appointments today
              brings the queue into view before the insights below it have loaded), Chrome anchored the page on this
              footer, so the insights arriving above it scrolled the queue off the screen. */}
          {p.footer ? <footer className="mt-2 border-t border-brand-200 pt-3 [overflow-anchor:none]" data-testid="ws-footer">{p.footer}</footer> : null}
        </main>
        {!desktop ? <WorkspaceNav items={p.items} current={cur?.id ?? ""} onTab={p.onTab} label={`${pick(WS_TEXT[p.ws].name, p.lang)}`} lang={p.lang} /> : null}
      </div>
    </div>
  );
}
