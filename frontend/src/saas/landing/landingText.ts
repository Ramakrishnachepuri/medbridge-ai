// M9 public landing page words in English, Telugu and Hindi (M13 redesign 2026-12-23: the preview, Pricing and
// unused words removed; story, audience leads and trust words added). English is the reference; Telugu and
// Hindi were written with AI help and are NOT reviewed by a translator (the page says so). No
// compliance claims, no em dashes, no technical words (checked by landing.test.ts with the copy rules).
import { type Lang, pick, type T3 } from "../shell/i18n";
import { APPLY_HASH } from "./applyText";

export const LANDING_TEXT = Object.freeze({
  navHome: ["Home", "హోమ్", "होम"],
  navPatients: ["For Patients", "రోగుల కోసం", "मरीज़ों के लिए"],
  navDoctors: ["For Doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  navClinics: ["For Clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  navAbout: ["About", "మా గురించి", "हमारे बारे में"],
  signIn: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  menu: ["Menu", "మెనూ", "मेनू"],
  heroTitle: ["Your health, connected for life", "మీ ఆరోగ్యం, జీవితాంతం అనుసంధానంగా", "आपकी सेहत, हमेशा जुड़ी हुई"],
  heroLine: [
    "Reports, prescriptions and visits in one place, shared only with the family members and doctors you choose. Doctors on MedBridge are checked before they see a single patient.",
    "రిపోర్టులు, ప్రిస్క్రిప్షన్లు, అపాయింట్‌మెంట్లు అన్నీ ఒకే చోట. మీరు ఎంచుకున్న కుటుంబ సభ్యులు, డాక్టర్లు మాత్రమే వాటిని చూడగలరు. MedBridgeలో ప్రతి డాక్టర్‌ను, రోగులను చూడటానికి ముందే మేము తనిఖీ చేస్తాం.",
    "रिपोर्ट, पर्चे और डॉक्टर से मुलाक़ातें, सब एक जगह। इन्हें सिर्फ़ वही परिवारजन और डॉक्टर देख सकते हैं जिन्हें आप चुनें। MedBridge पर हर डॉक्टर की जाँच, मरीज़ देखने से पहले ही हो जाती है।",
  ],
  heroNote: ["English, Telugu and Hindi. You decide who sees your records.", "ఇంగ్లీష్, తెలుగు, హిందీ. మీ రికార్డులు ఎవరు చూడాలో మీరే నిర్ణయిస్తారు.", "अंग्रेज़ी, तेलुगु और हिंदी। आपके रिकॉर्ड कौन देखे, यह आप तय करते हैं।"],
  // M13 (owner 2026-12-23): the hero shows how one family's care moves on MedBridge, three people with
  // initials only (no photos, no drawn phone). Names are made up and the line under it says so.
  storyTitle: ["One report, three people, no running around", "ఒక రిపోర్ట్, ముగ్గురు వ్యక్తులు, తిరగాల్సిన పని లేదు", "एक रिपोर्ट, तीन लोग, कोई भाग-दौड़ नहीं"],
  storyRole1: ["Patient, Vijayawada", "రోగి, విజయవాడ", "मरीज़, विजयवाड़ा"],
  storyText1: ["Adds her blood test report from her phone as soon as the lab sends it.", "ల్యాబ్ నుంచి రిపోర్ట్ రాగానే తన ఫోన్ నుంచే దాన్ని జత చేస్తారు.", "लैब से रिपोर्ट आते ही अपने फ़ोन से उसे जोड़ देती हैं।"],
  storyRole2: ["Her son, in Bengaluru", "ఆమె కుమారుడు, బెంగళూరులో", "उनके बेटे, बेंगलुरु में"],
  storyText2: ["Sees the report because his mother allowed it, and books a video visit for her.", "అమ్మ అనుమతి ఇచ్చినందువల్ల రిపోర్ట్ చూసి, ఆమె కోసం వీడియో అపాయింట్‌మెంట్ బుక్ చేస్తారు.", "माँ ने अनुमति दी है, इसलिए रिपोर्ट देखकर उनके लिए वीडियो मुलाक़ात बुक करते हैं।"],
  storyRole3: ["Family physician, registration checked", "ఫ్యామిలీ డాక్టర్, రిజిస్ట్రేషన్ తనిఖీ అయింది", "फ़ैमिली डॉक्टर, रजिस्ट्रेशन जाँचा हुआ"],
  storyText3: ["Reads the report before the call, talks it through and signs the prescription.", "కాల్‌కు ముందే రిపోర్ట్ చదివి, వివరంగా మాట్లాడి, ప్రిస్క్రిప్షన్‌పై సంతకం చేస్తారు.", "कॉल से पहले रिपोर्ट पढ़ती हैं, आराम से समझाती हैं और पर्चे पर हस्ताक्षर करती हैं।"],
  storyNote: ["An example with made-up names.", "ఇది కల్పిత పేర్లతో ఒక ఉదాహరణ.", "यह बनावटी नामों वाला एक उदाहरण है।"],
  forPatientsTitle: ["For patients and families", "రోగులు, కుటుంబాల కోసం", "मरीज़ों और परिवारों के लिए"],
  forPatientsLead: [
    "Your health history stays with you, whichever clinic or city you are in. No more searching for an old file before a visit.",
    "మీరు ఏ క్లినిక్‌కు వెళ్లినా, ఏ ఊరిలో ఉన్నా మీ ఆరోగ్య చరిత్ర మీతోనే ఉంటుంది. అపాయింట్‌మెంట్‌కు ముందు పాత ఫైల్ కోసం వెతకాల్సిన పని లేదు.",
    "आप किसी भी क्लिनिक या शहर में हों, आपकी सेहत का पूरा ब्योरा आपके साथ रहता है। मुलाक़ात से पहले पुरानी फ़ाइल ढूँढने की ज़रूरत नहीं।",
  ],
  forPatients1: ["Reports, medicines, prescriptions and your doctors' notes in one place", "రిపోర్టులు, మందులు, ప్రిస్క్రిప్షన్లు, మీ డాక్టర్ల నోట్స్ ఒకే చోట", "रिपोर्ट, दवाइयाँ, पर्चे और डॉक्टरों के नोट्स एक जगह"],
  forPatients2: ["Book, change or cancel visits in clinic or by video", "క్లినిక్‌లో లేదా వీడియోలో సందర్శనలు బుక్ చేయండి, మార్చండి, రద్దు చేయండి", "क्लिनिक या वीडियो से मुलाक़ात बुक करें, बदलें या रद्द करें"],
  forPatients3: ["Ask general health questions and see the sources", "సాధారణ ఆరోగ్య ప్రశ్నలు అడిగి, మూలాలు చూడండి", "सामान्य स्वास्थ्य सवाल पूछें और स्रोत देखें"],
  // M12: family care said once, inside the patients section (the separate audience cards are gone)
  forPatients4: ["Family members, near or abroad, can help with care when you allow it", "మీరు అనుమతిస్తే, దగ్గర ఉన్నా విదేశాల్లో ఉన్నా కుటుంబ సభ్యులు సంరక్షణలో సహాయం చేయవచ్చు", "आपकी अनुमति से परिवार के लोग, पास हों या विदेश में, देखभाल में मदद कर सकते हैं"],
  patientsCta: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  workWithUs: ["Work with Us", "మాతో పని చేయండి", "हमारे साथ काम करें"],
  partnerWithUs: ["Partner with Us", "మాతో భాగస్వామ్యం", "हमारे साथ साझेदारी करें"],
  forDoctorsTitle: ["For doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  forDoctorsLead: [
    "Spend the visit with your patient, not with paperwork. You see the history before they walk in, and you stay in charge of every note and prescription.",
    "అపాయింట్‌మెంట్ సమయం కాగితాల పనికి కాదు, రోగితో మాట్లాడటానికి. రోగి రాకముందే వారి చరిత్ర కనిపిస్తుంది, ప్రతి నోట్, ప్రిస్క్రిప్షన్ మీ చేతుల్లోనే ఉంటాయి.",
    "मुलाक़ात का समय काग़ज़ी काम में नहीं, मरीज़ के साथ बिताइए। मरीज़ के आने से पहले उनका पूरा ब्योरा दिखता है, और हर नोट व पर्चा आपके ही हाथ में रहता है।",
  ],
  forDoctors1: ["Your day at a glance, with the next patient ready", "తర్వాతి రోగితో సిద్ధంగా, ఒక్క చూపులో మీ రోజు", "अगले मरीज़ के साथ, एक नज़र में आपका दिन"],
  forDoctors2: ["AI Medical Scribe writes a draft note after the patient agrees; you check and sign", "రోగి ఒప్పుకున్నాక AI మెడికల్ స్క్రైబ్ డ్రాఫ్ట్ నోట్ రాస్తుంది; మీరు తనిఖీ చేసి సంతకం చేస్తారు", "मरीज़ की सहमति के बाद AI मेडिकल स्क्राइब नोट का मसौदा लिखता है; आप जाँचकर हस्ताक्षर करते हैं"],
  forDoctors3: ["Prescriptions with safety checks, signed only by you", "భద్రతా తనిఖీలతో ప్రిస్క్రిప్షన్లు, మీ సంతకంతో మాత్రమే", "सुरक्षा जाँच के साथ पर्चे, सिर्फ़ आपके हस्ताक्षर से"],
  forDoctors4: ["Video or in-person consultations, at the hours you set", "మీరు నిర్ణయించిన సమయాల్లో, వీడియో లేదా నేరుగా సంప్రదింపులు", "आपके तय किए समय पर, वीडियो या आमने-सामने परामर्श"],
  forClinicsTitle: ["For clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  forClinicsLead: [
    "Run the front desk and your doctors' calendars from one screen, so the waiting room moves and nobody is double booked.",
    "రిసెప్షన్, మీ డాక్టర్ల క్యాలెండర్లు ఒకే స్క్రీన్ నుంచి నడపండి. వెయిటింగ్ రూమ్ సాఫీగా సాగుతుంది, ఒకే సమయానికి రెండు బుకింగ్‌లు ఉండవు.",
    "रिसेप्शन और अपने डॉक्टरों का कैलेंडर एक ही स्क्रीन से संभालिए, ताकि इंतज़ार कम हो और एक समय पर दो बुकिंग न हों।",
  ],
  forClinics1: ["Today's queue with check in, in one screen", "ఈ రోజు క్యూ, చెక్-ఇన్ ఒకే స్క్రీన్‌లో", "आज की कतार और चेक-इन एक ही स्क्रीन पर"],
  forClinics2: ["Doctors' hours, open times and days off", "డాక్టర్ల సమయాలు, ఖాళీ సమయాలు, సెలవులు", "डॉक्टरों के घंटे, खुले समय और छुट्टियाँ"],
  forClinics3: ["Staff invitations and an activity log nobody can change", "సిబ్బంది ఆహ్వానాలు, ఎవరూ మార్చలేని కార్యకలాపాల లాగ్", "स्टाफ़ के निमंत्रण और ऐसा गतिविधि लॉग जिसे कोई बदल नहीं सकता"],
  // M13: trust and safety in plain words; what is in place today, no compliance or certification claims
  trustTitle: ["How we look after your records", "మీ రికార్డులను మేము ఎలా కాపాడతాం", "हम आपके रिकॉर्ड का ध्यान कैसे रखते हैं"],
  trustLead: [
    "Health records are personal. These protections are part of MedBridge today, not a promise for later.",
    "ఆరోగ్య రికార్డులు చాలా వ్యక్తిగతమైనవి. ఈ రక్షణలు ఇప్పటికే MedBridgeలో ఉన్నాయి, తర్వాత ఇచ్చే హామీ కాదు.",
    "सेहत के रिकॉर्ड बहुत निजी होते हैं। ये सुरक्षाएँ आज ही MedBridge में हैं, आगे का कोई वादा नहीं।",
  ],
  trustMfaTitle: ["A second check at sign in", "సైన్ ఇన్‌లో రెండో తనిఖీ", "साइन इन पर दूसरी जाँच"],
  trustMfa: [
    "Doctors, clinic staff and our own team must enter a code from an authenticator app on their phone before they can open any patient's records.",
    "డాక్టర్లు, క్లినిక్ సిబ్బంది, మా బృందం కూడా ఏ రోగి రికార్డులు తెరవాలన్నా ముందు తమ ఫోన్‌లోని ఆథెంటికేటర్ యాప్ కోడ్ నమోదు చేయాలి.",
    "डॉक्टर, क्लिनिक स्टाफ़ और हमारी अपनी टीम, किसी भी मरीज़ का रिकॉर्ड खोलने से पहले अपने फ़ोन के ऑथेंटिकेटर ऐप का कोड डालते हैं।",
  ],
  trustDoctorTitle: ["Doctors are checked first", "ముందు డాక్టర్ల తనిఖీ", "पहले डॉक्टरों की जाँच"],
  trustDoctor: [
    "Before a doctor can see patients here, our team checks their medical registration number and the documents they send us.",
    "ఇక్కడ ఒక డాక్టర్ రోగులను చూడటానికి ముందు, వారి మెడికల్ రిజిస్ట్రేషన్ నంబర్‌ను, వారు పంపిన పత్రాలను మా బృందం తనిఖీ చేస్తుంది.",
    "यहाँ कोई डॉक्टर मरीज़ देखे, उससे पहले हमारी टीम उनका मेडिकल रजिस्ट्रेशन नंबर और भेजे गए दस्तावेज़ जाँचती है।",
  ],
  trustPrivateTitle: ["Your records stay private", "మీ రికార్డులు గోప్యంగా ఉంటాయి", "आपके रिकॉर्ड निजी रहते हैं"],
  trustPrivate: [
    "Only you, the family members you allow and the doctors caring for you can see them. You can take back a family member's access at any time.",
    "మీరు, మీరు అనుమతించిన కుటుంబ సభ్యులు, మీకు చికిత్స చేసే డాక్టర్లు మాత్రమే వాటిని చూడగలరు. కుటుంబ సభ్యుల అనుమతిని ఎప్పుడైనా వెనక్కి తీసుకోవచ్చు.",
    "इन्हें सिर्फ़ आप, आपकी अनुमति वाले परिवारजन और आपका इलाज करने वाले डॉक्टर देख सकते हैं। परिवारजन की अनुमति आप कभी भी वापस ले सकते हैं।",
  ],
  trustLogTitle: ["Important actions are written down", "ముఖ్యమైన పనులన్నీ నమోదవుతాయి", "ज़रूरी काम दर्ज होते हैं"],
  trustLog: [
    "Signing a prescription, changing who can see records and other important actions go into an activity log that nobody can edit.",
    "ప్రిస్క్రిప్షన్‌పై సంతకం, రికార్డులు ఎవరు చూడాలో మార్చడం వంటి ముఖ్యమైన పనులు ఎవరూ మార్చలేని కార్యకలాపాల లాగ్‌లో నమోదవుతాయి.",
    "पर्चे पर हस्ताक्षर, रिकॉर्ड कौन देखे इसमें बदलाव और ऐसे दूसरे ज़रूरी काम एक गतिविधि लॉग में दर्ज होते हैं, जिसे कोई बदल नहीं सकता।",
  ],
  aboutTitle: ["About MedBridge", "MedBridge గురించి", "MedBridge के बारे में"],
  aboutLine: [
    "MedBridge is being built in India for patients, the families who look after them, and the doctors and clinics they trust. We are starting small and by invitation, so every person and record in this preview is made up.",
    "MedBridgeను భారతదేశంలో రోగుల కోసం, వారిని చూసుకునే కుటుంబాల కోసం, వారు నమ్మే డాక్టర్లు, క్లినిక్‌ల కోసం తయారు చేస్తున్నాం. చిన్నగా, ఆహ్వానం ద్వారా మొదలుపెడుతున్నాం, అందుకే ఈ ప్రివ్యూలోని వ్యక్తులు, రికార్డులు అన్నీ కల్పితం.",
    "MedBridge भारत में बन रहा है, मरीज़ों के लिए, उनका ख़याल रखने वाले परिवारों के लिए, और उन डॉक्टरों व क्लिनिकों के लिए जिन पर वे भरोसा करते हैं। हम छोटे स्तर पर और निमंत्रण से शुरुआत कर रहे हैं, इसलिए इस प्रीव्यू के सभी लोग और रिकॉर्ड बनावटी हैं।",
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
 * Pricing item: there are no prices yet (M13: the Pricing section is gone too). */
export function landingNav(signIn: string): [LandingKey, string][] {
  return [["navHome", "#top"], ["navPatients", signIn], ["navDoctors", APPLY_HASH.doctor], ["navClinics", APPLY_HASH.clinic], ["navAbout", "#about"]];
}
