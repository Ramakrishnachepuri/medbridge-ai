import { useEffect, useMemo, useRef, useState } from "react";
import { check } from "../../demo/safety";
import { suggestionsFor } from "../../lib/suggestions";
import { displayAge } from "../data/validate";
import { buildContext, fromYourData, localAnswer } from "../lib/answer";
import { historyFromTurns } from "../lib/history";
import type { ChatTurnRecord } from "../data/db";
import { href } from "../lib/router";
import { remoteEnabled } from "../services/config";
import { RemoteError, remoteChat, remoteHealth, type ChatReply, type ChatTiming, type ChatTurn, type Health } from "../services/remote";
import { useApp, useAsync } from "../state";
import { btnPrimary, btnQuiet, inputCls, Modal, Notice } from "../ui/kit";
import { RichText } from "../ui/RichText";
import { toSpeech } from "../lib/richtext";
import { SpeakButton, VoiceInput } from "../ui/voice";
import { clearAskPrefill, peekAskPrefill } from "../proto/prefill";
import { safeSession } from "../lib/safeStorage";
import { COUNTRIES, confirmedCountry, detectCountry, isCountry, setCountryChoice, type CountryChoice } from "../lib/country";
import { countryName, emergencyEdu, emergencyNumbers, localizeEmergency, useCountryChoice } from "../lib/emergency";

// pending: "warming" = the free server is still starting (health check not answered yet),
// "thinking" = the server is up and writing the answer, "waking" = still waiting after a few seconds.
type Pending = "warming" | "thinking" | "waking";
type Item = { id: number; q: string; reply: ChatReply | null; notice: string | null; pending: Pending | null; clarify: boolean; at?: string; timing?: ChatTiming };
const consentKey = (pid: string) => `mb.consent.${pid}`;
const hasConsent = (pid: string) => {
  return safeSession.getItem(consentKey(pid)) === "1";
};

