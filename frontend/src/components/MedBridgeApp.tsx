import { useEffect, useRef, useState } from "react";
import { t } from "../demo/i18n";
import type { Backend, Health, Lang, ReportAnalysis } from "../lib/types";
import Assistant from "./Assistant";
import DoctorPanel from "./DoctorPanel";
import FamilyPanel from "./FamilyPanel";
import MedicinesPanel from "./MedicinesPanel";
import ReportPanel from "./ReportPanel";
import TimelinePanel from "./TimelinePanel";
import { ui } from "./ui-strings";

export type Tab = "assistant" | "report" | "medicines" | "timeline" | "family" | "doctor";
const TABS: Tab[] = ["assistant", "report", "medicines", "timeline", "family", "doctor"];
const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "te", label: "తెలుగు" },
  { id: "hi", label: "हिन्दी" },
];
const FAMILY_MEDS: Record<string, string[]> = { arjun: ["cholecalciferol"], sita: ["levothyroxine", "metformin"], venkat: ["atorvastatin", "amlodipine", "losartan", "aspirin"] };

/** The whole MedBridge interface. `backend` decides whether it talks to the API or runs in the browser. */
export default function MedBridgeApp({ backend, compact = false }: { backend: Backend; compact?: boolean }) {
  const [lang, setLang] = useState<Lang>("en");
  const [tab, setTab] = useState<Tab>("assistant");
  const [report, setReport] = useState<ReportAnalysis | null>(null);
  const [member, setMember] = useState("sita");
  const [doctorWho, setDoctorWho] = useState("report");
  const [meds, setMeds] = useState<string[] | undefined>(undefined);
  const [medsKey, setMedsKey] = useState(0);
  const [health, setHealth] = useState<Health | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    backend.health().then(setHealth).catch(() => setHealth(null));
  }, [backend]);

  const go = (next: Tab) => {
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      go(TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]);
    }
  };

  return (
    <div className="text-ink" lang={lang === "en" ? "en-IN" : lang}>
      <div className={`flex flex-wrap items-center justify-between gap-3 ${compact ? "" : "border-b border-line pb-4"}`}>
        {!compact ? (
          <div>
            <p className="text-[22px] font-semibold tracking-[-0.01em] text-ink">
              MedBridge <span className="text-accent">AI</span>
            </p>
            <p className="text-[15px] text-muted">{ui("tagline", lang)}</p>
          </div>
        ) : null}
        <div className="flex items-center gap-2" role="group" aria-label={ui("language", lang)}>
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setLang(l.id)}
              aria-pressed={lang === l.id}
              data-testid={`lang-${l.id}`}
              className={`min-h-11 rounded-full border px-4 text-[15px] font-medium transition-colors ${lang === l.id ? "border-accent bg-accent text-white" : "border-ink/20 bg-white text-ink hover:border-accent"}`}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-[14.5px] leading-[1.55] text-ink" data-testid="disclaimer">
        <span className="font-semibold text-accent">{t("disclaimer", lang).split(".")[0]}.</span> {t("disclaimer", lang).split(".").slice(1).join(".").trim()}
        {lang !== "en" ? <span className="block text-[13px] text-muted">{t("machine_translated", lang)}</span> : null}
      </p>
      {health ? (
        <p className="mt-1 text-[13px] text-muted" data-testid="provider">
          {backend.mode === "demo" ? ui("demo_mode", lang) : `Model: ${health.model} (${health.provider}) · ${health.knowledge_chunks} MedlinePlus passages`}
        </p>
      ) : null}

      <div role="tablist" aria-label="MedBridge sections" className="-mx-1 mt-4 flex gap-1 overflow-x-auto border-b border-line px-1">
        {TABS.map((id, i) => (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[id] = el;
            }}
            role="tab"
            id={`mb-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`mb-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => setTab(id)}
            data-testid={`tab-${id}`}
            className={`min-h-12 shrink-0 whitespace-nowrap border-b-2 px-3 text-[15.5px] font-medium transition-colors md:px-4 ${tab === id ? "border-accent text-accent" : "border-transparent text-ink hover:text-accent"}`}
          >
            {ui(`tab_${id}` as const, lang)}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`mb-panel-${tab}`} aria-labelledby={`mb-tab-${tab}`} className="pt-6">
        <div hidden={tab !== "assistant"}>
          <Assistant backend={backend} lang={lang} report={report} />
        </div>
        <div hidden={tab !== "report"}>
          <ReportPanel
            backend={backend}
            lang={lang}
            report={report}
            setReport={setReport}
            goTo={(next) => {
              if (next === "doctor") setDoctorWho("report");
              go(next);
            }}
          />
        </div>
        {/* Kept mounted while hidden, so a lookup that is running or finished is not lost when
            someone switches tabs and comes back. */}
        <div hidden={tab !== "medicines"}>
          <MedicinesPanel key={medsKey} backend={backend} lang={lang} initial={meds} />
        </div>
        {tab === "timeline" ? <TimelinePanel backend={backend} lang={lang} member={member} setMember={setMember} /> : null}
        {tab === "family" ? (
          <FamilyPanel
            backend={backend}
            lang={lang}
            open={(id, next) => {
              setMember(id);
              setDoctorWho(id);
              setMeds(FAMILY_MEDS[id]);
              setMedsKey((k) => k + 1);
              go(next);
            }}
          />
        ) : null}
        {tab === "doctor" ? <DoctorPanel backend={backend} lang={lang} report={report} who={doctorWho} setWho={setDoctorWho} /> : null}
      </div>
    </div>
  );
}
