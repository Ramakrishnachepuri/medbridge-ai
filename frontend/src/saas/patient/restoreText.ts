// Words for the M9 restored screens (medicines, voice, doctor-visit questions, profiles, data rights).
// Strings that v1.1.1 already had are reused from app/i18n/strings.ts (v1) by key, so the Telugu and
// Hindi stay the same as the original app. New strings are here in English, Telugu and Hindi. Telugu
// and Hindi are AI-written and not yet reviewed by a medical or legal translator (the screens say so).
// Rules: plain words, no technical terms, no em dashes. restoreText.test.ts checks every key.
import { type Key, tr } from "../../app/i18n/strings";
import type { Lang } from "./types";

type Entry = Record<Lang, string>;
export const RT = {
  meds_title: { en: "Medicines", te: "మందులు", hi: "दवाएँ" },
  meds_not_shared: { en: "Medicines are not shared with you. Ask them to share it if you need it.", te: "మందుల వివరాలు మీతో పంచుకోలేదు. అవసరమైతే పంచుకోమని అడగండి.", hi: "दवाओं की जानकारी आपके साथ साझा नहीं है। ज़रूरत हो तो साझा करने को कहें।" },
  meds_from_doctor: { en: "From a doctor's signed prescription. Only the doctor can change it.", te: "డాక్టర్ సంతకం చేసిన ప్రిస్క్రిప్షన్ నుంచి. డాక్టర్ మాత్రమే మార్చగలరు.", hi: "डॉक्टर के साइन किए पर्चे से। सिर्फ़ डॉक्टर बदल सकते हैं।" },
  meds_read_on_phone: { en: "Read from a prescription photo on this device and checked by you", te: "ఈ పరికరంలో ప్రిస్క్రిప్షన్ ఫోటో నుంచి చదివి, మీరు సరిచూశారు", hi: "इसी डिवाइस पर पर्चे की फ़ोटो से पढ़ा गया और आपने जाँचा" },
  meds_deleted: { en: "Medicine removed from the list.", te: "మందు జాబితా నుంచి తీసేశాం.", hi: "दवा सूची से हटा दी गई।" },
  rem_on: { en: "Remind me in MedBridge", te: "MedBridge లో నాకు గుర్తు చేయండి", hi: "MedBridge में मुझे याद दिलाएँ" },
  rem_off: { en: "Stop MedBridge reminders", te: "MedBridge రిమైండర్లు ఆపండి", hi: "MedBridge रिमाइंडर बंद करें" },
  rem_is_on: { en: "MedBridge reminders are on. You see them under Updates (the bell) when you open MedBridge.", te: "MedBridge రిమైండర్లు ఆన్‌లో ఉన్నాయి. MedBridge తెరిచినప్పుడు అప్‌డేట్స్ (గంట గుర్తు) లో కనిపిస్తాయి.", hi: "MedBridge रिमाइंडर चालू हैं। MedBridge खोलने पर अपडेट (घंटी) में दिखेंगे।" },
  rem_saved_on: { en: "Reminders turned on.", te: "రిమైండర్లు ఆన్ చేశాం.", hi: "रिमाइंडर चालू कर दिए।" },
  rem_saved_off: { en: "Reminders turned off.", te: "రిమైండర్లు ఆఫ్ చేశాం.", hi: "रिमाइंडर बंद कर दिए।" },
  rem_note: { en: "Reminders say only that it is time for a medicine, never its name, so they are safe on a shared phone. No text messages are sent.", te: "రిమైండర్లు మందు సమయం అయిందని మాత్రమే చెబుతాయి, పేరు చెప్పవు, కాబట్టి పంచుకునే ఫోన్‌లో కూడా సురక్షితం. ఎలాంటి SMS పంపము.", hi: "रिमाइंडर सिर्फ़ इतना बताते हैं कि दवा का समय हो गया, दवा का नाम नहीं, इसलिए साझा फ़ोन पर भी सुरक्षित हैं। कोई SMS नहीं भेजा जाता।" },
  info_unavailable: { en: "Medicine information is not available right now. Please try again later.", te: "మందుల సమాచారం ఇప్పుడు అందుబాటులో లేదు. కాసేపాగి మళ్ళీ ప్రయత్నించండి.", hi: "दवा की जानकारी अभी उपलब्ध नहीं है। थोड़ी देर बाद फिर कोशिश करें।" },
  info_saved_copy: { en: "The medicine websites did not answer, so this is a saved copy.", te: "మందుల వెబ్‌సైట్లు స్పందించలేదు, అందుకే ఇది సేవ్ చేసిన కాపీ.", hi: "दवा की वेबसाइटों ने जवाब नहीं दिया, इसलिए यह सहेजी गई कॉपी है।" },
  info_live: { en: "Looked up just now.", te: "ఇప్పుడే చూశాం.", hi: "अभी देखा गया।" },
  info_name_only: { en: "Only the medicine name is looked up, never your name or details.", te: "మందు పేరు మాత్రమే వెతుకుతాం, మీ పేరు లేదా వివరాలు కాదు.", hi: "सिर्फ़ दवा का नाम खोजा जाता है, आपका नाम या जानकारी कभी नहीं।" },
  times_shown: { en: "Times", te: "సమయాలు", hi: "समय" },
  prof_title: { en: "Profiles", te: "ప్రొఫైల్స్", hi: "प्रोफ़ाइल" },
  prof_intro: { en: "Your own profile, and family profiles you look after for people without their own MedBridge account, like a parent without a phone or a child. Each person's records are kept apart.", te: "మీ స్వంత ప్రొఫైల్, మరియు సొంత MedBridge ఖాతా లేని వారి కోసం మీరు చూసుకునే కుటుంబ ప్రొఫైల్స్ (ఫోన్ లేని తల్లిదండ్రులు, పిల్లలు). ప్రతి ఒక్కరి రికార్డులు వేరుగా ఉంటాయి.", hi: "आपकी अपनी प्रोफ़ाइल, और उन लोगों की परिवार प्रोफ़ाइल जिनका अपना MedBridge खाता नहीं है, जैसे बिना फ़ोन वाले माता-पिता या बच्चे। हर व्यक्ति के रिकॉर्ड अलग रहते हैं।" },
  prof_add_dep: { en: "Add a family profile", te: "కుటుంబ ప్రొఫైల్ జోడించండి", hi: "परिवार प्रोफ़ाइल जोड़ें" },
  prof_add_self: { en: "Make my own profile", te: "నా స్వంత ప్రొఫైల్ తయారుచేయండి", hi: "अपनी प्रोफ़ाइल बनाएँ" },
  prof_saved: { en: "Profile saved.", te: "ప్రొఫైల్ సేవ్ అయింది.", hi: "प्रोफ़ाइल सेव हो गई।" },
  prof_you: { en: "You", te: "మీరు", hi: "आप" },
  prof_look_after: { en: "You look after this profile", te: "ఈ ప్రొఫైల్‌ను మీరు చూసుకుంటారు", hi: "यह प्रोफ़ाइल आप संभालते हैं" },
  prof_or_age: { en: "Or the age, if you do not know the date of birth", te: "లేదా పుట్టిన తేదీ తెలియకపోతే వయస్సు", hi: "या उम्र, अगर जन्म की तारीख नहीं पता" },
  prof_dob_wins: { en: "When both are given, the date of birth is used.", te: "రెండూ ఇస్తే, పుట్టిన తేదీనే వాడతాం.", hi: "दोनों देने पर जन्म की तारीख ही ली जाती है।" },
  prof_in_india: { en: "Lives in India (doctor visits online are only for people in India)", te: "భారత్‌లో ఉంటారు (ఆన్‌లైన్ డాక్టర్ విజిట్లు భారత్‌లో ఉన్నవారికే)", hi: "भारत में रहते हैं (ऑनलाइन डॉक्टर विज़िट सिर्फ़ भारत में रहने वालों के लिए)" },
  prof_first_title: { en: "Make your profile to start", te: "మొదలుపెట్టడానికి మీ ప్రొఫైల్ తయారుచేయండి", hi: "शुरू करने के लिए अपनी प्रोफ़ाइल बनाएँ" },
  prof_first_intro: { en: "Your records start empty. Only you decide who can see them.", te: "మీ రికార్డులు ఖాళీగా మొదలవుతాయి. వాటిని ఎవరు చూడాలో మీరే నిర్ణయిస్తారు.", hi: "आपके रिकॉर्ड ख़ाली से शुरू होते हैं। कौन देख सकता है, यह सिर्फ़ आप तय करते हैं।" },
  prof_showing: { en: "Showing records for", te: "ఎవరి రికార్డులు చూపిస్తున్నాం", hi: "किसके रिकॉर्ड दिख रहे हैं" },
  prof_whose: { en: "Whose profile is this?", te: "ఇది ఎవరి ప్రొఫైల్?", hi: "यह किसकी प्रोफ़ाइल है?" },
  prof_mine: { en: "Me", te: "నేను", hi: "मैं" },
  prof_dependent: { en: "Someone I look after, who has no account", te: "నేను చూసుకునే, ఖాతా లేని వ్యక్తి", hi: "कोई जिसे मैं संभालता हूँ, जिसका खाता नहीं है" },
  lang_note: { en: "", te: "తెలుగు పాఠం AI సహాయంతో రాసింది, ఇంకా ఎవరూ సరిచూడలేదు.", hi: "हिन्दी पाठ AI की मदद से लिखा गया है, अभी किसी ने जाँचा नहीं है।" },
} satisfies Record<string, Entry>;
export type RKey = keyof typeof RT;

export function rt(lang: Lang, key: RKey, vars?: Record<string, string | number>): string {
  let s = (RT[key] as Entry)[lang] || (RT[key] as Entry).en;
  for (const [k, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
/** A v1.1.1 string, same words as the original app. */
export const v1 = (lang: Lang, key: Key, vars?: Record<string, string | number>) => tr(key, lang, vars);
