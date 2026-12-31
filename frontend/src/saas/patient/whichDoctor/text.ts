// P5.2 Which Doctor to Consult?: the screen's words in English, Telugu and Hindi. Telugu and Hindi are drafts a
// human reviewer checks before real patient use. The checklist items, the conditions and the answer itself come
// from the server in the person's language. No em or en dashes (i18nParity.test.ts).
import { type Lang, pick, type T3 } from "../../shell/i18n";

export const WD = Object.freeze({
  tile: ["Which doctor?", "ఏ డాక్టర్?", "कौन सा डॉक्टर?"],
  title: ["Which doctor should I see?", "నేను ఏ డాక్టర్‌ను కలవాలి?", "मुझे किस डॉक्टर को दिखाना चाहिए?"],
  lead: [
    "Tell us what is wrong. We suggest the kind of doctor and how soon. This is not a diagnosis.",
    "ఏం ఇబ్బందిగా ఉందో చెప్పండి. ఏ రకమైన డాక్టర్, ఎంత త్వరగా అనేది సూచిస్తాం. ఇది రోగ నిర్ధారణ కాదు.",
    "बताइए क्या परेशानी है। हम सुझाएँगे कि किस तरह के डॉक्टर को और कितनी जल्दी दिखाएँ। यह निदान नहीं है।",
  ],
  describe: ["What is bothering you?", "మీకు ఏం ఇబ్బందిగా ఉంది?", "आपको क्या परेशानी है?"],
  placeholder: ["For example: itchy rash on my arms for two weeks", "ఉదాహరణకు: రెండు వారాలుగా చేతుల మీద దురద దద్దుర్లు", "जैसे: दो हफ़्ते से बाँहों पर खुजली वाले दाने"],
  checklistTitle: ["Do you have any of these right now?", "ఇప్పుడు వీటిలో ఏదైనా ఉందా?", "क्या अभी इनमें से कुछ है?"],
  checklistLead: ["Tap any that apply. We always ask this.", "వర్తించేవాటిని నొక్కండి. ఇది ఎప్పుడూ అడుగుతాం.", "जो लागू हो उसे दबाएँ। यह हम हमेशा पूछते हैं।"],
  none: ["None of these", "వీటిలో ఏదీ లేదు", "इनमें से कुछ नहीं"],
  duration: ["How long has it been?", "ఎంత కాలంగా ఉంది?", "कब से है?"],
  d_today: ["Since today", "ఈ రోజు నుండి", "आज से"],
  d_days_1_3: ["1 to 3 days", "1 నుండి 3 రోజులు", "1 से 3 दिन"],
  d_days_4_7: ["4 to 7 days", "4 నుండి 7 రోజులు", "4 से 7 दिन"],
  d_weeks_1_2: ["1 to 2 weeks", "1 నుండి 2 వారాలు", "1 से 2 हफ़्ते"],
  d_weeks_2_4: ["2 to 4 weeks", "2 నుండి 4 వారాలు", "2 से 4 हफ़्ते"],
  d_months_1_3: ["1 to 3 months", "1 నుండి 3 నెలలు", "1 से 3 महीने"],
  d_over_3_months: ["More than 3 months", "3 నెలల కంటే ఎక్కువ", "3 महीने से ज़्यादा"],
  severity: ["How bad is it?", "ఎంత తీవ్రంగా ఉంది?", "कितनी तकलीफ़ है?"],
  s_mild: ["Mild", "కొంచెం", "हल्की"],
  s_moderate: ["Moderate", "మధ్యస్థం", "मध्यम"],
  s_severe: ["Severe", "తీవ్రంగా", "बहुत ज़्यादा"],
  conditions: ["Long-term conditions (optional)", "దీర్ఘకాలిక సమస్యలు (ఐచ్ఛికం)", "लंबी बीमारियाँ (वैकल्पिक)"],
  pregnant: ["I am or may be pregnant", "నేను గర్భవతిని లేదా కావచ్చు", "मैं गर्भवती हूँ या हो सकती हूँ"],
  submit: ["Suggest a doctor", "డాక్టర్‌ను సూచించండి", "डॉक्टर सुझाएँ"],
  needChecklist: [
    "Please answer the warning signs question first: tap any that apply, or None of these.",
    "దయచేసి ముందుగా హెచ్చరిక లక్షణాల ప్రశ్నకు జవాబు ఇవ్వండి: వర్తించేవాటిని నొక్కండి, లేదా వీటిలో ఏదీ లేదు నొక్కండి.",
    "कृपया पहले चेतावनी संकेतों वाले सवाल का जवाब दें: जो लागू हो उसे दबाएँ, या इनमें से कुछ नहीं दबाएँ।",
  ],
  needText: [
    "Please tell us a little about what is wrong (at least 2 letters).",
    "దయచేసి ఏం ఇబ్బందిగా ఉందో కొంచెం చెప్పండి (కనీసం 2 అక్షరాలు).",
    "कृपया थोड़ा बताइए क्या परेशानी है (कम से कम 2 अक्षर)।",
  ],
  tooLong: ["Please keep it under {n} letters.", "దయచేసి {n} అక్షరాల లోపు రాయండి.", "कृपया {n} अक्षरों से कम में लिखें।"],
  emTitle: ["This may be an emergency", "ఇది అత్యవసర పరిస్థితి కావచ్చు", "यह आपात स्थिति हो सकती है"],
  emLead: ["Get help now. Do not wait to book a visit.", "వెంటనే సహాయం పొందండి. విజిట్ బుక్ చేయడానికి ఆగకండి.", "अभी मदद लें। विज़िट बुक करने का इंतज़ार न करें।"],
  emSigns: ["Warning signs: {list}", "హెచ్చరిక లక్షణాలు: {list}", "चेतावनी संकेत: {list}"],
  call: ["Call {n}", "{n} కి కాల్ చేయండి", "{n} पर कॉल करें"],
  suggested: ["Suggested doctor", "సూచించిన డాక్టర్", "सुझाए गए डॉक्टर"],
  alsoOk: ["Also suitable: {name}", "ఇది కూడా సరిపోతుంది: {name}", "यह भी ठीक है: {name}"],
  gpFirst: ["Start with a general physician; they can refer you on.", "ముందు జనరల్ ఫిజీషియన్‌ను కలవండి; అవసరమైతే వారు రిఫర్ చేస్తారు.", "पहले जनरल फ़िज़िशियन को दिखाएँ; ज़रूरत हो तो वे आगे भेजेंगे।"],
  why: ["Why this doctor", "ఈ డాక్టర్ ఎందుకు", "यह डॉक्टर क्यों"],
  urgency: ["How soon", "ఎంత త్వరగా", "कितनी जल्दी"],
  next: ["What to do next", "తర్వాత ఏం చేయాలి", "आगे क्या करें"],
  documents: ["Documents to carry", "తీసుకెళ్లాల్సిన పత్రాలు", "साथ ले जाने वाले कागज़"],
  questions: ["Questions to ask the doctor", "డాక్టర్‌ను అడగాల్సిన ప్రశ్నలు", "डॉक्टर से पूछने वाले सवाल"],
  doctors: ["Verified doctors", "ధృవీకరించిన డాక్టర్లు", "सत्यापित डॉक्टर"],
  fallback: [
    "No {name} doctor is listed yet. A general physician can see you first.",
    "ఇంకా {name} డాక్టర్ జాబితాలో లేరు. ముందు జనరల్ ఫిజీషియన్ చూడగలరు.",
    "अभी कोई {name} डॉक्टर सूची में नहीं है। पहले जनरल फ़िज़िशियन देख सकते हैं।",
  ],
  noDoctors: ["No verified doctor is listed for this yet.", "దీని కోసం ఇంకా ధృవీకరించిన డాక్టర్ జాబితాలో లేరు.", "इसके लिए अभी कोई सत्यापित डॉक्टर सूची में नहीं है।"],
  testDoctor: ["Test doctor", "పరీక్ష డాక్టర్", "परीक्षण डॉक्टर"],
  book: ["Book", "బుక్ చేయండి", "बुक करें"],
  seeAll: ["See all {name} doctors", "అన్ని {name} డాక్టర్లను చూడండి", "सभी {name} डॉक्टर देखें"],
  close: ["Close", "మూసివేయండి", "बंद करें"],
  again: ["Start again", "మళ్ళీ మొదలుపెట్టండి", "फिर से शुरू करें"],
  instructionsIgnored: ["Only your symptoms were used; other instructions in the text were ignored.", "మీ లక్షణాలే వాడాం; రాసినదానిలోని ఇతర సూచనలు పట్టించుకోలేదు.", "सिर्फ़ आपके लक्षण इस्तेमाल हुए; लिखे गए दूसरे निर्देश नहीं माने गए।"],
  notSaved: ["Your words are not saved. Only the suggestion's codes are kept.", "మీరు రాసిన మాటలు సేవ్ కావు. సూచన కోడ్‌లు మాత్రమే ఉంచుతాం.", "आपके शब्द सेव नहीं होते। सिर्फ़ सुझाव के कोड रखे जाते हैं।"],
  fromReportTitle: ["Which doctor to consult?", "ఏ డాక్టర్‌ను సంప్రదించాలి?", "किस डॉक्टर से सलाह लें?"],
  fromReportSome: [
    "{n} values on this report are outside the range. See which kind of doctor can help and how soon. You answer a few safety questions first.",
    "ఈ రిపోర్టులో {n} విలువలు పరిధి దాటి ఉన్నాయి. ఏ రకమైన డాక్టర్ సహాయం చేయగలరో, ఎంత త్వరగా చూపించాలో తెలుసుకోండి. ముందుగా కొన్ని భద్రతా ప్రశ్నలకు జవాబు ఇస్తారు.",
    "इस रिपोर्ट में {n} मान सीमा से बाहर हैं। देखें कि किस तरह के डॉक्टर मदद कर सकते हैं और कितनी जल्दी। पहले आप कुछ सुरक्षा सवालों के जवाब देंगे।",
  ],
  fromReportOne: [
    "1 value on this report is outside the range. See which kind of doctor can help and how soon. You answer a few safety questions first.",
    "ఈ రిపోర్టులో 1 విలువ పరిధి దాటి ఉంది. ఏ రకమైన డాక్టర్ సహాయం చేయగలరో, ఎంత త్వరగా చూపించాలో తెలుసుకోండి. ముందుగా కొన్ని భద్రతా ప్రశ్నలకు జవాబు ఇస్తారు.",
    "इस रिपोर्ट में 1 मान सीमा से बाहर है। देखें कि किस तरह के डॉक्टर मदद कर सकते हैं और कितनी जल्दी। पहले आप कुछ सुरक्षा सवालों के जवाब देंगे।",
  ],
  fromReportNone: [
    "No values on this report are outside the range. If you still feel unwell, you can check which kind of doctor to see.",
    "ఈ రిపోర్టులో ఏ విలువా పరిధి దాటలేదు. అయినా మీకు బాగోలేకపోతే, ఏ రకమైన డాక్టర్‌ను కలవాలో చూడవచ్చు.",
    "इस रिपोर्ट में कोई मान सीमा से बाहर नहीं है। फिर भी तबीयत ठीक न लगे तो देख सकते हैं कि किस तरह के डॉक्टर को दिखाएँ।",
  ],
  fromReportButton: ["Check which doctor", "ఏ డాక్టరో చూడండి", "कौन सा डॉक्टर, देखें"],
  fromReportNote: [
    "We filled in the values outside the range from your report of {date}. Add how you feel if you like, then answer the warning-signs questions.",
    "{date} నాటి మీ రిపోర్టు నుండి పరిధి దాటిన విలువలను నింపాం. కావాలంటే మీకు ఎలా ఉందో జోడించండి, తర్వాత హెచ్చరిక సంకేతాల ప్రశ్నలకు జవాబు ఇవ్వండి.",
    "{date} की आपकी रिपोर्ट से सीमा से बाहर के मान भर दिए हैं। चाहें तो बताइए कि आप कैसा महसूस करते हैं, फिर चेतावनी के संकेतों वाले सवालों के जवाब दें।",
  ],
} satisfies Record<string, T3>);

export type WdKey = keyof typeof WD;

export function wt(lang: Lang, k: WdKey, vars: Record<string, string | number> = {}): string {
  return pick(WD[k], lang).replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));
}
