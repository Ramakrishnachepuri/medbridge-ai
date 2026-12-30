// M10 Phase 2b: words of the redesigned family screens (mockups f-home, f-person, f-records,
// f-records-manage, f-switch-person, f-visits, f-updates) in English, Telugu and Hindi. English is the
// reference; Telugu and Hindi need a human reviewer before real patient use (O10). Every key has all three
// languages (famText.test.ts checks). {x} is filled in.
import { type Lang, pick, type T3 } from "../shell/i18n";
import { pt, SCOPE_T3, scopeText } from "../patient/ptText";

export const FAM_TEXT = Object.freeze({
  hello: ["Hello, {name}", "నమస్కారం, {name}", "नमस्ते, {name}"],
  homeLine: ["The people who share their health records with you.", "తమ ఆరోగ్య రికార్డులను మీతో పంచుకునే వారు.", "जो अपने स्वास्थ्य रिकॉर्ड आपसे साझा करते हैं।"],
  careFor: ["People you care for", "మీరు చూసుకునే వారు", "जिनकी आप देखभाल करते हैं"],
  invitations: ["Invitations", "ఆహ్వానాలు", "निमंत्रण"],
  invitedYou: ["{who} invited you", "{who} మిమ్మల్ని ఆహ్వానించారు", "{who} ने आपको बुलाया है"],
  toSee: ["To see: {list}", "చూడటానికి: {list}", "देखने के लिए: {list}"],
  shares: ["Shares {list}", "పంచుకునేవి: {list}", "साझा करते हैं: {list}"],
  nextVisitAt: ["Next visit: {when}", "తదుపరి సందర్శన: {when}", "अगली मुलाक़ात: {when}"],
  noneYet: ["No one shares their records with you yet. When someone invites you, the invitation appears here.", "ఇంకా ఎవరూ తమ రికార్డులను మీతో పంచుకోలేదు. ఎవరైనా ఆహ్వానిస్తే, ఆహ్వానం ఇక్కడ కనిపిస్తుంది.", "अभी कोई अपने रिकॉर्ड आपसे साझा नहीं करता। कोई आपको बुलाए तो निमंत्रण यहाँ दिखेगा।"],
  switchPerson: ["Switch person", "వ్యక్తిని మార్చండి", "व्यक्ति बदलें"],
  whoHelping: ["Who are you helping?", "మీరు ఎవరికి సహాయం చేస్తున్నారు?", "आप किसकी मदद कर रहे हैं?"],
  invitationWaiting: ["Invitation waiting", "ఆహ్వానం ఎదురుచూస్తోంది", "निमंत्रण बाकी है"],
  sharesLabel: ["{who} shares:", "{who} పంచుకునేవి:", "{who} साझा करते हैं:"],
  reports: ["Reports", "రిపోర్టులు", "रिपोर्ट"],
  medicines: ["Medicines", "మందులు", "दवाइयाँ"],
  visits: ["Visits", "సందర్శనలు", "मुलाक़ातें"],
  carePlan: ["Care plan and summary", "సంరక్షణ ప్రణాళిక, సారాంశం", "देखभाल योजना और सारांश"],
  carePlanSub: ["What the doctor planned for {who}", "{who} కోసం డాక్టర్ వేసిన ప్రణాళిక", "{who} के लिए डॉक्टर की योजना"],
  nReports: ["{n} reports", "{n} రిపోర్టులు", "{n} रिपोर्ट"],
  oneReport: ["1 report", "1 రిపోర్ట్", "1 रिपोर्ट"],
  nMeds: ["{n} medicines", "{n} మందులు", "{n} दवाइयाँ"],
  oneMed: ["1 medicine", "1 మందు", "1 दवा"],
  viewOnly: ["View only", "చూడటం మాత్రమే", "केवल देखना"],
  canAdd: ["You can add", "మీరు జోడించవచ్చు", "आप जोड़ सकते हैं"],
  counting: ["Opening", "తెరుస్తోంది", "खुल रहा है"],
  notShared: ["{who} has not shared this", "{who} దీన్ని పంచుకోలేదు", "{who} ने यह साझा नहीं किया"],
  notAllowed: ["{who} has not allowed this", "{who} దీనికి అనుమతించలేదు", "{who} ने इसकी अनुमति नहीं दी"],
  noVisit: ["No visit booked", "సందర్శన బుక్ కాలేదు", "कोई मुलाक़ात बुक नहीं"],
  addReportFor: ["Add a report for {who}", "{who} కోసం రిపోర్ట్ జోడించండి", "{who} के लिए रिपोर्ट जोड़ें"],
  messageFor: ["Message doctors for {who}", "{who} తరఫున డాక్టర్లకు సందేశం", "{who} की ओर से डॉक्टरों को संदेश"],
  bookFor: ["Book a visit for {who}", "{who} కోసం సందర్శన బుక్ చేయండి", "{who} के लिए मुलाक़ात बुक करें"],
  stopHelping: ["Stop helping {who}", "{who} కు సహాయం ఆపండి", "{who} की मदद बंद करें"],
  stopTitle: ["Stop helping {who}?", "{who} కు సహాయం ఆపాలా?", "{who} की मदद बंद करें?"],
  theirReports: ["{who}'s reports", "{who} రిపోర్టులు", "{who} की रिपोर्ट"],
  viewNote: ["You can view. {who} has not allowed changes.", "మీరు చూడవచ్చు. {who} మార్పులకు అనుమతించలేదు.", "आप देख सकते हैं। {who} ने बदलाव की अनुमति नहीं दी।"],
  manageNote: ["{who} lets you add reports. {who} sees every change.", "{who} మిమ్మల్ని రిపోర్టులు జోడించనిస్తారు. ప్రతి మార్పు {who} కు కనిపిస్తుంది.", "{who} आपको रिपोर्ट जोड़ने देते हैं। हर बदलाव {who} को दिखता है।"],
  yourTime: ["Your time: {t}", "మీ సమయం: {t}", "आपका समय: {t}"],
  indiaTime: ["India time", "భారత సమయం", "भारत का समय"],
  language: ["Language", "భాష", "भाषा"],
  devices: ["Your devices", "మీ పరికరాలు", "आपके डिवाइस"],
  devicesLine: ["Sign out on other phones or computers.", "ఇతర ఫోన్లు లేదా కంప్యూటర్లలో సైన్ అవుట్ చేయండి.", "दूसरे फ़ोन या कंप्यूटर पर साइन आउट करें।"],
  signOut: ["Sign out", "సైన్ అవుట్", "साइन आउट"],
  familyRole: ["Family member", "కుటుంబ సభ్యులు", "परिवार का सदस्य"],
} satisfies Record<string, T3>);
export type FamKey = keyof typeof FAM_TEXT;

export function ft(lang: Lang, k: FamKey, vars: Record<string, string | number> = {}): string {
  let s = pick(FAM_TEXT[k], lang) || FAM_TEXT[k][0];
  for (const [n, v] of Object.entries(vars)) s = s.split(`{${n}}`).join(String(v));
  return s;
}

const known = (s: string) => Object.prototype.hasOwnProperty.call(SCOPE_T3, s);
/** What a person shares, as the mockup's short words (Reports, Medicines, Visits), the rest in full. */
export function shareWords(lang: Lang, scopes: readonly string[]): string[] {
  const short: Record<string, string> = { view_reports: ft(lang, "reports"), view_medicines: ft(lang, "medicines"), view_appointments: ft(lang, "visits") };
  return scopes.map((s) => short[s] ?? (known(s) ? scopeText(lang, s) : pt(lang, "somethingShared")));
}
