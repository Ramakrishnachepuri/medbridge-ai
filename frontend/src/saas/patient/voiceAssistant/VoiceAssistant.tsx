// P5.V Voice Health Assistant. One conversation screen, elderly-friendly: one large Speak button, a typing box that
// always works, large answer buttons, "Say it again" (replay), slow speech, and read aloud on or off. Each turn goes
// to the server (rules only, red flags first on every turn); the server reads back what it understood and asks the
// warning-signs question, how long, how bad and long-term conditions, then suggests the kind of doctor and how
// soon (the Which Doctor answer, with verified doctors and Book). An emergency is shown and spoken first, with call
// buttons. Speech is turned into words on the device (engines.ts): MedBridge never receives audio, and for a real
// account only on-device recognition and voices are used. A summary for the doctor is saved only when the person
// ticks consent. Shown only when GET /auth/options says voice_assistant.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, LoadingState, Note } from "../../ds";
import { BTN } from "../../ds/tokens";
import { input } from "../../clinical/brand";
import { pickEngines, type SpeechToText, type SttStream, type TextToSpeech } from "../../voice/engines";
import { errText } from "../hooks";
import { newBookingKey } from "../logic";
import type { Lang, PatientApi, PatientTab } from "../types";
import { H2, Hint, Narrow, Screen } from "../v2/ui";
import { Answer } from "../whichDoctor/WhichDoctor";
import { canFinish, choiceOf, cleanUtterance, EMPTY_STATE, navTarget, rateOf, toggleChoice } from "./logic";
import { vat } from "./text";
import type { VaFinish, VaOptions, VaTurn } from "./types";
import { NotApproved } from "../../tester/Tester";

type Line = { who: "you" | "assistant"; text: string };
export type VaEngines = { stt: SpeechToText | null; tts: TextToSpeech | null };

const BIG = "min-h-16 text-[20px] font-semibold";

