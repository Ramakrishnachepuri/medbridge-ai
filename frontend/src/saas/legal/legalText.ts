// M10 final (UI track): the Terms of Use and the Privacy Notice of the MedBridge SaaS, in plain words, in
// English, Telugu and Hindi. English is the reference. These are drafts for the owner's legal review: that is
// said in docs/legal/TERMS-DRAFT.md and PRIVACY-DRAFT.md (made from this file by scripts/legal-drafts.ts), never
// on the screens. Telugu and Hindi were written with AI help and need a human translator before real patients.
// Every sentence describes what MedBridge does today (patient/restoreText.ts pv_*, the landing page, the delete
// flow). No compliance claim, no em or en dash, no technical words (legal.test.ts checks with the copy rules).
import { type Lang, pick, type T3 } from "../shell/i18n";

export type LegalDoc = "terms" | "privacy";
export const LEGAL_DOCS: readonly LegalDoc[] = ["terms", "privacy"];

export interface LegalSection {
  id: string;
  h: T3;
  p: readonly T3[];
}
export interface LegalText {
  title: T3;
  updated: T3;
  intro: T3;
  preview: T3;
  sections: readonly LegalSection[];
}

/** The date both texts were last changed (shown as words, the same day in every language). */
export const LEGAL_VERSION = "2026-12-18";
const UPDATED: T3 = ["Last updated: 18 December 2026", "చివరిగా మార్చిన తేదీ: 18 డిసెంబర్ 2026", "पिछला बदलाव: 18 दिसंबर 2026"];
const PREVIEW: T3 = [
  "MedBridge is in preview and open by invitation only. The preview uses made-up people and data. Please do not enter real health information.",
  "MedBridge ఇప్పుడు ప్రివ్యూలో ఉంది, ఆహ్వానం ఉన్నవారికి మాత్రమే. ప్రివ్యూలో కల్పిత వ్యక్తులు, కల్పిత డేటా మాత్రమే ఉంటాయి. దయచేసి నిజమైన ఆరోగ్య వివరాలు నమోదు చేయకండి.",
  "MedBridge अभी प्रीव्यू में है और केवल निमंत्रण से खुलता है। प्रीव्यू में सिर्फ़ काल्पनिक लोग और डेटा हैं। कृपया असली स्वास्थ्य जानकारी न डालें।",
];

