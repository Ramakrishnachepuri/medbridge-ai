// M9 restore WP-V (feature rows 32 and 33): speak a question (Web Speech API) and read text aloud
// (speechSynthesis) in the workspace language, English, Telugu or Hindi, where the browser can. Ported
// from the v1.1.1 app (app/ui/voice.tsx) for the SaaS shell, which passes its language in (no v1 state).
// Fallbacks: no button at all where the browser has no speech recognition (Firefox, many in-app
// browsers); plain messages when the microphone is refused, nothing is heard, or there is no voice for
// the language. Nothing is recorded or stored by MedBridge. In Chrome, speech typing is done by Google's
// speech service, so the button says so; the typed text then goes through the same privacy guard as
// anything typed. Read aloud runs on the device: only voices the browser marks localService are used (P5.3).
import { useEffect, useRef, useState } from "react";
import { bQuiet } from "../clinical/brand";
import type { Lang } from "../patient/types";
import { recognitionCtor, SPEECH_LANG, type Rec, voiceFor, vt } from "./voiceCore";

const MIC = "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-7 9a7 7 0 0 0 14 0M12 19v3";
const SPK = "M4 9v6h4l5 4V5L8 9H4Zm12.5-1.5a5 5 0 0 1 0 9M19 5a9 9 0 0 1 0 14";
const Glyph = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** Fills a text box with spoken words. Returns nothing where the browser cannot listen. */
export function VoiceInput({ lang, onText, testId = "voice-input" }: { lang: Lang; onText: (s: string) => void; testId?: string }) {
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const rec = useRef<Rec | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  if (typeof window === "undefined" || !recognitionCtor()) return null;
  const toggle = () => {
    if (on) return rec.current?.stop();
    const C = recognitionCtor();
    if (!C) return setMsg(vt(lang, "no_mic"));
    const r = new C();
    r.lang = SPEECH_LANG[lang];
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const text = Array.from(e.results, (x) => x[0].transcript).join(" ").trim();
      if (text) onText(text);
    };
    r.onerror = (e) => setMsg(e.error === "not-allowed" || e.error === "service-not-allowed" ? vt(lang, "mic_denied") : e.error === "no-speech" ? vt(lang, "mic_failed") : e.error === "language-not-supported" ? vt(lang, "mic_lang") : vt(lang, "no_mic"));
    r.onend = () => setOn(false);
    rec.current = r;
    setMsg(null);
    try {
      r.start();
      setOn(true);
    } catch {
      setMsg(vt(lang, "no_mic"));
    }
  };
  return (
    <div className="grid gap-1" data-testid={`${testId}-wrap`}>
      <button type="button" className={`${bQuiet} justify-self-start`} aria-pressed={on} onClick={toggle} data-testid={testId}>
        <Glyph d={MIC} /> {on ? vt(lang, "listening") : vt(lang, "speak")}
      </button>
      <p className="m-0 text-[14px] text-muted" data-testid={`${testId}-note`}>{vt(lang, "mic_privacy")}</p>
      {msg ? <p className="m-0 text-[15px] text-[#6b4600]" role="status" data-testid="voice-msg">{msg}</p> : null}
    </div>
  );
}

/** Reads text aloud in the workspace language, with a stop button. Nothing where the browser cannot. */
export function SpeakButton({ text, lang, testId = "speak" }: { text: string; lang: Lang; testId?: string }) {
  const [speaking, setSpeaking] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const go = () => {
    const s = window.speechSynthesis;
    if (speaking) {
      s.cancel();
      setSpeaking(false);
      return;
    }
    // P5.3 (8.5): on-device voices only, so the words read aloud never go to a speech service (a voice whose
    // localService is not true may be a network voice); with no device voice for the language, the button says so
    const voice = voiceFor(s.getVoices().filter((v) => v.localService === true), lang);
    if (!voice) return setMsg(vt(lang, "no_voice"));
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[lang];
    if (voice) u.voice = voice;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setMsg(null);
    setSpeaking(true);
    s.speak(u);
  };
  return (
    <span className="inline-grid gap-1">
      <button type="button" className={`${bQuiet} justify-self-start`} onClick={go} aria-pressed={speaking} data-testid={testId}>
        <Glyph d={SPK} /> {speaking ? vt(lang, "stop") : vt(lang, "read_aloud")}
      </button>
      {msg ? <span className="text-[15px] text-[#6b4600]" role="status" data-testid={`${testId}-msg`}>{msg}</span> : null}
    </span>
  );
}
