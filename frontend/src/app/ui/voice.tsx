// Voice input (Web Speech API) and read aloud (speechSynthesis), with plain fallbacks when the
// browser or the language is not supported. Speech recognition in Chrome sends audio to Google;
// the button says "Speak" only where the browser offers it.
import { useEffect, useRef, useState } from "react";
import type { Lang } from "../../lib/types";
import { useApp } from "../state";
import { btnQuiet } from "./kit";
import { IconMic, IconSpeaker } from "./icons";

const SPEECH_LANG: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };
type Rec = { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

export const recognitionCtor = (): (new () => Rec) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export function VoiceInput({ onText }: { onText: (s: string) => void }) {
  const { t, lang } = useApp();
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const rec = useRef<Rec | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  // Browsers without speech recognition (Firefox, some in-app browsers) get no button at all.
  if (typeof window === "undefined" || !recognitionCtor()) return null;
  const toggle = () => {
    if (on) return rec.current?.stop();
    const C = recognitionCtor();
    if (!C) return setMsg(t("no_mic"));
    const r = new C();
    r.lang = SPEECH_LANG[lang];
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const text = Array.from(e.results, (x) => x[0].transcript).join(" ").trim();
      if (text) onText(text);
    };
    r.onerror = (e) => setMsg(e.error === "not-allowed" || e.error === "service-not-allowed" ? t("mic_denied") : e.error === "no-speech" ? t("mic_failed") : t("no_mic"));
    r.onend = () => setOn(false);
    rec.current = r;
    setMsg(null);
    try {
      r.start();
      setOn(true);
    } catch {
      setMsg(t("no_mic"));
    }
  };
  return (
    <div>
      <button type="button" className={btnQuiet} aria-pressed={on} onClick={toggle} data-testid="voice-input">
        <IconMic className="h-6 w-6" /> {on ? t("listening") : t("speak_question")}
      </button>
      {msg ? <p className="mt-1 text-[15px] text-[#5c4000]" role="status" data-testid="voice-msg">{msg}</p> : null}
    </div>
  );
}

export function SpeakButton({ text }: { text: string }) {
  const { t, lang } = useApp();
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
    const want = SPEECH_LANG[lang].slice(0, 2);
    const voice = s.getVoices().find((v) => v.lang.toLowerCase().startsWith(want));
    if (!voice && lang !== "en") return setMsg(t("no_voice"));
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[lang];
    if (voice) u.voice = voice;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    s.speak(u);
  };
  return (
    <div>
      <button type="button" className={`${btnQuiet} min-h-11 text-[16px]`} onClick={go} aria-pressed={speaking} data-testid="speak">
        <IconSpeaker className="h-5 w-5" /> {speaking ? t("stop_reading") : t("read_aloud")}
      </button>
      {msg ? <p className="mt-1 text-[15px] text-[#5c4000]" role="status">{msg}</p> : null}
    </div>
  );
}
