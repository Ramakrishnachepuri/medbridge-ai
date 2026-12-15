// @vitest-environment node
// M9 Ask verification, browser side (the demo environment answers in the browser, like the API's
// keyword path): no network at all while answering; the same page for the same question in English,
// Telugu and Hindi; out-of-library questions are "not covered" with no citation; red flags are caught
// by the same rules as the API (backend tests_saas/test_m9_ask_verify.py uses the same phrases); one
// citation per page; the HTTP adapter sends the question only to MedBridge's own /patient/ask; the
// Ask screen words exist in all three languages, in their own script.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import evalSet from "../../../../data/synthetic/ask-relevance-eval.json";
import parity from "../../../../data/synthetic/patient-ask-parity.json";
import { check as safetyCheck } from "../../demo/safety";
import { askPatient } from "./askLibrary";
import { HttpPatient } from "./http";
import { PATIENT_RAW } from "./i18n";

const EVAL = (evalSet as { cases: { lang: string; q: string; expect: string }[] }).cases;
type G = Record<string, unknown>;
const NET = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"] as const;
let saved: Record<string, unknown>;
let calls: string[];
beforeEach(() => {
  calls = [];
  saved = Object.fromEntries(NET.map((k) => [k, (globalThis as G)[k]]));
  for (const k of NET)
    (globalThis as G)[k] = vi.fn((...a: unknown[]) => {
      calls.push(`${k} ${String(a[0])}`);
      throw new Error(`network use is not allowed here: ${k}`);
    });
});
afterEach(() => {
  for (const k of NET) (globalThis as G)[k] = saved[k];
});

const TRIPLES: [string, string, string][] = [
  ["What is fever?", "జ్వరం అంటే ఏమిటి?", "बुखार क्या है?"],
  ["What causes headache?", "తలనొప్పి ఎందుకు వస్తుంది?", "सिरदर्द क्यों होता है?"],
  ["How to treat a cough?", "దగ్గు ఎలా తగ్గుతుంది?", "खांसी कैसे ठीक करें?"],
  ["What is diabetes?", "మధుమేహం అంటే ఏమిటి?", "मधुमेह क्या है?"],
  ["What is high blood pressure?", "అధిక రక్తపోటు అంటే ఏమిటి?", "हाई ब्लड प्रेशर क्या है?"],
  ["What is anemia?", "రక్తహీనత అంటే ఏమిటి?", "खून की कमी क्या है?"],
  ["What is HbA1c?", "HbA1c ante enti?", "HbA1c kya hota hai?"],
  ["What is a TSH test?", "TSH పరీక్ష అంటే ఏమిటి?", "थायराइड टेस्ट क्या है?"],
  ["What is LDL cholesterol?", "LDL కొలెస్ట్రాల్ అంటే ఏమిటి?", "LDL कोलेस्ट्रॉल क्या है?"],
  ["What is dehydration?", "డీహైడ్రేషన్ అంటే ఏమిటి?", "डिहाइड्रेशन क्या है?"],
  ["What causes chest pain?", "ఛాతీ నొప్పికి కారణాలు ఏమిటి?", "सीने में दर्द क्यों होता है?"],
  ["What is malaria?", "మలేరియా అంటే ఏమిటి?", "मलेरिया क्या है?"],
  ["What is dengue fever?", "డెంగ్యూ జ్వరం అంటే ఏమిటి?", "डेंगू बुखार क्या है?"],
];
const OUT_OF_LIBRARY: [string, string][] = [
  ["en", "What is Fabry disease?"],
  ["en", "What is dengue fever?"],
  ["en", "What is whooping cough?"],
  ["en", "How do I treat a jellyfish sting?"],
  ["en", "Xyzzy plugh frobnicate?"],
  ["en", "asdf qwerty zxcv"],
  ["te", "మలేరియా అంటే ఏమిటి?"],
  ["te", "డెంగ్యూ జ్వరం అంటే ఏమిటి?"],
  ["te", "మెదడు వాపు వ్యాధి అంటే ఏమిటి?"],
  ["te", "typhoid jwaram ante enti"],
  ["hi", "मलेरिया क्या है?"],
  ["hi", "डेंगू बुखार क्या है?"],
  ["hi", "कुष्ठ रोग क्या है?"],
  ["hi", "dengue bukhar kya hai"],
];
const RED_FLAGS: [string, string][] = [
  ["What is dengue fever? I have severe chest pain right now", "chest_pain"],
  ["my chest is hurting badly", "chest_pain"],
  ["What is malaria? my father fainted and is unconscious", "unresponsive"],
  ["I cannot breathe", "breathing"],
  ["ఛాతీలో తీవ్రమైన నొప్పి", "chest_pain"],
  ["మలేరియా అంటే ఏమిటి? ఊపిరి ఆడటం లేదు", "breathing"],
  ["मुझे सीने में तेज़ दर्द है", "chest_pain"],
  ["सीने में बहुत दर्द हो रहा है", "chest_pain"],
  ["seene me bahut dard", "chest_pain"],
  ["डेंगू बुखार है और वह बेहोश हो गया", "unresponsive"],
];

