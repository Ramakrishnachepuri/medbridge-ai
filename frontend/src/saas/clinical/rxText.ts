// M10 batch, track RX: words for the prescription PDF buttons, the doctor's notice status, the patient's email
// setting, the email link and the public check page. English, Telugu, Hindi ([en, te, hi]). Telugu and Hindi
// are AI-written and need a human review before real patients. No em or en dashes.
import type { Lang } from "../shell/i18n";

export const RX_TEXT = {
  pdf: ["Download PDF", "PDF డౌన్‌లోడ్ చేయండి", "PDF डाउनलोड करें"],
  print: ["Print", "ప్రింట్ చేయండి", "प्रिंट करें"],
  view: ["View PDF", "PDF చూడండి", "PDF देखें"],
  pdfNote: ["Demo only, not valid for dispensing. The QR code lets anyone check that a doctor signed it in MedBridge.", "డెమో మాత్రమే, మందులు ఇవ్వడానికి చెల్లదు. ఈ QR కోడ్‌తో డాక్టర్ MedBridgeలో సంతకం చేశారని ఎవరైనా తనిఖీ చేయవచ్చు.", "सिर्फ़ डेमो, दवा देने के लिए मान्य नहीं। QR कोड से कोई भी जाँच सकता है कि डॉक्टर ने MedBridge में हस्ताक्षर किए।"],
  pdfBusy: ["Preparing the PDF.", "PDF సిద్ధం చేస్తున్నాం.", "PDF तैयार हो रहा है।"],
  pdfFail: ["The PDF could not be prepared. Please try again.", "PDF సిద్ధం కాలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.", "PDF तैयार नहीं हो सका। कृपया फिर से कोशिश करें।"],
  withdrawn: ["Withdrawn by the doctor", "డాక్టర్ ఉపసంహరించారు", "डॉक्टर ने वापस लिया"],
  replaced: ["Replaced by a newer version", "కొత్త వెర్షన్‌తో మార్చబడింది", "नए संस्करण से बदला गया"],
  opened: ["This is the prescription from your email link.", "ఇది మీ ఈమెయిల్ లింక్‌లోని ప్రిస్క్రిప్షన్.", "यह आपके ईमेल लिंक वाला पर्चा है।"],
  linkExpired: ["This link has expired. Sign in to MedBridge to see your records.", "ఈ లింక్ గడువు ముగిసింది. మీ రికార్డులు చూడటానికి MedBridgeలో సైన్ ఇన్ చేయండి.", "यह लिंक अब नहीं चलता। अपने रिकॉर्ड देखने के लिए MedBridge में साइन इन करें।"],
  // doctor: what the patient was told
  told: ["Patient told", "రోగికి తెలియజేశాం", "मरीज़ को बताया"],
  inApp: ["Told in MedBridge", "MedBridgeలో తెలియజేశాం", "MedBridge में बताया"],
  inAppFailed: ["MedBridge notice not sent", "MedBridge సందేశం పంపలేదు", "MedBridge सूचना नहीं गई"],
  queued: ["Email queued", "ఈమెయిల్ వరుసలో ఉంది", "ईमेल कतार में है"],
  sent: ["Email sent", "ఈమెయిల్ పంపాం", "ईमेल भेजा गया"],
  delivered: ["Email delivered", "ఈమెయిల్ చేరింది", "ईमेल पहुँच गया"],
  delayed: ["Email delayed", "ఈమెయిల్ ఆలస్యమైంది", "ईमेल में देरी"],
  bounced: ["Email bounced", "ఈమెయిల్ తిరిగి వచ్చింది", "ईमेल लौट आया"],
  complained: ["Email marked as unwanted", "ఈమెయిల్‌ను అనవసరమని గుర్తించారు", "ईमेल को अनचाहा बताया गया"],
  failed: ["Email failed", "ఈమెయిల్ విఫలమైంది", "ईमेल नहीं जा सका"],
  suppressed: ["Email paused: the last one bounced", "ఈమెయిల్ ఆపాం: గత ఈమెయిల్ తిరిగి వచ్చింది", "ईमेल रुका: पिछला ईमेल लौट आया"],
  email_off: ["Email off", "ఈమెయిల్ ఆఫ్‌లో ఉంది", "ईमेल बंद है"],
  opted_out: ["Email off: the patient has not chosen email", "ఈమెయిల్ ఆఫ్: రోగి ఈమెయిల్ ఎంచుకోలేదు", "ईमेल बंद: मरीज़ ने ईमेल नहीं चुना"],
  email_busy: ["Email not sent today: daily limit reached", "ఈ రోజు ఈమెయిల్ పంపలేదు: రోజువారీ పరిమితి చేరింది", "आज ईमेल नहीं गया: रोज़ की सीमा पूरी"],
  not_sent: ["Email not sent: no usable address", "ఈమెయిల్ పంపలేదు: సరైన చిరునామా లేదు", "ईमेल नहीं गया: सही पता नहीं"],
  checkAgain: ["Check again", "మళ్లీ చూడండి", "फिर से देखें"],
  statusFail: ["Status could not be loaded.", "స్థితి లోడ్ కాలేదు.", "स्थिति लोड नहीं हुई।"],
  // patient: email setting
  emailTitle: ["Email when a new prescription is ready", "కొత్త ప్రిస్క్రిప్షన్ సిద్ధమైనప్పుడు ఈమెయిల్", "नया पर्चा तैयार होने पर ईमेल"],
  emailLead: ["We send a short email with no medicine, no diagnosis and no doctor name. The link opens MedBridge only after you sign in.", "మందు పేరు, వ్యాధి నిర్ధారణ, డాక్టర్ పేరు లేని చిన్న ఈమెయిల్ పంపుతాం. మీరు సైన్ ఇన్ చేసిన తర్వాతే లింక్ MedBridge తెరుస్తుంది.", "हम एक छोटा ईमेल भेजते हैं, जिसमें कोई दवा, निदान या डॉक्टर का नाम नहीं होता। लिंक साइन इन के बाद ही MedBridge खोलता है।"],
  emailOn: ["Emails are on", "ఈమెయిల్స్ ఆన్‌లో ఉన్నాయి", "ईमेल चालू हैं"],
  emailOffNow: ["Emails are off", "ఈమెయిల్స్ ఆఫ్‌లో ఉన్నాయి", "ईमेल बंद हैं"],
  turnOn: ["Turn on emails", "ఈమెయిల్స్ ఆన్ చేయండి", "ईमेल चालू करें"],
  turnOff: ["Stop these emails", "ఈ ఈమెయిల్స్ ఆపండి", "ये ईमेल बंद करें"],
  emailUnavailable: ["Email is not switched on for this site yet. You will still see every new prescription in Records.", "ఈ సైట్‌లో ఈమెయిల్ ఇంకా ఆన్ చేయలేదు. ప్రతి కొత్త ప్రిస్క్రిప్షన్ రికార్డుల్లో కనిపిస్తుంది.", "इस साइट पर ईमेल अभी चालू नहीं है। हर नया पर्चा रिकॉर्ड में दिखेगा।"],
  emailBounced: ["Our last email to you could not be delivered, so we paused these emails. Turn them on again to retry.", "మా గత ఈమెయిల్ మీకు చేరలేదు, అందుకే ఆపాం. మళ్లీ ప్రయత్నించడానికి ఆన్ చేయండి.", "हमारा पिछला ईमेल आप तक नहीं पहुँचा, इसलिए हमने ये ईमेल रोके। फिर से कोशिश के लिए चालू करें।"],
  emailFail: ["That did not work. Please try again.", "అది పని చేయలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.", "यह नहीं हुआ। कृपया फिर से कोशिश करें।"],
  // public check page
  verifyTitle: ["Check a MedBridge prescription", "MedBridge ప్రిస్క్రిప్షన్‌ను తనిఖీ చేయండి", "MedBridge पर्चे की जाँच"],
  verifyBusy: ["Checking.", "తనిఖీ చేస్తున్నాం.", "जाँच हो रही है।"],
  valid: ["Signed in MedBridge and not changed since", "MedBridgeలో సంతకం చేశారు, తర్వాత మార్చలేదు", "MedBridge में हस्ताक्षरित, बाद में बदला नहीं गया"],
  invalid: ["Not valid: this code does not match a signed MedBridge prescription", "చెల్లదు: ఈ కోడ్ సంతకం చేసిన MedBridge ప్రిస్క్రిప్షన్‌తో సరిపోలలేదు", "मान्य नहीं: यह कोड किसी हस्ताक्षरित MedBridge पर्चे से मेल नहीं खाता"],
  vWithdrawn: ["Withdrawn: the doctor withdrew this prescription", "ఉపసంహరించారు: డాక్టర్ ఈ ప్రిస్క్రిప్షన్‌ను ఉపసంహరించారు", "वापस लिया: डॉक्टर ने यह पर्चा वापस लिया"],
  vReplaced: ["Replaced: a newer version replaces this one", "మార్చబడింది: దీని స్థానంలో కొత్త వెర్షన్ ఉంది", "बदला गया: इसकी जगह नया संस्करण है"],
  signedOn: ["Signed on", "సంతకం చేసిన తేదీ", "हस्ताक्षर की तारीख"],
  doctor: ["Doctor", "డాక్టర్", "डॉक्टर"],
  registration: ["Registration", "రిజిస్ట్రేషన్", "पंजीकरण"],
  clinic: ["Clinic", "క్లినిక్", "क्लिनिक"],
  fingerprint: ["Content fingerprint", "విషయ వేలిముద్ర", "सामग्री फ़िंगरप्रिंट"],
  verifyPrivacy: ["This check never shows the patient or the medicines.", "ఈ తనిఖీ రోగి లేదా మందుల వివరాలు ఎప్పుడూ చూపదు.", "यह जाँच कभी मरीज़ या दवाएँ नहीं दिखाती।"],
  verifyDemo: ["Test site with made-up people. A demo prescription is never valid for dispensing.", "కల్పిత వ్యక్తులతో పరీక్షా సైట్. డెమో ప్రిస్క్రిప్షన్ మందులు ఇవ్వడానికి ఎప్పుడూ చెల్లదు.", "बनावटी लोगों वाली टेस्ट साइट। डेमो पर्चा दवा देने के लिए कभी मान्य नहीं।"],
  verifyOff: ["This check is not switched on yet.", "ఈ తనిఖీ ఇంకా ఆన్ చేయలేదు.", "यह जाँच अभी चालू नहीं है।"],
  verifyError: ["The check could not be done right now. Please try again in a minute.", "ఇప్పుడు తనిఖీ చేయలేకపోయాం. ఒక నిమిషం తర్వాత మళ్లీ ప్రయత్నించండి.", "अभी जाँच नहीं हो सकी। एक मिनट बाद फिर से कोशिश करें।"],
  // doctor: the codes on the signed prescription
  checkCode: ["Check code printed under the QR code:", "QR కోడ్ కింద ముద్రించిన తనిఖీ కోడ్:", "QR कोड के नीचे छपा जाँच कोड:"],
  recordCode: ["MedBridge record code (for Check a prescription):", "MedBridge రికార్డ్ కోడ్ (ప్రిస్క్రిప్షన్ తనిఖీ కోసం):", "MedBridge रिकॉर्ड कोड (पर्चे की जाँच के लिए):"],
  signInLink: ["Go to MedBridge sign in", "MedBridge సైన్ ఇన్‌కు వెళ్లండి", "MedBridge साइन इन पर जाएँ"],
  // M10 final (0043): the doctor withdraws a signed prescription or replaces it with a newer version
  withdraw: ["Withdraw this prescription", "ఈ ప్రిస్క్రిప్షన్‌ను ఉపసంహరించండి", "यह पर्चा वापस लें"],
  withdrawLead: ["Choose why. The patient will see that you withdrew it, and the QR check will say Withdrawn. This cannot be undone.", "కారణం ఎంచుకోండి. మీరు దీన్ని ఉపసంహరించారని రోగికి కనిపిస్తుంది, QR తనిఖీ ఉపసంహరించారు అని చూపిస్తుంది. దీన్ని తిరిగి మార్చలేరు.", "कारण चुनें। मरीज़ को दिखेगा कि आपने इसे वापस लिया, और QR जाँच में वापस लिया दिखेगा। इसे बदला नहीं जा सकता।"],
  withdrawReason: ["Reason", "కారణం", "कारण"],
  reason_entered_in_error: ["Made by mistake", "పొరపాటున రాశాను", "गलती से लिखा गया"],
  reason_wrong_patient: ["Written for the wrong person", "తప్పు వ్యక్తికి రాశాను", "गलत व्यक्ति के लिए लिखा गया"],
  reason_wrong_medicine_or_dose: ["Wrong medicine or dose", "తప్పు మందు లేదా మోతాదు", "गलत दवा या खुराक"],
  reason_no_longer_needed: ["No longer needed", "ఇక అవసరం లేదు", "अब ज़रूरत नहीं"],
  withdrawConfirm: ["Withdraw", "ఉపసంహరించండి", "वापस लें"],
  withdrawPick: ["Please choose a reason.", "దయచేసి ఒక కారణం ఎంచుకోండి.", "कृपया एक कारण चुनें।"],
  cancel: ["Cancel", "రద్దు చేయండి", "रद्द करें"],
  replace: ["Replace with a newer version", "కొత్త వెర్షన్‌తో మార్చండి", "नए संस्करण से बदलें"],
  replaceDraft: ["This is a newer version of a signed prescription. Check each medicine, then sign it. The signed version stays valid until you sign this one, then it shows Replaced by a newer version.", "ఇది సంతకం చేసిన ప్రిస్క్రిప్షన్‌కు కొత్త వెర్షన్. ప్రతి మందును తనిఖీ చేసి, ఆపై సంతకం చేయండి. మీరు దీనిపై సంతకం చేసే వరకు సంతకం చేసిన వెర్షన్ చెల్లుతుంది, తర్వాత కొత్త వెర్షన్‌తో మార్చబడింది అని చూపిస్తుంది.", "यह हस्ताक्षरित पर्चे का नया संस्करण है। हर दवा जाँचें, फिर हस्ताक्षर करें। जब तक आप इस पर हस्ताक्षर नहीं करते, हस्ताक्षरित संस्करण मान्य रहता है, फिर उस पर नए संस्करण से बदला गया दिखता है।"],
} as const satisfies Record<string, readonly [string, string, string]>;

