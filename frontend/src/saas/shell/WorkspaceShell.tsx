// M7 shared workspace shell (M7-IA-SPEC.md section 1): brand once, role badge with a one-line
// explanation, Switch workspace only for people with two or more authorised workspaces, clinic picker
// only for two or more clinics, burgundy sidebar on desktop, bottom bar plus "More" on phones.
// Presentational: the caller owns routing and passes `onSwitch` / `onTab`. Not wired into pages yet.
import { useState } from "react";
import type { Me } from "../types";
import { BRAND, SHELL, WS_NAME, WS_PURPOSE } from "./copy";
import { roleBadgeText } from "./roleBadge";
import { ShellIcon } from "./icons";
import { mobileSplit, type NavItem } from "./navConfig";
import { HelpTip } from "./parts";
import { authorisedWorkspaces, isSoloPracticeOwner, type ShellWs, showSwitch } from "./workspaces";

export function RoleBadge({ me, ws, where, tenantId }: { me: Pick<Me, "memberships">; ws: ShellWs; where?: string; tenantId?: string }) {
  const t = roleBadgeText(me, ws, tenantId);
  return (
    <span className="inline-flex min-h-10 items-center gap-1 rounded-full border border-brand-200 bg-brand-100 py-1 pl-3 pr-1" data-testid="role-badge">
      <span className="whitespace-nowrap font-bold text-brand-600" data-testid="role-badge-name">{t.name}</span>
      {where ? <span className="text-[14px] text-muted" data-testid="role-badge-where">{where}</span> : null}
      <HelpTip text={t.info} label={SHELL.roleInfo} testId="role-badge-info" />
    </span>
  );
}