export const TERMS: LegalText = {
  title: ["Terms of Use", "వినియోగ నిబంధనలు", "उपयोग की शर्तें"],
  updated: UPDATED,
  intro: [
    "These terms explain how you may use MedBridge. Please read them. By signing in, you agree to them.",
    "MedBridge ను మీరు ఎలా ఉపయోగించవచ్చో ఈ నిబంధనలు వివరిస్తాయి. దయచేసి చదవండి. సైన్ ఇన్ చేస్తే, మీరు వీటికి ఒప్పుకున్నట్లే.",
    "ये शर्तें बताती हैं कि आप MedBridge का उपयोग कैसे कर सकते हैं। कृपया इन्हें पढ़ें। साइन इन करके आप इन्हें मानते हैं।",
  ],
  preview: PREVIEW,
  sections: [
    {
      id: "what",
      h: ["What MedBridge is", "MedBridge అంటే ఏమిటి", "MedBridge क्या है"],
      p: [
        [
          "MedBridge helps patients, families, doctors and clinics keep health records, book visits and share information in one place.",
          "రోగులు, కుటుంబాలు, డాక్టర్లు, క్లినిక్‌లు ఆరోగ్య రికార్డులు ఉంచుకోవడానికి, సందర్శనలు బుక్ చేయడానికి, సమాచారం పంచుకోవడానికి MedBridge ఒకే చోట సహాయం చేస్తుంది.",
          "MedBridge मरीज़ों, परिवारों, डॉक्टरों और क्लिनिकों को एक ही जगह स्वास्थ्य रिकॉर्ड रखने, मुलाक़ात बुक करने और जानकारी साझा करने में मदद करता है।",
        ],
        [
          "Health information in MedBridge is for learning. It is not medical advice and it does not replace your doctor.",
          "MedBridge లోని ఆరోగ్య సమాచారం తెలుసుకోవడానికి మాత్రమే. ఇది వైద్య సలహా కాదు, మీ డాక్టర్‌కు బదులు కాదు.",
          "MedBridge की स्वास्थ्य जानकारी सीखने के लिए है। यह चिकित्सा सलाह नहीं है और आपके डॉक्टर की जगह नहीं लेती।",
        ],
      ],
    },
    {
      id: "emergency",
      h: ["In an emergency", "అత్యవసర పరిస్థితిలో", "आपातकाल में"],
      p: [
        [
          "MedBridge is not an emergency service. If you or someone near you needs urgent help, call your local emergency number or go to the nearest hospital. Do not wait for a reply in MedBridge.",
          "MedBridge అత్యవసర సేవ కాదు. మీకు లేదా మీ దగ్గర ఎవరికైనా వెంటనే సహాయం కావాలంటే, మీ ప్రాంత అత్యవసర నంబర్‌కు కాల్ చేయండి లేదా దగ్గరి ఆసుపత్రికి వెళ్ళండి. MedBridge లో సమాధానం కోసం ఎదురుచూడకండి.",
          "MedBridge आपातकालीन सेवा नहीं है। अगर आपको या आपके पास किसी को तुरंत मदद चाहिए, तो अपने इलाक़े के आपातकालीन नंबर पर कॉल करें या पास के अस्पताल जाएँ। MedBridge में जवाब का इंतज़ार न करें।",
        ],
      ],
    },
    {
      id: "account",
      h: ["Your account", "మీ ఖాతా", "आपका खाता"],
      p: [
        [
          "Keep your password and sign-in codes to yourself. If you think someone else used your account, sign out on your other devices from your profile and tell your clinic straight away.",
          "మీ పాస్‌వర్డ్, సైన్ ఇన్ కోడ్‌లను ఎవరికీ చెప్పకండి. మీ ఖాతాను వేరెవరైనా వాడారని అనిపిస్తే, మీ ప్రొఫైల్ నుంచి ఇతర పరికరాల్లో సైన్ అవుట్ చేసి, వెంటనే మీ క్లినిక్‌కు చెప్పండి.",
          "अपना पासवर्ड और साइन इन कोड किसी को न बताएँ। अगर लगे कि किसी और ने आपका खाता इस्तेमाल किया है, तो अपनी प्रोफ़ाइल से दूसरे डिवाइस पर साइन आउट करें और तुरंत अपने क्लिनिक को बताएँ।",
        ],
      ],
    },
    {
      id: "records",
      h: ["Your records and who sees them", "మీ రికార్డులు, వాటిని ఎవరు చూస్తారు", "आपके रिकॉर्ड और उन्हें कौन देखता है"],
      p: [
        [
          "You decide which family members can see your records, and what they can see. Sharing stays off until you turn it on. A doctor sees your records only for a visit you booked or a permission you gave.",
          "మీ రికార్డులను ఏ కుటుంబ సభ్యులు చూడవచ్చో, ఏమి చూడవచ్చో మీరే నిర్ణయిస్తారు. మీరు ఆన్ చేసే వరకు పంచుకోవడం ఆఫ్‌లోనే ఉంటుంది. మీరు బుక్ చేసిన సందర్శన కోసం లేదా మీరు ఇచ్చిన అనుమతి కోసం మాత్రమే డాక్టర్ మీ రికార్డులు చూస్తారు.",
          "कौन से परिवार वाले आपके रिकॉर्ड देख सकते हैं और क्या देख सकते हैं, यह आप तय करते हैं। जब तक आप चालू न करें, साझा करना बंद रहता है। डॉक्टर आपके रिकॉर्ड सिर्फ़ आपकी बुक की गई मुलाक़ात या आपकी दी गई अनुमति के लिए देखते हैं।",
        ],
      ],
    },
    {
      id: "doctors",
      h: ["Doctors and clinics", "డాక్టర్లు, క్లినిక్‌లు", "डॉक्टर और क्लिनिक"],
      p: [
        [
          "Doctors and clinics who use MedBridge are responsible for their own medical advice, notes and prescriptions. Visit times, fees and places are set by each clinic.",
          "MedBridge ఉపయోగించే డాక్టర్లు, క్లినిక్‌లు తమ వైద్య సలహాలు, నోట్స్, ప్రిస్క్రిప్షన్లకు తామే బాధ్యులు. సందర్శన సమయాలు, ఫీజులు, స్థలాలు ప్రతి క్లినిక్ నిర్ణయిస్తుంది.",
          "MedBridge इस्तेमाल करने वाले डॉक्टर और क्लिनिक अपनी चिकित्सा सलाह, नोट्स और पर्चों के लिए खुद ज़िम्मेदार हैं। मुलाक़ात का समय, फ़ीस और जगह हर क्लिनिक तय करता है।",
        ],
        [
          "The AI Medical Scribe is used only after the patient agrees. A note it writes is a draft until the doctor checks and signs it.",
          "రోగి ఒప్పుకున్న తర్వాతే AI మెడికల్ స్క్రైబ్ ఉపయోగిస్తారు. అది రాసిన నోట్ డాక్టర్ తనిఖీ చేసి సంతకం చేసే వరకు డ్రాఫ్ట్ మాత్రమే.",
          "AI मेडिकल स्क्राइब सिर्फ़ मरीज़ की सहमति के बाद इस्तेमाल होता है। उसका लिखा नोट तब तक मसौदा है, जब तक डॉक्टर उसे जाँचकर हस्ताक्षर न करें।",
        ],
      ],
    },
    {
      id: "use",
      h: ["Using MedBridge fairly", "MedBridge ను సరిగ్గా ఉపయోగించడం", "MedBridge का सही इस्तेमाल"],
      p: [
        [
          "Use MedBridge only for yourself, the people you look after, or your own patients. Do not try to open records you were not given, do not add harmful files, and do not try to break or overload MedBridge.",
          "MedBridge ను మీ కోసం, మీరు చూసుకునే వారి కోసం, లేదా మీ స్వంత రోగుల కోసం మాత్రమే ఉపయోగించండి. మీకు ఇవ్వని రికార్డులు తెరవడానికి ప్రయత్నించకండి, హాని చేసే ఫైళ్ళు జోడించకండి, MedBridge ను పాడు చేయడానికి లేదా ఎక్కువ భారం వేయడానికి ప్రయత్నించకండి.",
          "MedBridge सिर्फ़ अपने लिए, जिनकी आप देखभाल करते हैं उनके लिए, या अपने मरीज़ों के लिए इस्तेमाल करें। जो रिकॉर्ड आपको नहीं दिए गए उन्हें खोलने की कोशिश न करें, नुक़सान पहुँचाने वाली फ़ाइलें न जोड़ें, और MedBridge को बिगाड़ने या उस पर ज़्यादा बोझ डालने की कोशिश न करें।",
        ],
      ],
    },
    {
      id: "limits",
      h: ["When things go wrong", "ఏదైనా తప్పు జరిగితే", "जब कुछ गड़बड़ हो"],
      p: [
        [
          "We work to keep MedBridge working and correct, but it may sometimes be slow, unavailable or wrong. Always check important health information with your doctor.",
          "MedBridge సరిగ్గా పనిచేసేలా చూస్తాం, కానీ అప్పుడప్పుడు అది నెమ్మదిగా ఉండవచ్చు, అందుబాటులో లేకపోవచ్చు, లేదా తప్పు చూపించవచ్చు. ముఖ్యమైన ఆరోగ్య సమాచారాన్ని ఎప్పుడూ మీ డాక్టర్‌తో సరిచూసుకోండి.",
          "हम MedBridge को ठीक और सही चलाने की कोशिश करते हैं, पर कभी कभी यह धीमा, बंद या गलत हो सकता है। ज़रूरी स्वास्थ्य जानकारी हमेशा अपने डॉक्टर से जाँच लें।",
        ],
      ],
    },
    {
      id: "ending",
      h: ["Stopping and deleting", "ఆపడం, తొలగించడం", "बंद करना और मिटाना"],
      p: [
        [
          "You can stop using MedBridge at any time and delete your data from Privacy in your profile. Some clinical records may have to be kept by your clinic; MedBridge explains each one before you delete. We may close an account that breaks these terms.",
          "మీరు ఎప్పుడైనా MedBridge ఉపయోగించడం ఆపవచ్చు, మీ ప్రొఫైల్‌లోని ప్రైవసీ నుంచి మీ డేటాను తొలగించవచ్చు. కొన్ని వైద్య రికార్డులను మీ క్లినిక్ ఉంచుకోవలసి రావచ్చు; తొలగించే ముందు MedBridge ప్రతి దాన్నీ వివరిస్తుంది. ఈ నిబంధనలు పాటించని ఖాతాను మేము మూసివేయవచ్చు.",
          "आप कभी भी MedBridge का इस्तेमाल बंद कर सकते हैं और अपनी प्रोफ़ाइल में प्राइवेसी से अपना डेटा मिटा सकते हैं। कुछ चिकित्सा रिकॉर्ड आपके क्लिनिक को रखने पड़ सकते हैं; मिटाने से पहले MedBridge हर एक के बारे में बताता है। इन शर्तों को तोड़ने वाला खाता हम बंद कर सकते हैं।",
        ],
      ],
    },
    {
      id: "changes",
      h: ["Changes and questions", "మార్పులు, ప్రశ్నలు", "बदलाव और सवाल"],
      p: [
        [
          "We may update these terms. The new date is shown at the top, and we tell you in MedBridge before an important change applies.",
          "మేము ఈ నిబంధనలను మార్చవచ్చు. కొత్త తేదీ పైన కనిపిస్తుంది, ముఖ్యమైన మార్పు అమలయ్యే ముందు MedBridge లో మీకు తెలియజేస్తాం.",
          "हम इन शर्तों को बदल सकते हैं। नई तारीख़ ऊपर दिखती है, और कोई बड़ा बदलाव लागू होने से पहले हम आपको MedBridge में बताते हैं।",
        ],
        [
          "If you have a question about these terms, ask your clinic or the person who invited you to MedBridge.",
          "ఈ నిబంధనల గురించి ప్రశ్న ఉంటే, మీ క్లినిక్‌ను లేదా మిమ్మల్ని MedBridge కు ఆహ్వానించిన వ్యక్తిని అడగండి.",
          "इन शर्तों के बारे में कोई सवाल हो, तो अपने क्लिनिक से या जिसने आपको MedBridge पर बुलाया उनसे पूछें।",
        ],
      ],
    },
  ],
};

