// M10-LEGACY: the words of "Records on this device" (records the first MedBridge app keeps on this device).
// English, Telugu and Hindi; Telugu and Hindi are drafts a human reviewer checks before real patient use.
// Plain words, no technical terms, no em or en dashes (i18nParity.test.ts checks every entry).
import { type Lang, pick, type T3 } from "../shell/i18n";

export const LEGACY = Object.freeze({
  row: ["Records on this device", "ఈ పరికరంలోని రికార్డులు", "इस डिवाइस के रिकॉर्ड"],
  rowSub: ["Saved by the first MedBridge app", "మొదటి MedBridge యాప్ సేవ్ చేసినవి", "पहले MedBridge ऐप ने सेव किए"],
  homeTitle: ["Records found on this device", "ఈ పరికరంలో రికార్డులు ఉన్నాయి", "इस डिवाइस पर रिकॉर्ड मिले"],
  homeLine: [
    "The first MedBridge app saved records on this device. They are not in your account yet.",
    "మొదటి MedBridge యాప్ ఈ పరికరంలో రికార్డులు సేవ్ చేసింది. అవి ఇంకా మీ ఖాతాలో లేవు.",
    "पहले MedBridge ऐप ने इस डिवाइस पर रिकॉर्ड सेव किए हैं। वे अभी आपके खाते में नहीं हैं।",
  ],
  homeOpen: ["See what to do", "ఏమి చేయాలో చూడండి", "क्या करना है, देखें"],
  found: [
    "This device has records from the first MedBridge app: {p} people, {r} reports and {m} medicines. They are kept only on this device and are not in your account.",
    "ఈ పరికరంలో మొదటి MedBridge యాప్ రికార్డులు ఉన్నాయి: {p} మంది, {r} రిపోర్టులు, {m} మందులు. అవి ఈ పరికరంలో మాత్రమే ఉన్నాయి, మీ ఖాతాలో లేవు.",
    "इस डिवाइस पर पहले MedBridge ऐप के रिकॉर्ड हैं: {p} लोग, {r} रिपोर्ट और {m} दवाएँ। वे सिर्फ़ इसी डिवाइस पर हैं, आपके खाते में नहीं।",
  ],
  safe: [
    "Nothing here changes or deletes them. They stay on this device whatever you choose.",
    "ఇక్కడ ఏదీ వాటిని మార్చదు లేదా తొలగించదు. మీరు ఏది ఎంచుకున్నా అవి ఈ పరికరంలోనే ఉంటాయి.",
    "यहाँ कुछ भी उन्हें बदलता या हटाता नहीं है। आप जो भी चुनें, वे इसी डिवाइस पर रहते हैं।",
  ],
  step1: ["1. Save a backup file", "1. బ్యాకప్ ఫైల్ సేవ్ చేయండి", "1. बैकअप फ़ाइल सेव करें"],
  step1Line: [
    "Saves the same backup file the first app makes. It stays on this device; nothing is uploaded.",
    "మొదటి యాప్ చేసే బ్యాకప్ ఫైల్‌నే సేవ్ చేస్తుంది. అది ఈ పరికరంలోనే ఉంటుంది; ఏదీ అప్‌లోడ్ చేయము.",
    "पहला ऐप जो बैकअप फ़ाइल बनाता है, वही सेव होती है। वह इसी डिवाइस पर रहती है; कुछ भी अपलोड नहीं होता।",
  ],
  download: ["Download my records", "నా రికార్డులు డౌన్‌లోడ్ చేయండి", "मेरे रिकॉर्ड डाउनलोड करें"],
  downloaded: ["Backup file saved on this device.", "బ్యాకప్ ఫైల్ ఈ పరికరంలో సేవ్ అయింది.", "बैकअप फ़ाइल इस डिवाइस पर सेव हो गई।"],
  readFailed: [
    "The records on this device could not be read. Nothing was changed. Please try again.",
    "ఈ పరికరంలోని రికార్డులు చదవలేకపోయాం. ఏదీ మార్చలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.",
    "इस डिवाइस के रिकॉर्ड पढ़े नहीं जा सके। कुछ नहीं बदला। कृपया फिर कोशिश करें।",
  ],
  step2: ["2. Add them to your account (optional)", "2. వాటిని మీ ఖాతాలో జోడించండి (మీ ఇష్టం)", "2. उन्हें अपने खाते में जोड़ें (आपकी मर्ज़ी)"],
  step2Line: [
    "Only if you want. You choose the person and tick what to add. Anything already added is never added twice.",
    "మీకు కావాలంటే మాత్రమే. వ్యక్తిని ఎంచుకుని, ఏమి జోడించాలో మీరే టిక్ చేస్తారు. ఇప్పటికే జోడించినది మళ్ళీ జోడించము.",
    "सिर्फ़ अगर आप चाहें। आप व्यक्ति चुनते हैं और जो जोड़ना है उस पर टिक करते हैं। जो पहले जुड़ चुका है, वह दोबारा नहीं जुड़ता।",
  ],
  saveFirst: ["Save the backup file first.", "ముందు బ్యాకప్ ఫైల్ సేవ్ చేయండి.", "पहले बैकअप फ़ाइल सेव करें।"],
  start: ["Choose what to add", "ఏమి జోడించాలో ఎంచుకోండి", "क्या जोड़ना है, चुनें"],
  whose: ["Whose records from this device do you want to add to {name}?", "ఈ పరికరంలోని ఎవరి రికార్డులు {name} కి జోడించాలి?", "इस डिवाइस से किसके रिकॉर्ड {name} में जोड़ने हैं?"],
  consent: [
    "I agree to add the ticked records to the MedBridge account of {name}. The records stay on this device too.",
    "టిక్ చేసిన రికార్డులను {name} MedBridge ఖాతాలో జోడించడానికి నేను అంగీకరిస్తున్నాను. రికార్డులు ఈ పరికరంలో కూడా ఉంటాయి.",
    "मैं टिक किए गए रिकॉर्ड {name} के MedBridge खाते में जोड़ने के लिए सहमत हूँ। रिकॉर्ड इस डिवाइस पर भी रहेंगे।",
  ],
  add: ["Add {n} to my account", "{n} నా ఖాతాలో జోడించండి", "{n} मेरे खाते में जोड़ें"],
  adding: ["Adding {d} of {t}", "{t} లో {d} జోడిస్తున్నాం", "{t} में से {d} जोड़ रहे हैं"],
  stopped: [
    "Adding stopped after {d} of {t}. Nothing on this device changed. Press Try again to add the rest; nothing is added twice.",
    "{t} లో {d} తర్వాత జోడించడం ఆగిపోయింది. ఈ పరికరంలో ఏదీ మారలేదు. మిగతావి జోడించడానికి మళ్ళీ ప్రయత్నించండి నొక్కండి; ఏదీ రెండుసార్లు జోడించము.",
    "{t} में से {d} के बाद जोड़ना रुक गया। इस डिवाइस पर कुछ नहीं बदला। बाकी जोड़ने के लिए फिर कोशिश करें दबाएँ; कुछ भी दो बार नहीं जुड़ता।",
  ],
  retry: ["Try again", "మళ్ళీ ప్రయత్నించండి", "फिर कोशिश करें"],
  done: [
    "Added {r} reports and {m} medicines to {name}. {s} were already in the account. The records are still on this device.",
    "{name} కి {r} రిపోర్టులు, {m} మందులు జోడించాం. {s} ఇప్పటికే ఖాతాలో ఉన్నాయి. రికార్డులు ఈ పరికరంలో ఇంకా ఉన్నాయి.",
    "{name} में {r} रिपोर्ट और {m} दवाएँ जोड़ दीं। {s} पहले से खाते में थीं। रिकॉर्ड अभी भी इस डिवाइस पर हैं।",
  ],
  keepNote: [
    "MedBridge never deletes the records on this device. If you no longer want them here, the first MedBridge app has its own Delete all my data, after you have saved your backup file.",
    "ఈ పరికరంలోని రికార్డులను MedBridge ఎప్పుడూ తొలగించదు. అవి ఇక్కడ వద్దనుకుంటే, బ్యాకప్ ఫైల్ సేవ్ చేసిన తర్వాత మొదటి MedBridge యాప్‌లోని నా మొత్తం డేటా తొలగించండి ఉపయోగించండి.",
    "MedBridge इस डिवाइस के रिकॉर्ड कभी नहीं हटाता। अगर आप उन्हें यहाँ नहीं रखना चाहते, तो बैकअप फ़ाइल सेव करने के बाद पहले MedBridge ऐप का अपना मेरा सारा डेटा हटाएँ इस्तेमाल करें।",
  ],
  // Owner decision D1 (replaced 2026-12-20): the first app is no longer the site root; it stays on this same
  // address at an unlisted page (/records/), reached from here, for its own backup, restore and delete.
  openV1: ["Open the first MedBridge app", "మొదటి MedBridge యాప్ తెరవండి", "पहला MedBridge ऐप खोलें"],
  openV1Line: [
    "It opens the same records on this device, with its own backup file and Delete all my data.",
    "ఇది ఈ పరికరంలోని అవే రికార్డులను తెరుస్తుంది, దాని స్వంత బ్యాకప్ ఫైల్, నా మొత్తం డేటా తొలగించండి తో.",
    "यह इसी डिवाइस के वही रिकॉर्ड खोलता है, अपनी बैकअप फ़ाइल और मेरा सारा डेटा हटाएँ के साथ।",
  ],
  nothing: ["There is nothing for this person that can be added here.", "ఈ వ్యక్తికి ఇక్కడ జోడించగలిగేది ఏమీ లేదు.", "इस व्यक्ति का ऐसा कुछ नहीं है जो यहाँ जोड़ा जा सके।"],
  notAdded: [
    "{n} items are not added, such as a report with no date or no values. They stay on this device and in the backup file.",
    "{n} అంశాలు జోడించము, ఉదాహరణకు తేదీ లేదా విలువలు లేని రిపోర్ట్. అవి ఈ పరికరంలో, బ్యాకప్ ఫైల్‌లో ఉంటాయి.",
    "{n} चीज़ें नहीं जोड़ी जातीं, जैसे बिना तारीख या बिना नतीजों की रिपोर्ट। वे इसी डिवाइस पर और बैकअप फ़ाइल में रहती हैं।",
  ],
  report: ["Report from {date}{lab}, {n} results", "{date} నాటి రిపోర్ట్{lab}, {n} ఫలితాలు", "{date} की रिपोर्ट{lab}, {n} नतीजे"],
  medicine: ["Medicine: {name}", "మందు: {name}", "दवा: {name}"],
  cancel: ["Cancel", "రద్దు చేయండి", "रद्द करें"],
} satisfies Record<string, T3>);

export type LegacyKey = keyof typeof LEGACY;
export function lt(lang: Lang, k: LegacyKey, vars: Record<string, string | number> = {}): string {
  return pick(LEGACY[k], lang).replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v] ?? `{${v}}`));
}