export default function Ask() {
  const { t, lang, active, db, profiles, setActive, guard } = useApp();
  const remote = remoteEnabled();
  // The words from the Home search or the Voice Assistant: read during render (pure, so a render
  // React discards and repeats still sees them) and consumed only once this page has mounted.
  const [q, setQ] = useState(peekAskPrefill);
  useEffect(() => clearAskPrefill(), []);
  const [items, setItems] = useState<Item[]>([]);
  const [useData, setUseData] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const nextId = useRef(1);
  // Ask the server for its health as soon as the page opens: it shows the server's notice and
  // also wakes a sleeping free-tier server before the first question.
  const [health, setHealth] = useState<{ state: "waking" | "ready" | "basic" | "down"; h: Health | null }>({ state: "waking", h: null });
  const choice = useCountryChoice();
  const country = confirmedCountry(choice);
  useEffect(() => {
    if (!remote) return;
    let live = true;
    remoteHealth().then(
      // "basic": the server answers, but no AI model is available (no key, or every limit used): its
      // answers then come straight from MedlinePlus pages, so it is not "unavailable"
      (h) => live && setHealth({ state: h.status === "ok" ? (h.llm_available ? "ready" : "basic") : "down", h }),
      () => live && setHealth({ state: "down", h: null }),
    );
    return () => {
      live = false;
    };
  }, [remote]);
  const healthState = useRef(health.state);
  useEffect(() => {
    healthState.current = health.state;
    // the server answered its health check: a question waiting for it is now being written
    if (health.state !== "waking") setItems((xs) => (xs.some((x) => x.pending === "warming") ? xs.map((x) => (x.pending === "warming" ? { ...x, pending: "thinking" } : x)) : xs));
  }, [health.state]);
  const activeId = active?.id ?? null;
  const currentPid = useRef<string | null>(activeId);
  useEffect(() => {
    currentPid.current = activeId;
  }, [activeId]);
  // Each person has their own conversation, stored on this device. Switching person switches thread.
  // Questions wait until this person's saved conversation has loaded, so history is never built
  // from a half-loaded thread and a loaded thread never replaces a question already asked.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // Mirror of each person's saved conversation (what IndexedDB holds), so the request can be built
  // and sent at once. It changes only when the stored thread changes: on load, after a saved reply,
  // and on clear.
  const saved = useRef(new Map<string, ChatTurnRecord[]>());
  const loaded = !activeId || loadedFor === activeId;
  useEffect(() => {
    setItems([]);
    setLoadedFor(null);
    if (!activeId) return;
    let live = true;
    db.getThread(activeId).then(
      (th) => {
        if (!live) return;
        saved.current.set(activeId, th.turns);
        setItems(th.turns.map((x, i) => ({ id: -1 - i, q: x.q, reply: x.reply as ChatReply, notice: x.notice, pending: null, clarify: false, at: x.at })));
        setLoadedFor(activeId);
      },
      () => {
        if (!live) return;
        saved.current.set(activeId, []);
        setLoadedFor(activeId);
      },
    );
    return () => {
      live = false;
    };
  }, [activeId, db]);
  // Saved reports and medicines, tagged with the person they belong to. useAsync returns nothing
  // while another person's data would still be on hand, and the tag is checked again at send time.
  const data = useAsync(async () => (active ? { pid: active.id, reports: await db.listReports(active.id), meds: await db.listMedicines(active.id) } : null), [active?.id, db]);
  const own = data.data && data.data.pid === activeId ? data.data : null;

  useEffect(() => {
    // consent and "use saved values" are per person: switching person turns them off and closes
    // a consent question that was asked about the previous person
    setUseData(false);
    setConsentOpen(false);
  }, [active?.id]);

  const toggleData = (on: boolean) => {
    if (!on) {
      setUseData(false);
      if (active) safeSession.removeItem(consentKey(active.id));
      return;
    }
    if (remote && active && !hasConsent(active.id)) return setConsentOpen(true);
    setUseData(true);
  };


  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || !loaded) return;
    if (text.length > 500) return setErr(t("ask_too_long"));
    setErr(null);
    setQ("");
    const id = nextId.current++;
    const pid = activeId;
    const askedAt = new Date().toISOString();
    const first: Pending = remote && !safetyFirst(text) && healthState.current === "waking" ? "warming" : "thinking";
    setItems((xs) => [...xs, { id, q: text, reply: null, notice: null, pending: first, clarify: false }]);
    const reports = useData ? own?.reports ?? [] : [];
    const yours = useData ? fromYourData(text, reports, lang) : null;
    const safety = check(text);
    // every reply made on the device gets the emergency text for the confirmed country (none: no numbers)
    const local = async () => localizeEmergency(await localAnswer(text, lang, yours, country), lang, country);
    let reply: ChatReply;
    let notice: string | null = null;
    let timing: ChatTiming | undefined;
    if (!remote || safety.emergency) reply = await local();
    else {
      try {
        const context = useData && active && own && own.pid === pid && hasConsent(active.id) ? buildContext(active, own.reports, own.meds, displayAge(active)) : undefined;
        // History comes from this person's saved conversation (cleared at the moment Clear is pressed),
        // never from what happens to be on screen.
        const history: ChatTurn[] = pid ? historyFromTurns(saved.current.get(pid) ?? []) : [];
        reply = await remoteChat(
          { question: text, language: lang, history, context, country },
          {
            // a question that is waiting for the server to start keeps saying so
            onWaking: () => setItems((xs) => xs.map((x) => (x.id === id && x.pending === "thinking" ? { ...x, pending: "waking" } : x))),
            onTiming: (tm) => (timing = tm),
          },
        );
      } catch (e) {
        const re = e instanceof RemoteError ? e : new RemoteError("network");
        reply = re.fallback ? localizeEmergency(re.fallback, lang, country) : await local();
        // Saved as a code, so the message follows the language the person picks later.
        notice = re.kind === "rate_limited" ? `rate:${re.retryAfter ?? 60}` : re.kind === "timeout" ? "timeout" : re.kind === "network" ? "offline" : "unavailable";
      }
    }
    const clarify = reply.notice === "not_found" && text.split(/\s+/).length <= 2;
    const turn = { q: text, reply, notice, at: new Date().toISOString() };
    if (pid) {
      // Save to the thread of the person who asked, even if the selection changed meanwhile.
      // One transaction; skipped if the conversation was cleared after this question was asked.
      const kept = await db.appendTurn(pid, turn, askedAt).catch(() => true); // storage error: still show the answer
      if (!kept) return;
      const mirror = saved.current.get(pid);
      if (mirror && !mirror.some((x) => x.at === turn.at)) saved.current.set(pid, [...mirror, turn]);
    }
    // Shown only if the person who asked is still selected. If the selection went to someone else
    // and came back while this was in flight, the reloaded thread may not have this turn yet: add it once.
    if (currentPid.current !== pid) return;
    setItems((xs) =>
      xs.some((x) => x.id === id)
        ? xs.map((x) => (x.id === id ? { ...x, reply, notice, pending: null, clarify, at: turn.at, timing } : x))
        : xs.some((x) => x.at === turn.at)
          ? xs
          : [...xs, { id, q: text, reply, notice, pending: null, clarify, at: turn.at }],
    );
  };

  const name = active?.name ?? "";
  const noReports = useData && own && !own.reports.length;
  return (
    <div data-testid="ask-page">
      <h1 className="text-[24px] font-semibold md:text-[26px]">{t("ask_title")}</h1>
      <p className="mt-1 text-[16px] text-muted">{t("ask_intro")}</p>
      {active ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[16px]" data-testid="thread-for">
          <span>{t("ask_thread_for")}</span>
          {profiles.length > 1 ? (
            <select className={`${inputCls} w-auto min-w-[200px]`} value={active.id} onChange={(e) => setActive(e.target.value)} aria-label={t("ask_thread_for")} data-testid="ask-person">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : <span className="font-semibold">{active.name}</span>}
        </div>
      ) : null}

      <ol className="mt-5 grid gap-5" aria-live="polite" data-testid="conversation" data-loaded={loaded ? "true" : "false"}>
        {items.map((it) => (
          <li key={it.id} className="grid gap-2">
            <p className="ml-auto max-w-[85%] rounded-[14px] bg-accent-soft px-4 py-2 text-[17px]"><span className="sr-only">{t("ask_you")}: </span>{it.q}</p>
            {it.pending ? (
              <p role="status" aria-live="polite" className="flex items-center gap-3 text-[16px]" data-testid={it.pending}>
                <span className="inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-[3px] border-accent border-t-transparent motion-reduce:animate-none" aria-hidden="true" />
                {it.pending === "warming" ? t("ask_stage_warming") : it.pending === "waking" ? t("waking") : t("thinking")}
              </p>
            ) : it.reply ? (
              <Answer item={it} />
            ) : null}
          </li>
        ))}
      </ol>
      {!items.length && loaded ? (
        <div className="mt-4">
          <p className="mb-2 text-[16px] font-semibold">{t("ask_try")}</p>
          <div className="flex flex-wrap gap-2">
            {suggestionsFor(lang).slice(0, 4).map((s) => (
              <button key={s} type="button" className={`${btnQuiet} min-h-11 text-[16px] font-medium`} onClick={() => void ask(s)} data-testid="suggestion">{s}</button>
            ))}
          </div>
        </div>
      ) : null}

      <form className="mt-6 p-4" onSubmit={(e) => (e.preventDefault(), void ask(q))} data-testid="ask-form">
        {active ? (
          <label className="mb-3 flex min-h-11 items-start gap-3 text-[16px]">
            <input type="checkbox" className="mt-1 h-6 w-6 shrink-0 accent-accent" checked={useData} onChange={(e) => toggleData(e.target.checked)} data-testid="use-data" />
            <span>
              {t("ask_use_data", { name })}
              <span className="block text-[16px] text-muted">{useData ? (remote ? t("ask_data_remote_on") : t("ask_data_local")) : null}</span>
            </span>
          </label>
        ) : null}
        {noReports ? (
          <Notice kind="info">
            {t("ask_no_reports_hint", { name })} <a className="font-semibold text-accent underline" href={href("/reports/new")}>{t("add_report")}</a>
          </Notice>
        ) : null}
        <label htmlFor="ask-q" className="sr-only">{t("ask_placeholder")}</label>
        <textarea id="ask-q" className={`${inputCls} min-h-[88px] py-2`} value={q} placeholder={t("ask_placeholder")} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }} maxLength={600} data-testid="ask-input" />
        {err ? <p role="alert" className="mt-1 text-[16px] text-[#a3262a]">{err}</p> : null}
        <div className="mt-3 flex flex-wrap items-start gap-3">
          <button type="submit" className={btnPrimary} disabled={!q.trim() || !loaded} data-testid="ask-send">{t("ask_send")}</button>
          <VoiceInput onText={(s) => setQ((x) => (x ? `${x} ${s}` : s))} />
          {items.length ? <button type="button" className={btnQuiet} onClick={() => {
            if (!activeId) return;
            // cleared everywhere at once: screen, the in-memory copy, and the synchronous marker that
            // clearThread writes before its IndexedDB write (which the overlay waits for)
            saved.current.set(activeId, []);
            setItems([]);
            const write = db.clearThread(activeId);
            void guard(() => write);
          }} data-testid="ask-clear">{t("ask_new")}</button> : null}
        </div>
        {/* No footer in this app: this notice is the Ask page's emergency line (emergency-line, v1.1.1 country rule). */}
        {/* One notice: educational only, emergency numbers, made-up data only, and where questions go. Details are on the Privacy page. */}
        <p className="mt-3 text-[16px] leading-[1.5] text-muted" role="note" data-testid="ask-note">
          <span className="font-semibold text-ink">{t("ask_notice_edu")} <span data-testid="ask-note-emergency"><span data-testid="emergency-line">{emergencyEdu(country, lang)}</span></span></span>{" "}
          <span data-testid="adult-line">{t("ask_adult", { age: health.h?.min_age ?? 18 })}</span>{" "}
          {remote ? t("ask_remote_note") : t("ask_local_note")}{" "}
          <a className="font-medium text-accent underline" href={href("/privacy")} data-testid="ask-privacy-link">{t("ask_notice_privacy_link")}</a>
        </p>
        <CountryPicker />
        {remote ? (
          <div className="mt-1 text-[16px] leading-[1.5]" data-testid="server-status">
            <p className={health.state === "down" ? "text-[#5c4000]" : "text-muted"} role="status" data-testid={`server-${health.state}`}>
              {health.state === "waking" ? t("ask_server_waking") : health.state === "ready" ? t("ask_server_ready") : health.state === "basic" ? t("ask_server_basic") : t("ask_server_down")}
            </p>
            {/* Kept because e2e-remote/remote.spec.ts:129 asserts it; it repeats the notice above (reported as a test conflict). */}
            {health.h?.notice ? <p className="text-muted" lang="en" data-testid="server-notice">{t("server_notice")}: {health.h.notice}</p> : null}
          </div>
        ) : null}
      </form>

      <Modal
        open={consentOpen}
        onClose={() => setConsentOpen(false)}
        title={t("consent_title")}
        titleId="consent-h"
        testId="consent-dialog"
        wide
        buttons={
          <>
            <button type="button" className={btnQuiet} onClick={() => setConsentOpen(false)} data-testid="consent-no">{t("consent_no")}</button>
            <button
              type="button"
              className={btnPrimary}
              data-testid="consent-yes"
              onClick={() => {
                if (active) safeSession.setItem(consentKey(active.id), "1");
                setUseData(true);
                setConsentOpen(false);
              }}
            >
              {t("consent_yes")}
            </button>
          </>
        }
      >
        <p className="text-[17px] leading-[1.6]">{t("consent_body", { name })}</p>
      </Modal>
    </div>
  );
}