export const PRIVACY: LegalText = {
  title: ["Privacy Notice", "గోప్యతా నోటీసు", "निजता सूचना"],
  updated: UPDATED,
  intro: [
    "This notice explains, in plain words, what information MedBridge keeps, why, who can see it and the choices you have.",
    "MedBridge ఏ సమాచారం ఉంచుతుంది, ఎందుకు, దాన్ని ఎవరు చూడగలరు, మీకు ఉన్న ఎంపికలు ఏమిటి అనేవి ఈ నోటీసు సులభమైన మాటల్లో వివరిస్తుంది.",
    "यह सूचना आसान शब्दों में बताती है कि MedBridge कौन सी जानकारी रखता है, क्यों रखता है, उसे कौन देख सकता है और आपके पास क्या विकल्प हैं।",
  ],
  preview: PREVIEW,
  sections: [
    {
      id: "keep",
      h: ["What we keep", "మేము ఏమి ఉంచుతాం", "हम क्या रखते हैं"],
      p: [
        [
          "Your account details (name, email and language), the profiles you make, and the health records you or your doctor add: reports, medicines, visits, notes and prescriptions.",
          "మీ ఖాతా వివరాలు (పేరు, ఈమెయిల్, భాష), మీరు తయారుచేసే ప్రొఫైల్స్, మీరు లేదా మీ డాక్టర్ జోడించే ఆరోగ్య రికార్డులు: రిపోర్టులు, మందులు, సందర్శనలు, నోట్స్, ప్రిస్క్రిప్షన్లు.",
          "आपके खाते की जानकारी (नाम, ईमेल और भाषा), आपकी बनाई प्रोफ़ाइल, और आपके या आपके डॉक्टर के जोड़े गए स्वास्थ्य रिकॉर्ड: रिपोर्ट, दवाएँ, मुलाक़ातें, नोट्स और पर्चे।",
        ],
      ],
    },
    {
      id: "why",
      h: ["Why we keep it", "ఎందుకు ఉంచుతాం", "क्यों रखते हैं"],
      p: [
        [
          "Only to run MedBridge for you: to show your records on any device you sign in on, to book and run visits, to show the reminders you turned on, and to keep MedBridge safe.",
          "మీ కోసం MedBridge నడపడానికి మాత్రమే: మీరు సైన్ ఇన్ చేసే ఏ పరికరంలోనైనా మీ రికార్డులు చూపించడానికి, సందర్శనలు బుక్ చేసి నడపడానికి, మీరు ఆన్ చేసిన రిమైండర్లు చూపించడానికి, MedBridge ను సురక్షితంగా ఉంచడానికి.",
          "सिर्फ़ आपके लिए MedBridge चलाने के लिए: जिस भी डिवाइस पर आप साइन इन करें वहाँ आपके रिकॉर्ड दिखाने, मुलाक़ात बुक करने और चलाने, आपके चालू किए रिमाइंडर दिखाने, और MedBridge को सुरक्षित रखने के लिए।",
        ],
      ],
    },
    {
      id: "files",
      h: ["Photos and files", "ఫోటోలు, ఫైళ్ళు", "फ़ोटो और फ़ाइलें"],
      p: [
        [
          "Photos and PDFs of reports and prescriptions are read on your own device. The file is not uploaded. Only the values you check and save are kept.",
          "రిపోర్టులు, ప్రిస్క్రిప్షన్ల ఫోటోలు, PDF లు మీ స్వంత పరికరంలోనే చదువుతాం. ఫైల్ అప్‌లోడ్ కాదు. మీరు సరిచూసి సేవ్ చేసిన విలువలు మాత్రమే ఉంచుతాం.",
          "रिपोर्ट और पर्चों की फ़ोटो और PDF आपके अपने डिवाइस पर ही पढ़ी जाती हैं। फ़ाइल अपलोड नहीं होती। सिर्फ़ वही मान रखे जाते हैं जो आप जाँचकर सेव करते हैं।",
        ],
      ],
    },
    {
      id: "who",
      h: ["Who can see your records", "మీ రికార్డులను ఎవరు చూడగలరు", "आपके रिकॉर्ड कौन देख सकता है"],
      p: [
        [
          "You, and the people whose profiles you look after. Family members see only what you chose to share. A doctor sees your records only for a visit you booked or a permission you gave, and only for a limited time.",
          "మీరు, మీరు చూసుకునే ప్రొఫైల్స్ ఉన్నవారు. కుటుంబ సభ్యులు మీరు పంచుకోవాలని ఎంచుకున్నది మాత్రమే చూస్తారు. మీరు బుక్ చేసిన సందర్శన కోసం లేదా మీరు ఇచ్చిన అనుమతి కోసం మాత్రమే, కొంత కాలం మాత్రమే డాక్టర్ మీ రికార్డులు చూస్తారు.",
          "आप, और वे लोग जिनकी प्रोफ़ाइल आप संभालते हैं। परिवार वाले सिर्फ़ वही देखते हैं जो आपने साझा करना चुना। डॉक्टर आपके रिकॉर्ड सिर्फ़ आपकी बुक की गई मुलाक़ात या आपकी दी गई अनुमति के लिए, और थोड़े समय के लिए ही देखते हैं।",
        ],
        [
          "Each time someone opens your records, it is listed on your Privacy page.",
          "ఎవరైనా మీ రికార్డులు తెరిచిన ప్రతిసారీ, అది మీ ప్రైవసీ పేజీలో కనిపిస్తుంది.",
          "जब भी कोई आपके रिकॉर्ड खोलता है, वह आपके प्राइवेसी पेज पर दिखता है।",
        ],
      ],
    },
    {
      id: "ai",
      h: ["AI and medicine look-ups", "AI, మందుల వెతుకులాట", "AI और दवा की खोज"],
      p: [
        [
          "Your name and your health records are not sent to any AI service. When you look up a medicine, only the medicine name is sent to public medicine websites, never who takes it.",
          "మీ పేరు, మీ ఆరోగ్య రికార్డులు ఏ AI సేవకూ పంపము. మీరు ఒక మందు గురించి వెతికితే, మందు పేరు మాత్రమే ప్రజల కోసం ఉన్న మందుల వెబ్‌సైట్లకు వెళ్తుంది, అది ఎవరు వాడుతున్నారో ఎప్పుడూ కాదు.",
          "आपका नाम और आपके स्वास्थ्य रिकॉर्ड किसी AI सेवा को नहीं भेजे जाते। जब आप कोई दवा खोजते हैं, तो सिर्फ़ दवा का नाम सार्वजनिक दवा वेबसाइटों को जाता है, यह कभी नहीं कि उसे कौन लेता है।",
        ],
        [
          "The AI Medical Scribe is used only after the patient agrees, and the doctor checks and signs every note.",
          "రోగి ఒప్పుకున్న తర్వాతే AI మెడికల్ స్క్రైబ్ ఉపయోగిస్తారు, ప్రతి నోట్‌ను డాక్టర్ తనిఖీ చేసి సంతకం చేస్తారు.",
          "AI मेडिकल स्क्राइब सिर्फ़ मरीज़ की सहमति के बाद इस्तेमाल होता है, और हर नोट डॉक्टर जाँचकर हस्ताक्षर करते हैं।",
        ],
      ],
    },
    {
      id: "protect",
      h: ["How it is protected", "ఎలా కాపాడుతాం", "इसे कैसे सुरक्षित रखते हैं"],
      p: [
        [
          "Names, notes and doctors' notes are stored locked with a secret key. Doctors and admins sign in with an extra code. Every opening of a record is written in an activity log that nobody can change.",
          "పేర్లు, నోట్స్, డాక్టర్ల నోట్స్ రహస్య కీతో లాక్ చేసి నిల్వ చేస్తాం. డాక్టర్లు, అడ్మిన్‌లు అదనపు కోడ్‌తో సైన్ ఇన్ చేస్తారు. రికార్డు తెరిచిన ప్రతిసారీ, ఎవరూ మార్చలేని కార్యకలాపాల లాగ్‌లో రాస్తాం.",
          "नाम, नोट्स और डॉक्टरों के नोट्स एक गुप्त चाबी से ताला लगाकर रखे जाते हैं। डॉक्टर और एडमिन एक अतिरिक्त कोड से साइन इन करते हैं। रिकॉर्ड हर बार खुलने पर ऐसे गतिविधि लॉग में लिखा जाता है जिसे कोई बदल नहीं सकता।",
        ],
      ],
    },
    {
      id: "share",
      h: ["Sharing outside MedBridge", "MedBridge బయట పంచుకోవడం", "MedBridge के बाहर साझा करना"],
      p: [
        [
          "We do not sell your information and we do not show advertising. We use hosting and email service providers to run MedBridge; they may handle your information only to provide that service.",
          "మీ సమాచారాన్ని మేము అమ్మము, ప్రకటనలు చూపించము. MedBridge నడపడానికి హోస్టింగ్, ఈమెయిల్ సేవా సంస్థలను ఉపయోగిస్తాం; ఆ సేవ అందించడానికి మాత్రమే అవి మీ సమాచారాన్ని వాడవచ్చు.",
          "हम आपकी जानकारी नहीं बेचते और विज्ञापन नहीं दिखाते। MedBridge चलाने के लिए हम होस्टिंग और ईमेल सेवा देने वालों का इस्तेमाल करते हैं; वे आपकी जानकारी सिर्फ़ वही सेवा देने के लिए इस्तेमाल कर सकते हैं।",
        ],
      ],
    },
    {
      id: "device",
      h: ["On your device", "మీ పరికరంలో", "आपके डिवाइस पर"],
      p: [
        [
          "MedBridge remembers your language and a few settings on this device. Your sign-in is kept in a secure cookie, and signing out ends it.",
          "MedBridge ఈ పరికరంలో మీ భాషను, కొన్ని సెట్టింగ్‌లను గుర్తుంచుకుంటుంది. మీ సైన్ ఇన్ సురక్షితమైన కుకీలో ఉంటుంది, సైన్ అవుట్ చేస్తే అది ముగుస్తుంది.",
          "MedBridge इस डिवाइस पर आपकी भाषा और कुछ सेटिंग याद रखता है। आपका साइन इन एक सुरक्षित कुकी में रहता है, और साइन आउट करने पर वह खत्म हो जाता है।",
        ],
      ],
    },
    {
      id: "choices",
      h: ["Your choices", "మీ ఎంపికలు", "आपके विकल्प"],
      p: [
        [
          "From Privacy in your profile you can download all your records, see who opened them, withdraw a consent, and delete parts of your records, one person, or your whole account.",
          "మీ ప్రొఫైల్‌లోని ప్రైవసీ నుంచి మీ రికార్డులన్నీ డౌన్‌లోడ్ చేయవచ్చు, వాటిని ఎవరు తెరిచారో చూడవచ్చు, ఒక అనుమతిని వెనక్కి తీసుకోవచ్చు, మీ రికార్డుల్లో కొంత భాగం, ఒక వ్యక్తి, లేదా మీ మొత్తం ఖాతా తొలగించవచ్చు.",
          "अपनी प्रोफ़ाइल में प्राइवेसी से आप अपने सारे रिकॉर्ड डाउनलोड कर सकते हैं, देख सकते हैं कि उन्हें किसने खोला, कोई सहमति वापस ले सकते हैं, और अपने रिकॉर्ड का कुछ हिस्सा, एक व्यक्ति, या पूरा खाता मिटा सकते हैं।",
        ],
        [
          "Deleting is immediate, except records a clinic must keep. MedBridge explains each of those, and why, before you delete.",
          "తొలగించడం వెంటనే జరుగుతుంది, క్లినిక్ తప్పక ఉంచుకోవలసిన రికార్డులు తప్ప. తొలగించే ముందు MedBridge వాటిలో ప్రతి దాన్నీ, ఎందుకో వివరిస్తుంది.",
          "मिटाना तुरंत होता है, सिवाय उन रिकॉर्ड के जो क्लिनिक को रखने ही होते हैं। मिटाने से पहले MedBridge उनमें से हर एक के बारे में और उसकी वजह बताता है।",
        ],
      ],
    },
    {
      id: "family",
      h: ["Children and family profiles", "పిల్లలు, కుటుంబ ప్రొఫైల్స్", "बच्चे और परिवार की प्रोफ़ाइल"],
      p: [
        [
          "A parent or another family member can look after a profile for a child, or for an adult without a phone. Each person's records are kept apart.",
          "తల్లిదండ్రులు లేదా మరో కుటుంబ సభ్యులు పిల్లల కోసం, లేదా ఫోన్ లేని పెద్దవారి కోసం ఒక ప్రొఫైల్ చూసుకోవచ్చు. ప్రతి ఒక్కరి రికార్డులు వేరుగా ఉంటాయి.",
          "माता-पिता या परिवार का कोई और सदस्य किसी बच्चे के लिए, या बिना फ़ोन वाले किसी बड़े के लिए प्रोफ़ाइल संभाल सकता है। हर व्यक्ति के रिकॉर्ड अलग रहते हैं।",
        ],
      ],
    },
    {
      id: "changes",
      h: ["Changes and questions", "మార్పులు, ప్రశ్నలు", "बदलाव और सवाल"],
      p: [
        [
          "When this notice changes, the new date is shown at the top. If you have a question about your information, ask your clinic or the person who invited you to MedBridge.",
          "ఈ నోటీసు మారినప్పుడు, కొత్త తేదీ పైన కనిపిస్తుంది. మీ సమాచారం గురించి ప్రశ్న ఉంటే, మీ క్లినిక్‌ను లేదా మిమ్మల్ని MedBridge కు ఆహ్వానించిన వ్యక్తిని అడగండి.",
          "यह सूचना बदलने पर नई तारीख़ ऊपर दिखती है। अपनी जानकारी के बारे में कोई सवाल हो, तो अपने क्लिनिक से या जिसने आपको MedBridge पर बुलाया उनसे पूछें।",
        ],
      ],
    },
  ],
};

