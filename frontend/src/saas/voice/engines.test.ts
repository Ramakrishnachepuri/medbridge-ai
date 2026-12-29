// @vitest-environment jsdom
// P5.V speech engines with the browser speech APIs mocked: streaming events (partial, final, end of speech), barge-in,
// on-device only for real accounts (processLocally, localService voices), slow speech rate, paid adapters disabled,
// and no network request from any engine (MedBridge never receives audio).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserStt, BrowserTts, MockStt, MockTts, PAID, PaidSttStub, PaidTtsStub, pickEngines, type SttEvent } from "./engines";

type W = Record<string, unknown>;
const w = window as unknown as W;

class FakeRec {
  static last: FakeRec;
  static availability = "available";
  static asked: { langs: string[]; processLocally: boolean }[] = [];
  static available(o: { langs: string[]; processLocally: boolean }) {
    FakeRec.asked.push(o);
    return Promise.resolve(FakeRec.availability);
  }
  lang = "";
  interimResults = false;
  maxAlternatives = 5;
  processLocally?: boolean;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRec.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  emit(text: string, isFinal: boolean) {
    const alt = Object.assign([{ transcript: text }], { isFinal });
    this.onresult?.({ results: [alt] });
  }
}

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  FakeRec.availability = "available";
  FakeRec.asked = [];
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  delete w.webkitSpeechRecognition;
  delete w.SpeechRecognition;
  delete w.speechSynthesis;
  delete w.SpeechSynthesisUtterance;
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled(); // no engine ever sends audio or words over the network
});

describe("BrowserStt", () => {
  it("is unavailable without speech recognition", async () => {
    expect(await new BrowserStt().available("en", { onDeviceOnly: false })).toBe(false);
  });

  it("for a real account needs on-device recognition that is ready, and asks for it with processLocally", async () => {
    w.SpeechRecognition = FakeRec;
    const stt = new BrowserStt();
    expect(await stt.available("te", { onDeviceOnly: true })).toBe(true);
    expect(FakeRec.asked.at(-1)).toEqual({ langs: ["te-IN"], processLocally: true });
    FakeRec.availability = "downloadable"; // would fetch a model: not counted
    expect(await stt.available("hi", { onDeviceOnly: true })).toBe(false);
    const noApi = class extends FakeRec {};
    Object.defineProperty(noApi, "available", { value: undefined });
    w.SpeechRecognition = noApi;
    expect(await stt.available("en", { onDeviceOnly: true })).toBe(false);
    expect(await stt.available("en", { onDeviceOnly: false })).toBe(true); // synthetic test accounts only
  });

  it("streams partial and final words, then end of speech, in the language asked, on the device", () => {
    w.SpeechRecognition = FakeRec;
    const got: SttEvent[] = [];
    new BrowserStt().open("hi", (e) => got.push(e), { onDeviceOnly: true });
    const r = FakeRec.last;
    expect(r.started && r.lang === "hi-IN" && r.interimResults && r.processLocally === true).toBe(true);
    r.emit("मुझे सीने", false);
    r.emit("मुझे सीने में दर्द है", true);
    r.stop();
    expect(got).toEqual([{ type: "partial", text: "मुझे सीने" }, { type: "final", text: "मुझे सीने में दर्द है" }, { type: "end_of_speech" }]);
  });

  it("barge-in (cancel) drops what was heard; errors become plain codes", () => {
    w.SpeechRecognition = FakeRec;
    const got: SttEvent[] = [];
    const s = new BrowserStt().open("en", (e) => got.push(e), { onDeviceOnly: false });
    FakeRec.last.emit("knee pain", true);
    s.cancel();
    expect(got).toEqual([{ type: "end_of_speech" }]);
    expect(FakeRec.last.processLocally).toBeUndefined();
    const errs: SttEvent[] = [];
    new BrowserStt().open("en", (e) => errs.push(e), { onDeviceOnly: false });
    FakeRec.last.onerror?.({ error: "not-allowed" });
    FakeRec.last.onerror?.({ error: "no-speech" });
    FakeRec.last.onerror?.({ error: "language-not-supported" });
    expect(errs).toEqual([{ type: "error", code: "denied" }, { type: "error", code: "no_speech" }, { type: "error", code: "language" }]);
  });
});

describe("BrowserTts", () => {
  const voices = [
    { lang: "te-IN", localService: false, name: "cloud te" },
    { lang: "hi-IN", localService: true, name: "device hi" },
    { lang: "en-IN", localService: true, name: "device en" },
  ];
  let spoken: { text: string; lang: string; rate: number; voice?: { name: string } }[];
  beforeEach(() => {
    spoken = [];
    w.SpeechSynthesisUtterance = class {
      lang = "";
      rate = 1;
      voice?: { name: string };
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    };
    w.speechSynthesis = { getVoices: () => voices, cancel: vi.fn(), speak: (u: { text: string; lang: string; rate: number; voice?: { name: string } }) => spoken.push(u) };
  });

  it("speaks at the slow rate with the device voice of the language", () => {
    const tts = new BrowserTts();
    expect(tts.speak("धीरे बोलिए", "hi", { onDeviceOnly: true, rate: 0.75 })).toBe(true);
    expect(spoken[0]).toMatchObject({ text: "धीरे बोलिए", lang: "hi-IN", rate: 0.75 });
    expect(spoken[0].voice?.name).toBe("device hi");
  });

  it("for a real account uses on-device voices only (a cloud voice would send the words away)", () => {
    const tts = new BrowserTts();
    expect(tts.available("te", { onDeviceOnly: true })).toBe(false);
    expect(tts.speak("నమస్కారం", "te", { onDeviceOnly: true, rate: 1 })).toBe(false);
    expect(tts.available("te", { onDeviceOnly: false })).toBe(true); // synthetic test accounts only
    expect(spoken).toEqual([]);
  });
});

describe("mock and paid adapters", () => {
  it("the mock plays recorded lines and records what is spoken", async () => {
    const got: SttEvent[] = [];
    new MockStt(["నాకు జ్వరం ఉంది"]).open("te", (e) => got.push(e));
    await Promise.resolve();
    expect(got.map((e) => e.type)).toEqual(["partial", "final", "end_of_speech"]);
    const t = new MockTts();
    t.speak("hello", "en", { rate: 0.75 });
    expect(t.spoken).toEqual([{ text: "hello", lang: "en", rate: 0.75 }]);
  });

  it("paid adapters are never available, refuse to run and are never picked", async () => {
    for (const n of PAID) {
      expect(await new PaidSttStub(n).available()).toBe(false);
      expect(() => new PaidSttStub(n).open()).toThrow(/needs paid activation/);
      expect(new PaidTtsStub(n).available()).toBe(false);
      expect(() => new PaidTtsStub(n).speak()).toThrow(/needs paid activation/);
      expect(pickEngines({ stt: n, tts: n })).toEqual({ stt: null, tts: null });
    }
    const b = pickEngines({ stt: "browser", tts: "browser" });
    expect(b.stt?.name).toBe("browser");
    expect(b.tts?.name).toBe("browser");
  });
});
