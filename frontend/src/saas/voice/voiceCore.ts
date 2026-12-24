// Speech helpers and words for voice.tsx (kept apart so they can be unit tested without a DOM).
// The words reuse the v1.1.1 text (app/i18n/strings.ts) where it existed. TE/HI: AI-written, unreviewed.
import { tr } from "../../app/i18n/strings";
import type { Lang } from "../patient/types";

export const SPEECH_LANG: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

export type Rec = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

export const recognitionCtor = (): (new () => Rec) | null => {
  // The public demo never uses the browser's speech service (some browsers send the audio to an online
  // service); voice input then shows its usual "not available on this device" words.
  if (typeof window === "undefined" || __PUBLIC_DEMO__) return null;
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** The device voice for the language (te-IN, hi-IN, then any te/hi; English falls back to the default). */
export function voiceFor<V extends { lang: string }>(voices: V[], lang: Lang): V | undefined {
  const exact = voices.find((v) => v.lang.toLowerCase() === SPEECH_LANG[lang].toLowerCase());
  return exact ?? voices.find((v) => v.lang.toLowerCase().startsWith(lang));
}

type Entry = Record<Lang, string>;
export const VT = {
  speak: { en: tr("speak_question", "en"), te: tr("speak_question", "te"), hi: tr("speak_question", "hi") },
  listening: { en: tr("listening", "en"), te: tr("listening", "te"), hi: tr("listening", "hi") },
  no_mic: { en: tr("no_mic", "en"), te: tr("no_mic", "te"), hi: tr("no_mic", "hi") },
  mic_denied: { en: tr("mic_denied", "en"), te: tr("mic_denied", "te"), hi: tr("mic_denied", "hi") },
  mic_failed: { en: tr("mic_failed", "en"), te: tr("mic_failed", "te"), hi: tr("mic_failed", "hi") },
  read_aloud: { en: tr("read_aloud", "en"), te: tr("read_aloud", "te"), hi: tr("read_aloud", "hi") },
  stop: { en: tr("stop_reading", "en"), te: tr("stop_reading", "te"), hi: tr("stop_reading", "hi") },
  no_voice: { en: tr("no_voice", "en"), te: tr("no_voice", "te"), hi: tr("no_voice", "hi") },
  mic_lang: {
    en: "This browser cannot listen in this language. Please type, or choose English.",
    te: "ఈ బ్రౌజర్ ఈ భాషలో వినలేదు. దయచేసి టైప్ చేయండి, లేదా ఇంగ్లీష్ ఎంచుకోండి.",
    hi: "यह ब्राउज़र इस भाषा में नहीं सुन सकता। कृपया टाइप करें, या अंग्रेज़ी चुनें।",
  },
  mic_privacy: {
    en: "Speaking uses your browser's speech service (in Chrome, Google), not MedBridge. Avoid saying names or numbers.",
    te: "మాట్లాడటం మీ బ్రౌజర్ స్పీచ్ సేవను (Chrome లో Google) వాడుతుంది, MedBridge ను కాదు. పేర్లు, నంబర్లు చెప్పకండి.",
    hi: "बोलने पर आपके ब्राउज़र की स्पीच सेवा (Chrome में Google) इस्तेमाल होती है, MedBridge नहीं। नाम या नंबर न बोलें।",
  },
} satisfies Record<string, Entry>;

export const vt = (lang: Lang, k: keyof typeof VT) => (VT[k] as Entry)[lang] || (VT[k] as Entry).en;
