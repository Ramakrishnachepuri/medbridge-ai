import { useEffect, useRef, useState } from "react";
import type { Lang } from "../../lib/types";
import { href, navigate, type Route } from "../lib/router";
import { ROLES, update, useProto } from "../proto/store";
import { Badge, IBell, ILogo, IUser } from "../proto/ui";
import { useApp } from "../state";
import { btnQuiet } from "./kit";

const LANGS: { id: Lang; label: string; aria: string }[] = [
  { id: "en", label: "English", aria: "English" },
  { id: "te", label: "తెలుగు", aria: "Telugu" },
  { id: "hi", label: "हिन्दी", aria: "Hindi" },
];

export function LanguageSelector() {
  const { lang, setLang, t } = useApp();
  return (
    <div role="group" aria-label={`${t("language")} / Language`} className="flex flex-wrap items-center gap-2">
      {LANGS.map((l) => (
        <button
          key={l.id}
          type="button"
          lang={l.id}
          onClick={() => setLang(l.id)}
          aria-pressed={lang === l.id}
          aria-label={l.aria === l.label ? undefined : `${l.label} (${l.aria})`}
          data-testid={`lang-${l.id}`}
          className={`min-h-12 min-w-[84px] rounded-full border-2 px-4 text-[17px] font-semibold ${lang === l.id ? "border-accent bg-accent text-white" : "border-ink/25 bg-white text-ink hover:border-accent"}`}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

// Screens carried over from v1.1 that work for real get a "Live" badge; prototype screens show
// their own badges (src/app/proto/ui.tsx).
const LIVE_ROUTES: Route["name"][] = ["family", "profile-new", "profile-edit", "reports", "report-new", "report", "timeline", "medicines", "ask", "doctor", "privacy", "data"];

function NavLink({ to, label, current, testId }: { to: string; label: string; current: boolean; testId: string }) {
  return (
    <a className={`inline-flex min-h-11 min-w-0 items-center justify-center rounded-[10px] px-1 text-center text-[14px] leading-tight [overflow-wrap:anywhere] sm:whitespace-nowrap font-medium hover:bg-accent-soft sm:shrink-0 sm:px-3 sm:text-[15px] ${current ? "bg-accent-soft font-semibold text-accent" : "text-ink"}`} href={href(to)} aria-current={current ? "page" : undefined} data-testid={testId}>
      {label}
    </a>
  );
}

function MenuLink({ to, children, testId, onPick }: { to: string; children: React.ReactNode; testId: string; onPick: () => void }) {
  return (
    <a role="menuitem" href={href(to)} onClick={onPick} className="flex min-h-11 items-center rounded-[10px] px-3 text-[15px] text-ink hover:bg-accent-soft hover:text-accent" data-testid={testId}>
      {children}
    </a>
  );
}

/** The profile / account menu (top right): account, people, the simulated role dashboards, privacy, data and About. */
function AccountMenu({ route }: { route?: Route }) {
  const { t, mode, setMode, active } = useApp();
  const proto = useProto();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div ref={box} className="relative">
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-controls="account-menu" className={`inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-accent-soft hover:text-accent ${open ? "bg-accent-soft text-accent" : "text-ink"}`} aria-label={t("nav_account")} data-testid="profile-icon">
        <IUser className="h-6 w-6" />
      </button>
      {open ? (
        <div id="account-menu" role="menu" aria-label={t("nav_account")} className="absolute right-0 top-12 z-40 w-[min(300px,calc(100vw-24px))] rounded-[14px] border border-line bg-white p-2 shadow-lg" data-testid="account-menu">
          {active ? (
            <p className="px-3 pb-2 pt-1 text-[13px] text-muted">
              {t("viewing_for")}: <span className="font-semibold text-ink">{active.name}</span>
            </p>
          ) : null}
          <MenuLink to="/account" testId="menu-account" onPick={close}>{t("nav_profile")}</MenuLink>
          <MenuLink to="/family" testId="menu-family" onPick={close}>{t("nav_family")}</MenuLink>
          <MenuLink to="/family/new" testId="menu-add-person" onPick={close}>{t("add_person")}</MenuLink>
          <MenuLink to="/notifications" testId="menu-notifications" onPick={close}>{t("nav_notifications")}</MenuLink>
          <div className="my-2 border-t border-line" role="none" />
          <p className="px-3 pb-1 text-[13px] font-semibold text-muted" id="menu-roles-h">Role dashboards (simulated)</p>
          <div role="group" aria-labelledby="menu-roles-h" className="grid grid-cols-2 gap-1 px-1" data-testid="menu-roles">
            {ROLES.map((r) => (
              <a
                key={r.id}
                role="menuitemradio"
                aria-checked={proto.role === r.id}
                href={href(`/dashboard/${r.id}`)}
                onClick={() => (update((x) => ({ ...x, role: r.id })), close())}
                className={`flex min-h-11 items-center justify-center rounded-[10px] border px-2 text-[14px] font-semibold ${proto.role === r.id ? "border-accent bg-accent text-white" : "border-line text-ink hover:border-accent"}`}
                data-testid={`menu-role-${r.id}`}
              >
                {r.label}
              </a>
            ))}
          </div>
          <div className="my-2 border-t border-line" role="none" />
          <MenuLink to="/privacy" testId="menu-privacy" onPick={close}>{t("nav_privacy")}</MenuLink>
          <MenuLink to="/data" testId="menu-data" onPick={close}>{t("nav_data")}</MenuLink>
          <MenuLink to="/about" testId="menu-about" onPick={close}>{t("nav_about")}</MenuLink>
          {mode === "demo" ? (
            <button
              type="button"
              role="menuitem"
              className="flex min-h-11 w-full items-center rounded-[10px] px-3 text-left text-[15px] font-semibold text-accent hover:bg-accent-soft"
              data-testid="menu-exit-demo"
              onClick={async () => {
                close();
                await setMode(null);
                navigate("/welcome", true);
              }}
            >
              {t("exit_demo")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function Layout({ children, bare = false, route }: { children: React.ReactNode; bare?: boolean; route?: Route }) {
  const { t, mode, setMode, active, lang, saving } = useApp();
  const proto = useProto();
  const unread = proto.notifs.filter((n) => !n.read).length;
  const rn = route?.name;
  const page = route?.name === "proto" ? route.page : null;
  return (
    <div className="min-h-screen bg-white text-ink">
      {saving ? (
        <div className="fixed inset-0 z-[60] flex items-start justify-center bg-white/40 pt-24" data-testid="saving-overlay">
          <p role="status" aria-live="polite" className="flex items-center gap-3 rounded-[12px] border border-line bg-white px-5 py-3 text-[17px] shadow">
            <span className="inline-block h-5 w-5 animate-spin rounded-full border-[3px] border-accent border-t-transparent" aria-hidden="true" />
            {t("saving")}
          </p>
        </div>
      ) : null}
      <a href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        {t("skip_to_content")}
      </a>
      {mode === "demo" ? (
        <div className="border-b border-line bg-panel print:hidden px-4 py-2 text-[15px] text-ink" data-testid="demo-banner">
          <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{t("demo_banner")}</span>
            <button
              type="button"
              className="min-h-11 rounded-full border border-ink/30 bg-white px-4 font-semibold hover:border-accent"
              data-testid="exit-demo"
              onClick={async () => {
                await setMode(null);
                navigate("/welcome", true);
              }}
            >
              {t("exit_demo")}
            </button>
          </div>
        </div>
      ) : null}
      <header className="border-b border-line print:hidden">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
          <a href={href(mode ? "/" : "/welcome")} className="order-1 inline-flex min-h-11 items-center gap-2 text-ink" data-testid="logo" aria-label="MedBridge AI, Powered by RSPRS AI: home">
            <ILogo className="h-8 w-8 shrink-0 text-accent" />
            <span className="flex flex-col leading-tight">
              <span className="text-[20px] font-semibold tracking-[-0.01em]">MedBridge AI</span>
              <span className="text-[12px] font-medium text-muted" data-testid="brand-powered">{t("brand_powered")}</span>
            </span>
          </a>
          <div className="order-2 ml-auto flex items-center gap-1 sm:order-3 sm:ml-0">
            {mode && !bare ? (
              <>
                <a href={href("/notifications")} className="relative inline-flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-accent-soft hover:text-accent" aria-label={`${t("nav_notifications")}${unread ? ` (${unread})` : ""}`} data-testid="bell">
                  <IBell className="h-6 w-6" />
                  {unread ? <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-accent px-1 text-center text-[11px] font-semibold leading-[18px] text-white" data-testid="bell-count">{unread}</span> : null}
                </a>
                <AccountMenu route={route} />
              </>
            ) : null}
          </div>
          <div className="order-3 w-full sm:order-2 sm:ml-auto sm:w-auto">
            <LanguageSelector />
          </div>
        </div>
        {!bare && mode ? (
          <div className="mx-auto flex max-w-[1040px] flex-wrap items-center gap-x-2 gap-y-1 px-2 pb-2">
            <nav aria-label="Main" className="grid w-full min-w-0 grid-cols-5 items-center gap-0.5 sm:flex sm:w-auto sm:flex-1 sm:gap-1" data-testid="main-nav">
              <NavLink to="/" label={t("nav_home")} current={rn === "home"} testId="nav-home" />
              <NavLink to="/consult" label={t("nav_bookings")} current={page === "consult"} testId="nav-bookings" />
              <NavLink to="/ask" label={t("nav_ask")} current={rn === "ask"} testId="nav-ask" />
              <NavLink to="/care-journey" label={t("nav_mycare")} current={page === "care-journey"} testId="nav-mycare" />
              <NavLink to="/account" label={t("nav_profile")} current={page === "account"} testId="nav-profile" />
            </nav>
            {active ? (
              <a href={href("/family")} className={`${btnQuiet} ml-auto min-h-11 max-w-full px-3 text-[15px]`} data-testid="active-person" title={t("switch_person")}>
                <span className="text-muted">{t("viewing_for")}:</span> <span className="max-w-[12rem] truncate">{active.name}</span>
              </a>
            ) : null}
          </div>
        ) : null}
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1040px] px-4 py-6 outline-none md:py-8">
        {rn && LIVE_ROUTES.includes(rn) && mode ? (
          <div className="mb-3 print:hidden" data-testid="screen-badges">
            <Badge kind="functional" />
          </div>
        ) : null}
        {children}
      </main>
      <footer className="border-t border-line print:hidden">
        <div className="mx-auto max-w-[1040px] px-4 py-5 text-[16px] leading-[1.6] text-muted">
          <p className="mb-2 font-semibold text-ink" data-testid="brand-line">MedBridge AI · Powered by RSPRS AI</p>
          <p className="font-semibold text-ink" data-testid="disclaimer">{t("disclaimer_short")}</p>
          <p className="mt-1 font-semibold text-accent" data-testid="emergency-line">{t("emergency_line")}</p>
          <p className="mt-1">{t("proto_footer")}</p>
          {lang !== "en" ? <p className="mt-1">{t("ai_translation_note")}</p> : null}
          <p className="mt-2" data-testid="footer-links">
            <a className="underline hover:text-accent" href={href("/about")} data-testid="footer-about">{t("nav_about")}</a>
            {" · "}
            <a className="underline hover:text-accent" href={href("/privacy")} data-testid="footer-privacy">{t("nav_privacy")}</a>
            {" · "}
            <a className="underline hover:text-accent" href={href("/data")} data-testid="footer-data">{t("nav_data")}</a>
            {" · "}
            <a className="underline hover:text-accent" href="https://github.com/Ramakrishnachepuri/medbridge-ai" target="_blank" rel="noreferrer">{t("github")}</a>
          </p>
          <p className="mt-2 text-[16px]">{t("footer_credit")}</p>
        </div>
      </footer>
    </div>
  );
}