/** Renders nothing for single-workspace users: the switch is never offered when there is nowhere to go. */
export function WorkspaceSwitcher({ me, current, onSwitch }: { me: Pick<Me, "memberships" | "workspaces">; current: ShellWs; onSwitch: (ws: ShellWs) => void }) {
  const [open, setOpen] = useState(false);
  if (!showSwitch(me)) return null;
  const list = authorisedWorkspaces(me);
  const solo = isSoloPracticeOwner(me);
  return (
    <div className="relative" data-testid="switch-workspace">
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-[12px] border-2 border-brand-600 bg-white px-3 font-semibold text-brand-600 hover:bg-brand-100" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)} data-testid="switch-workspace-button">
        <ShellIcon name="swap" size={18} />
        {SHELL.switchWorkspace}
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-12 z-40 w-[min(320px,calc(100vw-24px))] rounded-[14px] border border-brand-200 bg-white p-2 shadow-lg" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          {list.map((w) => (
            <button key={w} type="button" role="menuitemradio" aria-checked={w === current} className={`flex min-h-11 w-full items-start gap-2 rounded-[10px] p-2 text-left hover:bg-brand-100 ${w === current ? "bg-brand-100" : ""}`} onClick={() => (setOpen(false), w !== current && onSwitch(w))} data-testid={`switch-to-${w}`}>
              <span className="mt-0.5 w-4 text-brand-600">{w === current ? <ShellIcon name="check" size={16} /> : null}</span>
              <span>
                <span className="block font-semibold">{WS_NAME[w]}</span>
                <span className="block text-[13px] text-muted">{w === "clinic_admin" && solo ? SHELL.soloOwner : WS_PURPOSE[w]}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Desktop sidebar (icon, label, purpose) and the phone bottom bar with "More". */
export function WorkspaceNav({ items, current, onTab, label }: { items: NavItem[]; current: string; onTab: (id: string) => void; label: string }) {
  const [more, setMore] = useState(false);
  const { bar, more: rest } = mobileSplit(items);
  const inMore = rest.some((n) => n.id === current);
  return (
    <>
      <nav aria-label={label} className="hidden flex-col gap-1 bg-brand-600 p-3 text-white md:flex" data-testid="ws-sidenav">
        {items.map((n) => (
          <button key={n.id} type="button" title={n.purpose} aria-current={n.id === current ? "page" : undefined} onClick={() => onTab(n.id)} className={`flex min-h-11 items-start gap-2 rounded-[12px] px-3 py-2 text-left ${n.id === current ? "bg-white text-brand-600" : "text-white hover:bg-brand-700"}`} data-testid={`nav-${n.id}`}>
            <ShellIcon name={n.icon} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">{n.label}</span>
              <span className={`block text-[12px] leading-tight ${n.id === current ? "text-muted" : "text-white/90"}`}>{n.purpose}</span>
            </span>
          </button>
        ))}
      </nav>
      <nav aria-label={`${label}, phone`} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-brand-200 bg-white p-1 md:hidden" data-testid="ws-bottomnav">
        {bar.map((n) => (
          <button key={n.id} type="button" aria-current={n.id === current ? "page" : undefined} onClick={() => onTab(n.id)} className={`flex min-h-[60px] min-w-0 flex-auto flex-col items-center justify-center gap-0.5 rounded-[12px] px-1.5 text-[12px] font-semibold ${n.id === current ? "bg-brand-100 text-brand-600" : "text-muted"}`} data-testid={`bnav-${n.id}`}>
            <ShellIcon name={n.icon} size={22} />
            <span className="max-w-full whitespace-nowrap">{n.short ?? n.label}</span>
          </button>
        ))}
        {rest.length ? (
          <button type="button" aria-expanded={more} onClick={() => setMore((m) => !m)} className={`flex min-h-[60px] min-w-0 flex-auto flex-col items-center justify-center gap-0.5 rounded-[12px] px-1.5 text-[12px] font-semibold ${inMore ? "bg-brand-100 text-brand-600" : "text-muted"}`} data-testid="bnav-more">
            <ShellIcon name="more" size={22} />
            <span>{SHELL.more}</span>
          </button>
        ) : null}
      </nav>
      {more && rest.length ? (
        <div className="fixed inset-x-2 bottom-[76px] z-40 max-h-[70vh] overflow-auto rounded-[16px] border border-brand-200 bg-white p-2 shadow-lg md:hidden" data-testid="ws-more-sheet">
          {rest.map((n) => (
            <button key={n.id} type="button" onClick={() => (setMore(false), onTab(n.id))} className="flex min-h-11 w-full items-start gap-2 rounded-[10px] p-2 text-left hover:bg-brand-100">
              <ShellIcon name={n.icon} className="mt-0.5 text-brand-600" />
              <span>
                <span className="block font-semibold">{n.label}</span>
                <span className="block text-[13px] text-muted">{n.purpose}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** Page header: title, one-line purpose, at most one primary action. */
export function PageHeader({ title, purpose, action }: { title: string; purpose: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="m-0 text-[26px] font-bold leading-tight text-ink">{title}</h1>
        <p className="m-0 mt-1 text-muted">{purpose}</p>
      </div>
      {action}
    </div>
  );
}

export function WorkspaceShell({ me, ws, where, tenantId, items, tab, onTab, onSwitch, topExtra, children }: {
  me: Me;
  ws: ShellWs;
  where?: string;
  tenantId?: string;
  items: NavItem[];
  tab: string;
  onTab: (id: string) => void;
  onSwitch: (ws: ShellWs) => void;
  /** Clinic picker, notifications, language, account menu: supplied by the page. */
  topExtra?: React.ReactNode;
  children: React.ReactNode;
}) {
  const cur = items.find((n) => n.id === tab) ?? items[0];
  return (
    <div className="min-h-screen bg-brand-50 pb-[76px] md:pb-0" data-testid={`shell-${ws}`}>
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-brand-200 bg-white px-4 py-2" data-testid="shell-top">
        <span className="flex items-center gap-2" data-testid="shell-brand">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] bg-brand-600 text-white">
            <ShellIcon name="heartPulse" size={26} />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-[19px] font-bold text-brand-600">{BRAND.name}</span>
            <span className="text-[12px] font-medium text-muted">{BRAND.tagline}</span>
          </span>
        </span>
        <RoleBadge me={me} ws={ws} where={where} tenantId={tenantId} />
        <span className="flex-1" />
        <WorkspaceSwitcher me={me} current={ws} onSwitch={onSwitch} />
        {topExtra}
      </header>
      <div className="mx-auto grid max-w-[1280px] md:grid-cols-[264px_minmax(0,1fr)]">
        <WorkspaceNav items={items} current={cur?.id ?? ""} onTab={onTab} label={`${WS_NAME[ws]} workspace`} />
        <main className="flex min-w-0 flex-col gap-4 px-3 py-4 md:px-6 md:py-5" id="main" data-testid="shell-main">
          {cur ? <PageHeader title={cur.label} purpose={cur.purpose} /> : null}
          {children}
        </main>
      </div>
    </div>
  );
}
