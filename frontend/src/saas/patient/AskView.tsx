// Ask MedBridge for patients (M5, privacy guard first; M9 Ask verification) with the v1.1.1 conversation
// features restored (M9 parity #24, #25, #26, #29, #30, #43):
// * one conversation per person, follow-up questions (the earlier questions go with the next one, never an
//   answer or a value), and Clear conversation (an answer that arrives after Clear is never added back);
// * suggested questions while the conversation is empty, and a clarifying question for a one or two word
//   question the library does not cover;
// * "From your report" after the person agrees: made on this device from the results My health records
//   already shows; the values are never sent with the question and never reach any AI service;
// * the country for emergency numbers is confirmed by the person (the time zone only suggests);
// * a "waking up" notice while the service starts, and a safe offline answer (emergency guidance for red
//   flag words, otherwise "try again later") when MedBridge cannot be reached, made without the network;
// * the adults-only line.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { tr } from "../../app/i18n/strings";
import { toSpeech } from "../../app/lib/richtext";
import { suggestionsFor } from "../../lib/suggestions";
import { bPrimary, bQuiet, chipAi, input } from "../clinical/brand";
import { vt } from "./v2/text";
import { DsIcon, Row } from "../ds";
import { BTN } from "../ds/tokens";
import { COUNTRIES, type CountryChoice, confirmedCountry, rememberCountry, suggestCountry, useCountryChoice } from "../shell/prefs";
import { SpeakButton, VoiceInput } from "../voice/voice";
import { at } from "./askText";
import { askOnce, conversations, fromYourReports, type Turn } from "./askLocal";
import { countryName, EDUCATIONAL, emergencyEdu, emergencyNumbers } from "./emergency";
import { errText, useProfileCountry } from "./hooks";
import { tp } from "./i18n";
import { Chip, Section } from "./parts";
import type { Lang, PatientApi, Report } from "./types";
import type { OfflineAskAnswer } from "../offline/offlineAsk";
import { ot } from "../offline/offlineText";

/** The minimum age for Ask MedBridge (v1.1.1 MB_MIN_AGE default). */
export const MIN_AGE = 18;
const WAKING_AFTER_MS = 4000;

export function CountryPicker({ lang, choice, profileCountry }: { lang: Lang; choice: CountryChoice | null; profileCountry: string | null }) {
  const suggestion = useMemo(() => suggestCountry(), []);
  const [picking, setPicking] = useState(false);
  const shown = confirmedCountry(choice, profileCountry);
  const askConfirm = choice === null && !profileCountry && suggestion && !picking;
  return (
    <div className="grid gap-1 text-[15px]" data-testid="country-picker" data-country={shown ?? ""}>
      {askConfirm ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="country-suggest" data-suggested={suggestion}>
          <span>{tr("country_suggest", lang, { name: countryName(suggestion, lang) })}</span>
          <button type="button" className={bQuiet} onClick={() => rememberCountry(suggestion)} data-testid="country-confirm">{tr("country_yes", lang)}</button>
          <button type="button" className={bQuiet} onClick={() => setPicking(true)} data-testid="country-choose">{tr("country_choose", lang)}</button>
        </div>
      ) : (
        <label className="flex flex-wrap items-center gap-2">
          <span>{tr("country_label", lang)}</span>
          <select className={`${input} w-auto min-w-[200px]`} value={choice ?? (profileCountry ?? "")} onChange={(e) => rememberCountry(e.target.value || null)} data-testid="country-select">
            <option value="">{tr("country_none", lang)}</option>
            {COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c, lang)}</option>)}
            <option value="other">{tr("country_other", lang)}</option>
          </select>
        </label>
      )}
      <p className="m-0 text-[13px] text-muted">{at(lang, "countrySaved")}</p>
    </div>
  );
}

