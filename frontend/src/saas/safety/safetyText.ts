// WS2 (owner UAT 2026-12-31, N1.4 and 15.1): the one concise safety line. Every screen that needs a health safety
// line takes its words from here, so the old repeated "Educational only, not medical advice" banners cannot come
// back one copy at a time. Workspace screens add the emergency numbers of the confirmed country next to it
// (patient/emergency.ts emergencyEdu); the public pages (home page, sign-in, policies) use the general emergency
// sentence, because no country is known there. English is the reference; Telugu and Hindi were written with AI
// help and await a native speaker's review. No em or en dashes.
import { type Lang, pick, type T3 } from "../shell/i18n";

/** The safety sentence itself (no emergency number). */
export const SAFETY_TEXT: T3 = [
  "MedBridge explains health information and does not replace a doctor.",
  "MedBridge ఆరోగ్య సమాచారాన్ని వివరిస్తుంది, డాక్టర్‌కు బదులు కాదు.",
  "MedBridge स्वास्थ्य जानकारी समझाता है, डॉक्टर की जगह नहीं लेता।",
];
/** The emergency sentence where no country is known (public pages). */
export const PUBLIC_EMERGENCY: T3 = [
  "In an emergency call your local emergency number.",
  "అత్యవసర పరిస్థితిలో మీ స్థానిక అత్యవసర నంబర్‌కు కాల్ చేయండి.",
  "आपात स्थिति में अपने स्थानीय आपातकालीन नंबर पर कॉल करें।",
];

export const safetyText = (lang: Lang): string => pick(SAFETY_TEXT, lang);
/** The full public line: the safety sentence and the general emergency sentence. */
export const publicSafetyLine = (lang: Lang): string => `${pick(SAFETY_TEXT, lang)} ${pick(PUBLIC_EMERGENCY, lang)}`;
