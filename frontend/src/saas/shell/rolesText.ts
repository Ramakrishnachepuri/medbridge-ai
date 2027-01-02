// P3 (consolidated assessment 2026-12-28, section 6): words of "My roles" (one account, several workspaces), "Add a
// role" and the clinic owner's "Add yourself as a doctor of this clinic", in English, Telugu and Hindi. English is
// the reference; Telugu and Hindi were written with AI help and await a native speaker's review.
import { type Lang, pick, type T3 } from "./i18n";

export const ROLES_TEXT = Object.freeze({
  rolesButton: ["My roles", "నా పాత్రలు", "मेरी भूमिकाएँ"],
  // WS3 (N4.1, owner decision D6, 2026-12-31): My roles moved from the header into Profile and settings (TE/HI: native review)
  profileButton: ["Profile and settings", "ప్రొఫైల్, సెట్టింగ్‌లు", "प्रोफ़ाइल और सेटिंग"],
  profileLead: ["Your text size and your roles for this account.", "ఈ ఖాతాకు మీ అక్షరాల పరిమాణం, మీ పాత్రలు.", "इस खाते के लिए आपके अक्षरों का आकार और आपकी भूमिकाएँ।"],
  rolesInProfile: ["To apply for another role, open Profile and settings.", "మరో పాత్రకు దరఖాస్తు చేయడానికి ప్రొఫైల్, సెట్టింగ్‌లు తెరవండి.", "दूसरी भूमिका के लिए आवेदन करने को प्रोफ़ाइल और सेटिंग खोलें।"],
  rolesRowSub: ["See your workspaces, switch, or apply as a doctor or clinic.", "మీ వర్క్‌స్పేస్‌లు చూడండి, మార్చండి, లేదా డాక్టర్ లేదా క్లినిక్‌గా దరఖాస్తు చేయండి.", "अपने वर्कस्पेस देखें, बदलें, या डॉक्टर या क्लिनिक के रूप में आवेदन करें।"],
  tryAgain: ["Try again", "మళ్లీ ప్రయత్నించండి", "फिर से कोशिश करें"],
  rolesTitle: ["Your workspaces and roles", "మీ వర్క్‌స్పేస్‌లు మరియు పాత్రలు", "आपके वर्कस्पेस और भूमिकाएँ"],
  oneAccount: ["One account and one sign-in for every role.", "ప్రతి పాత్రకు ఒకే ఖాతా, ఒకే సైన్ ఇన్.", "हर भूमिका के लिए एक ही खाता और एक ही साइन इन।"],
  otherRoles: ["Other roles", "ఇతర పాత్రలు", "दूसरी भूमिकाएँ"],
  stOpen: ["Open", "తెరిచి ఉంది", "खुला है"],
  stActive: ["Active", "సక్రియంగా ఉంది", "सक्रिय"],
  stReview: ["Under review", "సమీక్షలో ఉంది", "समीक्षा में"],
  stVerifying: ["Being verified", "ధృవీకరణ జరుగుతోంది", "सत्यापन जारी है"],
  stApproved: ["Approved", "ఆమోదించబడింది", "स्वीकृत"],
  stRejected: ["Not approved", "ఆమోదించబడలేదు", "स्वीकृत नहीं"],
  stPaused: ["Paused for this role", "ఈ పాత్రకు నిలిపివేయబడింది", "इस भूमिका के लिए रोका गया"],
  stDraft: ["Draft saved", "డ్రాఫ్ట్ సేవ్ అయింది", "ड्राफ़्ट सहेजा गया"],
  notApplied: ["Not applied", "దరఖాస్తు చేయలేదు", "आवेदन नहीं किया"],
  sentOn: ["Application sent {date}", "దరఖాస్తు పంపిన తేదీ {date}", "आवेदन भेजा गया {date}"],
  pausedAt: ["Paused by {clinic}", "{clinic} నిలిపివేసింది", "{clinic} ने रोका"],
  pausedSub: ["Your other roles keep working.", "మీ ఇతర పాత్రలు యథావిధిగా పనిచేస్తాయి.", "आपकी दूसरी भूमिकाएँ चलती रहती हैं।"],
  verifyingSub: ["Two MedBridge reviewers check your registration.", "ఇద్దరు MedBridge సమీక్షకులు మీ రిజిస్ట్రేషన్‌ను తనిఖీ చేస్తారు.", "MedBridge के दो समीक्षक आपका पंजीकरण जाँचते हैं।"],
  apply: ["Apply", "దరఖాస్తు చేయండి", "आवेदन करें"],
  applyAgain: ["Apply again", "మళ్లీ దరఖాస్తు చేయండి", "फिर से आवेदन करें"],
  view: ["View", "చూడండి", "देखें"],
  continueDraft: ["Continue", "కొనసాగించండి", "जारी रखें"],
  familyNote: ["Family member: a patient invites you from their own account.", "కుటుంబ సభ్యులు: రోగి తన ఖాతా నుండి మిమ్మల్ని ఆహ్వానిస్తారు.", "परिवार सदस्य: मरीज़ अपने खाते से आपको आमंत्रित करते हैं।"],
  closedNote: ["Doctor and clinic applications are not open right now.", "డాక్టర్ మరియు క్లినిక్ దరఖాస్తులు ప్రస్తుతం తెరిచి లేవు.", "डॉक्टर और क्लिनिक के आवेदन अभी खुले नहीं हैं।"],
  loadFailed: ["We could not load your applications. Please try again.", "మీ దరఖాస్తులను చూపలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.", "हम आपके आवेदन नहीं दिखा सके। कृपया फिर से कोशिश करें।"],
  switchNote: [
    "Switching never signs you out. Staff workspaces may ask you to confirm it is you with a code.",
    "వర్క్‌స్పేస్ మార్చినా మీరు సైన్ అవుట్ కారు. సిబ్బంది వర్క్‌స్పేస్‌లు కోడ్‌తో మీరేనని నిర్ధారించమని అడగవచ్చు.",
    "वर्कस्पेस बदलने पर आप साइन आउट नहीं होते। स्टाफ़ वर्कस्पेस कोड से पुष्टि करने को कह सकते हैं कि यह आप ही हैं।",
  ],
  addRoleTitle: ["Add a role", "పాత్రను జోడించండి", "भूमिका जोड़ें"],
  addRoleLead: [
    "You apply with this same account. Your other workspaces stay as they are while MedBridge reviews your application.",
    "మీరు ఇదే ఖాతాతో దరఖాస్తు చేస్తారు. MedBridge మీ దరఖాస్తును సమీక్షించే సమయంలో మీ ఇతర వర్క్‌స్పేస్‌లు యథావిధిగా ఉంటాయి.",
    "आप इसी खाते से आवेदन करते हैं। जब तक MedBridge आपके आवेदन की समीक्षा करता है, आपके दूसरे वर्कस्पेस वैसे ही रहते हैं।",
  ],
  back: ["Back to my workspace", "నా వర్క్‌స్పేస్‌కు తిరిగి వెళ్లండి", "मेरे वर्कस्पेस पर वापस जाएँ"],
  sdTitle: ["Are you also a doctor here?", "మీరు ఇక్కడ డాక్టర్ కూడానా?", "क्या आप यहाँ डॉक्टर भी हैं?"],
  sdLead: [
    "Add yourself as a doctor of this clinic with the same account. Two MedBridge reviewers verify your registration before any patient is shared with you.",
    "ఇదే ఖాతాతో ఈ క్లినిక్ డాక్టర్‌గా మిమ్మల్ని మీరు జోడించుకోండి. ఏ రోగి సమాచారం మీతో పంచుకునే ముందు ఇద్దరు MedBridge సమీక్షకులు మీ రిజిస్ట్రేషన్‌ను ధృవీకరిస్తారు.",
    "इसी खाते से खुद को इस क्लिनिक के डॉक्टर के रूप में जोड़ें। किसी भी मरीज़ की जानकारी आपसे साझा होने से पहले MedBridge के दो समीक्षक आपका पंजीकरण सत्यापित करते हैं।",
  ],
  sdOpen: ["Add yourself as a doctor of this clinic", "ఈ క్లినిక్ డాక్టర్‌గా మిమ్మల్ని జోడించుకోండి", "खुद को इस क्लिनिक के डॉक्टर के रूप में जोड़ें"],
  sdCouncil: ["Medical council", "మెడికల్ కౌన్సిల్", "मेडिकल काउंसिल"],
  sdReg: ["Registration number", "రిజిస్ట్రేషన్ నంబర్", "पंजीकरण संख्या"],
  sdAdd: ["Add me as a doctor", "నన్ను డాక్టర్‌గా జోడించండి", "मुझे डॉक्टर के रूप में जोड़ें"],
  sdCancel: ["Cancel", "రద్దు చేయండి", "रद्द करें"],
  sdNeed: ["Please give your medical council and registration number.", "దయచేసి మీ మెడికల్ కౌన్సిల్ మరియు రిజిస్ట్రేషన్ నంబర్ ఇవ్వండి.", "कृपया अपनी मेडिकल काउंसिल और पंजीकरण संख्या दें।"],
  sdDone: [
    "Done. Your doctor workspace is ready, and your registration is now with MedBridge for verification.",
    "పూర్తయింది. మీ డాక్టర్ వర్క్‌స్పేస్ సిద్ధంగా ఉంది, మీ రిజిస్ట్రేషన్ ఇప్పుడు ధృవీకరణ కోసం MedBridge వద్ద ఉంది.",
    "हो गया। आपका डॉक्टर वर्कस्पेस तैयार है, और आपका पंजीकरण अब सत्यापन के लिए MedBridge के पास है।",
  ],
  sdGo: ["Open doctor workspace", "డాక్టర్ వర్క్‌స్పేస్ తెరవండి", "डॉक्टर वर्कस्पेस खोलें"],
  sdFailed: ["That did not work. Please try again.", "అది పని చేయలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.", "यह नहीं हुआ। कृपया फिर से कोशिश करें।"],
} satisfies Record<string, T3>);

export type RolesKey = keyof typeof ROLES_TEXT;

export function rt3(lang: Lang, k: RolesKey, vars?: Record<string, string>): string {
  let s = pick(ROLES_TEXT[k], lang);
  for (const [n, v] of Object.entries(vars ?? {})) s = s.split(`{${n}}`).join(v);
  return s;
}