function Answer({ t, lang, country, last, onBook }: { t: Turn; lang: Lang; country: string | null; last: boolean; onBook?: () => void }) {
  const a = t.a!;
  const box = useRef<HTMLDivElement>(null);
  const id = (s: string) => (last ? s : `${s}-earlier`);
  const emergency = a.kind === "emergency";
  useEffect(() => {
    if (last && emergency) box.current?.scrollIntoView?.({ block: "start" }); // the numbers first on a small phone
  }, [last, emergency]);
  const numbers = emergency ? emergencyNumbers(a.emergency_country !== undefined ? a.emergency_country : country) : [];
  // M9 WP-O (final): an answer from the built-in library made with the device offline (offline/offlineAsk.ts)
  const lib = (a as OfflineAskAnswer).offline === true && !t.offline;
  const speech = toSpeech([a.answer, t.yours ? `${tr("sec_yours", lang)}. ${t.yours}` : ""].filter(Boolean).join("\n"));
  return (
    <div ref={box} className={`grid scroll-mt-2 gap-2.5 rounded-[12px] ${emergency ? "border-2 border-[#800020] bg-white p-3" : "border border-[#e4dfe1] bg-white p-3.5"}`} data-testid={id("pa-ask-answer")} data-kind={a.kind} data-offline={t.offline ?? (lib ? "1" : undefined)} data-followup={a.followup ? "true" : undefined}>
      <span className="flex flex-wrap gap-1">
        {t.offline ? <Chip tone="warn" testId={id("pa-ask-offline")}>{at(lang, "offlineChip")}</Chip> : a.ai_used ? <span className={chipAi} data-testid={id("pa-ask-ai-chip")}>{tp(lang, "askAiChip")}</span> : <Chip tone="ok" testId={id("pa-ask-noai")}>{tp(lang, a.private ? "askKeptPrivate" : "askNoAi")}</Chip>}
        {lib ? <Chip tone="brand" testId={id("pa-ask-offline")}>{ot(lang, "offlineChip")}</Chip> : null}
        {a.followup ? <Chip tone="muted" testId={id("pa-ask-followup")}>{at(lang, "followup")}</Chip> : null}
        {a.language_note ? <Chip tone="muted">{a.language_note}</Chip> : null}
      </span>
      {t.offline ? <p className="m-0 text-[15px] text-[#6b4600]" role="status" data-testid={id("pa-ask-offline-note")}>{at(lang, t.offline === "busy" ? "offlineBusy" : t.offline === "down" ? "offlineDown" : "offlineNetwork")}</p> : null}
      {emergency ? (
        // M10 Phase 2b (p-ask-emergency): the warning first, then the numbers as large buttons; the answer
        // and its safety words stay below
        <div className="flex items-start gap-2.5 rounded-[12px] bg-[#800020] px-3.5 py-3 text-white" data-testid={id("pa-ask-emergency-banner")}>
          <DsIcon name="alert" size={22} />
          <p className="m-0 text-[16px] leading-snug"><b className="block">{vt(lang, "askEmergencyTitle")}</b>{vt(lang, "askEmergencyLead")}</p>
        </div>
      ) : null}
      {numbers.length ? (
        <div className="grid gap-1.5" data-testid={id("pa-ask-call")}>
          <span className="text-[15px] font-semibold">{tr("emergency_call", lang)}</span>
          <span className="flex flex-wrap gap-2.5">
            {numbers.map((n, i) => <a key={n} href={`tel:${n}`} className={`${i === 0 ? BTN.primary : BTN.secondary} min-w-[7.5rem] flex-1 text-[18px] no-underline`}>{n}</a>)}
          </span>
        </div>
      ) : null}
      {t.clarify ? <p className="m-0 text-[16px] font-medium" data-testid={id("pa-ask-clarify")}>{tr("ask_clarify", lang)}</p> : null}
      <p className="m-0 whitespace-pre-line text-[16px]" data-testid={id("pa-ask-text")}>{a.answer}</p>
      {t.yours ? (
        <section className="grid gap-1 rounded-[10px] bg-brand-50 p-2" data-testid={id("pa-ask-yours")}>
          <h3 className="m-0 text-[15px] font-semibold text-brand-600">{tr("sec_yours", lang)}</h3>
          <p className="m-0 text-[15px]">{t.yours}</p>
        </section>
      ) : null}
      {a.kind === "refusal" && onBook ? <Row icon="calendar" title={vt(lang, "askBookDoctor")} onClick={onBook} testId={id("pa-ask-book")} /> : null}
      <SpeakButton text={speech} lang={lang} testId={id("speak")} />{/* spoken without the [1] markers, as v1.1.1 */}
      {a.citations.length ? (
        <ol className="grid gap-1 text-[14px]" data-testid={id("pa-ask-citations")}>
          {a.citations.map((c) => (
            <li key={c.n}>[{c.n}] <a className="text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.title}, {c.section}</a>{c.url.startsWith("https://medlineplus.gov/") ? " (MedlinePlus)" : ""}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function Pending({ t, lang, now }: { t: Turn; lang: Lang; now: number }) {
  const waking = now - t.startedAt >= WAKING_AFTER_MS;
  return (
    <p className="m-0 flex items-center gap-3 text-[16px]" role="status" aria-live="polite" data-testid={waking ? "pa-ask-waking" : "pa-ask-thinking"}>
      <span className="inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-[3px] border-brand-600 border-t-transparent motion-reduce:animate-none" aria-hidden="true" />
      {at(lang, waking ? "waking" : "thinking")}
    </p>
  );
}

export function AskView({ api, lang, pid, name = "", bare = false, onBook }: { api: PatientApi; lang: Lang; pid?: string; name?: string; bare?: boolean; onBook?: () => void }) {
  const key = pid ?? "-";
  const [q, setQ] = useState("");
  // M10 Phase 2b: Ask is always pressable; a question that is too short is said at the box, not by a pale button
  const [short, setShort] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const th = useSyncExternalStore(conversations.subscribe, () => conversations.get(key), () => conversations.get(key));
  const choice = useCountryChoice();
  const profile = useProfileCountry(api); // also wakes a sleeping server as soon as Ask opens
  const country = confirmedCountry(choice, profile.country);
  const [now, setNow] = useState(() => Date.now());
  const waiting = th.turns.some((x) => !x.a) || !profile.loaded;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [waiting]);
  const [openedAt] = useState(() => Date.now());
  // The person's saved reports, read only after they agreed to "From your report" (the same records view the workspace shows).
  const [reports, setReports] = useState<{ pid: string; items: Report[] } | null>(null);
  useEffect(() => {
    let live = true;
    if (!th.useData || !pid || reports?.pid === pid) return;
    api.records(pid).then((r) => live && setReports({ pid, items: r.reports ?? [] }), () => live && setReports({ pid, items: [] }));
    return () => {
      live = false;
    };
  }, [api, pid, th.useData, reports?.pid]);
  const own = reports && reports.pid === pid ? reports.items : null;
  const busy = th.turns.some((x) => !x.a);

  const ask = async (text: string) => {
    const question = text.trim();
    if (question.length < 2 || busy) return;
    setErr(null);
    setQ("");
    const history = conversations.history(key);
    const { id, epoch } = conversations.start(key, question);
    try {
      const { a, offline } = await askOnce(api, question, lang, choice, country, history);
      const yours = th.useData && pid && conversations.hasConsent(pid) && own && a.kind !== "emergency" && a.kind !== "refusal" && !offline ? fromYourReports(question, own, lang) : null;
      const clarify = a.kind === "not_covered" && question.split(/\s+/).length <= 2;
      conversations.finish(key, epoch, id, { a, yours, offline, clarify });
    } catch (e) {
      conversations.drop(key, epoch, id);
      setQ(question);
      setErr(errText(e));
    }
  };

  const toggleData = (on: boolean) => {
    if (!pid) return;
    if (!on) return conversations.setUseData(pid, false);
    if (!conversations.hasConsent(pid)) return setConsentOpen(true);
    conversations.setUseData(pid, true);
  };

  const lastId = th.turns.at(-1)?.id;
  const info = (
    <>
      <p className="text-[15px]" data-testid="pa-ask-emergency-line" data-country={country ?? "unknown"}>
        {EDUCATIONAL[lang]} {emergencyEdu(country, lang)}
      </p>
      <p className="m-0 text-[15px]" data-testid="pa-ask-adult">{tr("ask_adult", lang, { age: MIN_AGE })}</p>
      <p className="rounded-[10px] bg-brand-50 p-2 text-[14px]" data-testid="pa-ask-privacy">{tp(lang, "askPrivacy")}</p>
      {!profile.loaded && now - openedAt >= 3000 ? <p className="m-0 text-[15px] text-muted" role="status" data-testid="pa-ask-connecting">{at(lang, "connecting")}</p> : null}
      {pid && name ? <p className="m-0 text-[15px]" data-testid="pa-ask-thread-for">{tr("ask_thread_for", lang)} <span className="font-semibold">{name}</span></p> : null}
    </>
  );
  const suggestions = (
    <div className="grid gap-2" data-testid="pa-ask-suggestions">
      <p className="m-0 text-[15px] font-semibold">{tr("ask_try", lang)}</p>
      <div className="flex flex-wrap gap-2">
        {suggestionsFor(lang).slice(0, 4).map((s) => (
          <button key={s} type="button" className={`${bQuiet} text-left`} onClick={() => void ask(s)} data-testid="pa-ask-suggestion">{s}</button>
        ))}
      </div>
    </div>
  );
  const Wrap = bare ? Bare : Section;
  return (
    <Wrap title={tp(lang, "ask")} icon="sparkle" testId="pa-ask">
      {/* M10 Phase 2b (p-ask): in the patient app the question box comes first, then the suggestions, then
          the safety, adult and privacy lines (all kept); the conversation stays above the box */}
      {bare ? null : info}
      {th.turns.length ? (
        <ol className="m-0 grid list-none gap-4 p-0" aria-live="polite" aria-label={at(lang, "conversation")} data-testid="pa-ask-conversation">
          {th.turns.map((t) => (
            <li key={t.id} className="grid gap-2" data-testid="pa-ask-turn">
              <p className="m-0 ml-auto max-w-[85%] rounded-[14px] bg-brand-100 px-4 py-2 text-[16px]" data-testid="pa-ask-q"><span className="sr-only">{tr("ask_you", lang)}: </span>{t.q}</p>
              {t.a ? <Answer t={t} lang={lang} country={country} last={t.id === lastId} onBook={onBook} /> : <Pending t={t} lang={lang} now={now} />}
            </li>
          ))}
        </ol>
      ) : bare ? null : (
        suggestions
      )}

      <form className="grid gap-2" onSubmit={(e) => (e.preventDefault(), q.trim().length < 2 ? (setShort(true), box.current?.focus()) : (setShort(false), void ask(q)))}>
        {pid ? (
          <label className="flex min-h-11 items-start gap-3 text-[15px]">
            <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={th.useData} onChange={(e) => toggleData(e.target.checked)} data-testid="pa-ask-use-data" data-reports={own ? "loaded" : "not-loaded"} />
            <span>
              {at(lang, "useData", { name: name || tp(lang, "reports") })}
              {th.useData ? <span className="block text-[14px] text-muted" data-testid="pa-ask-data-on">{at(lang, "dataOn")}</span> : null}
            </span>
          </label>
        ) : null}
        {th.useData && own && !own.length ? <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="pa-ask-no-reports">{tr("ask_no_reports_hint", lang, { name: name || "" })}</p> : null}
        <textarea ref={box} aria-label={tp(lang, "askLabel")} aria-invalid={short && q.trim().length < 2 ? true : undefined} aria-describedby={short && q.trim().length < 2 ? "pa-ask-short" : undefined} className={`${input} min-h-24 py-2`} maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tp(lang, "askExample")} data-testid="pa-ask-input" />
        {short && q.trim().length < 2 ? <p id="pa-ask-short" className="m-0 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="pa-ask-short">{vt(lang, "askShort")}</p> : null}
        <VoiceInput lang={lang} onText={(t) => setQ((x) => (x ? `${x} ${t}` : t).slice(0, 500))} />{/* M9 restore WP-V */}
        <span className="flex flex-wrap gap-2">
          <button type="submit" className={`${bPrimary} justify-self-start`} disabled={busy} data-testid="pa-ask-submit">{tp(lang, "askButton")}</button>
          {th.turns.length ? <button type="button" className={bQuiet} onClick={() => conversations.clear(key)} data-testid="pa-ask-clear">{tr("ask_new", lang)}</button> : null}
        </span>
        {th.turns.length ? <p className="m-0 text-[13px] text-muted" data-testid="pa-ask-kept">{at(lang, "kept")}</p> : null}
      </form>
      {bare && !th.turns.length ? suggestions : null}
      {bare ? info : null}
      <CountryPicker lang={lang} choice={choice} profileCountry={profile.country} />
      {err ? <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}

      {consentOpen && pid ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-3" data-testid="pa-ask-consent-backdrop">
          <div role="dialog" aria-modal="true" aria-labelledby="pa-ask-consent-title" className="grid w-full max-w-[560px] gap-3 rounded-[16px] bg-white p-5 shadow-xl" data-testid="pa-ask-consent">
            <h2 id="pa-ask-consent-title" className="m-0 text-[19px] font-semibold text-brand-600">{at(lang, "consentTitle")}</h2>
            <p className="m-0 text-[16px] leading-[1.55]">{at(lang, "consentBody", { name: name || "" })}</p>
            <span className="flex flex-wrap justify-end gap-2">
              <button type="button" className={bQuiet} onClick={() => setConsentOpen(false)} data-testid="pa-ask-consent-no" autoFocus>{at(lang, "consentNo")}</button>
              <button type="button" className={bPrimary} onClick={() => (conversations.consent(pid), setConsentOpen(false))} data-testid="pa-ask-consent-yes">{at(lang, "consentYes")}</button>
            </span>
          </div>
        </div>
      ) : null}
    </Wrap>
  );
}

/** Ask without its own card and heading, inside the redesigned Ask screen (which has the title). */
function Bare({ children, testId }: { title: string; icon: string; testId: string; children: React.ReactNode }) {
  return <div className="grid max-w-[760px] gap-3" data-testid={testId}>{children}</div>;
}
