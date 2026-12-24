// M14 public demo (owner 2026-12-23, build:public-demo): no sign up, no password, made-up data only. The page
// opens on a chooser of the five workspaces; each opens the real workspace screens on the demo database
// (PGlite in a Web Worker, the real migrations and seed, DemoWorkspace.tsx) with the existing Demo sign-in bar.
// One compact banner sits on every screen, a footer says this is not the service, and Reset demo (always in the
// top bar) clears this site's browser storage and starts a fresh database from the original sample data.
// Nothing here talks to a server: the build's CSP allows connect-src 'self' only (src/build/publicDemo.ts).
import { lazy, Suspense, useEffect, useState } from "react";
import { DsIcon } from "../../saas/ds/components";
import { type DsIconName } from "../../saas/ds/iconPaths";
import { type Lang } from "../../saas/shell/i18n";
import { rememberLang, storedLang, useStoredLang } from "../../saas/shell/prefs";
import { CHOICES, parsePublicDemoHash, pd, type PublicDemoKey } from "./publicDemoText";
import { demoTitle, resetDemoStorage, RESET_FLAG } from "./reset";

const DemoWorkspace = lazy(() => import("../DemoWorkspace"));

/** The demo page's address. Only "#/..." addresses are demo pages; an in-page anchor such as the workspace's
 * "Skip to main content" (#ws-main) moves focus on the open page and never changes the page. */