export type RxKey = keyof typeof RX_TEXT;
const IDX: Record<Lang, 0 | 1 | 2> = { en: 0, te: 1, hi: 2 } as Record<Lang, 0 | 1 | 2>;

export function rt(lang: Lang | string, k: RxKey): string {
  return RX_TEXT[k][IDX[lang as Lang] ?? 0];
}

/** M10 final (0043): the fixed reasons a doctor may give for withdrawing (the server refuses any other). */
export const WITHDRAW_REASONS = ["entered_in_error", "wrong_patient", "wrong_medicine_or_dose", "no_longer_needed"] as const;
export type WithdrawReason = (typeof WITHDRAW_REASONS)[number];
export function reasonWord(lang: Lang | string, r: string | null | undefined): string | null {
  const k = WITHDRAW_REASONS.find((x) => x === r);
  return k ? rt(lang, `reason_${k}`) : null;
}

/** Words for one notification status; unknown values read as "not sent", never a raw code. */
export function statusWord(lang: Lang | string, channel: "in_app" | "email", status: string | null | undefined): string | null {
  if (!status) return null;
  if (channel === "in_app") return status === "sent" ? rt(lang, "inApp") : rt(lang, "inAppFailed");
  const k = (["queued", "sent", "delivered", "delayed", "bounced", "complained", "failed", "suppressed", "email_off", "opted_out", "email_busy", "not_sent"] as const).find((x) => x === status);
  return rt(lang, k ?? "not_sent");
}

/** Tone of an email status chip: good (delivered, sent), bad (bounced, failed...), quiet (off). */
export function statusTone(status: string | null | undefined): "good" | "bad" | "quiet" {
  if (status === "delivered" || status === "sent" || status === "queued") return "good";
  if (status === "bounced" || status === "complained" || status === "failed" || status === "suppressed" || status === "not_sent" || status === "email_busy" || status === "delayed") return "bad";
  return "quiet";
}
