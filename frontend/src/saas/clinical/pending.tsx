// UAT fix 2026-12-19 (owner items 1, 2 and 6, doctor workspace): every press in the visit shows at once that
// it is working, cannot be sent twice while it is, and ends with a clear result line. Kept local to
// src/saas/clinical on purpose: track B builds the shared pending-button helper in src/saas/ui/, and the
// integrator can move these callers onto it later (same idea: a synchronous ref guard, then state).
import { useCallback, useRef, useState } from "react";
import { type Lang, pick, type T3 } from "../shell/i18n";

export const PEND_TEXT = Object.freeze({
  wait: ["Please wait", "దయచేసి ఆగండి", "कृपया रुकें"],
  saving: ["Saving the draft", "డ్రాఫ్ట్ సేవ్ అవుతోంది", "ड्राफ़्ट सेव हो रहा है"],
  saved: ["Draft saved at {time}.", "డ్రాఫ్ట్ {time}కి సేవ్ అయింది.", "ड्राफ़्ट {time} पर सेव हुआ।"],
  notSaved: ["The draft was not saved: {reason}", "డ్రాఫ్ట్ సేవ్ కాలేదు: {reason}", "ड्राफ़्ट सेव नहीं हुआ: {reason}"],
  signing: ["Signing the note", "నోట్‌పై సంతకం అవుతోంది", "नोट पर हस्ताक्षर हो रहे हैं"],
  signed: ["Note signed.", "నోట్‌పై సంతకం అయింది.", "नोट पर हस्ताक्षर हो गए।"],
  codeCheck: ["Checking the code", "కోడ్ తనిఖీ అవుతోంది", "कोड जाँचा जा रहा है"],
  adding: ["Adding", "జోడిస్తోంది", "जोड़ा जा रहा है"],
  added: ["Added to the care plan.", "కేర్ ప్లాన్‌లో చేర్చారు.", "केयर प्लान में जोड़ा गया।"],
  already: ["This follow-up is already on the care plan.", "ఈ ఫాలో-అప్ ఇప్పటికే కేర్ ప్లాన్‌లో ఉంది.", "यह फ़ॉलो-अप पहले से केयर प्लान में है।"],
  remove: ["Remove", "తీసివేయండి", "हटाएँ"],
  removeOne: ["Remove {title}", "{title} తీసివేయండి", "{title} हटाएँ"],
  removed: ["Removed from the care plan.", "కేర్ ప్లాన్ నుంచి తీసివేశారు.", "केयर प्लान से हटाया गया।"],
  lockedNote: [
    "You can remove a follow-up until you sign the note. After signing it stays on the signed note; amend the note to change it.",
    "నోట్‌పై సంతకం చేసే వరకు ఫాలో-అప్‌ను తీసివేయవచ్చు. సంతకం తర్వాత అది సంతకం చేసిన నోట్‌లోనే ఉంటుంది; మార్చాలంటే నోట్‌ను సవరించండి.",
    "नोट पर हस्ताक्षर करने तक आप फ़ॉलो-अप हटा सकते हैं। हस्ताक्षर के बाद यह हस्ताक्षरित नोट पर रहता है; बदलने के लिए नोट में संशोधन करें।",
  ],
  consentSaved: ["The patient's yes is saved.", "పేషెంట్ అంగీకారం సేవ్ అయింది.", "मरीज़ की हाँ सेव हो गई।"],
  transcriptReady: ["The conversation is written out.", "సంభాషణ రాసి ఉంచారు.", "बातचीत लिख ली गई है।"],
  draftReady: ["The note draft is ready. Check every line.", "నోట్ డ్రాఫ్ట్ సిద్ధం. ప్రతి లైన్ చూడండి.", "नोट का ड्राफ़्ट तैयार है। हर पंक्ति जाँचें।"],
  noteOpened: ["The note is open. Write it below.", "నోట్ తెరిచారు. కింద రాయండి.", "नोट खुल गया है। नीचे लिखें।"],
  recordingStopped: ["Recording stopped and the transcript deleted.", "రికార్డింగ్ ఆపారు, ట్రాన్స్‌క్రిప్ట్ తొలగించారు.", "रिकॉर्डिंग रोकी गई और ट्रांसक्रिप्ट हटाया गया।"],
  amendOpened: ["The amendment is open. Change what is needed, then sign it.", "సవరణ తెరిచారు. అవసరమైనది మార్చి, సంతకం చేయండి.", "संशोधन खुल गया है। ज़रूरी बदलाव करके हस्ताक्षर करें।"],
  rxSaved: ["Prescription saved.", "ప్రిస్క్రిప్షన్ సేవ్ అయింది.", "पर्चा सेव हो गया।"],
  rxSigned: ["Prescription signed.", "ప్రిస్క్రిప్షన్‌పై సంతకం అయింది.", "पर्चे पर हस्ताक्षर हो गए।"],
  rxPdf: ["The PDF is downloaded.", "PDF డౌన్‌లోడ్ అయింది.", "PDF डाउनलोड हो गई।"],
  rxChecked: ["Safety checks done.", "భద్రతా తనిఖీలు పూర్తయ్యాయి.", "सुरक्षा जाँच पूरी हुई।"],
  rxWithdrawn: ["Prescription withdrawn.", "ప్రిస్క్రిప్షన్ ఉపసంహరించారు.", "पर्चा वापस लिया गया।"],
  rxReplaceOpen: ["A newer version is open. Change it, then sign it.", "కొత్త వెర్షన్ తెరిచారు. మార్చి, సంతకం చేయండి.", "नया संस्करण खुल गया है। बदलकर हस्ताक्षर करें।"],
  entrySaved: ["Saved to this visit.", "ఈ సందర్శనలో సేవ్ అయింది.", "इस मुलाक़ात में सेव हुआ।"],
  finishing: ["Finishing the visit", "సందర్శన ముగుస్తోంది", "मुलाक़ात पूरी हो रही है"],
  scribeOff: [
    "The AI Medical Scribe is not available on this MedBridge site yet, so nothing was recorded or written out. Write the note yourself in step 3.",
    "ఈ MedBridge సైట్‌లో AI మెడికల్ స్క్రైబ్ ఇంకా అందుబాటులో లేదు, కాబట్టి ఏదీ రికార్డ్ చేయలేదు, రాయలేదు. స్టెప్ 3లో నోట్ మీరే రాయండి.",
    "इस MedBridge साइट पर AI मेडिकल स्क्राइब अभी उपलब्ध नहीं है, इसलिए कुछ रिकॉर्ड या लिखा नहीं गया। स्टेप 3 में नोट ख़ुद लिखें।",
  ],
  writeMyself: ["Write the note myself", "నోట్ నేనే రాస్తాను", "नोट मैं ख़ुद लिखूँगा"],
} as const satisfies Record<string, T3>);
export type PendKey = keyof typeof PEND_TEXT;

