import { useEffect, useRef, useState } from "react";
import { href, navigate } from "../lib/router";
import { useApp, useAsync } from "../state";
import { IconChart, IconChat, IconDoctor, IconFamily, IconPill, IconReport } from "../ui/icons";
import type { Key } from "../i18n/strings";
import { isDoctorSearch, setAskPrefill } from "../proto/prefill";
import { Badge, IBot, IFamily, IFlask, IGlobe, IHeartPulse, IMic, IPassport, IPill, ISearch, IStethoscope, type Status } from "../proto/ui";
import { recognitionCtor } from "../ui/voice";

// v1.1 everyday tools (all Live), kept under the v2 services.
const ACTIONS: { to: string; title: Key; desc: Key; Icon: (p: { className?: string }) => React.ReactNode; id: string }[] = [
  { to: "/reports", title: "act_report", desc: "act_report_desc", Icon: IconReport, id: "report" },
  { to: "/medicines", title: "act_medicines", desc: "act_medicines_desc", Icon: IconPill, id: "medicines" },
  { to: "/ask", title: "act_ask", desc: "act_ask_desc", Icon: IconChat, id: "ask" },
  { to: "/timeline", title: "act_track", desc: "act_track_desc", Icon: IconChart, id: "track" },
  { to: "/family", title: "act_family", desc: "act_family_desc", Icon: IconFamily, id: "family" },
  { to: "/doctor", title: "act_doctor", desc: "act_doctor_desc", Icon: IconDoctor, id: "doctor" },
];

// The eight v2 services (reference layout: 2-column grid of line-icon cards).
const SERVICES: { id: string; to: string; title: Key; desc: Key; Icon: (p: { className?: string }) => React.ReactNode; status: Status }[] = [
  { id: "consult", to: "/consult", title: "svc_consult", desc: "svc_consult_desc", Icon: IStethoscope, status: "simulated" },
  { id: "ask", to: "/ask", title: "svc_ask", desc: "svc_ask_desc", Icon: IBot, status: "functional" },
  { id: "journey", to: "/care-journey", title: "svc_journey", desc: "svc_journey_desc", Icon: IHeartPulse, status: "simulated" },
  { id: "passport", to: "/passport", title: "svc_passport", desc: "svc_passport_desc", Icon: IPassport, status: "functional" },
  { id: "meds", to: "/my-medicines", title: "svc_meds", desc: "svc_meds_desc", Icon: IPill, status: "functional" },
  { id: "labs", to: "/labs", title: "svc_labs", desc: "svc_labs_desc", Icon: IFlask, status: "functional" },
  { id: "family", to: "/family-connect", title: "svc_family", desc: "svc_family_desc", Icon: IFamily, status: "functional" },
  { id: "voice", to: "/voice", title: "svc_voice", desc: "svc_voice_desc", Icon: IMic, status: "functional" },
];

