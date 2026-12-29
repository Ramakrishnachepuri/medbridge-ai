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
  heroLine: ["Reports, prescriptions and visits in one place, shared only with the family members and doctors you choose.", "రిపోర్టులు, ప్రిస్క్రిప్షన్లు, సందర్శనలు ఒకే చోట; మీరు ఎంచుకున్న కుటుంబ సభ్యులు, డాక్టర్లతో మాత్రమే పంచుకుంటారు.", "रिपोर्ट, पर्चे और मुलाक़ातें एक ही जगह, सिर्फ़ उन परिवारजनों और डॉक्टरों के साथ साझा जिन्हें आप चुनते हैं।"],
  heroNote: ["In English, Telugu and Hindi.", "ఇంగ్లీష్, తెలుగు, హిందీలో.", "अंग्रेज़ी, तेलुगु और हिंदी में।"],
  // M13 (owner 2026-12-23): the hero shows how one family's care moves on MedBridge, three people with
  // initials only (no photos, no drawn phone). Names are made up and the line under it says so.
  storyTitle: ["One report, three people, no running around", "ఒక రిపోర్ట్, ముగ్గురు వ్యక్తులు, తిరగాల్సిన పని లేదు", "एक रिपोर्ट, तीन लोग, कोई भाग-दौड़ नहीं"],
  storyRole1: ["Patient, Vijayawada", "రోగి, విజయవాడ", "मरीज़, विजयवाड़ा"],
  storyText1: ["Adds her blood test report from her phone as soon as the lab sends it.", "ల్యాబ్ నుంచి రిపోర్ట్ రాగానే తన ఫోన్ నుంచే దాన్ని జత చేస్తారు.", "लैब से रिपोर्ट आते ही अपने फ़ोन से उसे जोड़ देती हैं।"],
  storyRole2: ["Her son, in Bengaluru", "ఆమె కుమారుడు, బెంగళూరులో", "उनके बेटे, बेंगलुरु में"],
  storyText2: ["Sees the report because his mother allowed it, and books her next visit.", "తల్లి అనుమతించినందున రిపోర్ట్ చూస్తాడు, ఆమె తదుపరి సందర్శనను బుక్ చేస్తాడు.", "माँ ने अनुमति दी है, इसलिए वह रिपोर्ट देखता है और उनकी अगली मुलाक़ात बुक करता है।"],
  storyRole3: ["Family physician, registration checked", "ఫ్యామిలీ డాక్టర్, రిజిస్ట్రేషన్ తనిఖీ అయింది", "फ़ैमिली डॉक्टर, रजिस्ट्रेशन जाँचा हुआ"],
  storyText3: ["Reads the report before the visit, talks it through and signs the prescription.", "సందర్శనకు ముందే రిపోర్ట్ చదివి, దాని గురించి వివరించి, ప్రిస్క్రిప్షన్\u200cపై సంతకం చేస్తారు.", "मुलाक़ात से पहले रिपोर्ट पढ़ती हैं, उस पर बात करती हैं और पर्चे पर हस्ताक्षर करती हैं।"],
  storyNote: ["An example with made-up names.", "ఇది కల్పిత పేర్లతో ఒక ఉదాహరణ.", "यह बनावटी नामों वाला एक उदाहरण है।"],
  forPatientsTitle: ["For patients and families", "రోగులు, కుటుంబాల కోసం", "मरीज़ों और परिवारों के लिए"],
  forPatientsLead: [
    "Your health history stays with you, whichever clinic or city you are in. No more searching for an old file before a visit.",
    "మీరు ఏ క్లినిక్‌కు వెళ్లినా, ఏ ఊరిలో ఉన్నా మీ ఆరోగ్య చరిత్ర మీతోనే ఉంటుంది. అపాయింట్‌మెంట్‌కు ముందు పాత ఫైల్ కోసం వెతకాల్సిన పని లేదు.",
    "आप किसी भी क्लिनिक या शहर में हों, आपकी सेहत का पूरा ब्योरा आपके साथ रहता है। मुलाक़ात से पहले पुरानी फ़ाइल ढूँढने की ज़रूरत नहीं।",
  ],
  forPatients1: ["Reports, medicines, prescriptions and your doctors' notes in one place", "రిపోర్టులు, మందులు, ప్రిస్క్రిప్షన్లు, మీ డాక్టర్ల నోట్స్ ఒకే చోట", "रिपोर्ट, दवाइयाँ, पर्चे और डॉक्टरों के नोट्स एक जगह"],
  forPatients2: ["Book, change or cancel clinic visits", "క్లినిక్ సందర్శనలను బుక్ చేయండి, మార్చండి లేదా రద్దు చేయండి", "क्लिनिक की मुलाक़ातें बुक करें, बदलें या रद्द करें"],
  forPatients3: ["Ask general health questions and see the sources", "సాధారణ ఆరోగ్య ప్రశ్నలు అడిగి, మూలాలు చూడండి", "सामान्य स्वास्थ्य सवाल पूछें और स्रोत देखें"],
  // M12: family care said once, inside the patients section (the separate audience cards are gone)
  forPatients4: ["Family members, near or abroad, can help with care when you allow it", "మీరు అనుమతిస్తే, దగ్గర ఉన్నా విదేశాల్లో ఉన్నా కుటుంబ సభ్యులు సంరక్షణలో సహాయం చేయవచ్చు", "आपकी अनुमति से परिवार के लोग, पास हों या विदेश में, देखभाल में मदद कर सकते हैं"],
  // P2 (2026-12-28, owner section 2): the patients' button creates an account (Sign in is only in the header now)
  patientsCta: ["Create patient account", "రోగి ఖాతా తెరవండి", "मरीज़ खाता बनाएँ"],
  workWithUs: ["Work with Us", "మాతో పని చేయండి", "हमारे साथ काम करें"],
  partnerWithUs: ["Partner with Us", "మాతో భాగస్వామ్యం", "हमारे साथ साझेदारी करें"],
  forDoctorsTitle: ["For doctors", "డాక్టర్ల కోసం", "डॉक्टरों के लिए"],
  forDoctorsLead: [
    "Spend the visit with your patient, not with paperwork. You see the history before they walk in, and you stay in charge of every note and prescription.",
    "అపాయింట్‌మెంట్ సమయం కాగితాల పనికి కాదు, రోగితో మాట్లాడటానికి. రోగి రాకముందే వారి చరిత్ర కనిపిస్తుంది, ప్రతి నోట్, ప్రిస్క్రిప్షన్ మీ చేతుల్లోనే ఉంటాయి.",
    "मुलाक़ात का समय काग़ज़ी काम में नहीं, मरीज़ के साथ बिताइए। मरीज़ के आने से पहले उनका पूरा ब्योरा दिखता है, और हर नोट व पर्चा आपके ही हाथ में रहता है।",
  ],
  forDoctors1: ["Your day at a glance, with the next patient ready", "తర్వాతి రోగితో సిద్ధంగా, ఒక్క చూపులో మీ రోజు", "अगले मरीज़ के साथ, एक नज़र में आपका दिन"],
  forDoctors2: ["Write your visit notes and sign them yourself", "మీ సందర్శన నోట్స్ మీరే రాసి, మీరే సంతకం చేయండి", "अपने विज़िट नोट्स खुद लिखें और खुद हस्ताक्षर करें"],
  forDoctors3: ["Prescriptions with safety checks, signed only by you", "భద్రతా తనిఖీలతో ప్రిస్క్రిప్షన్లు, మీ సంతకంతో మాత్రమే", "सुरक्षा जाँच के साथ पर्चे, सिर्फ़ आपके हस्ताक्षर से"],
  forDoctors4: ["Consultations at the hours you set", "మీరు నిర్ణయించిన సమయాల్లో సంప్రదింపులు", "आपके तय किए गए समय पर परामर्श"],
  forClinicsTitle: ["For clinics", "క్లినిక్‌ల కోసం", "क्लिनिकों के लिए"],
  forClinicsLead: [
    "Run the front desk and your doctors' calendars from one screen, so the waiting room moves and nobody is double booked.",
    "రిసెప్షన్, మీ డాక్టర్ల క్యాలెండర్లు ఒకే స్క్రీన్ నుంచి నడపండి. వెయిటింగ్ రూమ్ సాఫీగా సాగుతుంది, ఒకే సమయానికి రెండు బుకింగ్‌లు ఉండవు.",
    "रिसेप्शन और अपने डॉक्टरों का कैलेंडर एक ही स्क्रीन से संभालिए, ताकि इंतज़ार कम हो और एक समय पर दो बुकिंग न हों।",
  ],
  forClinics1: ["Today's queue with check in, in one screen", "ఈ రోజు క్యూ, చెక్-ఇన్ ఒకే స్క్రీన్‌లో", "आज की कतार और चेक-इन एक ही स्क्रीन पर"],
  forClinics2: ["Doctors' hours, open times and days off", "డాక్టర్ల సమయాలు, ఖాళీ సమయాలు, సెలవులు", "डॉक्टरों के घंटे, खुले समय और छुट्टियाँ"],
  forClinics3: ["Invite your staff and choose what each person can do", "మీ సిబ్బందిని ఆహ్వానించి, ఒక్కొక్కరు ఏమి చేయగలరో ఎంచుకోండి", "अपने स्टाफ़ को आमंत्रित करें और तय करें कि कौन क्या कर सकता है"],
  // M13: trust and safety in plain words; what is in place today, no compliance or certification claims
  trustTitle: ["How we look after your records", "మీ రికార్డులను మేము ఎలా కాపాడతాం", "हम आपके रिकॉर्ड का ध्यान कैसे रखते हैं"],
  trustLead: [
    "Health records are personal. These protections are part of MedBridge today, not a promise for later.",
    "ఆరోగ్య రికార్డులు చాలా వ్యక్తిగతమైనవి. ఈ రక్షణలు ఇప్పటికే MedBridgeలో ఉన్నాయి, తర్వాత ఇచ్చే హామీ కాదు.",
    "सेहत के रिकॉर्ड बहुत निजी होते हैं। ये सुरक्षाएँ आज ही MedBridge में हैं, आगे का कोई वादा नहीं।",
  ],
  trustMfaTitle: ["A second check at sign in", "సైన్ ఇన్‌లో రెండో తనిఖీ", "साइन इन पर दूसरी जाँच"],
  // P2 (owner decision 7): true in the pilot (a code from email) and after it (an authenticator app or a passkey)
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
  aboutTitle: ["About MedBridge", "MedBridge గురించి", "MedBridge के बारे में"],
  // P2: no "by invitation" here (whether new accounts are open is the status line, read from the server)
  aboutLine: ["MedBridge is being built in India for patients, the families who look after them, and the doctors and clinics they trust. We are starting small, with a pilot.", "రోగులు, వారిని చూసుకునే కుటుంబాలు, వారు నమ్మే డాక్టర్లు, క్లినిక్\u200cల కోసం MedBridge భారతదేశంలో రూపొందుతోంది. మేము ఒక పైలట్‌తో చిన్నగా ప్రారంభిస్తున్నాం.", "MedBridge भारत में मरीज़ों, उनकी देखभाल करने वाले परिवारों और उन डॉक्टरों व क्लिनिकों के लिए बन रहा है जिन पर वे भरोसा करते हैं। हम एक पायलट के साथ छोटे स्तर पर शुरुआत कर रहे हैं।"],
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
  // P2 (owner-approved assessment 2026-12-28, sections 2 and 9): one Sign in (header), one Get started (hero), three
  // journeys, and a status line read from the server. TE and HI were written with AI help and await a human review.
  getStarted: ["Get started", "ప్రారంభించండి", "शुरू करें"],
  journeysTitle: ["Choose how you will use MedBridge", "మీరు MedBridgeను ఎలా వాడతారో ఎంచుకోండి", "चुनें कि आप MedBridge का इस्तेमाल कैसे करेंगे"],
  journeyPatient: ["Create your account with Google or email, add family profiles and keep reports in one place.", "Google లేదా ఈమెయిల్‌తో ఖాతా తెరిచి, కుటుంబ సభ్యుల ప్రొఫైల్‌లు జోడించి, రిపోర్టులను ఒకే చోట ఉంచండి.", "Google या ईमेल से खाता बनाएँ, परिवार की प्रोफ़ाइल जोड़ें और रिपोर्ट एक ही जगह रखें।"],
  journeyDoctor: ["Apply with Google or email. Our team checks your medical registration before you see any patient.", "Google లేదా ఈమెయిల్‌తో దరఖాస్తు చేయండి. మీరు ఏ రోగిని చూసే ముందైనా మా బృందం మీ మెడికల్ రిజిస్ట్రేషన్‌ను తనిఖీ చేస్తుంది.", "Google या ईमेल से आवेदन करें। आप किसी मरीज़ को देखें, इससे पहले हमारी टीम आपका मेडिकल पंजीकरण जाँचती है।"],
  journeyClinic: ["Register your clinic as its owner or administrator. We check the clinic before it goes live.", "మీ క్లినిక్‌ను దాని యజమానిగా లేదా నిర్వాహకుడిగా నమోదు చేయండి. క్లినిక్ ప్రారంభమయ్యే ముందు మేము దాన్ని తనిఖీ చేస్తాము.", "अपने क्लिनिक को उसके मालिक या प्रबंधक के रूप में पंजीकृत करें। क्लिनिक शुरू होने से पहले हम उसकी जाँच करते हैं।"],
  doctorCta: ["Apply as a doctor", "డాక్టర్‌గా దరఖాస్తు చేయండి", "डॉक्टर के रूप में आवेदन करें"],
  clinicCta: ["Register your clinic", "మీ క్లినిక్‌ను నమోదు చేయండి", "अपना क्लिनिक पंजीकृत करें"],
  statusChecking: ["Checking whether new accounts are open...", "కొత్త ఖాతాలు తెరిచి ఉన్నాయో చూస్తున్నాం...", "देख रहे हैं कि नए खाते खुले हैं या नहीं..."],
  statusOpen: ["Pilot open: anyone can create a test account until {date}.", "పైలట్ తెరిచి ఉంది: {date} వరకు ఎవరైనా పరీక్ష ఖాతా తెరవవచ్చు.", "पायलट खुला है: {date} तक कोई भी परीक्षण खाता बना सकता है।"],
  statusPublic: ["New accounts are open.", "కొత్త ఖాతాలు తెరిచి ఉన్నాయి.", "नए खाते खुले हैं।"],
  statusInvite: ["By invitation: open the link in your invitation email to create an account.", "ఆహ్వానం ద్వారా: ఖాతా తెరవడానికి మీ ఆహ్వాన ఈమెయిల్‌లోని లింక్ తెరవండి.", "निमंत्रण से: खाता बनाने के लिए अपने निमंत्रण ईमेल का लिंक खोलें।"],
  statusClosed: ["New accounts are closed right now. If you already have an account, please sign in.", "ప్రస్తుతం కొత్త ఖాతాలు మూసి ఉన్నాయి. మీకు ఇప్పటికే ఖాతా ఉంటే, దయచేసి సైన్ ఇన్ చేయండి.", "अभी नए खाते बंद हैं। अगर आपका खाता पहले से है, तो कृपया साइन इन करें।"],
  statusUnknown: ["We could not check right now. You can still press Get started.", "ప్రస్తుతం చూడలేకపోయాము. మీరు ఇప్పటికీ ప్రారంభించండి నొక్కవచ్చు.", "अभी जाँच नहीं हो पाई। आप फिर भी शुरू करें दबा सकते हैं।"],
  pilotMadeUp: ["Use made-up information only. Never enter real medical details during the pilot.", "కల్పిత సమాచారం మాత్రమే వాడండి. పైలట్ సమయంలో నిజమైన వైద్య వివరాలు ఎప్పుడూ నమోదు చేయవద్దు.", "केवल बनावटी जानकारी डालें। पायलट के दौरान असली मेडिकल विवरण कभी न डालें।"],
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

/** The header menu (desktop bar and phone Menu), M12 nav fix 2026-12-22: every item moves the person somewhere
 * they can see. Home is the top of this page; For Patients is the patient sign-up (P2: ?start=patient, with Sign in for
 * an existing account; the review build, which has no sign-up, keeps the sign-in page);
 * For Doctors and For Clinics open the Work with Us and Partner with Us forms; About is its own section. No
 * Pricing item: there are no prices yet (M13: the Pricing section is gone too). */
export function landingNav(signIn: string, patient = signIn): [LandingKey, string][] {
  return [["navHome", "#top"], ["navPatients", patient], ["navDoctors", APPLY_HASH.doctor], ["navClinics", APPLY_HASH.clinic], ["navAbout", "#about"]];
}