/**
 * "Your country": the browser time zone (then language) only SUGGESTS a country ("Is this your
 * country?"). Nothing is used until the person confirms or picks one; the choice wins and is stored on
 * this device only. Without a confirmed country, emergency texts give no number at all.
 */
function CountryPicker() {
  const { t, lang } = useApp();
  const choice = useCountryChoice();
  const suggestion = useMemo(() => detectCountry().country, []);
  const [picking, setPicking] = useState(false);
  const askConfirm = choice === null && suggestion && !picking;
  return (
    <div className="mt-3 text-[16px]" data-testid="country-picker" data-country={choice ?? ""}>
      {askConfirm ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="country-suggest" data-suggested={suggestion}>
          <span>{t("country_suggest", { name: countryName(suggestion, lang) })}</span>
          <button type="button" className={`${btnQuiet} min-h-11`} onClick={() => setCountryChoice(suggestion)} data-testid="country-confirm">{t("country_yes")}</button>
          <button type="button" className={`${btnQuiet} min-h-11`} onClick={() => setPicking(true)} data-testid="country-choose">{t("country_choose")}</button>
        </div>
      ) : (
        <label className="flex flex-wrap items-center gap-2">
          <span>{t("country_label")}</span>
          <select
            className={`${inputCls} w-auto min-w-[200px]`}
            value={choice ?? ""}
            onChange={(e) => setCountryChoice(isCountry(e.target.value) || e.target.value === "other" ? (e.target.value as CountryChoice) : null)}
            data-testid="country-select"
          >
            <option value="">{t("country_none")}</option>
            {COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c, lang)}</option>)}
            <option value="other">{t("country_other")}</option>
          </select>
        </label>
      )}
      <p className="mt-1 text-muted">{t("country_note")}</p>
    </div>
  );
}