type Rec = { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

function HeroSearch() {
  const { t, lang } = useApp();
  const [q, setQ] = useState("");
  const [listening, setListening] = useState(false);
  const rec = useRef<Rec | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  const submit = (text = q) => {
    const s = text.trim();
    if (!s) return navigate("/consult");
    if (isDoctorSearch(s)) return navigate(`/consult?q=${encodeURIComponent(s)}`);
    setAskPrefill(s);
    navigate("/ask");
  };
  const mic = () => {
    const C = recognitionCtor() as (new () => Rec) | null;
    if (!C) return navigate("/voice");
    if (listening) return rec.current?.stop();
    const r = new C();
    r.lang = lang === "en" ? "en-IN" : lang === "te" ? "te-IN" : "hi-IN";
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => setQ(Array.from(e.results, (x) => x[0].transcript).join(" ").trim());
    r.onerror = () => navigate("/voice");
    r.onend = () => setListening(false);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      navigate("/voice");
    }
  };
  return (
    <form role="search" onSubmit={(e) => (e.preventDefault(), submit())} className="mt-5 flex min-h-[56px] items-center gap-1 rounded-full bg-white py-1 pl-3 pr-1 sm:gap-2 sm:pl-4 text-ink shadow-sm" data-testid="hero-search-form">
      <ISearch className="h-5 w-5 shrink-0 text-muted" />
      <label htmlFor="hero-q" className="sr-only">{t("search_placeholder")}</label>
      <input id="hero-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("search_placeholder")} className="min-h-11 min-w-0 flex-1 bg-transparent text-[15px] text-ink sm:text-[16px] placeholder:text-muted focus:outline-none" data-testid="hero-search" enterKeyHint="search" />
      <button type="button" onClick={mic} aria-pressed={listening} aria-label={t("voice_search")} className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${listening ? "bg-accent text-white" : "text-accent hover:bg-accent-soft"}`} data-testid="hero-mic">
        <IMic className="h-5 w-5" />
      </button>
      <button type="submit" aria-label={t("search_go")} className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-accent px-3 text-[15px] font-semibold text-white hover:bg-[#6f2f39] sm:px-4" data-testid="hero-search-submit">
        <span className="hidden sm:inline">{t("search_go")}</span>
        <span aria-hidden="true" className="text-[20px] leading-none sm:hidden">→</span>
      </button>
    </form>
  );
}

export default function Home() {
  const { t, active, db } = useApp();
  const counts = useAsync(async () => (active ? { r: (await db.listReports(active.id)).length, m: (await db.listMedicines(active.id)).length } : null), [active?.id, db]);
  return (
    <div>
      <p className="text-[18px] font-semibold leading-tight text-ink" data-testid="home-greeting">
        {active ? t("home_greeting", { name: active.name.split(" ")[0] }) : t("home_question")}
      </p>
      {counts.data ? (
        <p className="mt-1 text-[15px] text-muted">
          {t("home_reports_count", { n: counts.data.r })} · {t("home_meds_count", { n: counts.data.m })}
        </p>
      ) : null}
      <section className="mt-4 rounded-[20px] bg-accent px-5 py-6 text-white md:px-8 md:py-8" aria-labelledby="hero-h" data-testid="hero">
        <h1 id="hero-h" className="text-[26px] font-semibold leading-tight tracking-[-0.015em] md:text-[34px]">{t("hero_title")}</h1>
        <p className="mt-2 text-[16px] opacity-95 md:text-[17px]">{t("hero_sub")}</p>
        <HeroSearch />
      </section>
      <h2 className="sr-only">{t("home_services")}</h2>
      <ul className="mt-4 grid grid-cols-2 gap-3" data-testid="service-grid">
        {SERVICES.map(({ id, to, title, desc, Icon, status }) => (
          <li key={id}>
            <a href={href(to)} data-testid={`service-${id}`} className="flex h-full min-h-[120px] flex-col rounded-[16px] border border-line bg-white p-4 transition-colors hover:border-accent hover:bg-accent-soft">
              <span className="flex items-start justify-between gap-2">
                <Icon className="h-7 w-7 text-accent" />
                <Badge kind={status} label={status === "functional" ? "Live" : "Prototype"} small />
              </span>
              <span className="mt-3 block text-[17px] font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{t(title)}</span>
              <span className="mt-1 block text-[14px] leading-[1.45] text-muted [overflow-wrap:anywhere] md:text-[15px]">{t(desc)}</span>
              <span className="sr-only">{status === "functional" ? "Live" : "Prototype, simulated"}</span>
            </a>
          </li>
        ))}
        <li className="col-span-2">
          <a href={href("/global")} data-testid="service-global" className="flex flex-col rounded-[16px] border border-line bg-white p-4 transition-colors hover:border-accent hover:bg-accent-soft md:p-5">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[18px] font-semibold text-ink"><IGlobe className="h-7 w-7 text-accent" /> {t("svc_global")}</span>
              <Badge kind="simulated" label="Prototype" />
            </span>
            <span className="mt-2 block text-[17px] text-ink">{t("svc_global_line")}</span>
            <span className="mt-1 block text-[15px] text-muted">{t("svc_global_desc")}</span>
            <span className="mt-2 block text-[15px] font-semibold italic text-accent">{t("svc_global_tag")}</span>
          </a>
        </li>
      </ul>
      <div className="mt-8 flex flex-wrap items-center gap-2">
        <h2 className="text-[19px] font-semibold text-ink">{t("home_tools")}</h2>
        <Badge kind="functional" />
      </div>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2" data-testid="home-actions">
        {ACTIONS.map(({ to, title, desc, Icon, id }) => (
          <li key={id}>
            <a href={href(to)} data-testid={`action-${id}`} className="flex h-full min-h-[88px] items-start gap-4 rounded-[14px] border border-line bg-white p-4 hover:border-accent hover:bg-accent-soft">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Icon className="h-6 w-6" />
              </span>
              <span>
                <span className="block text-[17px] font-semibold leading-snug text-ink">{t(title)}</span>
                <span className="mt-1 block text-[15px] leading-[1.5] text-muted">{t(desc)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
