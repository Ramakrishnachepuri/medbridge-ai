// Browser speech fakes for the M9 parity specs (no microphone or speaker on CI): speechSynthesis records
// what is spoken and in which language; nothing is played.
import type { Page } from "@playwright/test";

export type Spoken = { spoken: { text: string; lang: string }[]; cancelled: number };

export async function fakeSpeaker(page: Page, voices: string[] = ["en-IN", "te-IN", "hi-IN"]) {
  await page.addInitScript((voices: string[]) => {
    const log: Spoken = { spoken: [], cancelled: 0 };
    (window as unknown as { __speech: Spoken }).__speech = log;
    const list = voices.map((lang) => ({ lang, name: `Fake ${lang}`, default: false, localService: true, voiceURI: lang }));
    const synth = {
      speaking: false,
      getVoices: () => list,
      speak(u: { text: string; lang: string }) {
        log.spoken.push({ text: u.text, lang: u.lang });
        this.speaking = true;
      },
      cancel() {
        log.cancelled += 1;
        this.speaking = false;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    class Utterance {
      text: string;
      lang = "";
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }
    (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = Utterance;
  }, voices);
}

export const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __speech: Spoken }).__speech);

/** Every request to a host other than this machine is refused and recorded (no data may leave). */
export async function blockOutbound(page: Page): Promise<string[]> {
  const tried: string[] = [];
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(u.hostname) || u.protocol === "data:" || u.protocol === "blob:") return route.fallback();
    tried.push(route.request().url());
    return route.abort();
  });
  return tried;
}
