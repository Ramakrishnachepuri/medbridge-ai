import type { Lang } from "../../lib/types";
import { href, navigate } from "../lib/router";
import { useApp } from "../state";
import { btnQuiet } from "./kit";
import { confirmedCountry } from "../lib/country";
import { emergencyEdu, useCountryChoice } from "../lib/emergency";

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

export default function Layout({ children, bare = false }: { children: React.ReactNode; bare?: boolean }) {
  const { t, mode, setMode, active, lang, saving } = useApp();
  const country = confirmedCountry(useCountryChoice());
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
        <div className="border-b border-[#9a6b00]/30 bg-[#fff7e6] print:hidden px-4 py-2 text-[16px] text-[#5c4000]" data-testid="demo-banner">
          <div className="mx-auto flex max-w-[960px] flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{t("demo_banner")}</span>
            <button
              type="button"
              className="min-h-11 rounded-full border border-[#5c4000]/50 bg-white px-4 font-semibold"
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
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <a href={href(mode ? "/" : "/welcome")} className="inline-flex min-h-11 items-center text-[22px] font-semibold tracking-[-0.01em] text-ink" data-testid="logo">
            MedBridge <span className="text-accent">AI</span>
          </a>
          <LanguageSelector />
        </div>
        {!bare && mode ? (
          <nav aria-label="Main" className="mx-auto flex max-w-[960px] flex-wrap items-center gap-x-1 gap-y-1 px-2 pb-2">
            <a className="min-h-11 rounded-[10px] px-3 py-2 text-[16px] font-medium hover:bg-accent-soft" href={href("/")}>{t("nav_home")}</a>
            <a className="min-h-11 rounded-[10px] px-3 py-2 text-[16px] font-medium hover:bg-accent-soft" href={href("/family")}>{t("nav_family")}</a>
            <a className="min-h-11 rounded-[10px] px-3 py-2 text-[16px] font-medium hover:bg-accent-soft" href={href("/privacy")}>{t("nav_privacy")}</a>
            <a className="min-h-11 rounded-[10px] px-3 py-2 text-[16px] font-medium hover:bg-accent-soft" href={href("/data")}>{t("nav_data")}</a>
            {active ? (
              <a href={href("/family")} className={`${btnQuiet} ml-auto min-h-11 px-3 text-[16px]`} data-testid="active-person" title={t("switch_person")}>
                <span className="text-muted">{t("viewing_for")}:</span> <span className="max-w-[12rem] truncate">{active.name}</span>
              </a>
            ) : null}
          </nav>
        ) : null}
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[960px] px-4 py-6 outline-none md:py-8">
        {children}
      </main>
      <footer className="border-t border-line print:hidden">
        <div className="mx-auto max-w-[960px] px-4 py-5 text-[16px] leading-[1.6] text-muted">
          <p className="font-semibold text-ink" data-testid="disclaimer">{t("disclaimer_short")}</p>
          <p className="mt-1 font-semibold text-accent" data-testid="emergency-line">{emergencyEdu(country, lang)}</p>
          {lang !== "en" ? <p className="mt-1">{t("ai_translation_note")}</p> : null}
          <p className="mt-2">
            <a className="underline hover:text-accent" href={href("/privacy")}>{t("nav_privacy")}</a>
            {" · "}
            <a className="underline hover:text-accent" href="https://github.com/Ramakrishnachepuri/medbridge-ai" target="_blank" rel="noreferrer">{t("github")}</a>
          </p>
          <p className="mt-2 text-[16px]">{t("footer_credit")}</p>
        </div>
      </footer>
    </div>
  );
}