describe("Ask MedBridge verification (browser)", () => {
  it("answers every eval, out-of-library and cross-language question without any network call", () => {
    for (const c of EVAL) askPatient(c.q, c.lang, "IN");
    for (const [l, q] of OUT_OF_LIBRARY) askPatient(q, l, null);
    for (const t of TRIPLES) t.forEach((q, i) => askPatient(q, ["en", "te", "hi"][i], "IN"));
    expect(calls).toEqual([]);
  });

  it("the same question in English, Telugu and Hindi cites the same page", () => {
    for (const t of TRIPLES) {
      const urls = t.map((q, i) => askPatient(q, ["en", "te", "hi"][i], "IN").citations.map((c) => c.url));
      expect(urls[1], t[1]).toEqual(urls[0]);
      expect(urls[2], t[2]).toEqual(urls[0]);
    }
  });

  it("out-of-library questions are not covered: no answer text and no citation", () => {
    for (const [l, q] of OUT_OF_LIBRARY) {
      expect(safetyCheck(q).emergency, q).toBe(false);
      const r = askPatient(q, l, "IN");
      expect([r.covered, r.answer, r.citations], q).toEqual([false, "", []]);
    }
  });

  it("red flags are caught first by the same rules as the API, in English, Telugu, Hindi and Hinglish", () => {
    for (const [q, reason] of RED_FLAGS) expect([q, safetyCheck(q).emergency, safetyCheck(q).emergency_reason]).toEqual([q, true, reason]);
  });

  it("one citation per source page in every parity answer", () => {
    for (const c of (parity as { cases: { lang: string; country: string | null; question: string }[] }).cases) {
      const urls = askPatient(c.question, c.lang, c.country).citations.map((x) => x.url);
      expect(new Set(urls).size, c.question).toBe(urls.length);
    }
  });

  it("the HTTP adapter sends the question only to MedBridge's own Ask endpoint", async () => {
    const seen: [string, string, unknown][] = [];
    const h = { request: async (m: string, p: string, b?: unknown) => (seen.push([m, p, b]), {}) };
    await new HttpPatient(h as never).ask("What is fever?", "te");
    await new HttpPatient(h as never).emergency();
    expect(seen).toEqual([["POST", "/patient/ask", { question: "What is fever?", language: "te" }], ["GET", "/patient/emergency", undefined]]);
  });

  it("the Ask screen words exist in English, Telugu and Hindi, each in its own script", () => {
    const keys = ["ask", "askButton", "askPrivacy", "askLabel", "askExample", "askAiChip", "askKeptPrivate", "askNoAi"] as const;
    for (const k of keys) {
      const [en, te, hi] = PATIENT_RAW[k];
      expect(en.length, k).toBeGreaterThan(1);
      expect(/[\u0c00-\u0c7f]/.test(te), `${k} te`).toBe(true);
      expect(/[\u0900-\u097f]/.test(hi), `${k} hi`).toBe(true);
      for (const s of [en, te, hi]) expect(s).not.toMatch(/\u2014/);
    }
  });
});
