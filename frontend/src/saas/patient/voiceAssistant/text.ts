// P5.V Voice Health Assistant: the screen's words in English, Telugu and Hindi. Telugu and Hindi are drafts a human
// reviewer checks before real patient use. What the assistant says comes from the server in the person's language.
// No em or en dashes (i18nParity.test.ts).
import { type Lang, pick, type T3 } from "../../shell/i18n";

export const VA = Object.freeze({
  tile: ["Voice assistant", "వాయిస్ అసిస్టెంట్", "वॉइस सहायक"],
  title: ["Voice Health Assistant", "వాయిస్ హెల్త్ అసిస్టెంట్", "वॉइस हेल्थ असिस्टेंट"],
  lead: [
    "Speak or type. I ask a few questions and suggest the kind of doctor and how soon. This is information, not a diagnosis.",
    "మాట్లాడండి లేదా టైప్ చేయండి. కొన్ని ప్రశ్నలు అడిగి, ఏ రకమైన డాక్టర్, ఎంత త్వరగా అనేది సూచిస్తాను. ఇది సమాచారం మాత్రమే, రోగ నిర్ధారణ కాదు.",
    "बोलिए या टाइप कीजिए। मैं कुछ सवाल पूछकर बताऊँगा कि किस तरह के डॉक्टर को और कितनी जल्दी दिखाएँ। यह जानकारी है, निदान नहीं।",
  ],
  speak: ["Tap to speak", "మాట్లాడటానికి నొక్కండి", "बोलने के लिए दबाएँ"],
  listening: ["Listening... tap to stop", "వింటున్నాను... ఆపడానికి నొక్కండి", "सुन रहा हूँ... रोकने के लिए दबाएँ"],
  typeHere: ["Or type here", "లేదా ఇక్కడ టైప్ చేయండి", "या यहाँ टाइप करें"],
  send: ["Send", "పంపండి", "भेजें"],
  replay: ["Say it again", "మళ్ళీ చెప్పండి", "फिर से सुनाएँ"],
  slow: ["Slow speech", "నెమ్మదిగా మాట్లాడు", "धीरे बोलें"],
  readAloud: ["Read answers aloud", "జవాబులను చదివి వినిపించు", "जवाब पढ़कर सुनाएँ"],
  done: ["Done", "అయింది", "हो गया"],
  you: ["You", "మీరు", "आप"],
  assistant: ["Assistant", "అసిస్టెంట్", "सहायक"],
  noMic: [
    "Speaking is not available in this browser. Please type: it works the same way.",
    "ఈ బ్రౌజర్‌లో మాట్లాడటం అందుబాటులో లేదు. దయచేసి టైప్ చేయండి: ఇది అలాగే పనిచేస్తుంది.",
    "इस ब्राउज़र में बोलना उपलब्ध नहीं है। कृपया टाइप करें: यह वैसे ही काम करता है।",
  ],
  noMicPrivate: [
    "To keep your words private, speaking works only where this device can recognise speech itself. Please type here instead.",
    "మీ మాటలు గోప్యంగా ఉండేందుకు, ఈ పరికరమే స్వయంగా మాటను గుర్తించగలిగినప్పుడే మాట్లాడటం పనిచేస్తుంది. దయచేసి ఇక్కడ టైప్ చేయండి.",
    "आपके शब्द निजी रहें, इसलिए बोलना तभी काम करता है जब यह डिवाइस खुद आवाज़ पहचान सके। कृपया यहाँ टाइप करें।",
  ],
  noVoice: ["This device has no voice for this language, so answers are shown as text.", "ఈ పరికరంలో ఈ భాషకు గొంతు లేదు, కాబట్టి జవాబులు అక్షరాలుగా చూపిస్తాం.", "इस डिवाइस में इस भाषा की आवाज़ नहीं है, इसलिए जवाब लिखकर दिखाए जाते हैं।"],
  micDenied: ["The microphone was not allowed. Please type, or allow the microphone in your browser.", "మైక్రోఫోన్‌కు అనుమతి లేదు. దయచేసి టైప్ చేయండి, లేదా బ్రౌజర్‌లో మైక్రోఫోన్‌ను అనుమతించండి.", "माइक्रोफ़ोन की अनुमति नहीं मिली। कृपया टाइप करें, या ब्राउज़र में माइक्रोफ़ोन की अनुमति दें।"],
  micNothing: ["I did not hear anything. Please try again, or type.", "నాకు ఏమీ వినిపించలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి, లేదా టైప్ చేయండి.", "मुझे कुछ सुनाई नहीं दिया। कृपया फिर कोशिश करें, या टाइप करें।"],
  privacy: [
    "MedBridge never receives or stores audio. Only the words you confirm are checked, and they are not saved unless you choose to save a summary.",
    "MedBridge ఆడియోను ఎప్పుడూ అందుకోదు, నిల్వ చేయదు. మీరు నిర్ధారించిన మాటలు మాత్రమే పరిశీలిస్తాం; మీరు సారాంశం సేవ్ చేయాలని ఎంచుకుంటే తప్ప అవి సేవ్ కావు.",
    "MedBridge कभी ऑडियो नहीं लेता और न रखता है। सिर्फ़ आपके पुष्टि किए शब्द जाँचे जाते हैं, और वे तभी सेव होते हैं जब आप सारांश सेव करना चुनें।",
  ],
  privacyTest: [
    "Test account: speaking may use your browser's speech service (in Chrome, Google). Use made-up details only.",
    "టెస్ట్ ఖాతా: మాట్లాడటం మీ బ్రౌజర్ స్పీచ్ సేవను (Chrome లో Google) వాడవచ్చు. కల్పిత వివరాలు మాత్రమే వాడండి.",
    "टेस्ट खाता: बोलने पर आपके ब्राउज़र की स्पीच सेवा (Chrome में Google) इस्तेमाल हो सकती है। सिर्फ़ काल्पनिक जानकारी दें।",
  ],
  privacyReal: ["Speech is recognised on this device only.", "మాటలు ఈ పరికరంలోనే గుర్తించబడతాయి.", "आवाज़ सिर्फ़ इसी डिवाइस पर पहचानी जाती है।"],
  open: ["Open", "తెరవండి", "खोलें"],
  openReports: ["Open my reports", "నా రిపోర్టులు తెరవండి", "मेरी रिपोर्ट खोलें"],
  openMeds: ["Open My Medicines", "నా మందులు తెరవండి", "मेरी दवाइयाँ खोलें"],
  openVisits: ["Open my visits", "నా సందర్శనలు తెరవండి", "मेरी मुलाकातें खोलें"],
  bookDoctor: ["Book a doctor", "డాక్టర్‌ను బుక్ చేయండి", "डॉक्टर बुक करें"],
  seeAnswer: ["See the suggestion and doctors", "సూచన, డాక్టర్లను చూడండి", "सुझाव और डॉक्टर देखें"],
  startAgain: ["Start again", "మళ్ళీ మొదలుపెట్టండి", "फिर से शुरू करें"],
  emTitle: ["This may be an emergency", "ఇది అత్యవసర పరిస్థితి కావచ్చు", "यह आपातकाल हो सकता है"],
  call: ["Call {n}", "{n} కి కాల్ చేయండి", "{n} पर कॉल करें"],
  summaryTitle: ["Summary for your doctor", "మీ డాక్టర్ కోసం సారాంశం", "आपके डॉक्टर के लिए सारांश"],
  summaryConsent: [
    "Save a short written summary of this conversation for my doctor (your words, answers and the suggestion; never audio). You can delete it any time.",
    "ఈ సంభాషణ యొక్క చిన్న లిఖిత సారాంశాన్ని నా డాక్టర్ కోసం సేవ్ చేయండి (మీ మాటలు, జవాబులు, సూచన; ఆడియో ఎప్పుడూ కాదు). దీన్ని ఎప్పుడైనా తొలగించవచ్చు.",
    "इस बातचीत का एक छोटा लिखित सारांश मेरे डॉक्टर के लिए सेव करें (आपके शब्द, जवाब और सुझाव; कभी ऑडियो नहीं)। आप इसे कभी भी हटा सकते हैं।",
  ],
  saveSummary: ["Save summary", "సారాంశం సేవ్ చేయండి", "सारांश सेव करें"],
  deleteSummary: ["Delete summary", "సారాంశం తొలగించండి", "सारांश हटाएँ"],
  summarySaved: ["Saved. Show it to your doctor at the visit.", "సేవ్ అయింది. సందర్శనలో మీ డాక్టర్‌కు చూపించండి.", "सेव हो गया। मुलाकात में अपने डॉक्टर को दिखाएँ।"],
  summaryDeleted: ["The summary was deleted.", "సారాంశం తొలగించబడింది.", "सारांश हटा दिया गया।"],
  notYet: [
    "The suggestion is not available for your account yet: its rules await review by a clinician.",
    "సూచన మీ ఖాతాకు ఇంకా అందుబాటులో లేదు: దీని నియమాలు వైద్యుల సమీక్ష కోసం వేచి ఉన్నాయి.",
    "सुझाव अभी आपके खाते के लिए उपलब्ध नहीं है: इसके नियम डॉक्टर की समीक्षा का इंतज़ार कर रहे हैं।",
  ],
  voiceHook: ["Speak instead", "మాట్లాడి చెప్పండి", "बोलकर बताएँ"],
} satisfies Record<string, T3>);

export type VaKey = keyof typeof VA;

export function vat(lang: Lang, k: VaKey, vars: Record<string, string | number> = {}): string {
  return pick(VA[k], lang).replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));
}
