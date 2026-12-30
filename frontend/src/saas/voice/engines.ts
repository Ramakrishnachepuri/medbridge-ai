// P5.V speech engines on the device, behind streaming interfaces (F0 slots speech_to_text and text_to_speech).
//   SpeechToText: open a stream in a language; events partial, final, end_of_speech, error; cancel() is barge-in.
//   TextToSpeech: speak text in a language at a rate (slow speech), cancel() stops it.
// Adapters: "browser" (working, $0: the Web Speech API and the device's voices), "mock" (tests), and the paid
// adapters "sarvam", "deepgram", "google", "azure", which are disabled stubs: never selectable, no key, no socket.
// Privacy: MedBridge never receives audio. For a REAL account (onDeviceOnly) recognition must run on the device
// (SpeechRecognition.available with processLocally) and only on-device voices (localService) may speak, so no audio
// or words reach a third party; where the browser cannot, the engine says unavailable and the screen offers typing.
// For a synthetic test account the browser's own speech service may be used (Chrome sends audio to Google: shown).
import type { Lang } from "../patient/types";
import { recognitionCtor, SPEECH_LANG, type Rec, voiceFor } from "./voiceCore";

export type SttError = "denied" | "no_speech" | "language" | "unavailable" | "failed";
export type SttEvent = { type: "partial" | "final"; text: string } | { type: "end_of_speech" } | { type: "error"; code: SttError };
export interface SttStream {
  stop(): void;
  cancel(): void;
}
export interface SpeechOpts {
  onDeviceOnly: boolean;
}
export interface SpeechToText {
  readonly name: string;
  available(lang: Lang, o: SpeechOpts): Promise<boolean>;
  open(lang: Lang, on: (e: SttEvent) => void, o: SpeechOpts): SttStream;
}
export interface TextToSpeech {
  readonly name: string;
  available(lang: Lang, o: SpeechOpts): boolean;
  speak(text: string, lang: Lang, o: SpeechOpts & { rate: number; onEnd?: () => void }): boolean;
  cancel(): void;
}

type LocalRec = Rec & { processLocally?: boolean };
type RecCtor = (new () => LocalRec) & { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };

const ctor = (): RecCtor | null => recognitionCtor() as RecCtor | null;

/** On-device recognition for the language: only "available" counts (not "downloadable": that would fetch a model). */
export async function onDeviceRecognition(lang: Lang): Promise<boolean> {
  const C = ctor();
  if (!C || typeof C.available !== "function") return false;
  try {
    return (await C.available({ langs: [SPEECH_LANG[lang]], processLocally: true })) === "available";
  } catch {
    return false;
  }
}

export class BrowserStt implements SpeechToText {
  readonly name = "browser";
  async available(lang: Lang, o: SpeechOpts) {
    if (!ctor()) return false;
    return o.onDeviceOnly ? onDeviceRecognition(lang) : true;
  }
  open(lang: Lang, on: (e: SttEvent) => void, o: SpeechOpts): SttStream {
    const C = ctor();
    if (!C) {
      on({ type: "error", code: "unavailable" });
      return { stop() {}, cancel() {} };
    }
    const r = new C();
    if (o.onDeviceOnly) r.processLocally = true; // never the vendor's server for a real account
    r.lang = SPEECH_LANG[lang];
    r.interimResults = true;
    r.maxAlternatives = 1;
    let finalText = "";
    r.onresult = (e) => {
      const parts = Array.from(e.results, (x) => x[0]?.transcript ?? "");
      const last = e.results[e.results.length - 1] as ArrayLike<{ transcript: string }> & { isFinal?: boolean };
      const text = parts.join(" ").replace(/\s+/g, " ").trim();
      if (last && last.isFinal === false) on({ type: "partial", text });
      else finalText = text;
    };
    r.onerror = (e) =>
      on({ type: "error", code: e.error === "not-allowed" || e.error === "service-not-allowed" ? "denied" : e.error === "no-speech" ? "no_speech" : e.error === "language-not-supported" ? "language" : "failed" });
    r.onend = () => {
      if (finalText) on({ type: "final", text: finalText });
      on({ type: "end_of_speech" });
    };
    try {
      r.start();
    } catch {
      on({ type: "error", code: "failed" });
    }
    return {
      stop: () => r.stop(),
      cancel: () => {
        finalText = "";
        r.onresult = null;
        r.stop();
      },
    };
  }
}

type Voice = { lang: string; localService?: boolean };

export class BrowserTts implements TextToSpeech {
  readonly name = "browser";
  private voice(lang: Lang, o: SpeechOpts): SpeechSynthesisVoice | undefined {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
    const all = window.speechSynthesis.getVoices() as (SpeechSynthesisVoice & Voice)[];
    return voiceFor(o.onDeviceOnly ? all.filter((v) => v.localService === true) : all, lang);
  }
  available(lang: Lang, o: SpeechOpts) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    return !!this.voice(lang, o) || (!o.onDeviceOnly && lang === "en");
  }
  speak(text: string, lang: Lang, o: SpeechOpts & { rate: number; onEnd?: () => void }) {
    if (!this.available(lang, o)) return false;
    const s = window.speechSynthesis;
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = SPEECH_LANG[lang];
    const v = this.voice(lang, o);
    if (v) u.voice = v;
    u.rate = o.rate;
    u.onend = () => o.onEnd?.();
    u.onerror = () => o.onEnd?.();
    s.speak(u);
    return true;
  }
  cancel() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }
}

/** Recorded transcripts for tests: each open() plays the next line as partial, final, end_of_speech. */
export class MockStt implements SpeechToText {
  readonly name = "mock";
  constructor(private lines: string[]) {}
  async available() {
    return true;
  }
  open(_lang: Lang, on: (e: SttEvent) => void): SttStream {
    const line = this.lines.shift() ?? "";
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      on({ type: "partial", text: line.split(" ").slice(0, 2).join(" ") });
      on({ type: "final", text: line });
      on({ type: "end_of_speech" });
    });
    return { stop() {}, cancel: () => void (live = false) };
  }
}

export class MockTts implements TextToSpeech {
  readonly name = "mock";
  spoken: { text: string; lang: Lang; rate: number }[] = [];
  available() {
    return true;
  }
  speak(text: string, lang: Lang, o: { rate: number; onEnd?: () => void }) {
    this.spoken.push({ text, lang, rate: o.rate });
    o.onEnd?.();
    return true;
  }
  cancel() {}
}

/** A paid adapter: needs paid activation (owner approval, DPA, budget, evaluation on the voice set). Disabled. */
export type PaidName = "sarvam" | "deepgram" | "google" | "azure";
const refused = (name: string) => new Error(`${name} speech needs paid activation and is disabled`);

export class PaidSttStub implements SpeechToText {
  constructor(readonly name: PaidName) {}
  async available() {
    return false;
  }
  open(): SttStream {
    throw refused(this.name);
  }
}

export class PaidTtsStub implements TextToSpeech {
  constructor(readonly name: PaidName) {}
  available() {
    return false;
  }
  speak(): boolean {
    throw refused(this.name);
  }
  cancel() {}
}

export const PAID = ["sarvam", "deepgram", "google", "azure"] as const;

/** The engines the server named (GET /patient/voice/options speech). A paid name is never selected: typing instead. */
export function pickEngines(names: { stt: string; tts: string }): { stt: SpeechToText | null; tts: TextToSpeech | null } {
  const stt = names.stt === "browser" ? new BrowserStt() : null;
  const tts = names.tts === "browser" ? new BrowserTts() : null;
  return { stt, tts };
}