export function pt(lang: Lang, k: PendKey, vars: Record<string, string | number> = {}): string {
  let s = pick(PEND_TEXT[k], lang) || PEND_TEXT[k][0];
  for (const [n, v] of Object.entries(vars)) s = s.split(`{${n}}`).join(String(v));
  return s;
}

/**
 * One action at a time for a screen. `start` is checked against a ref, not state, so a double click that
 * lands before React re-renders is still refused (state alone let the second click through: nine follow-ups).
 */
export function usePending() {
  const ref = useRef<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const start = useCallback((key: string) => {
    if (ref.current !== null) return false;
    ref.current = key;
    setPending(key);
    return true;
  }, []);
  const end = useCallback(() => {
    ref.current = null;
    setPending(null);
  }, []);
  return { pending, start, end };
}

/** A plain-styled button of the visit that shows it is working (label, aria-busy) and is off while any action runs. */
export function PendButton({ k, pending, lang, className, onClick, disabled, testId, children, waitLabel, type = "button" }: { k: string; pending: string | null; lang: Lang; className: string; onClick?: () => void; disabled?: boolean; testId?: string; children: React.ReactNode; waitLabel?: string; type?: "button" | "submit" }) {
  const mine = pending === k;
  return (
    <button type={type} className={className} disabled={disabled || pending !== null} aria-busy={mine || undefined} onClick={onClick} data-testid={testId} data-pending={mine ? "1" : undefined}>
      {mine ? <span className="inline-flex items-center gap-2"><Spinner />{waitLabel ?? pt(lang, "wait")}</span> : children}
    </button>
  );
}

export function Spinner() {
  return <span aria-hidden="true" className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
}