const isDemoAddress = (h: string) => h === "" || h === "#" || h.startsWith("#/");
function useHash(): string {
  const [h, setH] = useState(() => (isDemoAddress(window.location.hash) ? window.location.hash : "#/"));
  useEffect(() => {
    const on = () => isDemoAddress(window.location.hash) && setH(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return h;
}

/** Keeps the page title "MedBridge Demo..." whatever a workspace sets ("MedBridge: Doctor workspace" becomes
 * "MedBridge Demo: Doctor workspace"). */
function useDemoTitle() {
  useEffect(() => {
    const fix = () => {
      const t = demoTitle(document.title);
      if (t !== document.title) document.title = t;
    };
    fix();
    const mo = new MutationObserver(fix);
    mo.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => mo.disconnect();
  }, []);
}

/** One short hint while a free text box (textarea) has focus: the only per-field note in the demo. */
function useFreeTextHint(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const inn = (e: FocusEvent) => setOn(e.target instanceof HTMLTextAreaElement);
    const out = () => setOn(false);
    document.addEventListener("focusin", inn);
    document.addEventListener("focusout", out);
    return () => (document.removeEventListener("focusin", inn), document.removeEventListener("focusout", out));
  }, []);
  return on;
}

export default function PublicDemoApp() {
  const hash = useHash();
  const route = parsePublicDemoHash(hash);
  const lang: Lang = useStoredLang() ?? "en";
  const t = (k: PublicDemoKey) => pd(lang, k);
  const [confirm, setConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [done, setDone] = useState(() => {
    try {
      const v = window.sessionStorage.getItem(RESET_FLAG) === "1";
      window.sessionStorage.removeItem(RESET_FLAG);
      return v;
    } catch {
      return false;
    }
  });
  const hint = useFreeTextHint();
  useDemoTitle();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (route.page === "chooser") document.title = "MedBridge Demo";
    window.scrollTo(0, 0);
  }, [route.page]);
  useEffect(() => {
    if (!confirm) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setConfirm(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [confirm]);

  const doReset = async () => {
    setResetting(true);
    await resetDemoStorage(storedLang());
    window.history.replaceState(null, "", "#/");
    window.location.reload();
  };

  const resetButton = (
    <button type="button" onClick={() => setConfirm(true)} className={`inline-flex items-center gap-1.5 rounded-[12px] border-[1.5px] border-[#800020] bg-white font-semibold text-[#800020] hover:bg-[#f8edf0] ${route.page === "ws" ? "min-h-9 px-2.5 text-[14px]" : "min-h-11 px-3 text-[15px]"}`} data-testid="public-demo-reset">
      <DsIcon name="refresh" size={18} />
      {t("reset")}
    </button>
  );
  return (
    <div className="flex min-h-screen flex-col bg-white text-[#1f1f22]" data-testid="public-demo" lang={lang}>
      <div role="note" aria-label={t("brand")} data-testid="demo-env-banner" className="sticky top-0 z-50 bg-[#800020] px-3 py-1 text-center text-[13px] font-semibold leading-[18px] text-white sm:text-[14px] sm:leading-5">
        {t("banner")}
      </div>
      {route.page !== "ws" ? (
        <header className="border-b border-[#e4dfe1] bg-white" data-testid="public-demo-bar">
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 md:px-6">
            <a href="#/" className="flex min-h-11 items-center gap-2 rounded-[8px] text-[#800020]" data-testid="public-demo-brand">
              <DsIcon name="logo" size={26} stroke={1.9} />
              <span className="text-[18px] font-bold leading-tight">MedBridge</span>
              <span className="rounded-full bg-[#800020] px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-white">Demo</span>
            </a>
            <span className="ml-auto flex items-center gap-1.5">
              <select className="min-h-11 rounded-[12px] border border-[#d6cfd2] bg-white px-2 text-[15px] font-semibold text-[#800020]" value={lang} onChange={(e) => rememberLang(e.target.value as Lang)} aria-label={t("language")} data-testid="public-demo-lang">
                <option value="en">English</option>
                <option value="te">తెలుగు</option>
                <option value="hi">हिंदी</option>
              </select>
              {resetButton}
            </span>
          </div>
        </header>
      ) : null}
      {done ? (
        <div role="status" className="mx-auto mt-3 flex w-[calc(100%-24px)] max-w-[1180px] items-center justify-between gap-2 rounded-[12px] border border-[#bfe3cc] bg-[#eef8f1] px-3 py-2 text-[15px] text-[#1b5e33]" data-testid="public-demo-reset-done">
          <span>{t("resetDone")}</span>
          <button type="button" className="min-h-11 rounded-[10px] px-2 font-semibold" onClick={() => setDone(false)} aria-label="OK" data-testid="public-demo-reset-done-ok">OK</button>
        </div>
      ) : null}
      <main className="flex-1" data-testid="public-demo-main">
        {route.page === "chooser" ? <Chooser lang={lang} /> : null}
        {route.page === "ws" ? (
          <Suspense fallback={<p className="p-4 text-[15px]" data-testid="ws-loading">{t("open")}…</p>}>
            <DemoWorkspace
              key={`${route.ws}-${route.persona ?? ""}`}
              ws={route.ws}
              persona={route.persona}
              publicDemo
              actions={
                <>
                  <a href="#/" className="inline-flex min-h-9 items-center gap-1 rounded-[10px] px-2 text-[14px] font-semibold text-[#800020] hover:bg-white" data-testid="public-demo-chooser-link">
                    <DsIcon name="list" size={18} />
                    {t("chooser")}
                  </a>
                  {resetButton}
                </>
              }
            />
          </Suspense>
        ) : null}
        {route.page === "not-found" ? (
          <div className="mx-auto grid max-w-[640px] gap-3 p-6 text-center" data-testid="public-demo-not-found">
            <p className="m-0 text-[17px]">{t("notFound")}</p>
            <a href="#/" className="mx-auto inline-flex min-h-12 items-center rounded-[12px] bg-[#800020] px-5 font-semibold text-white">{t("chooser")}</a>
          </div>
        ) : null}
      </main>
      <footer className="border-t border-[#e4dfe1] bg-[#faf7f8] pb-[88px] md:pb-0" data-testid="public-demo-footer">
        <p className="mx-auto m-0 max-w-[1180px] px-4 py-4 text-[14px] leading-relaxed text-[#5f6166] md:px-7">{t("footer")}</p>
      </footer>
      {hint ? (
        <p role="note" className="pointer-events-none fixed inset-x-3 bottom-[84px] z-50 m-0 rounded-[10px] bg-[#1f1f22] px-3 py-2 text-center text-[14px] text-white shadow-lg md:bottom-4 md:left-auto md:right-4 md:max-w-[360px]" data-testid="public-demo-hint">
          {t("hint")}
        </p>
      ) : null}
      {confirm ? (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" data-testid="public-demo-reset-dialog-backdrop">
          <div role="dialog" aria-modal="true" aria-labelledby="pd-reset-title" className="grid w-full max-w-[420px] gap-3 rounded-[16px] bg-white p-5 shadow-xl" data-testid="public-demo-reset-dialog">
            <h2 id="pd-reset-title" className="m-0 text-[20px] font-bold">{t("resetTitle")}</h2>
            <p className="m-0 text-[16px] leading-relaxed text-[#45474c]">{t("resetBody")}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus className="min-h-11 rounded-[12px] border-[1.5px] border-[#800020] bg-white px-4 font-semibold text-[#800020]" onClick={() => setConfirm(false)} disabled={resetting} data-testid="public-demo-reset-cancel">{t("cancel")}</button>
              <button type="button" className="min-h-11 rounded-[12px] bg-[#800020] px-4 font-semibold text-white" onClick={() => void doReset()} disabled={resetting} data-testid="public-demo-reset-confirm">{resetting ? t("resetting") : t("resetYes")}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Chooser({ lang }: { lang: Lang }) {
  const t = (k: PublicDemoKey) => pd(lang, k);
  // Start the demo database while the visitor reads the chooser (one database per page load, boot.ts), so the
  // workspace they pick opens sooner on a phone. A failed or stalled start is shown by the workspace itself.
  useEffect(() => {
    void import("../boot").then((m) => m.bootDemoDb()).catch(() => undefined);
  }, []);
  return (
    <div className="mx-auto grid max-w-[1180px] gap-5 px-4 py-6 md:px-7 md:py-10" data-testid="public-demo-chooser">
      <div className="grid gap-2">
        <h1 className="m-0 text-balance text-[28px] font-bold leading-tight md:text-[36px]" data-testid="public-demo-title">{t("chooserTitle")}</h1>
        <p className="m-0 max-w-[680px] text-[17px] leading-relaxed text-[#5f6166]">{t("chooserLead")}</p>
      </div>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {CHOICES.map((c) => (
          <li key={c.id}>
            <a href={`#/w/${c.ws}?as=${c.persona}`} className="group flex h-full min-h-[88px] items-center gap-3.5 rounded-[16px] border-[1.5px] border-[#e4dfe1] bg-white p-4 hover:border-[#800020] hover:bg-[#fbf6f7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#800020]" data-testid={`public-demo-choose-${c.id}`}>
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[12px] bg-[#f8edf0] text-[#800020]"><DsIcon name={c.icon as DsIconName} size={26} stroke={1.7} /></span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-[18px] font-bold">{t(c.name)}</span>
                <span className="text-[15px] leading-snug text-[#5f6166]">{t(c.line)}</span>
              </span>
              <span className="text-[#800020]" aria-hidden="true"><DsIcon name="chevr" size={22} /></span>
            </a>
          </li>
        ))}
      </ul>
      <p className="m-0 max-w-[760px] text-[15px] leading-relaxed text-[#45474c]" data-testid="public-demo-chooser-note">{t("chooserNote")}</p>
    </div>
  );
}