export function VoiceAssistantScreen({ api, pid, lang, onNav, onBack, engines }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onBack: () => void; engines?: VaEngines }) {
  const [opts, setOpts] = useState<VaOptions | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [turn, setTurn] = useState<VaTurn | null>(null);
  const [log, setLog] = useState<Line[]>([]);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [micOk, setMicOk] = useState<boolean | null>(null);
  const [micMsg, setMicMsg] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const [slow, setSlow] = useState(false);
  const [aloud, setAloud] = useState(true);
  const [finished, setFinished] = useState<VaFinish | null>(null);
  const [consent, setConsent] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [summaryMsg, setSummaryMsg] = useState<string | null>(null);
  const stream = useRef<SttStream | null>(null);
  const eng = useMemo<VaEngines>(() => engines ?? (opts ? pickEngines(opts.speech) : { stt: null, tts: null }), [engines, opts]);
  const sOpts = useMemo(() => ({ onDeviceOnly: opts?.on_device_only ?? true }), [opts]);

  useEffect(() => {
    let live = true;
    api.voiceOptions?.(lang).then((o) => live && setOpts(o), (e: unknown) => live && setLoadErr(errText(e)));
    return () => {
      live = false;
    };
  }, [api, lang]);
  useEffect(() => {
    let live = true;
    if (!opts) return;
    if (!eng.stt) {
      setMicOk(false);
      return;
    }
    eng.stt.available(lang, sOpts).then((ok) => live && setMicOk(ok), () => live && setMicOk(false));
    return () => {
      live = false;
    };
  }, [opts, eng, lang, sOpts]);
  useEffect(
    () => () => {
      stream.current?.cancel();
      eng.tts?.cancel();
    },
    [eng],
  );

  const ttsOk = !!eng.tts && eng.tts.available(lang, sOpts);
  const say = (text: string) => {
    if (aloud && ttsOk && opts) eng.tts?.speak(text, lang, { ...sOpts, rate: rateOf(slow, opts.slow_rate) });
  };
  const lastSay = turn?.say ?? opts?.hello ?? "";

  const send = async (body: { utterance?: string; choice?: { id: string; values: string[] } }, shown?: string) => {
    if (!api.voiceTurn || busy || !opts) return;
    eng.tts?.cancel(); // barge-in: the person speaks or taps, the assistant stops talking
    setBusy(true);
    setErr(null);
    try {
      const t = await api.voiceTurn(pid, { state: turn?.state ?? EMPTY_STATE, language: lang, ...body });
      setLog((l) => [...l, ...(shown ? [{ who: "you" as const, text: shown }] : []), { who: "assistant" as const, text: t.say }]);
      setTurn(t);
      setPicked([]);
      say(t.say);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const sendWords = (raw: string) => {
    const u = cleanUtterance(raw, opts?.max_utterance ?? 400);
    if (u) void send({ utterance: u }, u);
  };
  const mic = () => {
    if (!eng.stt || !micOk) return;
    if (listening) {
      stream.current?.stop();
      return;
    }
    eng.tts?.cancel();
    setMicMsg(null);
    setPartial("");
    setListening(true);
    stream.current = eng.stt.open(
      lang,
      (e) => {
        if (e.type === "partial") setPartial(e.text);
        else if (e.type === "final") {
          setPartial("");
          sendWords(e.text);
        } else if (e.type === "end_of_speech") setListening(false);
        else if (e.type === "error") {
          setListening(false);
          setMicMsg(e.code === "denied" ? vat(lang, "micDenied") : e.code === "no_speech" ? vat(lang, "micNothing") : vat(lang, "noMic"));
        }
      },
      sOpts,
    );
  };
  const finish = async () => {
    if (!api.voiceFinish || !turn || busy) return;
    setBusy(true);
    setErr(null);
    try {
      setFinished(await api.voiceFinish(pid, { state: turn.state, language: lang }, newBookingKey().replace(/^bk-/, "va-")));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const again = () => {
    eng.tts?.cancel();
    setTurn(null);
    setLog([]);
    setFinished(null);
    setSummary(null);
    setSummaryMsg(null);
    setConsent(false);
  };
  const close = () => {
    if (finished?.session_id) api.voiceOutcome?.(pid, finished.session_id, "dismissed").catch(() => undefined);
    eng.tts?.cancel();
    onBack();
  };
  const saveSummary = async () => {
    if (!finished || !turn || !consent || !api.voiceSummarySave) return;
    try {
      const r = await api.voiceSummarySave(pid, finished.session_id, { consent: true, state: turn.state, language: lang });
      setSummary(r.text ?? "");
      setSummaryMsg(vat(lang, "summarySaved"));
    } catch (e) {
      setSummaryMsg(errText(e));
    }
  };
  const deleteSummary = async () => {
    if (!finished || !api.voiceSummaryDelete) return;
    try {
      await api.voiceSummaryDelete(pid, finished.session_id);
      setSummary(null);
      setConsent(false);
      setSummaryMsg(vat(lang, "summaryDeleted"));
    } catch (e) {
      setSummaryMsg(errText(e));
    }
  };

  if (finished && finished.specialty) {
    const extra = (
      <section className="grid gap-3 rounded-[14px] border border-[#e6d3d8] p-4" data-testid="va-summary">
        <H2>{vat(lang, "summaryTitle")}</H2>
        {summary === null ? (
          <>
            <Checkbox checked={consent} onChange={setConsent} testId="va-summary-consent">{vat(lang, "summaryConsent")}</Checkbox>
            <Button kind="secondary" disabled={!consent} onClick={() => void saveSummary()} testId="va-summary-save">{vat(lang, "saveSummary")}</Button>
          </>
        ) : (
          <>
            <pre className="m-0 whitespace-pre-wrap rounded-[10px] bg-[#faf3f5] p-3 text-[15px] text-[#1f1f22]" data-testid="va-summary-text">{summary}</pre>
            <Button kind="secondary" onClick={() => void deleteSummary()} testId="va-summary-delete">{vat(lang, "deleteSummary")}</Button>
          </>
        )}
        {summaryMsg ? <p className="m-0 text-[15px] text-[#1f1f22]" role="status" data-testid="va-summary-msg">{summaryMsg}</p> : null}
      </section>
    );
    return <Answer card={finished} lang={lang} onNav={onNav} onClose={close} onAgain={again} extra={extra} bookKind="vs" />;
  }

  const q = turn?.question ?? null;
  const nav = navTarget(turn?.navigate ?? null);
  const em = turn?.status === "emergency" ? turn.emergency : null;
  return (
    <Screen title={vat(lang, "title")} lead={vat(lang, "lead")} onBack={close} lang={lang} testId="va-screen" tab="home">
      <Narrow>
        {!opts ? (
          loadErr ? <p className="m-0 text-[#a3262a]" role="alert" data-testid="va-load-error">{loadErr}</p> : <LoadingState lang={lang} />
        ) : (
          <div className="grid gap-5" data-testid="va-body" data-step={turn?.step ?? "listen"} data-status={turn?.status ?? "listening"}>
            <NotApproved lang={lang} />
            {em ? (
              <section className="rounded-[16px] border-2 border-[#a3262a] bg-[#fbeaea] p-4" role="alert" data-testid="va-emergency">
                <h2 className="m-0 text-[22px] font-bold text-[#a3262a]">{vat(lang, "emTitle")}</h2>
                <p className="mb-3 mt-1 text-[17px] text-[#1f1f22]" data-testid="va-emergency-text">{em.text}</p>
                <div className="flex flex-wrap gap-2">
                  {em.numbers.map((n, i) => <a key={n} href={`tel:${n}`} className={`${i === 0 ? BTN.primary : BTN.secondary} ${BIG} min-w-[8rem] flex-1 no-underline`} data-testid="va-call">{vat(lang, "call", { n })}</a>)}
                </div>
              </section>
            ) : null}
            <section className="grid gap-2" aria-live="polite" data-testid="va-log">
              <Bubble who="assistant" lang={lang} text={opts.hello} testId="va-hello" />
              {log.map((l, i) => <Bubble key={i} who={l.who} lang={lang} text={l.text} testId={l.who === "you" ? "va-you" : "va-says"} />)}
              {partial ? <p className="m-0 text-[18px] italic text-[#5f6166]" data-testid="va-partial">{partial}</p> : null}
            </section>
            <div className="flex flex-wrap gap-2" data-testid="va-speech-controls">
              <button type="button" className={`${BTN.plain} ${BIG}`} onClick={() => say(lastSay)} disabled={!ttsOk || !aloud} data-testid="va-replay">{vat(lang, "replay")}</button>
              <label className="inline-flex min-h-16 items-center gap-2 text-[18px]"><input type="checkbox" className="h-7 w-7" checked={slow} onChange={(e) => setSlow(e.target.checked)} data-testid="va-slow" />{vat(lang, "slow")}</label>
              <label className="inline-flex min-h-16 items-center gap-2 text-[18px]"><input type="checkbox" className="h-7 w-7" checked={aloud} onChange={(e) => (setAloud(e.target.checked), e.target.checked ? undefined : eng.tts?.cancel())} data-testid="va-aloud" />{vat(lang, "readAloud")}</label>
            </div>
            {!ttsOk ? <Hint className="!mt-0" testId="va-no-voice">{vat(lang, "noVoice")}</Hint> : null}
            {q ? (
              <section className="grid gap-2" data-testid="va-question" data-q={q.id}>
                <div className={`grid gap-2 ${q.choices.length > 4 ? "sm:grid-cols-2" : ""}`}>
                  {q.choices.map((c) =>
                    q.multi ? (
                      <button key={c.id} type="button" aria-pressed={picked.includes(c.id)} className={`${picked.includes(c.id) ? BTN.primary : BTN.secondary} ${BIG} justify-start text-left`} onClick={() => setPicked(toggleChoice(picked, c.id))} data-testid={`va-choice-${c.id}`}>{c.text}</button>
                    ) : (
                      <button key={c.id} type="button" className={`${BTN.secondary} ${BIG} justify-start text-left`} disabled={busy} onClick={() => void send({ choice: choiceOf(q, [c.id]) }, c.text)} data-testid={`va-choice-${c.id}`}>{c.text}</button>
                    ),
                  )}
                </div>
                {q.multi ? (
                  <button type="button" className={`${BTN.primary} ${BIG}`} disabled={!picked.length || busy} onClick={() => void send({ choice: choiceOf(q, picked) }, q.choices.filter((c) => picked.includes(c.id)).map((c) => c.text).join(", "))} data-testid="va-choice-done">{vat(lang, "done")}</button>
                ) : null}
              </section>
            ) : null}
            {nav ? (
              <button type="button" className={`${BTN.primary} ${BIG}`} onClick={() => onNav(nav.tab, nav.sub)} data-testid="va-navigate" data-to={turn?.navigate ?? ""}>
                {vat(lang, turn?.navigate === "records:reports" ? "openReports" : turn?.navigate === "records:medicines" ? "openMeds" : "openVisits")}
              </button>
            ) : null}
            {turn?.status === "awaiting_clinician_review" ? <Note testId="va-not-yet">{vat(lang, "notYet")}</Note> : null}
            {canFinish(turn) && (turn?.status === "recommendation" || opts.synthetic_account) ? (
              <Button full busy={busy} onClick={() => void finish()} testId="va-finish">{vat(lang, "seeAnswer")}</Button>
            ) : null}
            <section className="grid gap-3" data-testid="va-input">
              {micOk ? (
                <button type="button" aria-pressed={listening} className={`${listening ? BTN.danger : BTN.primary} min-h-20 text-[22px] font-bold`} onClick={mic} disabled={busy} data-testid="va-mic">
                  {listening ? vat(lang, "listening") : vat(lang, "speak")}
                </button>
              ) : micOk === false ? (
                <Note testId="va-no-mic">{opts.on_device_only ? vat(lang, "noMicPrivate") : vat(lang, "noMic")}</Note>
              ) : null}
              {micMsg ? <p className="m-0 text-[16px] text-[#6b4600]" role="status" data-testid="va-mic-msg">{micMsg}</p> : null}
              <label className="grid gap-2">
                <span className="text-[18px] font-semibold text-[#1f1f22]">{vat(lang, "typeHere")}</span>
                <textarea className={`${input} min-h-20 py-2 text-[18px]`} maxLength={opts.max_utterance} value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="va-text" />
              </label>
              <button
                type="button"
                className={`${BTN.secondary} ${BIG}`}
                disabled={busy || !typed.trim()}
                onClick={() => {
                  sendWords(typed);
                  setTyped("");
                }}
                data-testid="va-send"
              >
                {vat(lang, "send")}
              </button>
            </section>
            {err ? <p className="m-0 rounded-[12px] bg-[#fbeaea] p-3 text-[15px] text-[#a3262a]" role="alert" data-testid="va-error">{err}</p> : null}
            {turn ? <button type="button" className={`${BTN.ghost} justify-self-start`} onClick={again} data-testid="va-again">{vat(lang, "startAgain")}</button> : null}
            <Hint className="!mt-0" testId="va-privacy">
              {vat(lang, "privacy")} {opts.on_device_only ? vat(lang, "privacyReal") : vat(lang, "privacyTest")}
            </Hint>
          </div>
        )}
      </Narrow>
    </Screen>
  );
}

function Bubble({ who, text, lang, testId }: { who: Line["who"]; text: string; lang: Lang; testId: string }) {
  return (
    <div className={`max-w-[95%] rounded-[14px] px-4 py-3 text-[18px] leading-snug ${who === "you" ? "justify-self-end bg-[#800020] text-white" : "justify-self-start bg-[#faf3f5] text-[#1f1f22]"}`} data-testid={testId}>
      <span className="sr-only">{vat(lang, who === "you" ? "you" : "assistant")}: </span>
      {text}
    </div>
  );
}

/** The P5.2 Which Doctor voice hook: one Speak button that fills the text box with the words heard on the device.
 * Only when GET /auth/options says voice_assistant; real accounts get on-device recognition only, else nothing. */
export function VoiceHookButton({ lang, onText, onDeviceOnly, stt }: { lang: Lang; onText: (s: string) => void; onDeviceOnly: boolean; stt?: SpeechToText | null }) {
  const engine = useMemo(() => stt ?? pickEngines({ stt: "browser", tts: "none" }).stt, [stt]);
  const [ok, setOk] = useState(false);
  const [on, setOn] = useState(false);
  const s = useRef<SttStream | null>(null);
  useEffect(() => {
    let live = true;
    engine?.available(lang, { onDeviceOnly }).then((v) => live && setOk(v), () => undefined);
    return () => {
      live = false;
      s.current?.cancel();
    };
  }, [engine, lang, onDeviceOnly]);
  if (!engine || !ok) return null;
  const go = () => {
    if (on) return s.current?.stop();
    setOn(true);
    s.current = engine.open(
      lang,
      (e) => {
        if (e.type === "final" && e.text.trim()) onText(e.text.trim());
        if (e.type === "end_of_speech" || e.type === "error") setOn(false);
      },
      { onDeviceOnly },
    );
  };
  return (
    <button type="button" aria-pressed={on} className={`${BTN.secondary} min-h-14 text-[18px]`} onClick={go} data-testid="wd-voice-speak">
      {on ? vat(lang, "listening") : vat(lang, "voiceHook")}
    </button>
  );
}

/** Wired into Which Doctor (its P5.2 voice hook): asks GET /auth/options first, so with the flag off nothing else is
 * requested (no 404); then the voice options say whether recognition must stay on the device. */
export function WhichDoctorVoice({ api, lang, onText, stt }: { api: PatientApi; lang: Lang; onText: (s: string) => void; stt?: SpeechToText | null }) {
  const [onDevice, setOnDevice] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    api.voiceAvailable?.().then(
      (on) => (on && api.voiceOptions ? api.voiceOptions(lang).then((o) => live && setOnDevice(o.on_device_only)) : undefined),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api, lang]);
  if (onDevice === null) return null;
  return <VoiceHookButton lang={lang} onText={onText} onDeviceOnly={onDevice} stt={stt} />;
}
