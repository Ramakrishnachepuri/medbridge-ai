// M9 UI-2 (owner mockup 14 Dec 2026, remaining gaps): the words added by the tablet menu, the doctor
// schedule table, the clinic chart's low-data state, the family summary and the Reminders tile. Kept in
// its own file so it never collides with dashText.ts (edited by the parity work). English is the
// reference; Telugu and Hindi were written with AI help and are NOT reviewed by a translator (the
// workspace shows the AI-written note whenever they are in use). ui2.test.ts checks every key.
import { type Lang, pick, type T3 } from "./i18n";

export const UI2_TEXT = Object.freeze({
  menuShow: ["Show menu names", "మెనూ పేర్లు చూపించండి", "मेनू के नाम दिखाएँ"],
  menuHide: ["Hide menu names", "మెనూ పేర్లు దాచండి", "मेनू के नाम छिपाएँ"],
  schedTable: ["Visits coming up", "రాబోయే సందర్శనలు", "आने वाली मुलाक़ातें"],
  nextChip: ["Next", "తదుపరి", "अगला"],
  weekNone: ["No visits booked this week yet. New bookings appear here as they come in.", "ఈ వారం ఇంకా సందర్శనలు బుక్ కాలేదు. కొత్త బుకింగ్‌లు రాగానే ఇక్కడ కనిపిస్తాయి.", "इस हफ़्ते अभी कोई मुलाक़ात बुक नहीं हुई। नई बुकिंग आते ही यहाँ दिखेंगी।"],
  weekOne: ["1 visit this week: {a} in clinic, {b} by video.", "ఈ వారం 1 సందర్శన: క్లినిక్‌లో {a}, వీడియోలో {b}.", "इस हफ़्ते 1 मुलाक़ात: क्लिनिक में {a}, वीडियो से {b}।"],
  weekMany: ["{n} visits this week: {a} in clinic, {b} by video.", "ఈ వారం {n} సందర్శనలు: క్లినిక్‌లో {a}, వీడియోలో {b}.", "इस हफ़्ते {n} मुलाक़ातें: क्लिनिक में {a}, वीडियो से {b}।"],
  weekLow: ["Only a few visits so far, so each bar shows its number.", "ఇప్పటివరకు కొన్ని సందర్శనలే ఉన్నాయి, అందుకే ప్రతి బార్ మీద దాని సంఖ్య ఉంది.", "अभी तक कुछ ही मुलाक़ातें हैं, इसलिए हर बार पर उसकी संख्या लिखी है।"],
  today: ["Today", "ఈ రోజు", "आज"],
  linkedSince: ["Sharing with you since {d}", "{d} నుండి మీతో పంచుకుంటున్నారు", "{d} से आपसे साझा कर रहे हैं"],
  carePlanRow: ["Care plan and timeline", "కేర్ ప్లాన్, టైమ్‌లైన్", "देखभाल योजना और टाइमलाइन"],
  carePlanOpen: ["Open", "తెరవండి", "खोलें"],
  reminders: ["Reminders", "రిమైండర్లు", "रिमाइंडर"],
  remindersSub: ["Turn medicine reminders on or off", "మందుల రిమైండర్లు ఆన్ లేదా ఆఫ్ చేయండి", "दवा के रिमाइंडर चालू या बंद करें"],
} satisfies Record<string, T3>);

export type Ui2Key = keyof typeof UI2_TEXT;
export const tu = (lang: Lang, k: Ui2Key, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((s, [k2, v]) => s.split(`{${k2}}`).join(String(v)), pick(UI2_TEXT[k], lang));

/** The week line under the clinic chart: total, in clinic and by video (all real counts). */
export function weekLine(lang: Lang, a: number, b: number): string {
  const n = a + b;
  return n === 0 ? tu(lang, "weekNone") : tu(lang, n === 1 ? "weekOne" : "weekMany", { n, a, b });
}

/** A week counts as low data when its busiest day has 3 visits or fewer (bars get their numbers). */
export const lowData = (max: number) => max > 0 && max <= 3;
