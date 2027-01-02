// M7 shared workspace shell (M7-IA-SPEC.md section 1): brand once, role badge with a one-line
// explanation, Switch workspace only for people with two or more authorised workspaces, clinic picker
// only for two or more clinics, one language picker for the whole workspace, burgundy sidebar on
// desktop, bottom bar (4 tabs + More) on phones. The caller owns the data and routing.
import { useEffect, useRef, useState } from "react";
import { revealPageTop } from "../ui/reveal";
import { useDesktop, useTablet } from "./useDesktop";
import { tu } from "./ui2Text";
import type { Me } from "../types";
import { type Lang, pick, ts, WS_TEXT } from "./i18n";
import { ShellIcon } from "./icons";
import { barName, entryOf, groupNav, mobileSplit, type NavEntry, type NavItem } from "./navConfig";
import { DsIcon, InitialsAvatar, Segmented, Sheet } from "../ds/components";
import { at } from "../auth/authText";
import { OtherDevicesButton } from "./OtherDevices";
import { AccountExtrasButton } from "../auth/AccountExtras";
import { HelpTip } from "./parts";
import { roleBadgeText } from "./roleBadge";
import { authorisedWorkspaces, type ShellWs, showSwitch } from "./workspaces";
import { OfflineGate } from "../offline/OfflineGate";
import type { OnboardingApi, OnboardKind } from "../onboarding/api";
import { ProfileSettingsButton } from "./RolesSheet";
import { TextSizeControl, useTextSizeRoot } from "./textSize";
import { rt3 } from "./rolesText";
import { offlineAllowed } from "../offline/rules";
import { NEXT_LABEL, nextStepOf } from "./nextSteps";

// M12 follow-up (2026-12-22): the workspace top bar says "MedBridge" in every build (owner standing rule: MedBridge only
// in the SaaS UI). The frozen src/app brandName keeps "MedBridge AI" for the legacy /records/ (v1.1.1) page only.
const WORKSPACE_BRAND = "MedBridge";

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

/** Renders nothing for single-workspace users: the switch is never offered when there is nowhere to go.
 * M10 Phase 2a (mockups a-switch-meena, a-switch-kiran): the choice opens as one sheet over the page, a row
 * per workspace with an initials avatar, its purpose and a radio mark for the one open now. */