/** Emergencies are answered on the device at once, so they never show a server stage. */
function safetyFirst(text: string): boolean {
  return check(text).emergency;
}

/** Turns a saved outage code into the message in the current language. Older threads saved the text itself. */
function noticeText(code: string, t: ReturnType<typeof useApp>["t"]): string {
  if (code.startsWith("rate:")) return t("notice_rate", { s: Number(code.slice(5)) || 60 });
  if (code === "timeout") return t("notice_timeout");
  if (code === "offline") return t("notice_offline");
  if (code === "unavailable") return t("notice_unavailable");
  return code;
}

function Answer({ item }: { item: Item }) {
  const { t, lang } = useApp();
  const country = confirmedCountry(useCountryChoice());
  const numbers = emergencyNumbers(country);
  const r = item.reply!;
  const box = useRef<HTMLDivElement>(null);
  const fresh = item.id > 0 && r.emergency;
  useEffect(() => {
    // a new emergency answer is brought to the top of the screen, call numbers first
    if (fresh) box.current?.scrollIntoView?.({ block: "start" });
  }, [fresh]);
  const badge = r.mode === "llm" ? ["badge_llm", "bg-accent text-white"] : r.mode === "emergency" ? ["badge_emergency", "bg-[#a3262a] text-white"] : r.mode === "refusal" ? ["badge_refusal", "bg-panel text-ink border border-ink/20"] : r.notice === "not_found" ? ["badge_not_found", "bg-panel text-ink border border-ink/20"] : ["badge_fallback", "bg-white text-ink border border-ink/30"];
  const general = r.emergency ? r.emergency_message ?? r.answer : r.sections.general || r.answer;
  const generalTitle = r.mode === "llm" ? t("sec_general_ai") : t("sec_general");
  return (
    <div ref={box} className={`scroll-mt-2 rounded-[14px] border p-4 ${r.emergency ? "border-2 border-[#a3262a] bg-[#fbeaea]" : "border-line"}`} data-testid="answer" data-mode={r.mode} data-ttfb-ms={item.timing?.ttfbMs} data-total-ms={item.timing?.totalMs} data-server-ms={item.timing?.serverMs ?? undefined}>
      <span className={`inline-block rounded-full px-3 py-0.5 text-[16px] font-semibold ${badge[1]}`} data-testid="mode-badge">{t(badge[0] as Parameters<typeof t>[0])}</span>
      {item.notice ? <Notice kind="warning" testId="answer-notice">{noticeText(item.notice, t)}</Notice> : null}
      {!item.notice && r.mode === "fallback" && r.notice && r.notice !== "not_found" ? <p className="mt-2 text-[16px] text-muted" data-testid="server-answer-note">{r.notice}</p> : null}
      {r.emergency ? (
        <div className="mt-3" data-testid="emergency">
          {/* the numbers come first, so they are on screen without scrolling on a small phone */}
          {numbers.length ? (
            <p className="flex flex-wrap items-center gap-2 text-[17px]" data-testid="emergency-numbers">
              <span className="font-semibold">{t("emergency_call")}</span>
              {numbers.map((n) => <a key={n} href={`tel:${n}`} className="min-h-11 rounded-full bg-[#a3262a] px-4 py-2 font-semibold text-white">{n}</a>)}
            </p>
          ) : (
            <p className="text-[16px]" data-testid="emergency-pick-country">{t("country_pick_hint")}</p>
          )}
          <p className="mt-3 whitespace-pre-line text-[18px] font-semibold leading-[1.55] text-[#7a1c1f]">{general}</p>
        </div>
      ) : (
        <>
          {item.clarify ? <p className="mt-3 text-[17px] font-medium" data-testid="clarify">{t("ask_clarify")}</p> : null}
          <section className="mt-3">
            <h3 className="text-[16px] font-semibold text-muted">{generalTitle}</h3>
            <RichText className="mt-1 text-[17px] leading-[1.65]" lang={r.language} testId="answer-general" text={general} />
          </section>
          {r.sections.from_your_data ? (
            <section className="mt-3 rounded-[12px] bg-accent-soft p-3">
              <h3 className="text-[16px] font-semibold">{t("sec_yours")}</h3>
              <p className="mt-1 text-[17px] leading-[1.6]" data-testid="answer-yours">{r.sections.from_your_data}</p>
            </section>
          ) : null}
          {r.citations.length ? (
            <div className="mt-3 text-[16px]">
              <span className="font-semibold">{t("sources_h")}:</span>{" "}
              {r.citations.map((c, i) => (
                <span key={c.url}>{i ? " · " : ""}<a href={c.url} target="_blank" rel="noreferrer" className="text-accent underline" data-testid="citation">{c.title}</a></span>
              ))}
            </div>
          ) : null}
        </>
      )}
      {lang !== "en" ? <p className="mt-2 text-[16px] text-muted">{t("ai_translation_note")}</p> : null}
      <div className="mt-2"><SpeakButton text={[toSpeech(general), r.sections.from_your_data ?? ""].join(" ")} /></div>
    </div>
  );
}
