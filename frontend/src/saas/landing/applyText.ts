// M12: the words of the "Work with Us" (doctor) and "Partner with Us" (clinic) forms on the landing page, in
// English, Telugu and Hindi. English is the reference; Telugu and Hindi were written with AI help and need a
// human translator's review before real people use them. No compliance claims, no em or en dashes.
import { type Lang, pick, type T3 } from "../shell/i18n";

export const APPLY_TEXT = Object.freeze({
  workTitle: ["Work with Us", "మాతో పని చేయండి", "हमारे साथ काम करें"],
  // P2 (2026-12-28): one button to the dedicated application screen (Google or email are chosen there). TE and HI were
  // written with AI help and await a human review.
  startLead: ["Apply with Google or email. You can save your details, come back later and follow your application.", "Google లేదా ఈమెయిల్‌తో దరఖాస్తు చేయండి. మీ వివరాలను సేవ్ చేసి, తర్వాత తిరిగి వచ్చి మీ దరఖాస్తును అనుసరించవచ్చు.", "Google या ईमेल से आवेदन करें। आप अपना विवरण सहेज सकते हैं, बाद में लौट सकते हैं और अपना आवेदन देख सकते हैं।"],
  startDoctor: ["Start your doctor application", "మీ డాక్టర్ దరఖాస్తు ప్రారంభించండి", "अपना डॉक्टर आवेदन शुरू करें"],
  startClinic: ["Start your clinic registration", "మీ క్లినిక్ నమోదు ప్రారంభించండి", "अपने क्लिनिक का पंजीकरण शुरू करें"],
  appliedAlready: ["Applied already?", "ఇప్పటికే దరఖాస్తు చేశారా?", "पहले ही आवेदन कर चुके हैं?"],
  signInStatus: ["Sign in to see your status", "మీ స్థితి చూడటానికి సైన్ ఇన్ చేయండి", "अपनी स्थिति देखने के लिए साइन इन करें"],
  workIntro: [
    "Doctors can apply to see patients on MedBridge. Our team checks your medical registration before your account is opened.",
    "డాక్టర్లు MedBridgeలో రోగులను చూడటానికి దరఖాస్తు చేయవచ్చు. మీ ఖాతా తెరిచే ముందు మా బృందం మీ వైద్య రిజిస్ట్రేషన్‌ను తనిఖీ చేస్తుంది.",
    "डॉक्टर MedBridge पर मरीज़ देखने के लिए आवेदन कर सकते हैं। आपका खाता खोलने से पहले हमारी टीम आपका मेडिकल पंजीकरण जाँचती है।",
  ],
  partnerTitle: ["Partner with Us", "మాతో భాగస్వామ్యం", "हमारे साथ साझेदारी करें"],
  partnerIntro: [
    "Clinics can register or ask us a question. Our team checks every clinic before its admin account is opened.",
    "క్లినిక్‌లు నమోదు చేసుకోవచ్చు లేదా మమ్మల్ని ప్రశ్న అడగవచ్చు. అడ్మిన్ ఖాతా తెరిచే ముందు మా బృందం ప్రతి క్లినిక్‌ను తనిఖీ చేస్తుంది.",
    "क्लिनिक पंजीकरण कर सकते हैं या हमसे सवाल पूछ सकते हैं। एडमिन खाता खोलने से पहले हमारी टीम हर क्लिनिक की जाँच करती है।",
  ],
  fullName: ["Full name", "పూర్తి పేరు", "पूरा नाम"],
  email: ["Email", "ఈమెయిల్", "ईमेल"],
  mobile: ["Mobile number", "మొబైల్ నంబర్", "मोबाइल नंबर"],
  qualification: ["Medical qualification", "వైద్య అర్హత", "मेडिकल योग्यता"],
  specialization: ["Specialization", "ప్రత్యేకత", "विशेषज्ञता"],
  council: ["Medical council", "వైద్య మండలి", "मेडिकल काउंसिल"],
  registration: ["Medical registration number", "వైద్య రిజిస్ట్రేషన్ నంబర్", "मेडिकल पंजीकरण संख्या"],
  years: ["Years of experience", "అనుభవ సంవత్సరాలు", "अनुभव के वर्ष"],
  practice: ["Clinic or hospital", "క్లినిక్ లేదా ఆసుపత్రి", "क्लिनिक या अस्पताल"],
  city: ["City", "నగరం", "शहर"],
  country: ["Country", "దేశం", "देश"],
  consult: ["Consultation type", "సంప్రదింపు రకం", "परामर्श का प्रकार"],
  online: ["Online", "ఆన్‌లైన్", "ऑनलाइन"],
  inPerson: ["In person", "నేరుగా", "आमने-सामने"],
  both: ["Both", "రెండూ", "दोनों"],
  clinicName: ["Clinic name", "క్లినిక్ పేరు", "क्लिनिक का नाम"],
  contact: ["Contact person", "సంప్రదించవలసిన వ్యక్తి", "संपर्क व्यक्ति"],
  address: ["Address", "చిరునామా", "पता"],
  doctors: ["Number of doctors", "డాక్టర్ల సంఖ్య", "डॉक्टरों की संख्या"],
  message: ["Your question or message", "మీ ప్రశ్న లేదా సందేశం", "आपका सवाल या संदेश"],
  optional: ["optional", "ఐచ్ఛికం", "वैकल्पिक"],
  // WS2 (2026-12-31): the policies are now named Terms and Conditions and Privacy Policy
  terms: ["I agree to the Terms and Conditions and the Privacy Policy.", "నిబంధనలు మరియు షరతులు, గోప్యతా విధానానికి నేను అంగీకరిస్తున్నాను.", "मैं नियम और शर्तों और गोपनीयता नीति से सहमत हूँ।"],
  send: ["Send application", "దరఖాస్తు పంపండి", "आवेदन भेजें"],
  sendEnquiry: ["Send", "పంపండి", "भेजें"],
  sending: ["Sending...", "పంపుతోంది...", "भेजा जा रहा है..."],
  checking: ["Checking...", "తనిఖీ చేస్తోంది...", "जाँच हो रही है..."],
  // P1 (2026-12-28, D9, D10): the free API may be asleep when the page first asks it something; never "not available"
  wakeUp: ["MedBridge is waking up. This can take up to a minute.", "MedBridge మేల్కొంటోంది. దీనికి ఒక నిమిషం వరకు పట్టవచ్చు.", "MedBridge जाग रहा है। इसमें एक मिनट तक लग सकता है।"],
  wakeFailed: ["MedBridge did not answer yet. Please press Try again.", "MedBridge ఇంకా స్పందించలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి నొక్కండి.", "MedBridge ने अभी जवाब नहीं दिया। कृपया फिर से कोशिश करें दबाएँ।"],
  wakeRetry: ["Try again", "మళ్ళీ ప్రయత్నించండి", "फिर से कोशिश करें"],
  closed: [
    "Online applications are not open yet. Please check this page again soon.",
    "ఆన్‌లైన్ దరఖాస్తులు ఇంకా తెరవలేదు. దయచేసి త్వరలో ఈ పేజీని మళ్ళీ చూడండి.",
    "ऑनलाइन आवेदन अभी खुले नहीं हैं। कृपया जल्द ही यह पेज फिर देखें।",
  ],
  doneTitle: ["Thank you", "ధన్యవాదాలు", "धन्यवाद"],
  done: [
    "We have your details. Our team checks every application and writes to you at the email you gave. Nothing is open until a MedBridge admin approves it.",
    "మీ వివరాలు మాకు అందాయి. మా బృందం ప్రతి దరఖాస్తును తనిఖీ చేసి, మీరు ఇచ్చిన ఈమెయిల్‌కు రాస్తుంది. MedBridge అడ్మిన్ ఆమోదించే వరకు ఏదీ తెరవబడదు.",
    "आपकी जानकारी हमें मिल गई है। हमारी टीम हर आवेदन जाँचती है और आपके दिए ईमेल पर लिखती है। MedBridge एडमिन की मंज़ूरी तक कुछ नहीं खुलता।",
  ],
  backHome: ["Back to home", "హోమ్‌కు తిరిగి", "होम पर वापस"],
  need: ["Please fill in this field.", "దయచేసి ఈ వివరం నింపండి.", "कृपया यह जानकारी भरें।"],
  badEmail: ["Please enter a valid email address.", "దయచేసి సరైన ఈమెయిల్ ఇవ్వండి.", "कृपया सही ईमेल पता लिखें।"],
  synthetic: ["This test site accepts only @example.test addresses.", "ఈ పరీక్ష సైట్ @example.test చిరునామాలను మాత్రమే అంగీకరిస్తుంది.", "यह टेस्ट साइट केवल @example.test पते स्वीकार करती है।"],
  badMobile: ["Please enter a mobile number with digits (a + and the country code are fine).", "దయచేసి అంకెలతో మొబైల్ నంబర్ ఇవ్వండి (+ మరియు దేశ కోడ్ సరే).", "कृपया अंकों में मोबाइल नंबर लिखें (+ और देश कोड ठीक है)।"],
  badNumber: ["Please enter a whole number.", "దయచేసి పూర్ణ సంఖ్య ఇవ్వండి.", "कृपया पूरी संख्या लिखें।"],
  needTerms: ["Please agree to the Terms and Conditions and the Privacy Policy.", "దయచేసి నిబంధనలు మరియు షరతులు, గోప్యతా విధానానికి అంగీకరించండి.", "कृपया नियम और शर्तों और गोपनीयता नीति से सहमत हों।"],
  tooMany: ["Too many tries from here. Please wait an hour and try again.", "ఇక్కడి నుంచి చాలా ప్రయత్నాలు. దయచేసి ఒక గంట ఆగి మళ్ళీ ప్రయత్నించండి.", "यहाँ से बहुत कोशिशें हुईं। कृपया एक घंटा रुककर फिर कोशिश करें।"],
  failed: ["Something did not work. Please try again.", "ఏదో పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", "कुछ काम नहीं किया। कृपया फिर से कोशिश करें।"],
} satisfies Record<string, T3>);

