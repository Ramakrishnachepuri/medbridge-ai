// wire-ux (2.13): the words of the doctor's "Files shared with you" section (SharedFiles.tsx) in English, Telugu and
// Hindi. Telugu and Hindi are drafts a native reviewer checks before real use. No em or en dashes (a unit test checks).
import { type Lang, pick, type T3 } from "../shell/i18n";
import { fmtDay } from "../shell/format";
import { folderName } from "../records/text";
import type { SharedDoc } from "./types";

export const SF = Object.freeze({
  title: ["Files shared with you", "మీతో పంచుకున్న ఫైళ్లు", "आपके साथ साझा की गई फ़ाइलें"],
  lead: [
    "Patients chose these files from their health records library and shared them with you, with their consent, until the date shown. Each time you open a file it is recorded in the patient's access history.",
    "రోగులు తమ ఆరోగ్య రికార్డుల లైబ్రరీ నుండి ఈ ఫైళ్లను ఎంచుకుని, తమ అంగీకారంతో, చూపిన తేదీ వరకు మీతో పంచుకున్నారు. మీరు ప్రతిసారి ఫైల్ తెరిచినప్పుడు అది రోగి యాక్సెస్ చరిత్రలో నమోదవుతుంది.",
    "मरीज़ों ने अपनी स्वास्थ्य रिकॉर्ड लाइब्रेरी से ये फ़ाइलें चुनकर, अपनी सहमति से, दिखाई गई तारीख तक आपके साथ साझा की हैं। हर बार फ़ाइल खोलने पर यह मरीज़ के एक्सेस इतिहास में दर्ज होता है।",
  ],
  empty: [
    "No files are shared with you right now. When a patient shares files from their library, they appear here.",
    "ప్రస్తుతం మీతో ఏ ఫైళ్లూ పంచుకోలేదు. రోగి తన లైబ్రరీ నుండి ఫైళ్లు పంచుకున్నప్పుడు అవి ఇక్కడ కనిపిస్తాయి.",
    "अभी आपके साथ कोई फ़ाइल साझा नहीं है। जब कोई मरीज़ अपनी लाइब्रेरी से फ़ाइलें साझा करेगा, वे यहाँ दिखेंगी।",
  ],
  aPatient: ["A patient", "ఒక రోగి", "एक मरीज़"],
  until: ["Shared until {date}", "{date} వరకు పంచుకున్నారు", "{date} तक साझा"],
  files: ["{n} files", "{n} ఫైళ్లు", "{n} फ़ाइलें"],
  oneFile: ["1 file", "1 ఫైల్", "1 फ़ाइल"],
  untitled: ["Untitled file", "పేరు లేని ఫైల్", "बिना नाम की फ़ाइल"],
  open: ["Open", "తెరవండి", "खोलें"],
  openName: ["Open {name}", "{name} తెరవండి", "{name} खोलें"],
  download: ["Download", "డౌన్‌లోడ్", "डाउनलोड"],
  downloadName: ["Download {name}", "{name} డౌన్‌లోడ్ చేయండి", "{name} डाउनलोड करें"],
  close: ["Close the file", "ఫైల్ మూసివేయండి", "फ़ाइल बंद करें"],
  refresh: ["Check again", "మళ్లీ చూడండి", "फिर से देखें"],
  gone: [
    "This file is no longer shared with you. The patient may have stopped sharing it.",
    "ఈ ఫైల్ ఇప్పుడు మీతో పంచుకోబడలేదు. రోగి పంచుకోవడం ఆపి ఉండవచ్చు.",
    "यह फ़ाइल अब आपके साथ साझा नहीं है। हो सकता है मरीज़ ने साझा करना बंद कर दिया हो।",
  ],
  failed: ["The shared files could not be loaded. Please check again.", "పంచుకున్న ఫైళ్లు లోడ్ కాలేదు. దయచేసి మళ్లీ చూడండి.", "साझा फ़ाइलें लोड नहीं हो सकीं। कृपया फिर से देखें।"],
  next: [
    "Next step: open a file before the visit, then start the consultation from Schedule.",
    "తదుపరి దశ: అపాయింట్‌మెంట్ ముందు ఫైల్ తెరిచి చూడండి, తర్వాత షెడ్యూల్ నుండి సంప్రదింపు ప్రారంభించండి.",
    "अगला कदम: मुलाक़ात से पहले फ़ाइल खोलकर देखें, फिर शेड्यूल से परामर्श शुरू करें।",
  ],
} satisfies Record<string, T3>);

export type SfKey = keyof typeof SF;

export const sft = (lang: Lang, k: SfKey, vars: Record<string, string | number> = {}): string =>
  pick(SF[k], lang).replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));

/** The file's own name or folder, its date and its size, for one row. */
export function docLine(lang: Lang, d: SharedDoc): string {
  const folder = d.folder_key ? folderName(lang, { kind: "system", system_key: d.folder_key, name: "" }) : "";
  const date = d.doc_date ? fmtDay(d.doc_date) : fmtDay(d.uploaded_at);
  const kb = d.bytes >= 1048576 ? `${(d.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(d.bytes / 1024))} KB`;
  return [folder, date, d.hospital, kb].filter(Boolean).join(", ");
}