export const LEGAL: Readonly<Record<LegalDoc, LegalText>> = { terms: TERMS, privacy: PRIVACY };

/** The small words around the two texts (links, back, the other text). */
export const LEGAL_UI = Object.freeze({
  terms: TERMS.title,
  privacy: PRIVACY.title,
  legalHeading: ["Terms and privacy", "నిబంధనలు, గోప్యత", "शर्तें और निजता"],
  backHome: ["Back to home", "హోమ్‌కు తిరిగి", "होम पर वापस"],
  contents: ["On this page", "ఈ పేజీలో", "इस पेज पर"],
  alsoRead: ["Also read", "ఇది కూడా చదవండి", "यह भी पढ़ें"],
  termsSub: ["How you may use MedBridge", "MedBridge ను ఎలా ఉపయోగించవచ్చు", "MedBridge का उपयोग कैसे करें"],
  privacySub: ["What we keep, who sees it, your choices", "మేము ఏమి ఉంచుతాం, ఎవరు చూస్తారు, మీ ఎంపికలు", "हम क्या रखते हैं, कौन देखता है, आपके विकल्प"],
} satisfies Record<string, T3>);
export type LegalUiKey = keyof typeof LEGAL_UI;
export const lt = (lang: Lang, k: LegalUiKey): string => pick(LEGAL_UI[k], lang);
export const lp = (lang: Lang, t: T3): string => pick(t, lang);

/** The hash on the public page (welcome.html) that opens each text. */
export const LEGAL_HASH: Readonly<Record<LegalDoc, string>> = { terms: "#terms", privacy: "#privacy" };
/** The text a page address opens, or null (any other hash is a section of the landing page). */
export function legalFromHash(hash: string): LegalDoc | null {
  return hash === LEGAL_HASH.terms ? "terms" : hash === LEGAL_HASH.privacy ? "privacy" : null;
}
/** The address of a text, from any page of this site (the sign-in page, a workspace page, the landing page). */
export function legalHref(doc: LegalDoc, base: string = import.meta.env?.BASE_URL ?? "/"): string {
  return `${base.endsWith("/") ? base : `${base}/`}welcome.html${LEGAL_HASH[doc]}`;
}