export type ApplyKey = keyof typeof APPLY_TEXT;
export const ap = (lang: Lang, k: ApplyKey): string => pick(APPLY_TEXT[k], lang);

export type ApplyKind = "doctor" | "clinic";
export const APPLY_HASH: Readonly<Record<ApplyKind, string>> = Object.freeze({ doctor: "#work-with-us", clinic: "#partner-with-us" });
export function applyFromHash(hash: string): ApplyKind | null {
  return hash === APPLY_HASH.doctor ? "doctor" : hash === APPLY_HASH.clinic ? "clinic" : null;
}

export const DOCTOR_FIELDS = ["full_name", "email", "mobile", "qualification", "specialization", "council", "registration_number", "years_experience", "practice_name", "city", "country"] as const;
export const CLINIC_FIELDS = ["clinic_name", "contact_person", "email", "mobile", "address", "city", "country", "doctors_count", "message"] as const;
export const OPTIONAL = new Set(["practice_name", "address", "message"]);
export const FIELD_LABEL: Readonly<Record<string, ApplyKey>> = Object.freeze({
  full_name: "fullName", email: "email", mobile: "mobile", qualification: "qualification", specialization: "specialization", council: "council",
  registration_number: "registration", years_experience: "years", practice_name: "practice", city: "city", country: "country",
  clinic_name: "clinicName", contact_person: "contact", address: "address", doctors_count: "doctors", message: "message",
});

