// P5.3 (8.5, 8.6), texts and speech for results.tsx: every patient result screen can be read aloud and ends with plain next steps.
// Read aloud is the browser's own speech (SpeakButton, voice/voice.tsx) with on-device voices only, so the words of a
// result never leave the device; where the device has no voice for the language the button says so. Next steps are
// fixed, plain lines (no advice is generated). The result screens: Which Doctor and the Voice Health Assistant answer
// (whichDoctor/WhichDoctor.tsx, its next steps come with the answer), a saved report's results
// (reports/SavedReports.tsx), the booking confirmation (Visits.tsx), and Ask MedBridge (AskView.tsx, read aloud since
// M9). Telugu and Hindi are drafts a human reviewer checks before real patient use. No em or en dashes.
import { type Lang, pick, type T3 } from "../../shell/i18n";

export const RESULT_TEXT = Object.freeze({
  next: ["Next steps", "తదుపరి దశలు", "अगले कदम"],
  bookedCal: ["Add the visit to your calendar so you do not miss it.", "మర్చిపోకుండా ఈ అపాయింట్‌మెంట్‌ను మీ క్యాలెండర్‌లో చేర్చండి.", "यह मुलाक़ात न भूलें, इसे अपने कैलेंडर में जोड़ें।"],
  bookedBring: ["Keep your recent reports and your medicines list ready to show the doctor.", "మీ ఇటీవలి రిపోర్టులు, మందుల జాబితాను డాక్టర్‌కు చూపించడానికి సిద్ధంగా ఉంచుకోండి.", "अपनी हाल की रिपोर्ट और दवाइयों की सूची डॉक्टर को दिखाने के लिए तैयार रखें।"],
  bookedChange: ["To change or cancel, open the visit in Visits.", "మార్చడానికి లేదా రద్దు చేయడానికి, విజిట్స్‌లో ఆ అపాయింట్‌మెంట్‌ను తెరవండి.", "बदलने या रद्द करने के लिए, विज़िट में वह मुलाक़ात खोलें।"],
  reportShow: ["Show this report to your doctor at your next visit.", "మీ తదుపరి అపాయింట్‌మెంట్‌లో ఈ రిపోర్ట్‌ను డాక్టర్‌కు చూపించండి.", "अगली मुलाक़ात में यह रिपोर्ट अपने डॉक्टर को दिखाएँ।"],
  reportAsk: ["Ask your doctor about any value outside its range.", "పరిధి బయట ఉన్న ఏ విలువ గురించైనా మీ డాక్టర్‌ను అడగండి.", "अपनी सीमा से बाहर किसी भी मान के बारे में अपने डॉक्टर से पूछें।"],
  reportBook: ["Need a doctor? Book Appointment on Home.", "డాక్టర్ కావాలా? హోమ్‌లో అపాయింట్‌మెంట్ బుక్ చేయండి.", "डॉक्टर चाहिए? होम पर अपॉइंटमेंट बुक करें।"],
} satisfies Record<string, T3>);

export type ResultKey = keyof typeof RESULT_TEXT;
export const rst = (lang: Lang, k: ResultKey): string => pick(RESULT_TEXT[k], lang);

export const BOOKED_NEXT: readonly ResultKey[] = Object.freeze(["bookedCal", "bookedBring", "bookedChange"] as ResultKey[]);
export const REPORT_NEXT: readonly ResultKey[] = Object.freeze(["reportShow", "reportAsk", "reportBook"] as ResultKey[]);

/** What a result screen reads aloud: its lines in screen order, then the next steps under their heading. */
export function resultSpeech(lang: Lang, lines: readonly string[], next: readonly string[]): string {
  const said = lines.map((s) => s.trim()).filter(Boolean);
  if (next.length) said.push(`${rst(lang, "next")}: ${next.join(" ")}`);
  return said.join(". ").replace(/\.\./g, ".");
}
