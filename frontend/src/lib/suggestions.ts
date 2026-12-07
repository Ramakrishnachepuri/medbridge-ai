// Suggested questions, shown in the selected language. The English text is the key the recorded
// answers are stored under, so a tapped Telugu or Hindi chip finds the same recorded answer.
// Telugu and Hindi wording written with AI help, not reviewed by a medical translator.
import type { Lang } from "./types";

export const SUGGESTIONS: Record<Lang, string>[] = [
  { en: "What does HbA1c measure?", te: "HbA1c పరీక్ష ఏమి కొలుస్తుంది?", hi: "HbA1c टेस्ट क्या मापता है?" },
  {
    en: "What is LDL cholesterol and why is it called bad?",
    te: "LDL కొలెస్ట్రాల్ అంటే ఏమిటి, దాన్ని చెడు కొలెస్ట్రాల్ అని ఎందుకు అంటారు?",
    hi: "LDL कोलेस्ट्रॉल क्या है और इसे बुरा क्यों कहते हैं?",
  },
  { en: "What does a TSH test check?", te: "TSH పరీక్ష ఏమి చూస్తుంది?", hi: "TSH टेस्ट क्या जाँचता है?" },
  { en: "What does eGFR tell me about my kidneys?", te: "eGFR నా కిడ్నీల గురించి ఏమి చెబుతుంది?", hi: "eGFR मेरे गुर्दों के बारे में क्या बताता है?" },
  { en: "How should I prepare for a cholesterol test?", te: "కొలెస్ట్రాల్ పరీక్షకు ఎలా సిద్ధం కావాలి?", hi: "कोलेस्ट्रॉल टेस्ट की तैयारी कैसे करूँ?" },
  { en: "What is ferritin?", te: "ఫెరిటిన్ అంటే ఏమిటి?", hi: "फ़ेरिटिन क्या है?" },
];

export const suggestionsFor = (lang: Lang) => SUGGESTIONS.map((s) => s[lang] || s.en);

const norm = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();

/** The English suggestion a question matches in any language, or null. */
export function suggestionInEnglish(question: string): string | null {
  const n = norm(question);
  for (const s of SUGGESTIONS) for (const text of Object.values(s)) if (norm(text) === n) return s.en;
  return null;
}