/** The form's own checks, run when Send is pressed (never before): field id -> what to fix. */
export function applyProblems(kind: ApplyKind, v: Record<string, string>, terms: boolean): [string, ApplyKey][] {
  const out: [string, ApplyKey][] = [];
  for (const f of kind === "doctor" ? DOCTOR_FIELDS : CLINIC_FIELDS) {
    const x = (v[f] ?? "").trim();
    if (!x) {
      if (!OPTIONAL.has(f)) out.push([f, "need"]);
      continue;
    }
    if (f === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) out.push([f, "badEmail"]);
    if (f === "mobile" && !/^\+?[0-9][0-9 ()-]{5,18}[0-9]$/.test(x)) out.push([f, "badMobile"]);
    if ((f === "years_experience" || f === "doctors_count") && !/^\d{1,4}$/.test(x)) out.push([f, "badNumber"]);
  }
  if (!terms) out.push(["terms", "needTerms"]);
  return out;
}

/** The JSON body the API takes (numbers as numbers, the consultation type as its code). */
export function applyBody(kind: ApplyKind, v: Record<string, string>, consult: string, terms: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = { accept_terms: terms };
  for (const f of kind === "doctor" ? DOCTOR_FIELDS : CLINIC_FIELDS) {
    const x = (v[f] ?? "").trim();
    body[f] = f === "years_experience" || f === "doctors_count" ? Number(x) : x;
  }
  if (kind === "doctor") body.consultation_type = consult;
  return body;
}

/** What the person reads for an answer from the API (by its error code). */
export function applyErrorKey(status: number, code: string | undefined): ApplyKey {
  if (status === 429) return "tooMany";
  if (code === "invalid_email") return "badEmail";
  if (code === "synthetic_only") return "synthetic";
  if (code === "invalid_mobile") return "badMobile";
  if (code === "terms_required") return "needTerms";
  return "failed";
}
