// M9 public landing page words in English, Telugu and Hindi. English is the reference; Telugu and
// Hindi were written with AI help and are NOT reviewed by a translator (the page says so). No
// compliance claims, no em dashes, no technical words (checked by landing.test.ts with the copy rules).
import { type Lang, pick, type T3 } from "../shell/i18n";
import { APPLY_HASH } from "./applyText";

export const LANDING_TEXT = Object.freeze({
  navHome: ["Home", "హోమ్", "होम"],
  navPatients: ["For Patients", "రోగుల కోసం", "मरीज़ों के लिए"],
  navDoctors: ["For Doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  navClinics: ["For Clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  navPricing: ["Pricing", "ధరలు", "कीमतें"],
  navAbout: ["About", "మా గురించి", "हमारे बारे में"],
  signIn: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  getStarted: ["Get started", "ప్రారంభించండి", "शुरू करें"],
  learnMore: ["Learn more", "మరింత తెలుసుకోండి", "और जानें"],
  menu: ["Menu", "మెనూ", "मेनू"],
  heroTitle: ["Your health, connected for life", "మీ ఆరోగ్యం, జీవితాంతం అనుసంధానంగా", "आपकी सेहत, हमेशा जुड़ी हुई"],
  heroLine: [
    "Keep your health records in one place, get clear answers with trusted sources, see your doctor and care for your family, all in plain words.",
    "మీ ఆరోగ్య రికార్డులను ఒకే చోట ఉంచుకోండి, నమ్మదగిన మూలాలతో స్పష్టమైన సమాధానాలు పొందండి, మీ డాక్టర్‌ను కలవండి, మీ కుటుంబాన్ని చూసుకోండి, అన్నీ సులభమైన మాటల్లో.",
    "अपने स्वास्थ्य रिकॉर्ड एक जगह रखें, भरोसेमंद स्रोतों के साथ साफ़ जवाब पाएँ, अपने डॉक्टर से मिलें और परिवार का ध्यान रखें, सब आसान शब्दों में।",
  ],
  heroNote: ["English, Telugu and Hindi. You decide who sees your records.", "ఇంగ్లీష్, తెలుగు, హిందీ. మీ రికార్డులు ఎవరు చూడాలో మీరే నిర్ణయిస్తారు.", "अंग्रेज़ी, तेलुगु और हिंदी। आपके रिकॉर्ड कौन देखे, यह आप तय करते हैं।"],
  patients: ["Patients", "రోగులు", "मरीज़"],
  patientsLine: ["Track and manage your health", "మీ ఆరోగ్యాన్ని గమనించి, నిర్వహించండి", "अपनी सेहत पर नज़र रखें"],
  doctors: ["Doctors", "డాక్టర్లు", "डॉक्टर"],
  doctorsLine: ["Consult, note and prescribe", "సంప్రదించండి, నోట్ రాయండి, మందులు రాయండి", "परामर्श, नोट और पर्चा"],
  clinics: ["Clinics", "క్లినిక్‌లు", "क्लिनिक"],
  clinicsLine: ["Run visits, schedules and staff", "సందర్శనలు, షెడ్యూల్‌లు, సిబ్బందిని నడపండి", "मुलाक़ातें, समय-सारणी और स्टाफ़ संभालें"],
  family: ["Family and NRI", "కుటుంబం, NRI", "परिवार और NRI"],
  familyLine: ["Stay connected, care from anywhere", "ఎక్కడి నుంచైనా అనుసంధానంగా ఉండి చూసుకోండి", "कहीं से भी जुड़े रहें, देखभाल करें"],
  forPatientsTitle: ["For patients and families", "రోగులు, కుటుంబాల కోసం", "मरीज़ों और परिवारों के लिए"],
  forPatients1: ["Reports, medicines, prescriptions and your doctors' notes in one place", "రిపోర్టులు, మందులు, ప్రిస్క్రిప్షన్లు, మీ డాక్టర్ల నోట్స్ ఒకే చోట", "रिपोर्ट, दवाइयाँ, पर्चे और डॉक्टरों के नोट्स एक जगह"],
  forPatients2: ["Book, change or cancel visits in clinic or by video", "క్లినిక్‌లో లేదా వీడియోలో సందర్శనలు బుక్ చేయండి, మార్చండి, రద్దు చేయండి", "क्लिनिक या वीडियो से मुलाक़ात बुक करें, बदलें या रद्द करें"],
  forPatients3: ["Ask general health questions and see the sources", "సాధారణ ఆరోగ్య ప్రశ్నలు అడిగి, మూలాలు చూడండి", "सामान्य स्वास्थ्य सवाल पूछें और स्रोत देखें"],
  // M12: family care said once, inside the patients section (the separate audience cards are gone)
  forPatients4: ["Family members, near or abroad, can help with care when you allow it", "మీరు అనుమతిస్తే, దగ్గర ఉన్నా విదేశాల్లో ఉన్నా కుటుంబ సభ్యులు సంరక్షణలో సహాయం చేయవచ్చు", "आपकी अनुमति से परिवार के लोग, पास हों या विदेश में, देखभाल में मदद कर सकते हैं"],
  patientsCta: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  workWithUs: ["Work with Us", "మాతో పని చేయండి", "हमारे साथ काम करें"],
  partnerWithUs: ["Partner with Us", "మాతో భాగస్వామ్యం", "हमारे साथ साझेदारी करें"],
  forDoctorsTitle: ["For doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  forDoctors1: ["Your day at a glance, with the next patient ready", "తర్వాతి రోగితో సిద్ధంగా, ఒక్క చూపులో మీ రోజు", "अगले मरीज़ के साथ, एक नज़र में आपका दिन"],
  forDoctors2: ["AI Medical Scribe writes a draft note after the patient agrees; you check and sign", "రోగి ఒప్పుకున్నాక AI మెడికల్ స్క్రైబ్ డ్రాఫ్ట్ నోట్ రాస్తుంది; మీరు తనిఖీ చేసి సంతకం చేస్తారు", "मरीज़ की सहमति के बाद AI मेडिकल स्क्राइब नोट का मसौदा लिखता है; आप जाँचकर हस्ताक्षर करते हैं"],
  forDoctors3: ["Prescriptions with safety checks, signed only by you", "భద్రతా తనిఖీలతో ప్రిస్క్రిప్షన్లు, మీ సంతకంతో మాత్రమే", "सुरक्षा जाँच के साथ पर्चे, सिर्फ़ आपके हस्ताक्षर से"],
  forClinicsTitle: ["For clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  forClinics1: ["Today's queue with check in, in one screen", "ఈ రోజు క్యూ, చెక్-ఇన్ ఒకే స్క్రీన్‌లో", "आज की कतार और चेक-इन एक ही स्क्रीन पर"],
  forClinics2: ["Doctors' hours, open times and days off", "డాక్టర్ల సమయాలు, ఖాళీ సమయాలు, సెలవులు", "डॉक्टरों के घंटे, खुले समय और छुट्टियाँ"],
  forClinics3: ["Staff invitations and an activity log nobody can change", "సిబ్బంది ఆహ్వానాలు, ఎవరూ మార్చలేని కార్యకలాపాల లాగ్", "स्टाफ़ के निमंत्रण और ऐसा गतिविधि लॉग जिसे कोई बदल नहीं सकता"],
  pricingTitle: ["Pricing", "ధరలు", "कीमतें"],
  comingSoon: ["Coming soon", "త్వరలో", "जल्द ही"],
  pricingLine: ["Plans and prices for doctors and clinics will be shared before launch.", "డాక్టర్లు, క్లినిక్‌ల ప్లాన్‌లు, ధరలు ప్రారంభానికి ముందు తెలియజేస్తాం.", "डॉक्टरों और क्लिनिकों के प्लान और कीमतें लॉन्च से पहले बताई जाएँगी।"],
  aboutTitle: ["About MedBridge", "MedBridge గురించి", "MedBridge के बारे में"],
  aboutLine: [
    "MedBridge brings patients, families, doctors and clinics together in one place. This preview uses made-up people and data only.",
    "MedBridge రోగులు, కుటుంబాలు, డాక్టర్లు, క్లినిక్‌లను ఒకే చోటకు తెస్తుంది. ఈ ప్రివ్యూలో కల్పిత వ్యక్తులు, డేటా మాత్రమే ఉన్నాయి.",
    "MedBridge मरीज़ों, परिवारों, डॉक्टरों और क्लिनिकों को एक जगह लाता है। इस प्रीव्यू में सिर्फ़ काल्पनिक लोग और डेटा हैं।",
  ],
  // M10 UAT 2026-12-17: no emergency number in the text itself; Landing.tsx adds the line for the country this
  // device confirmed (data/emergency.json via patient/emergency.ts), else "contact your local emergency services"
  footerNote: ["Health information here is for learning, not medical advice.", "ఇక్కడి ఆరోగ్య సమాచారం తెలుసుకోవడానికి మాత్రమే, వైద్య సలహా కాదు.", "यहाँ की स्वास्थ्य जानकारी सीखने के लिए है, चिकित्सा सलाह नहीं।"],
  aiNote: ["", "ఈ తెలుగు పాఠం AI సహాయంతో రాసింది, ఇంకా సమీక్షించలేదు. ఇంగ్లీష్ ప్రామాణికం.", "यह हिंदी पाठ AI की मदद से लिखा गया है, अभी समीक्षा नहीं हुई। अंग्रेज़ी ही मानक है।"],
  language: ["Language", "భాష", "भाषा"],
  // M10 Phase 1 (FUNC-22): the review build has no sign-up (invitation only), so it offers Sign in alone
  inviteOnly: ["This preview is by invitation only. Sign in with the account you were invited with.", "ఈ ప్రివ్యూ ఆహ్వానం ద్వారా మాత్రమే. మీకు ఆహ్వానం వచ్చిన ఖాతాతో సైన్ ఇన్ చేయండి.", "यह प्रीव्यू केवल निमंत्रण से है। जिस खाते से आपको निमंत्रण मिला है, उससे साइन इन करें।"],
  // Owner decision D1 (replaced 2026-12-20): the production root is this page. Sign in only (no sign-up while
  // public registration is off), one link per workspace.
  inviteOnlyLive: [
    "MedBridge is open by invitation only for now. Sign in with the account you were invited with.",
    "ప్రస్తుతం MedBridge ఆహ్వానం ద్వారా మాత్రమే. మీకు ఆహ్వానం వచ్చిన ఖాతాతో సైన్ ఇన్ చేయండి.",
    "अभी MedBridge केवल निमंत्रण से है। जिस खाते से आपको निमंत्रण मिला है, उससे साइन इन करें।",
  ],
  signInTitle: ["Sign in to your workspace", "మీ వర్క్‌స్పేస్‌లో సైన్ ఇన్ చేయండి", "अपने वर्कस्पेस में साइन इन करें"],
  wsPatient: ["Patient", "రోగి", "मरीज़"],
  wsFamily: ["Family", "కుటుంబం", "परिवार"],
  wsDoctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  wsClinicAdmin: ["Clinic admin", "క్లినిక్ అడ్మిన్", "क्लिनिक एडमिन"],
  wsPlatformAdmin: ["Platform admin", "ప్లాట్‌ఫారమ్ అడ్మిన్", "प्लेटफ़ॉर्म एडमिन"],
  previewLabel: ["Preview of the MedBridge patient home with made-up data: upcoming visit, recent report, medicines today and family", "కల్పిత వివరాలతో MedBridge రోగి హోమ్ ప్రివ్యూ: రాబోయే అపాయింట్‌మెంట్, ఇటీవలి రిపోర్ట్, ఈ రోజు మందులు, కుటుంబం", "बनावटी जानकारी के साथ MedBridge मरीज़ होम की झलक: अगली अपॉइंटमेंट, हाल की रिपोर्ट, आज की दवाइयाँ और परिवार"],
  previewCaption: ["A preview with made-up details", "కల్పిత వివరాలతో ప్రివ్యూ", "बनावटी जानकारी के साथ झलक"],
  previewVisitWhen: ["Thu 8 Jan, 10:30 am", "గురు 8 జన, ఉ 10:30", "गुरु 8 जन, सुबह 10:30"],
  previewVideo: ["Video visit", "వీడియో అపాయింట్‌మెంట్", "वीडियो विज़िट"],
  previewReportDate: ["12 Dec 2026", "12 డిసెం 2026", "12 दिसं 2026"],
} satisfies Record<string, T3>);

export type LandingKey = keyof typeof LANDING_TEXT;
export const tl = (lang: Lang, k: LandingKey): string => pick(LANDING_TEXT[k], lang);

/** Where Sign in goes (M12, owner 2026-12-22): one common sign-in page that finds the person's role and opens
 * their workspace (a chooser only for someone with several roles). The review site's root is that page; every other
 * build has it at /signin.html. Fixed same-origin addresses only, never from the URL. Sign-up lives on that page
 * (Create account, only while the server's registration flag allows it). */
export function landingLinks(review: boolean, root = false): { signIn: string } {
  if (review) return { signIn: "/" };
  return { signIn: root ? "/signin.html" : "./signin.html" };
}

/** The header menu (desktop bar and phone Menu), M12 nav fix 2026-12-22: every item moves the person somewhere
 * they can see. Home is the top of this page; For Patients is the common sign-in page (with Create account);
 * For Doctors and For Clinics open the Work with Us and Partner with Us forms; About is its own section. No
 * Pricing item: there are no prices yet. */
export function landingNav(signIn: string): [LandingKey, string][] {
  return [["navHome", "#top"], ["navPatients", signIn], ["navDoctors", APPLY_HASH.doctor], ["navClinics", APPLY_HASH.clinic], ["navAbout", "#about"]];
}
