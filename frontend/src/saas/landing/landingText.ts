// M9 public landing page words in English, Telugu and Hindi. WS2 (owner UAT 2026-12-31 and the 15:41 CST homepage
// brief): a simpler commercial home page: one Sign in (header), one Get started (hero), a short value proposition,
// how it works in three steps, real product screens, one line per audience, what protects records today, one safety
// line in the footer and one small pilot notice (until 26 January 2027, owner decision D3). The story, About and
// status-line clutter is gone. English is the reference; Telugu and Hindi were written with AI help and are NOT yet
// reviewed by a native speaker. No compliance claims, no em or en dashes, no technical words (copy rules).
import { type Lang, pick, type T3 } from "../shell/i18n";

export const LANDING_TEXT = Object.freeze({
  navHow: ["How it works", "ఇది ఎలా పనిచేస్తుంది", "यह कैसे काम करता है"],
  navPatients: ["For patients", "రోగుల కోసం", "मरीज़ों के लिए"],
  navDoctors: ["For doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  navClinics: ["For clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  signIn: ["Sign in", "సైన్ ఇన్", "साइन इन"],
  menu: ["Menu", "మెనూ", "मेनू"],
  language: ["Language", "భాష", "भाषा"],
  homeLabel: ["MedBridge home", "MedBridge హోమ్", "MedBridge होम"],
  eyebrow: ["Health records, visits and family care", "ఆరోగ్య రికార్డులు, సందర్శనలు, కుటుంబ సంరక్షణ", "स्वास्थ्य रिकॉर्ड, मुलाक़ातें और परिवार की देखभाल"],
  heroTitle: ["Your health, connected for life", "మీ ఆరోగ్యం, జీవితాంతం అనుసంధానంగా", "आपकी सेहत, हमेशा जुड़ी हुई"],
  heroLine: [
    "Keep reports and prescriptions in one place, book clinic visits, and share them only with the family members and doctors you choose.",
    "రిపోర్టులు, ప్రిస్క్రిప్షన్లను ఒకే చోట ఉంచండి, క్లినిక్ సందర్శనలు బుక్ చేయండి, మీరు ఎంచుకున్న కుటుంబ సభ్యులు, డాక్టర్లతో మాత్రమే పంచుకోండి.",
    "रिपोर्ट और पर्चे एक जगह रखें, क्लिनिक की मुलाक़ात बुक करें, और उन्हें सिर्फ़ उन परिवारजनों और डॉक्टरों के साथ साझा करें जिन्हें आप चुनते हैं।",
  ],
  getStarted: ["Get started", "ప్రారంభించండి", "शुरू करें"],
  seeHow: ["See how it works", "ఇది ఎలా పనిచేస్తుందో చూడండి", "देखें यह कैसे काम करता है"],
  point1: ["English, Telugu and Hindi", "ఇంగ్లీష్, తెలుగు, హిందీ", "अंग्रेज़ी, तेलुगु और हिंदी"],
  point2: ["You choose who sees your records", "మీ రికార్డులు ఎవరు చూడాలో మీరే ఎంచుకుంటారు", "आपके रिकॉर्ड कौन देखे, यह आप तय करते हैं"],
  point3: ["Every doctor is checked by our team", "ప్రతి డాక్టర్‌ను మా బృందం తనిఖీ చేస్తుంది", "हर डॉक्टर की जाँच हमारी टीम करती है"],
  howTitle: ["How it works", "ఇది ఎలా పనిచేస్తుంది", "यह कैसे काम करता है"],
  howLead: ["Three steps, a few minutes, from your phone or computer.", "మూడు దశలు, కొన్ని నిమిషాలు, మీ ఫోన్ లేదా కంప్యూటర్ నుంచి.", "तीन कदम, कुछ मिनट, अपने फ़ोन या कंप्यूटर से।"],
  step: ["Step", "దశ", "चरण"],
  step1Title: ["Create your account", "మీ ఖాతా తెరవండి", "अपना खाता बनाएँ"],
  step1: ["Sign up with Google or a one-time code sent to your email. Add profiles for the family members you look after.", "Google లేదా మీ ఈమెయిల్‌కు వచ్చే ఒక్కసారి కోడ్‌తో సైన్ అప్ చేయండి. మీరు చూసుకునే కుటుంబ సభ్యుల ప్రొఫైల్‌లు జోడించండి.", "Google या अपने ईमेल पर आए एक बार के कोड से साइन अप करें। जिन परिवारजनों की देखभाल करते हैं, उनकी प्रोफ़ाइल जोड़ें।"],
  step2Title: ["Add your reports", "మీ రిపోర్టులు జోడించండి", "अपनी रिपोर्ट जोड़ें"],
  step2: ["Add a lab report or prescription from your phone. MedBridge shows the values in plain words, next to their normal range.", "మీ ఫోన్ నుంచి ల్యాబ్ రిపోర్ట్ లేదా ప్రిస్క్రిప్షన్ జోడించండి. MedBridge విలువలను వాటి సాధారణ పరిధి పక్కన సరళమైన మాటల్లో చూపిస్తుంది.", "अपने फ़ोन से लैब रिपोर्ट या पर्चा जोड़ें। MedBridge मान उनकी सामान्य सीमा के साथ आसान शब्दों में दिखाता है।"],
  step3Title: ["Share and book", "పంచుకోండి, బుక్ చేయండి", "साझा करें और बुक करें"],
  step3: ["Let family help with care, give your doctor the history before the visit, and book your next appointment.", "సంరక్షణలో కుటుంబం సహాయం చేసేలా అనుమతించండి, సందర్శనకు ముందే డాక్టర్‌కు చరిత్ర ఇవ్వండి, తదుపరి అపాయింట్‌మెంట్ బుక్ చేయండి.", "देखभाल में परिवार को मदद करने दें, मुलाक़ात से पहले डॉक्टर को पूरा ब्योरा दें और अगली मुलाक़ात बुक करें।"],
  screensTitle: ["See MedBridge at work", "MedBridge పనిచేసే విధానం చూడండి", "MedBridge को काम करते देखें"],
  screensLead: ["Real MedBridge screens, shown with made-up example data.", "నిజమైన MedBridge స్క్రీన్‌లు, కల్పిత ఉదాహరణ డేటాతో.", "MedBridge की असली स्क्रीन, बनावटी उदाहरण डेटा के साथ।"],
  shotPatient: ["A patient's home screen on a computer", "కంప్యూటర్‌లో రోగి హోమ్ స్క్రీన్", "कंप्यूटर पर मरीज़ की होम स्क्रीन"],
  shotPhone: ["The same home screen on a phone", "అదే హోమ్ స్క్రీన్ ఫోన్‌లో", "वही होम स्क्रीन फ़ोन पर"],
  shotDoctor: ["A doctor's day at a glance", "ఒక్క చూపులో డాక్టర్ రోజు", "एक नज़र में डॉक्टर का दिन"],
  photoConsult: ["A doctor talking with an older patient at her desk", "తన డెస్క్ వద్ద వృద్ధ రోగితో మాట్లాడుతున్న డాక్టర్", "अपनी मेज़ पर एक बुज़ुर्ग मरीज़ से बात करती डॉक्टर"],
  photoFamily: ["A grandfather and his grandson with their doctor", "తమ డాక్టర్‌తో తాతయ్య, మనవడు", "अपनी डॉक्टर के साथ दादा और पोता"],
  audienceTitle: ["Built for everyone in care", "సంరక్షణలో ఉన్న అందరి కోసం", "देखभाल से जुड़े हर व्यक्ति के लिए"],
  forPatientsTitle: ["For patients and families", "రోగులు, కుటుంబాల కోసం", "मरीज़ों और परिवारों के लिए"],
  forPatientsLead: [
    "Your health history stays with you, whichever clinic or city you are in. No more searching for an old file before a visit.",
    "మీరు ఏ క్లినిక్‌కు వెళ్లినా, ఏ ఊరిలో ఉన్నా మీ ఆరోగ్య చరిత్ర మీతోనే ఉంటుంది. అపాయింట్‌మెంట్‌కు ముందు పాత ఫైల్ కోసం వెతకాల్సిన పని లేదు.",
    "आप किसी भी क्लिनिक या शहर में हों, आपकी सेहत का पूरा ब्योरा आपके साथ रहता है। मुलाक़ात से पहले पुरानी फ़ाइल ढूँढने की ज़रूरत नहीं।",
  ],
  forPatients1: ["Reports, medicines, prescriptions and your doctors' notes in one place", "రిపోర్టులు, మందులు, ప్రిస్క్రిప్షన్లు, మీ డాక్టర్ల నోట్స్ ఒకే చోట", "रिपोर्ट, दवाइयाँ, पर्चे और डॉक्टरों के नोट्स एक जगह"],
  forPatients2: ["Book, change or cancel clinic visits", "క్లినిక్ సందర్శనలను బుక్ చేయండి, మార్చండి లేదా రద్దు చేయండి", "क्लिनिक की मुलाक़ातें बुक करें, बदलें या रद्द करें"],
  forPatients4: ["Family members, near or abroad, can help with care when you allow it", "మీరు అనుమతిస్తే, దగ్గర ఉన్నా విదేశాల్లో ఉన్నా కుటుంబ సభ్యులు సంరక్షణలో సహాయం చేయవచ్చు", "आपकी अनुमति से परिवार के लोग, पास हों या विदेश में, देखभाल में मदद कर सकते हैं"],
  patientsCta: ["Create patient account", "రోగి ఖాతా తెరవండి", "मरीज़ खाता बनाएँ"],
  forDoctorsTitle: ["For doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  forDoctorsLead: [
    "Spend the visit with your patient, not with paperwork. You see the history before they walk in, and you stay in charge of every note and prescription.",
    "అపాయింట్‌మెంట్ సమయం కాగితాల పనికి కాదు, రోగితో మాట్లాడటానికి. రోగి రాకముందే వారి చరిత్ర కనిపిస్తుంది, ప్రతి నోట్, ప్రిస్క్రిప్షన్ మీ చేతుల్లోనే ఉంటాయి.",
    "मुलाक़ात का समय काग़ज़ी काम में नहीं, मरीज़ के साथ बिताइए। मरीज़ के आने से पहले उनका पूरा ब्योरा दिखता है, और हर नोट व पर्चा आपके ही हाथ में रहता है।",
  ],
  forDoctors1: ["Your day at a glance, with the next patient ready", "తర్వాతి రోగితో సిద్ధంగా, ఒక్క చూపులో మీ రోజు", "अगले मरीज़ के साथ, एक नज़र में आपका दिन"],
  forDoctors3: ["Prescriptions with safety checks, signed only by you", "భద్రతా తనిఖీలతో ప్రిస్క్రిప్షన్లు, మీ సంతకంతో మాత్రమే", "सुरक्षा जाँच के साथ पर्चे, सिर्फ़ आपके हस्ताक्षर से"],
  forDoctors4: ["Consultations at the hours you set", "మీరు నిర్ణయించిన సమయాల్లో సంప్రదింపులు", "आपके तय किए गए समय पर परामर्श"],
  doctorCta: ["Apply as a doctor", "డాక్టర్‌గా దరఖాస్తు చేయండి", "डॉक्टर के रूप में आवेदन करें"],
  forClinicsTitle: ["For clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  forClinicsLead: [
    "Run the front desk and your doctors' calendars from one screen, so the waiting room moves and nobody is double booked.",
    "రిసెప్షన్, మీ డాక్టర్ల క్యాలెండర్లు ఒకే స్క్రీన్ నుంచి నడపండి. వెయిటింగ్ రూమ్ సాఫీగా సాగుతుంది, ఒకే సమయానికి రెండు బుకింగ్‌లు ఉండవు.",
    "रिसेप्शन और अपने डॉक्टरों का कैलेंडर एक ही स्क्रीन से संभालिए, ताकि इंतज़ार कम हो और एक समय पर दो बुकिंग न हों।",
  ],
  forClinics1: ["Today's queue with check in, in one screen", "ఈ రోజు క్యూ, చెక్-ఇన్ ఒకే స్క్రీన్‌లో", "आज की कतार और चेक-इन एक ही स्क्रीन पर"],
  forClinics2: ["Doctors' hours, open times and days off", "డాక్టర్ల సమయాలు, ఖాళీ సమయాలు, సెలవులు", "डॉक्टरों के घंटे, खुले समय और छुट्टियाँ"],
  forClinics3: ["Invite your staff and choose what each person can do", "మీ సిబ్బందిని ఆహ్వానించి, ఒక్కొక్కరు ఏమి చేయగలరో ఎంచుకోండి", "अपने स्टाफ़ को आमंत्रित करें और तय करें कि कौन क्या कर सकता है"],
  clinicCta: ["Register your clinic", "మీ క్లినిక్‌ను నమోదు చేయండి", "अपना क्लिनिक पंजीकृत करें"],
  trustTitle: ["How we look after your records", "మీ రికార్డులను మేము ఎలా కాపాడతాం", "हम आपके रिकॉर्ड का ध्यान कैसे रखते हैं"],
  trustLead: [
    "Health records are personal. These protections are part of MedBridge today, not a promise for later.",
    "ఆరోగ్య రికార్డులు చాలా వ్యక్తిగతమైనవి. ఈ రక్షణలు ఇప్పటికే MedBridgeలో ఉన్నాయి, తర్వాత ఇచ్చే హామీ కాదు.",
    "सेहत के रिकॉर्ड बहुत निजी होते हैं। ये सुरक्षाएँ आज ही MedBridge में हैं, आगे का कोई वादा नहीं।",
  ],
  trustMfaTitle: ["A second check at sign in", "సైన్ ఇన్‌లో రెండో తనిఖీ", "साइन इन पर दूसरी जाँच"],
  trustMfa: [
    "Doctors, clinic staff and our own team must enter a one-time code at sign in before they can open any patient's records.",
    "డాక్టర్లు, క్లినిక్ సిబ్బంది, మా బృందం కూడా ఏ రోగి రికార్డులు తెరవాలన్నా ముందు సైన్ ఇన్‌లో ఒకసారి మాత్రమే పనిచేసే కోడ్ నమోదు చేయాలి.",
    "डॉक्टर, क्लिनिक स्टाफ़ और हमारी अपनी टीम, किसी भी मरीज़ का रिकॉर्ड खोलने से पहले साइन इन पर एक बार चलने वाला कोड डालते हैं।",
  ],
  trustDoctorTitle: ["Doctors are checked first", "ముందు డాక్టర్ల తనిఖీ", "पहले डॉक्टरों की जाँच"],
  trustDoctor: ["Before a doctor can see patients here, two different people on our team check their medical registration.", "ఇక్కడ డాక్టర్ రోగులను చూసే ముందు, మా బృందంలోని ఇద్దరు వేర్వేరు వ్యక్తులు వారి మెడికల్ రిజిస్ట్రేషన్\u200cను తనిఖీ చేస్తారు.", "यहाँ कोई डॉक्टर मरीज़ों को देखे, इससे पहले हमारी टीम के दो अलग-अलग लोग उनका मेडिकल पंजीकरण जाँचते हैं।"],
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
  footerLine: ["Health records, visits and family care, in one place.", "ఆరోగ్య రికార్డులు, సందర్శనలు, కుటుంబ సంరక్షణ, ఒకే చోట.", "स्वास्थ्य रिकॉर्ड, मुलाक़ातें और परिवार की देखभाल, एक ही जगह।"],
  aiNote: ["", "ఈ తెలుగు పాఠం AI సహాయంతో రాసింది, ఇంకా సమీక్షించలేదు. ఇంగ్లీష్ ప్రామాణికం.", "यह हिंदी पाठ AI की मदद से लिखा गया है, अभी समीक्षा नहीं हुई। अंग्रेज़ी ही मानक है।"],
  // Owner decision D3 (2026-12-31): one small notice while the open pilot runs, hidden after 26 January 2027, 12:00 CST
  pilotNotice: ["Pilot until 26 January 2027: please use made-up information only, never real medical details.", "26 జనవరి 2027 వరకు పైలట్: దయచేసి కల్పిత సమాచారం మాత్రమే వాడండి, నిజమైన వైద్య వివరాలు ఎప్పుడూ వద్దు.", "26 जनवरी 2027 तक पायलट: कृपया केवल बनावटी जानकारी डालें, असली मेडिकल विवरण कभी नहीं।"],
  dismiss: ["Dismiss this notice", "ఈ నోటీసును మూసివేయండి", "यह सूचना बंद करें"],
  // M10 Phase 1 (FUNC-22): the review build has no sign-up (invitation only), so it offers Sign in alone
  inviteOnly: ["This preview is by invitation only. Sign in with the account you were invited with.", "ఈ ప్రివ్యూ ఆహ్వానం ద్వారా మాత్రమే. మీకు ఆహ్వానం వచ్చిన ఖాతాతో సైన్ ఇన్ చేయండి.", "यह प्रीव्यू केवल निमंत्रण से है। जिस खाते से आपको निमंत्रण मिला है, उससे साइन इन करें।"],
  // P2 (decision 6): what the server says about new accounts; shown only when they are not open (by invitation or closed)
  statusChecking: ["Checking whether new accounts are open...", "కొత్త ఖాతాలు తెరిచి ఉన్నాయో చూస్తున్నాం...", "देख रहे हैं कि नए खाते खुले हैं या नहीं..."],
  statusOpen: ["Pilot open: anyone can create a test account until {date}.", "పైలట్ తెరిచి ఉంది: {date} వరకు ఎవరైనా పరీక్ష ఖాతా తెరవవచ్చు.", "पायलट खुला है: {date} तक कोई भी परीक्षण खाता बना सकता है।"],
  statusPublic: ["New accounts are open.", "కొత్త ఖాతాలు తెరిచి ఉన్నాయి.", "नए खाते खुले हैं।"],
  statusInvite: ["By invitation: open the link in your invitation email to create an account.", "ఆహ్వానం ద్వారా: ఖాతా తెరవడానికి మీ ఆహ్వాన ఈమెయిల్‌లోని లింక్ తెరవండి.", "निमंत्रण से: खाता बनाने के लिए अपने निमंत्रण ईमेल का लिंक खोलें।"],
  statusClosed: ["New accounts are closed right now. If you already have an account, please sign in.", "ప్రస్తుతం కొత్త ఖాతాలు మూసి ఉన్నాయి. మీకు ఇప్పటికే ఖాతా ఉంటే, దయచేసి సైన్ ఇన్ చేయండి.", "अभी नए खाते बंद हैं। अगर आपका खाता पहले से है, तो कृपया साइन इन करें।"],
  statusUnknown: ["We could not check right now. You can still press Get started.", "ప్రస్తుతం చూడలేకపోయాము. మీరు ఇప్పటికీ ప్రారంభించండి నొక్కవచ్చు.", "अभी जाँच नहीं हो पाई। आप फिर भी शुरू करें दबा सकते हैं।"],
} satisfies Record<string, T3>);

export type LandingKey = keyof typeof LANDING_TEXT;
export const tl = (lang: Lang, k: LandingKey): string => pick(LANDING_TEXT[k], lang);

/** Where Sign in goes (M12, owner 2026-12-22): one common sign-in page that finds the person's role and opens
 * their workspace (a chooser only for someone with several roles). The review site's root is that page; every other
 * build has it at /signin.html. Fixed same-origin addresses only, never from the URL. Sign-up lives on that page
 * (Create account, only while the server's registration flag allows it). */
export function landingLinks(review: boolean, root = false): { signIn: string; start: string; patient: string; doctor: string; clinic: string } {
  const signIn = review ? "/" : root ? "/signin.html" : "./signin.html";
  // P2: Get started (the chooser) and the three journeys open the same sign-in page with a fixed query; the review
  // build has no sign-up, so they are not drawn there
  return { signIn, start: `${signIn}?start`, patient: `${signIn}?start=patient`, doctor: `${signIn}?join=doctor`, clinic: `${signIn}?join=clinic` };
}

/** The header menu (desktop bar and phone Menu). WS2 (owner 2026-12-31): every item goes to a section of this page
 * that exists on every build: How it works, and one section per audience, each with its own working button (the
 * patient sign-up; the doctor and clinic applications, which open their first step on the sign-in page when the server
 * offers that onboarding, and otherwise the Work with Us and Partner with Us pages). Before WS2 the doctor and clinic
 * items opened those pages straight from the menu. */
export function landingNav(): [LandingKey, string][] {
  return [["navHow", "#how"], ["navPatients", "#patients"], ["navDoctors", "#doctors"], ["navClinics", "#clinics"]];
}
