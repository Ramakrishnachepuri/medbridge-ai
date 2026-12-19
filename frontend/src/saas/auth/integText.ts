// M10 INTEG: words for the sign-in and calendar settings (passkeys, Google Calendar, the video room link).
// English, Telugu and Hindi for every line (Telugu and Hindi need a human review before real patients).
import type { Lang } from "../shell/i18n";

type T3 = readonly [en: string, te: string, hi: string];

export const INTEG_TEXT = Object.freeze({
  open: ["Sign-in and calendar", "సైన్ ఇన్, క్యాలెండర్", "साइन इन और कैलेंडर"],
  title: ["Sign-in and calendar settings", "సైన్ ఇన్, క్యాలెండర్ సెట్టింగ్‌లు", "साइन इन और कैलेंडर सेटिंग"],
  close: ["Close", "మూసివేయండి", "बंद करें"],
  loading: ["Loading...", "లోడ్ అవుతోంది...", "लोड हो रहा है..."],
  failed: ["Something did not work. Please try again.", "ఏదో పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", "कुछ काम नहीं किया। कृपया फिर से कोशिश करें।"],
  // passkeys
  pkTitle: ["Passkeys", "పాస్‌కీలు", "पासकी"],
  pkExplain: [
    "A passkey lets you sign in with this phone or computer's screen lock (fingerprint, face or PIN). Do not add one on a phone you share with others.",
    "పాస్‌కీతో ఈ ఫోన్ లేదా కంప్యూటర్ స్క్రీన్ లాక్ (వేలిముద్ర, ముఖం లేదా PIN) తో సైన్ ఇన్ చేయవచ్చు. ఇతరులతో పంచుకునే ఫోన్‌లో దీన్ని జోడించవద్దు.",
    "पासकी से आप इस फ़ोन या कंप्यूटर के स्क्रीन लॉक (फ़िंगरप्रिंट, चेहरा या PIN) से साइन इन कर सकते हैं। जो फ़ोन दूसरों के साथ बाँटते हैं, उस पर इसे न जोड़ें।",
  ],
  pkNone: ["No passkey yet.", "ఇంకా పాస్‌కీ లేదు.", "अभी कोई पासकी नहीं है।"],
  pkAdd: ["Add a passkey", "పాస్‌కీ జోడించండి", "पासकी जोड़ें"],
  pkAdded: ["Passkey added. You can use it next time you sign in.", "పాస్‌కీ జోడించబడింది. తదుపరి సైన్ ఇన్‌లో వాడవచ్చు.", "पासकी जुड़ गई। अगली बार साइन इन में इसे इस्तेमाल कर सकते हैं।"],
  pkRemove: ["Remove", "తీసివేయండి", "हटाएँ"],
  pkRemoved: ["Passkey removed.", "పాస్‌కీ తీసివేయబడింది.", "पासकी हटा दी गई।"],
  pkAddedOn: ["Added {date}", "{date} న జోడించారు", "{date} को जोड़ी गई"],
  pkLast: ["You cannot remove your only second step. Add an authenticator app or another passkey first.", "మీ ఏకైక రెండవ దశను తీసివేయలేరు. ముందుగా ఆథెంటికేటర్ యాప్ లేదా మరో పాస్‌కీ జోడించండి.", "आप अपना इकलौता दूसरा चरण नहीं हटा सकते। पहले ऑथेंटिकेटर ऐप या दूसरी पासकी जोड़ें।"],
  pkLabel: ["Passkey on this device", "ఈ పరికరంలో పాస్‌కీ", "इस डिवाइस पर पासकी"],
  pkCancelled: ["The passkey was not added. Nothing was changed.", "పాస్‌కీ జోడించలేదు. ఏదీ మారలేదు.", "पासकी नहीं जुड़ी। कुछ नहीं बदला।"],
  // Google Calendar (doctors)
  calTitle: ["Google Calendar", "Google క్యాలెండర్", "Google कैलेंडर"],
  calExplain: [
    "MedBridge adds each booked visit to a separate MedBridge calendar in your Google account, with no patient name or health detail, and hides slots when you are busy. Patients are never invited by Google.",
    "MedBridge ప్రతి బుక్ చేసిన సందర్శనను మీ Google ఖాతాలో వేరే MedBridge క్యాలెండర్‌లో, రోగి పేరు లేదా ఆరోగ్య వివరం లేకుండా జోడిస్తుంది, మీరు బిజీగా ఉన్నప్పుడు స్లాట్‌లను దాచుతుంది. Google రోగులను ఎప్పుడూ ఆహ్వానించదు.",
    "MedBridge हर बुक की गई विज़िट को आपके Google खाते में एक अलग MedBridge कैलेंडर में जोड़ता है, बिना मरीज़ के नाम या सेहत की जानकारी के, और आपके व्यस्त समय के स्लॉट छिपा देता है। Google मरीज़ों को कभी न्योता नहीं भेजता।",
  ],
  calConnected: ["Connected", "కలిసింది", "जुड़ा हुआ"],
  calNot: ["Not connected", "కలపలేదు", "नहीं जुड़ा"],
  calConnect: ["Connect Google Calendar", "Google క్యాలెండర్ కలపండి", "Google कैलेंडर जोड़ें"],
  calDisconnect: ["Disconnect", "విడదీయండి", "हटाएँ"],
  calDisconnected: ["Google Calendar is disconnected. MedBridge asked Google to end its access.", "Google క్యాలెండర్ విడదీయబడింది. యాక్సెస్ ముగించమని MedBridge Google ను కోరింది.", "Google कैलेंडर हट गया। MedBridge ने Google से अपनी पहुँच ख़त्म करने को कहा।"],
  calReconnectNeeded: [
    "Google stopped MedBridge's access to your calendar, so new visits are not being added to it. Please reconnect Google Calendar.",
    "Google మీ క్యాలెండర్‌కు MedBridge యాక్సెస్‌ను ఆపింది, కాబట్టి కొత్త సందర్శనలు అందులో చేరడం లేదు. దయచేసి Google క్యాలెండర్‌ను మళ్లీ కలపండి.",
    "Google ने आपके कैलेंडर तक MedBridge की पहुँच रोक दी है, इसलिए नई विज़िट उसमें नहीं जुड़ रहीं। कृपया Google कैलेंडर फिर से जोड़ें।",
  ],
  calReconnect: ["Reconnect Google Calendar", "Google క్యాలెండర్ మళ్లీ కలపండి", "Google कैलेंडर फिर से जोड़ें"],
  calMeetOn: ["Video visits get a Google Meet link.", "వీడియో సందర్శనలకు Google Meet లింక్ వస్తుంది.", "वीडियो विज़िट को Google Meet लिंक मिलता है।"],
  // the doctor's own video room link ($0 fallback)
  roomTitle: ["Your video room link", "మీ వీడియో రూమ్ లింక్", "आपका वीडियो रूम लिंक"],
  roomExplain: [
    "When MedBridge has no Google Meet link for a video visit, your patient joins this room. Use your own Google Meet, Zoom, Microsoft Teams or Whereby room with a waiting room turned on. It is shown only to the people of the visit, from 10 minutes before the start.",
    "వీడియో సందర్శనకు MedBridge వద్ద Google Meet లింక్ లేనప్పుడు, మీ రోగి ఈ రూమ్‌లో చేరతారు. వెయిటింగ్ రూమ్ ఆన్ చేసిన మీ సొంత Google Meet, Zoom, Microsoft Teams లేదా Whereby రూమ్ వాడండి. ఇది సందర్శనలోని వారికే, మొదలయ్యే 10 నిమిషాల ముందు నుండి కనిపిస్తుంది.",
    "जब किसी वीडियो विज़िट के लिए MedBridge के पास Google Meet लिंक नहीं होता, तो आपका मरीज़ इस रूम में जुड़ता है। वेटिंग रूम चालू करके अपना Google Meet, Zoom, Microsoft Teams या Whereby रूम इस्तेमाल करें। यह सिर्फ़ विज़िट के लोगों को, शुरू होने से 10 मिनट पहले से दिखता है।",
  ],
  roomSaved: ["Saved: a {host} room", "సేవ్ చేశారు: {host} రూమ్", "सेव किया गया: {host} रूम"],
  roomNone: ["No room link saved.", "రూమ్ లింక్ సేవ్ చేయలేదు.", "कोई रूम लिंक सेव नहीं है।"],
  roomField: ["Room link (https)", "రూమ్ లింక్ (https)", "रूम लिंक (https)"],
  roomSave: ["Save link", "లింక్ సేవ్ చేయండి", "लिंक सेव करें"],
  roomRemove: ["Remove link", "లింక్ తీసివేయండి", "लिंक हटाएँ"],
  roomBad: [
    "Please paste the https link of your own Google Meet, Zoom, Microsoft Teams or Whereby room.",
    "దయచేసి మీ సొంత Google Meet, Zoom, Microsoft Teams లేదా Whereby రూమ్ యొక్క https లింక్ పేస్ట్ చేయండి.",
    "कृपया अपने Google Meet, Zoom, Microsoft Teams या Whereby रूम का https लिंक पेस्ट करें।",
  ],
  roomNote: ["A new link is used for visits booked after you save it.", "కొత్త లింక్ మీరు సేవ్ చేసిన తర్వాత బుక్ అయిన సందర్శనలకు వాడబడుతుంది.", "नया लिंक सेव करने के बाद बुक हुई विज़िट के लिए इस्तेमाल होता है।"],
} satisfies Record<string, T3>);

export type IntegKey = keyof typeof INTEG_TEXT;
const IDX: Record<Lang, 0 | 1 | 2> = { en: 0, te: 1, hi: 2 };
export const it3 = (lang: Lang, k: IntegKey, vars: Record<string, string> = {}): string => INTEG_TEXT[k][IDX[lang]].replace(/\{(\w+)\}/g, (_, v: string) => vars[v] ?? "");