export function WorkspaceSwitcher({ me, current, onSwitch, lang = "en", onApply }: { me: Pick<Me, "memberships" | "workspaces" | "suspended_roles">; current: ShellWs; onSwitch: (ws: ShellWs) => void; lang?: Lang; rolesApi?: OnboardingApi; onApply?: (kind: OnboardKind) => void }) {
  const [open, setOpen] = useState(false);
  if (!showSwitch(me)) return null;
  const list = authorisedWorkspaces(me);
  const ini: Record<ShellWs, string> = { patient: "P", family: "F", doctor: "D", clinic_admin: "CA", platform_admin: "PA" };
  return (
    <div className="relative" data-testid="switch-workspace">
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-[12px] border-[1.5px] border-[#800020] bg-white px-3 text-[15px] font-semibold text-[#800020] hover:bg-[#f8edf0]" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} data-testid="switch-workspace-button">
        <ShellIcon name="swap" size={18} />
        {ts(lang, "switchWorkspace")}
      </button>
      {open ? (
        <Sheet title={at(lang, "switchTitle")} onClose={() => setOpen(false)} lang={lang} testId="switch-workspace-menu">
          <p className="mb-3 mt-0 text-[14px] text-[#5f6166]">{at(lang, "switchWhy")}</p>
          <div className="flex flex-col gap-2.5" role="radiogroup" aria-label={ts(lang, "switchWorkspace")}>
            {list.map((w) => {
              const b = roleBadgeText(me, w, undefined, lang);
              const on = w === current;
              return (
                <button key={w} type="button" role="radio" aria-checked={on} className={`flex min-h-11 w-full items-center gap-3 rounded-[12px] border px-3.5 py-[13px] text-left hover:border-[#800020] ${on ? "border-[#800020] shadow-[inset_0_0_0_1px_#800020]" : "border-[#e4dfe1]"}`} onClick={() => (setOpen(false), !on && onSwitch(w))} data-testid={`switch-to-${w}`}>
                  <InitialsAvatar name={pick(WS_TEXT[w].name, lang)} initials={ini[w]} light={!on} testId="switch-avatar" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{pick(WS_TEXT[w].name, lang)}{on ? <span className="ml-2 text-[14px] font-normal text-muted">{ts(lang, "youAreHere")}</span> : null}</span>
                    <span className="block text-[14px] text-muted">{w === "clinic_admin" && b.solo ? ts(lang, "soloOwner") : pick(WS_TEXT[w].purpose, lang)}</span>
                  </span>
                  <span className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-2 ${on ? "border-[#800020]" : "border-[#9c9497]"}`} aria-hidden="true">{on ? <span className="h-[11px] w-[11px] rounded-full bg-[#800020]" /> : null}</span>
                </button>
              );
            })}
          </div>
          {/* WS3 (N4.1, D6): the paused roles and the doctor and clinic applications moved to Profile and settings */}
          {onApply ? <p className="mb-0 mt-3 text-[14px] text-[#5f6166]" data-testid="switch-roles-in-profile">{rt3(lang, "rolesInProfile")}</p> : null}
          {onApply ? <p className="mb-0 mt-2 text-[14px] text-[#5f6166]">{rt3(lang, "switchNote")}</p> : null}
        </Sheet>
      ) : null}
    </div>
  );
}

/** M10 Phase 2a: the redesign's menu (NAVIGATION-MAP.md, O8). Tablet and desktop: a white side menu, the
 * current item on the burgundy tint. Phone: a white bottom bar with at most five items (four and More when
 * a workspace still has more). Every item is one button with the test id ws-nav-<id>; a group (Profile,
 * Team, Settings) carries the tabs it opens in data-nav-children and opens its first tab. */
export function WorkspaceNav({ items, current, onTab, label, lang = "en", compact = false, toggle }: { items: NavEntry[]; current: string; onTab: (id: string) => void; label: string; lang?: Lang; compact?: boolean; toggle?: React.ReactNode }) {
  const desktop = useDesktop();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [current, desktop]);
  const isOn = (n: NavEntry) => n.id === current || !!n.children?.some((c) => c.id === current);
  const open = (n: NavEntry) => onTab(n.children?.[0]?.id ?? n.id);
  const kids = (n: NavEntry) => (n.children ? n.children.map((c) => c.id).join(" ") : undefined);
  // M9 UI-2: on a tablet the menu is a compact column of icons (each keeps its full name for screen
  // readers and as its tooltip); the toggle at the top widens it to icons and names.
  if (desktop)
    return (
      <nav aria-label={label} className={`sticky top-[var(--mb-top,0px)] flex max-h-[calc(100vh-var(--mb-top,0px))] flex-col gap-0.5 overflow-y-auto py-3.5 ${compact ? "items-center px-2" : "px-2.5"}`} data-testid="ws-nav" data-compact={compact ? "true" : undefined}>
        {toggle}
        {items.map((n) => (
          <button key={n.id} type="button" title={compact ? n.label : n.purpose} aria-label={n.label} aria-current={isOn(n) ? "page" : undefined} onClick={() => open(n)} className={`flex min-h-11 items-center rounded-[10px] py-2.5 text-left text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[#800020] ${compact ? "w-12 min-w-11 justify-center px-0" : "gap-[11px] px-3"} ${isOn(n) ? "bg-[#f8edf0] font-bold text-[#800020]" : "font-medium text-[#1f1f22] hover:bg-[#faf5f6]"}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id} data-nav-children={kids(n)}>
            <ShellIcon name={n.icon} size={22} />
            <span className={compact ? "sr-only" : "min-w-0 leading-snug"}>{n.label}</span>
          </button>
        ))}
      </nav>
    );
  const { bar, more: rest } = mobileSplit(items);
  const inMore = rest.some(isOn);
  const tiny = "text-[14px]"; // M10 final: 14 px in every language (D-L3 floor)
  const slot = `flex min-h-[58px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-[3px] rounded-[12px] px-0.5 ${tiny} leading-tight outline-none focus-visible:ring-2 focus-visible:ring-[#800020]`;
  return (
    <nav aria-label={label} className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e4dfe1] bg-white pb-[env(safe-area-inset-bottom)]" data-testid="ws-nav">
      <div className="flex gap-0.5 px-1 py-1">
        {bar.map((n) => (
          <button key={n.id} type="button" aria-label={barName(n)} aria-current={isOn(n) ? "page" : undefined} onClick={() => open(n)} className={`${slot} ${isOn(n) ? "font-bold text-[#800020]" : "font-medium text-[#5f6166]"}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id} data-nav-children={kids(n)}>
            <ShellIcon name={n.icon} size={24} />
            {/* WS3 (N5.2): a word wider than its fifth of a narrow phone (320 px, or Large text) goes on to a second
                line instead of being cut; the 14 px floor (D-L3) stays */}
            <span className="max-w-full text-center hyphens-auto [overflow-wrap:anywhere]">{n.short}</span>
          </button>
        ))}
        {rest.length ? (
          <button type="button" aria-expanded={more} aria-controls="ws-more" onClick={() => setMore((m) => !m)} className={`${slot} ${inMore || more ? "font-bold text-[#800020]" : "font-medium text-[#5f6166]"}`} data-testid="ws-nav-more">
            <ShellIcon name="more" size={24} />
            <span className="max-w-full text-center hyphens-auto [overflow-wrap:anywhere]">{ts(lang, "more")}</span>
          </button>
        ) : null}
      </div>
      <div className={`fixed inset-x-2 bottom-[72px] z-40 max-h-[65vh] overflow-auto rounded-[16px] border border-[#e4dfe1] bg-white p-2 shadow-lg ${more ? "" : "hidden"}`} id="ws-more" data-testid="ws-more-sheet">
        {rest.map((n) => (
          <button key={n.id} type="button" aria-label={n.label} aria-current={isOn(n) ? "page" : undefined} onClick={() => (setMore(false), open(n))} className={`flex min-h-12 w-full items-start gap-3 rounded-[10px] p-2 text-left hover:bg-[#f8edf0] ${isOn(n) ? "bg-[#f8edf0]" : ""}`} data-testid={`ws-nav-${n.id}`} data-nav-item={n.id} data-nav-children={kids(n)}>
            <ShellIcon name={n.icon} className="mt-0.5 text-[#800020]" />
            <span className="min-w-0">
              <span className="block font-semibold">{n.label}</span>
              <span className="block text-[14px] text-muted">{n.purpose}</span>
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Level 2 of a group (Profile, Team, Settings): one switch at the top of the page, never tabs in tabs.
 * Its buttons keep the tab test ids (ws-nav-<tab>) and mark the open page with aria-current. */
export function SubNav({ entry, current, onTab }: { entry: NavEntry; current: string; onTab: (id: string) => void }) {
  if (!entry.children) return null;
  return (
    <div className="-mb-1" data-testid="ws-subnav">
      <Segmented nav label={entry.label} value={current} onChange={onTab} options={entry.children.map((c) => ({ id: c.id, label: c.label, testId: `ws-nav-${c.id}` }))} />
    </div>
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
  heading?: { title: string; purpose: string } | null;
  /** M10 Phase 2b: a page that is a step inside its group (the doctor's visit) hides the level-2 switch. */
  hideSubNav?: boolean;
  /** Shown under the page title (for example the privacy line of the clinic queue). */
  children: React.ReactNode;
  /** M9 parity #4: the line at the foot of every page (disclaimer and emergency numbers). */
  footer?: React.ReactNode;
  /** P3: the person's own doctor and clinic applications (absent where the server or build offers none). */
  rolesApi?: OnboardingApi;
  /** P3: Add a role (Apply, Continue, View): the page opens that application in place of the tab. */
  onApply?: (kind: OnboardKind) => void;
  /** P3: drawn in place of the page heading and content while set (the Add a role page). */
  overlay?: React.ReactNode;
  /** wire-ux 8.6: GET /auth/options says next_steps (SAAS_FLAG_NEXT_STEPS); one next-step line under each tab. */
  nextSteps?: boolean;
}

/** wire-ux 8.6: the tab's one next-step line (words only), when the server turns the lines on. */
function NextStep({ ws, tab, lang }: { ws: ShellWs; tab: string; lang: Lang }) {
  const line = nextStepOf(ws, tab, lang);
  if (!line) return null;
  return (
    <p className="m-0 flex items-start gap-2 rounded-[12px] border border-[#e6d3d8] bg-[#fbf6f7] px-3 py-2 text-[15px] leading-[1.5] text-[#1f1f22]" data-testid="ws-next-step" data-ws={ws} data-tab={tab}>
      <span className="font-semibold text-[#800020]">{pick(NEXT_LABEL, lang)}:</span>
      <span>{line}</span>
    </p>
  );
}

export function WorkspaceShell(p: ShellProps) {
  useTextSizeRoot(); // WS3 (N5.1): the device's text size applies to every screen of every workspace
  const cur = p.items.find((n) => n.id === p.tab) ?? p.items[0];
  // M10 Phase 2a (O8): level 1 is at most five items; grouped tabs open with a level-2 switch on the page
  const entries = groupNav(p.ws, p.items, p.lang);
  const entry = cur ? entryOf(entries, cur.id) : undefined;
  const badge = roleBadgeText(p.me, p.ws, p.tenantId, p.lang);
  const place = p.places.find((x) => x.id === p.tenantId) ?? p.places[0];
  const desktop = useDesktop();
  const tablet = useTablet();
  // M10 Phase 2b: tablets open with the full side menu (names), as the approved 820 px mockups; the toggle narrows it to icons
  const [wideMenu, setWideMenu] = useState(true);
  const firstNav = useRef(p.navKey);
  useEffect(() => {
    if (p.navKey === undefined || p.navKey === firstNav.current) return;
    revealPageTop(document.getElementById("ws-page-title") ? "ws-page-title" : "ws-main");
  }, [p.navKey]);
  const rail = desktop && tablet && !wideMenu;
  const menuToggle = desktop && tablet ? (
    <button type="button" aria-expanded={wideMenu} aria-controls="ws-sidebar" aria-label={tu(p.lang, wideMenu ? "menuHide" : "menuShow")} title={tu(p.lang, wideMenu ? "menuHide" : "menuShow")} onClick={() => setWideMenu((w) => !w)} className={`mb-2 flex min-h-11 items-center rounded-[10px] border border-[#e4dfe1] text-[14px] font-semibold text-[#1f1f22] hover:border-[#800020] ${wideMenu ? "gap-2 self-start px-3" : "w-12 justify-center"}`} data-testid="ws-menu-toggle">
      <ShellIcon name={wideMenu ? "arrowLeft" : "arrowRight"} size={18} />
      {wideMenu ? <span>{tu(p.lang, "menuHide")}</span> : null}
    </button>
  ) : null;
  const clinicWord = ts(p.lang, p.ws === "doctor" || p.ws === "clinic_admin" ? "clinic" : "organisation");
  // On the burgundy bar the controls are white with burgundy words (contrast 9.7:1).
  const onBar = "min-h-11 rounded-[12px] border border-white/70 bg-white font-semibold text-[#800020] hover:bg-[#f8edf0]";
  const lang = (
    // The hidden "Language" label takes the bar's colour too (white on burgundy on desktop), so no text of the bar is dark on burgundy.
    <span className={`flex items-center gap-1 text-[15px] ${desktop ? "text-white" : "text-ink"}`} data-testid={p.langIds.bar}>
      <label className="flex items-center gap-1">
        <span className="sr-only">{ts(p.lang, "language")}</span>
        <select className={`${desktop ? onBar : "min-h-11 rounded-[12px] border border-[#cdc6c9] bg-white font-semibold text-ink"} px-2`} value={p.lang} onChange={(e) => p.onLang(e.target.value as Lang)} aria-label={ts(p.lang, "language")} data-testid={p.langIds.select}>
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
        <select className="min-h-11 min-w-0 flex-1 rounded-[12px] border border-[#cdc6c9] bg-white px-2 font-semibold hover:border-brand-600 md:max-w-[16rem] md:flex-none" value={p.tenantId} onChange={(e) => p.onTenant(e.target.value)} aria-label={clinicWord} data-testid="ws-tenant">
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
  // The header shows "MedBridge" only (BRAND-01: no tagline anywhere).
  const brand = (
    <span className="flex min-w-0 items-center gap-[9px] text-white" data-testid="mb-brand">
      <DsIcon name="logo" size={30} stroke={1.9} />
      <span className="truncate text-[18px] font-bold leading-tight" data-testid="ws-brand">{WORKSPACE_BRAND}</span>
    </span>
  );
  // WS3 (N4.1, N5.1): the initials open Profile and settings (text size and My roles) in every workspace.
  // M10 D-L2: a long name ("Meena (synthetic family member)") wraps instead of being cut.
  // The signed-in person's name sits inside the Profile and settings button, next to the initials, with its full
  // text as the title; on phones it is read by screen readers only, so the top bar keeps its width.
  const identity = (
    <span className={desktop ? "hidden max-w-[16rem] text-left leading-tight xl:grid" : "sr-only"} title={p.me.display_name} data-testid="ws-user-name">
      <span className="break-words font-semibold">{p.me.display_name}</span>
      <span className="min-w-0 text-[14px] text-[#f8edf0] [overflow-wrap:anywhere]">{badge.name}</span>
    </span>
  );
  const user = (
    <span className="flex items-center gap-2 text-[15px] text-white" data-testid="ws-user">
      <ProfileSettingsButton me={p.me} current={p.ws} api={p.rolesApi} lang={p.lang} onApply={p.onApply} onSwitch={p.onSwitch && showSwitch(p.me) ? p.onSwitch : undefined} desktop={desktop} badgeName={badge.name} identity={identity}>
        <TextSizeControl lang={p.lang} testId="ws-text-size" />
      </ProfileSettingsButton>
    </span>
  );
  const signOut = p.onSignOut ? (
    <button type="button" className={`${onBar} inline-flex min-w-11 items-center justify-center gap-1 px-2 text-[15px] md:px-3`} onClick={p.onSignOut} aria-label={ts(p.lang, "signOut")} data-testid="ws-signout">
      <ShellIcon name="logout" size={18} />
      <span className={desktop ? "sr-only lg:not-sr-only" : "sr-only"}>{ts(p.lang, "signOut")}</span>
    </button>
  ) : null;
  // M10 Phase 2b: null hides the page heading while the page draws its own title or back header
  // (patient screens with a back arrow, family person, doctor visit and chart)
  const heading = cur && p.heading !== null ? p.heading ?? { title: cur.label, purpose: cur.purpose } : null;
  return (
    <div className={`min-h-screen bg-white ${desktop ? "" : "pb-[88px]"}`} data-testid={`ws-${p.page}`} data-workspace={p.ws} lang={p.lang === "en" ? undefined : p.lang}>
      <a href="#ws-main" onClick={(e) => (e.preventDefault(), document.getElementById("ws-main")?.focus())} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded focus:bg-white focus:px-3 focus:py-2">
        {ts(p.lang, "skip")}
      </a>
      <header className="relative z-20" data-testid="ws-header">
        <div className="flex min-h-[60px] items-center gap-2 bg-[#800020] px-3 py-2 md:px-3.5" data-testid="ws-topbar">
          <span className={desktop ? "shrink-0 lg:w-[224px]" : "min-w-0"}>{brand}</span>
          <span className="flex-1" />
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {p.topActions}
            {desktop ? lang : null}
            {desktop && p.onSignOut ? <OtherDevicesButton lang={p.lang} tenantId={p.tenantId} wide /> : null}
            {desktop && p.onSignOut ? <AccountExtrasButton lang={p.lang} tenantId={p.tenantId} wide /> : null}
            {user}
            {signOut}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-[#e4dfe1] bg-white px-3 py-1.5 md:px-5" data-testid="ws-context">
          <RoleBadge me={p.me} ws={p.ws} tenantId={p.tenantId} lang={p.lang} />
          {p.onSwitch ? <WorkspaceSwitcher me={p.me} current={p.ws} onSwitch={p.onSwitch} lang={p.lang} rolesApi={p.rolesApi} onApply={p.onApply} /> : null}
          {placePicker}
          {!desktop ? <span className="ml-auto">{lang}</span> : null}
          {/* M9 DEC-7: on phones in this row (it wraps), so the top bar keeps its width */}
          {p.onSignOut && !desktop ? <OtherDevicesButton lang={p.lang} tenantId={p.tenantId} wide={false} /> : null}
          {p.onSignOut && !desktop ? <AccountExtrasButton lang={p.lang} tenantId={p.tenantId} wide={false} /> : null}
        </div>
        {badge.solo ? (
          <p className="m-0 border-b border-[#e4dfe1] bg-white px-3 py-1.5 text-[14px] font-semibold text-brand-600 md:px-5" data-testid="role-solo-note">
            {ts(p.lang, "soloOwner")}
          </p>
        ) : null}
        {/* O10: no AI-written notice in ordinary navigation (Telugu and Hindi stay pending human review, not announced) */}
        {p.extraHeader}
      </header>
      <div className={desktop ? "flex min-h-[calc(100vh-110px)] items-stretch" : ""}>
        {desktop ? (
          <aside id="ws-sidebar" className={`${rail ? "w-[76px]" : "w-[232px] xl:w-[250px]"} shrink-0 border-r border-[#e4dfe1] bg-white`} data-testid="ws-sidebar">
            <WorkspaceNav items={entries} current={cur?.id ?? ""} onTab={p.onTab} label={`${pick(WS_TEXT[p.ws].name, p.lang)}`} lang={p.lang} compact={rail} toggle={menuToggle} />
          </aside>
        ) : null}
        <main className="mx-auto flex w-full min-w-0 max-w-[1240px] flex-col gap-5 px-4 py-[18px] outline-none md:px-7 md:py-[26px] xl:px-12 xl:py-[34px]" id="ws-main" tabIndex={-1} data-testid="shell-main">
          {p.overlay ? (
            // P3: Add a role needs the network (the application is saved on the server)
            <OfflineGate allow={false} lang={p.lang}>{p.overlay}</OfflineGate>
          ) : (
            <>
              {entry?.children && !entry.noSwitch && cur && !p.hideSubNav ? <SubNav entry={entry} current={cur.id} onTab={p.onTab} /> : null}
              {heading ? <PageHeader title={heading.title} purpose={heading.purpose} /> : null}
              {p.nextSteps && cur ? <NextStep ws={p.ws} tab={cur.id} lang={p.lang} /> : null}
              {/* M9 WP-O: offline, everything here that needs the network is disabled (Ask stays) */}
              <OfflineGate allow={offlineAllowed(p.ws, p.tab)} lang={p.lang}>{p.children}</OfflineGate>
            </>
          )}
          {/* M10 Phase 1 (CI #176): never the scroll anchor. Scrolled to the end of a short page (Appointments today
              brings the queue into view before the insights below it have loaded), Chrome anchored the page on this
              footer, so the insights arriving above it scrolled the queue off the screen. */}
          {p.footer ? <footer className="mt-2 border-t border-[#e4dfe1] pt-3 [overflow-anchor:none]" data-testid="ws-footer">{p.footer}</footer> : null}
        </main>
        {!desktop ? <WorkspaceNav items={entries} current={cur?.id ?? ""} onTab={p.onTab} label={`${pick(WS_TEXT[p.ws].name, p.lang)}`} lang={p.lang} /> : null}
      </div>
    </div>
  );
}
