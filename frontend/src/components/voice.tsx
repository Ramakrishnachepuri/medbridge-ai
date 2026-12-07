import { useEffect, useRef, useState } from "react";
import type { Lang } from "../lib/types";
import { ui } from "./ui-strings";

const SPEECH_LANG: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((e: { results: { 0: { transcript: string } }[] & { length: number } }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Voice input with the Web Speech API. Shows a plain message when the browser has no support. */
export function VoiceInput({ lang, onText }: { lang: Lang; onText: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  useEffect(() => () => rec.current?.stop(), []);

  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setMsg(ui("no_mic", lang));
      return;
    }
    const r = new Ctor();
    r.lang = SPEECH_LANG[lang];
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const text = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript).join(" ");
      if (text.trim()) onText(text.trim());
    };
    r.onerror = (e) => setMsg(e.error === "not-allowed" ? "Microphone permission was not given." : `${ui("no_mic", lang)} (${e.error})`);
    r.onend = () => setListening(false);
    rec.current = r;
    setMsg(null);
    setListening(true);
    r.start();
  };

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={listening}
        aria-label={listening ? ui("listening", lang) : ui("speak_question", lang)}
        title={listening ? ui("listening", lang) : ui("speak_question", lang)}
        className={`inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-full border px-4 text-[15px] font-medium transition-colors ${
          listening ? "border-accent bg-accent text-white" : "border-ink/20 bg-white text-ink hover:border-accent hover:text-accent"
        }`}
      >
        <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
        <span className="hidden sm:inline">{listening ? ui("listening", lang) : ui("speak_question", lang)}</span>
      </button>
      {msg ? (
        <p role="status" className="mt-2 text-[14px] text-muted">
          {msg}
        </p>
      ) : null}
    </div>
  );
}

/** A voice for the language: te-IN or hi-IN first, then any voice for that language (some
 * browsers write te_IN or plain te). Returns null when the browser has none. */
function pickVoice(lang: Lang, voices: SpeechSynthesisVoice[] = window.speechSynthesis.getVoices()): SpeechSynthesisVoice | null {
  const norm = (code: string) => code.toLowerCase().replace("_", "-");
  const want = norm(SPEECH_LANG[lang]);
  return voices.find((v) => norm(v.lang) === want) ?? voices.find((v) => norm(v.lang).split("-")[0] === lang) ?? null;
}

/** Reads text aloud with speechSynthesis, only when the browser has a voice for the language. */
export function SpeakButton({ text, lang }: { text: string; lang: Lang }) {
  const [speaking, setSpeaking] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const speak = () => {
    if (!("speechSynthesis" in window)) {
      setMsg(ui("no_voice", lang));
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const go = () => {
      const voice = pickVoice(lang);
      if (!voice && lang !== "en") {
        setMsg(ui("no_voice", lang));
        return;
      }
      const u = new SpeechSynthesisUtterance(text.replace(/\[\d+\]/g, ""));
      u.lang = SPEECH_LANG[lang];
      if (voice) u.voice = voice;
      u.rate = 0.92;
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setMsg(null);
      setSpeaking(true);
      window.speechSynthesis.speak(u);
    };
    if (window.speechSynthesis.getVoices().length) go();
    else {
      // some browsers load voices late
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.onvoiceschanged = null;
        go();
      };
      setTimeout(() => {
        if (!window.speechSynthesis.getVoices().length) setMsg(ui("no_voice", lang));
      }, 1200);
    }
  };

  return (
    <span className="inline-flex flex-col items-start">
      <button
        type="button"
        onClick={speak}
        aria-pressed={speaking}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/15 bg-white px-4 text-[14px] font-medium text-ink hover:border-accent hover:text-accent"
      >
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
        {speaking ? ui("stop_reading", lang) : ui("read_aloud", lang)}
      </button>
      {msg ? (
        <span role="status" className="mt-1 text-[13.5px] text-muted">
          {msg}
        </span>
      ) : null}
    </span>
  );
}
