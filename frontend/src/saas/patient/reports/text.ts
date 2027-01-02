// M9 reports: the new words on the reports screens in English, Telugu and Hindi. Telugu and Hindi were
// written with AI help and are not reviewed by a translator or a doctor (the screen says so). Everything
// the v1 app already said (reading stages, errors, review, explanations, trends) comes from the v1
// strings (src/app/i18n/strings.ts) so both say the same thing.
import type { Lang } from "../types";

const S = {
  addTitle: ["Add a report from a file or photo", "ఫైల్ లేదా ఫోటో నుంచి రిపోర్ట్ జోడించండి", "फ़ाइल या फ़ोटो से रिपोर्ट जोड़ें"],
  addIntro: [
    "The file is read on this device. Only the values you check and save are kept in your health records. The file itself is not uploaded.",
    "ఫైల్‌ను ఈ పరికరంలోనే చదువుతాము. మీరు సరిచూసి సేవ్ చేసిన విలువలు మాత్రమే మీ ఆరోగ్య రికార్డుల్లో ఉంటాయి. ఫైల్ అప్‌లోడ్ కాదు.",
    "फ़ाइल इसी डिवाइस पर पढ़ी जाती है। सिर्फ़ वे मान जो आप जाँचकर सहेजते हैं, आपके स्वास्थ्य रिकॉर्ड में रहते हैं। फ़ाइल अपलोड नहीं होती।",
  ],
  pdf: ["Upload a PDF", "PDF అప్‌లోడ్ చేయండి", "PDF चुनें"],
  photo: ["Choose a photo or screenshot", "ఫోటో లేదా స్క్రీన్‌షాట్ ఎంచుకోండి", "फ़ोटो या स्क्रीनशॉट चुनें"],
  camera: ["Take a photo of the report", "రిపోర్ట్ ఫోటో తీయండి", "रिपोर्ट की फ़ोटो लें"],
  dropTitle: ["Choose a file or take a photo", "ఫైల్ ఎంచుకోండి లేదా ఫోటో తీయండి", "फ़ाइल चुनें या फ़ोटो लें"],
  dropTypes: ["PDF, image (JPG, PNG)", "PDF, చిత్రం (JPG, PNG)", "PDF, तस्वीर (JPG, PNG)"],
  uploadFile: ["Upload file", "ఫైల్ అప్‌లోడ్", "फ़ाइल अपलोड करें"],
  takePhoto: ["Take photo", "ఫోటో తీయండి", "फ़ोटो लें"],
  tipsTitle: ["Tips for a clear report", "స్పష్టమైన రిపోర్ట్ కోసం సూచనలు", "साफ़ रिपोर्ट के लिए सुझाव"],
  tipsBody: ["Keep the report flat and well lit. Make sure the text is readable.", "రిపోర్ట్‌ను చదునుగా, మంచి వెలుతురులో ఉంచండి. అక్షరాలు చదవగలిగేలా ఉండాలి.", "रिपोर्ट को सीधा और अच्छी रोशनी में रखें। ध्यान रखें कि लिखावट पढ़ी जा सके।"],
  pagesNotRead: [
    "This file has {total} pages. Only the first {read} were read on this device, so pages {next} to {total} are not in this reading. Please check those pages yourself in the original.",
    "ఈ ఫైల్‌లో {total} పేజీలు ఉన్నాయి. ఈ పరికరంలో మొదటి {read} పేజీలు మాత్రమే చదివాము, కాబట్టి {next} నుంచి {total} వరకు పేజీలు ఈ చదువులో లేవు. ఆ పేజీలను అసలు పత్రంలో మీరే చూడండి.",
    "इस फ़ाइल में {total} पेज हैं। इस डिवाइस पर सिर्फ़ पहले {read} पेज पढ़े गए, इसलिए पेज {next} से {total} तक इस पढ़ाई में नहीं हैं। कृपया वे पेज मूल दस्तावेज़ में खुद देखें।",
  ],
  samplesNote: ["Made-up reports to try the reader. Nothing is added to your records unless you press Save.", "రీడర్‌ను ప్రయత్నించడానికి కల్పిత రిపోర్టులు. మీరు సేవ్ నొక్కితేనే మీ రికార్డుల్లో చేరుతాయి.", "रीडर आज़माने के लिए बनावटी रिपोर्ट। सहेजें दबाने पर ही आपके रिकॉर्ड में जुड़ेंगी।"],
  webcam: ["Use this computer's camera", "ఈ కంప్యూటర్ కెమెరా వాడండి", "इस कंप्यूटर का कैमरा इस्तेमाल करें"],
  cameraHint: [
    "Lay the report flat in good light and fill the frame with the table of results.",
    "రిపోర్ట్‌ను మంచి వెలుతురులో సమంగా పెట్టి, ఫలితాల పట్టిక ఫ్రేమ్ నిండేలా ఫోటో తీయండి.",
    "रिपोर्ट को अच्छी रोशनी में सीधा रखें और नतीजों की तालिका पूरे फ़्रेम में लें।",
  ],
  capture: ["Take the photo", "ఫోటో తీయండి", "फ़ोटो लें"],
  closeCamera: ["Close the camera", "కెమెరా మూసివేయండి", "कैमरा बंद करें"],
  cameraFailed: [
    "The camera could not start. You can choose a photo instead, or type the values.",
    "కెమెరా మొదలవలేదు. బదులుగా ఫోటో ఎంచుకోవచ్చు, లేదా విలువలు టైప్ చేయవచ్చు.",
    "कैमरा शुरू नहीं हुआ। आप फ़ोटो चुन सकते हैं, या मान टाइप कर सकते हैं।",
  ],
  unreadableNotGuessed: ["Unreadable, not guessed", "చదవలేదు, ఊహించలేదు", "पढ़ा नहीं जा सका, अंदाज़ा नहीं लगाया"],
  notOnReport: ["Not on the report", "రిపోర్ట్‌లో లేదు", "रिपोर्ट पर नहीं है"],
  samplePdf: ["Sample PDF", "నమూనా PDF", "नमूना PDF"],
  samplePhoto: ["Sample photo", "నమూనా ఫోటో", "नमूना फ़ोटो"],
  samples: ["No report handy? Try a made-up sample report:", "రిపోర్ట్ దగ్గర లేదా? కల్పిత నమూనా రిపోర్ట్ ప్రయత్నించండి:", "रिपोर्ट पास नहीं है? एक बनावटी नमूना रिपोर्ट आज़माएँ:"],
  cancelReview: ["Start again", "మళ్ళీ మొదలుపెట్టండి", "फिर से शुरू करें"],
  unreadableBox: ["Unreadable on the report", "రిపోర్ట్‌లో చదవలేనిది", "रिपोर्ट पर पढ़ा नहीं जा सकता"],
  savedOk: ["Report saved. Every value is as you confirmed it.", "రిపోర్ట్ సేవ్ అయింది. ప్రతి విలువ మీరు సరిచూసినట్లే ఉంది.", "रिपोर्ट सहेजी गई। हर मान वैसा ही है जैसा आपने जाँचा।"],
  correct: ["Correct", "సరిచేయండి", "ठीक करें"],
  correctTitle: ["Correct this value", "ఈ విలువను సరిచేయండి", "यह मान ठीक करें"],
  saveFix: ["Save the correction", "సవరణ సేవ్ చేయండి", "सुधार सहेजें"],
  cancel: ["Cancel", "రద్దు", "रद्द करें"],
  corrected: ["Corrected by you", "మీరు సరిచేశారు", "आपने ठीक किया"],
  fixedOk: ["Correction saved.", "సవరణ సేవ్ అయింది.", "सुधार सहेजा गया।"],
  results: ["Results on this report", "ఈ రిపోర్ట్‌లోని ఫలితాలు", "इस रिपोर्ट के नतीजे"],
  explain: ["What this means", "దీని అర్థం ఏమిటి", "इसका क्या मतलब है"],
  removeReport: ["Remove this report", "ఈ రిపోర్ట్ తీసేయండి", "यह रिपोर्ट हटाएँ"],
  removeQ: ["Remove this report and its values? This cannot be undone.", "ఈ రిపోర్ట్, దాని విలువలు తీసేయాలా? దీన్ని వెనక్కి తీసుకోలేరు.", "यह रिपोर्ट और इसके मान हटाएँ? यह वापस नहीं होगा।"],
  removeYes: ["Yes, remove it", "అవును, తీసేయండి", "हाँ, हटाएँ"],
  removedOk: ["Report removed.", "రిపోర్ట్ తీసేశాము.", "रिपोर्ट हटा दी गई।"],
  trends: ["Your results over time", "కాలక్రమంలో మీ ఫలితాలు", "समय के साथ आपके नतीजे"],
  trendsEmpty: ["Save a report to see your results over time.", "కాలక్రమంలో ఫలితాలు చూడటానికి ఒక రిపోర్ట్ సేవ్ చేయండి.", "समय के साथ नतीजे देखने के लिए एक रिपोर्ट सहेजें।"],
  chooseTest: ["Test", "టెస్ట్", "जाँच"],
  sample: ["Sample data for review, made up", "సమీక్ష కోసం కల్పిత నమూనా డేటా", "समीक्षा के लिए बनावटी नमूना डेटा"],
  typed: ["Typed in and confirmed by the person", "వ్యక్తి టైప్ చేసి సరిచూశారు", "व्यक्ति ने टाइप करके जाँचा"],
  read: ["Read on the device and confirmed", "పరికరంలో చదివి సరిచూశారు", "डिवाइस पर पढ़ा और जाँचा गया"],
  langNote: ["", "తెలుగు పాఠం AI సహాయంతో రాసింది, వైద్యులు లేదా అనువాదకులు ఇంకా సరిచూడలేదు.", "हिन्दी पाठ AI की मदद से लिखा गया है, डॉक्टर या अनुवादक ने अभी जाँचा नहीं है।"],
  noDiagnosis: [
    "MedBridge explains what the report says. It does not diagnose and does not tell you which medicine or dose to take.",
    "రిపోర్ట్‌లో ఏముందో MedBridge వివరిస్తుంది. ఇది రోగనిర్ధారణ చేయదు, ఏ మందు లేదా ఎంత మోతాదు తీసుకోవాలో చెప్పదు.",
    "MedBridge बताता है कि रिपोर्ट में क्या लिखा है। यह बीमारी तय नहीं करता और कौन सी दवा या कितनी खुराक लेनी है, यह नहीं बताता।",
  ],
  checkDuplicate: [
    "This test appears more than once on the report (for example a blood and a urine test with the same name). Please check which value is which against your report.",
    "ఈ టెస్ట్ రిపోర్ట్‌లో ఒకటి కంటే ఎక్కువ సార్లు ఉంది (ఉదాహరణకు ఒకే పేరుతో రక్త పరీక్ష, మూత్ర పరీక్ష). ఏ విలువ ఏదో రిపోర్ట్‌తో సరిచూడండి.",
    "यह टेस्ट रिपोर्ट में एक से ज़्यादा बार है (जैसे एक ही नाम का खून और पेशाब का टेस्ट)। रिपोर्ट से मिलाकर देखें कि कौन सा मान किसका है।",
  ],
  checkFlag: [
    "Your report marks this value as high or low, but MedBridge could not confirm that from the range it read. Please check the value and the range against your report.",
    "మీ రిపోర్ట్ ఈ విలువను ఎక్కువ లేదా తక్కువ అని చూపిస్తోంది, కానీ చదివిన పరిధితో MedBridge దాన్ని నిర్ధారించలేకపోయింది. విలువను, పరిధిని రిపోర్ట్‌తో సరిచూడండి.",
    "आपकी रिपोर्ट इस मान को ज़्यादा या कम बताती है, पर पढ़ी गई सीमा से MedBridge इसकी पुष्टि नहीं कर पाया। मान और सीमा को रिपोर्ट से मिलाकर देखें।",
  ],
  // WS6 part 2: a value a consistency check asks about, the printed line as read, the critical-value lines and the
  // poor-photo safety line (Telugu and Hindi are AI-written drafts awaiting native review)
  checkRead: [
    "This number may have been misread from the picture (for example a missing digit, an extra digit, or a sign such as \u2265 read as a number). Check on paper. The line as it was read:",
    "ఈ సంఖ్యను చిత్రం నుంచి తప్పుగా చదివి ఉండవచ్చు (ఉదాహరణకు ఒక అంకె తప్పిపోవడం, అదనపు అంకె, లేదా \u2265 వంటి గుర్తును సంఖ్యగా చదవడం). కాగితంపై సరిచూడండి. చదివిన లైన్:",
    "यह संख्या तस्वीर से गलत पढ़ी गई हो सकती है (जैसे कोई अंक छूट गया, एक अंक ज़्यादा आ गया, या \u2265 जैसा चिह्न अंक पढ़ा गया)। काग़ज़ पर जाँचें। पढ़ी गई पंक्ति:",
  ],
  checkName: [
    "The test name on this line was hard to read, so MedBridge matched it to the closest test name. Please check the name and the value on paper. The line as it was read:",
    "ఈ లైన్‌లో టెస్ట్ పేరు చదవడం కష్టంగా ఉంది, అందుకే MedBridge దగ్గరి టెస్ట్ పేరుతో సరిపోల్చింది. పేరు, విలువను కాగితంపై సరిచూడండి. చదివిన లైన్:",
    "इस पंक्ति में टेस्ट का नाम पढ़ना मुश्किल था, इसलिए MedBridge ने सबसे मिलते-जुलते टेस्ट नाम से मिलाया। नाम और मान काग़ज़ पर जाँचें। पढ़ी गई पंक्ति:",
  ],
  critEmergency: [
    "A result on this report is at a level that can be dangerous. Please get medical help now: contact your doctor or go to the nearest emergency department.",
    "ఈ రిపోర్ట్‌లో ఒక ఫలితం ప్రమాదకరమైన స్థాయిలో ఉంది. వెంటనే వైద్య సహాయం తీసుకోండి: మీ డాక్టర్‌ను సంప్రదించండి లేదా దగ్గరి అత్యవసర విభాగానికి వెళ్ళండి.",
    "इस रिपोर्ट में एक नतीजा ख़तरनाक स्तर पर है। अभी डॉक्टरी मदद लें: अपने डॉक्टर से संपर्क करें या नज़दीकी इमरजेंसी विभाग जाएँ।",
  ],
  critToday: [
    "A result on this report is at a level that needs a doctor soon. Please talk to a doctor today, within 24 hours.",
    "ఈ రిపోర్ట్‌లో ఒక ఫలితం త్వరగా డాక్టర్‌కు చూపించాల్సిన స్థాయిలో ఉంది. ఈరోజే, 24 గంటల్లోపు డాక్టర్‌తో మాట్లాడండి.",
    "इस रिपोर्ट में एक नतीजा ऐसे स्तर पर है जिसके लिए जल्दी डॉक्टर को दिखाना ज़रूरी है। आज ही, 24 घंटे के अंदर डॉक्टर से बात करें।",
  ],
  critCheck: [
    "A result may be at a dangerous level, but it may also have been misread from the picture. Check it on the paper today, within 24 hours. If the paper shows the same number, contact a doctor today. If you feel very unwell, get medical help now.",
    "ఒక ఫలితం ప్రమాదకర స్థాయిలో ఉండవచ్చు, కానీ చిత్రం నుంచి తప్పుగా చదివి ఉండవచ్చు కూడా. ఈరోజే, 24 గంటల్లోపు కాగితంపై సరిచూడండి. కాగితంపై అదే సంఖ్య ఉంటే ఈరోజే డాక్టర్‌ను సంప్రదించండి. మీకు చాలా అస్వస్థతగా ఉంటే వెంటనే వైద్య సహాయం తీసుకోండి.",
    "एक नतीजा ख़तरनाक स्तर पर हो सकता है, पर यह तस्वीर से गलत भी पढ़ा गया हो सकता है। आज ही, 24 घंटे के अंदर इसे काग़ज़ पर जाँचें। अगर काग़ज़ पर वही संख्या है तो आज ही डॉक्टर से संपर्क करें। अगर आप बहुत अस्वस्थ महसूस कर रहे हैं तो अभी डॉक्टरी मदद लें।",
  ],
  poorPhoto: [
    "This picture was hard to read, so some numbers may be wrong or missing. Do not rely on this reading alone: check every value on the paper.",
    "ఈ చిత్రం చదవడం కష్టంగా ఉంది, అందుకే కొన్ని సంఖ్యలు తప్పుగా ఉండవచ్చు లేదా తప్పిపోయి ఉండవచ్చు. ఈ చదువుపై మాత్రమే ఆధారపడకండి: ప్రతి విలువను కాగితంపై సరిచూడండి.",
    "यह तस्वीर पढ़ना मुश्किल था, इसलिए कुछ संख्याएँ गलत या छूटी हो सकती हैं। सिर्फ़ इस पढ़ाई पर भरोसा न करें: हर मान काग़ज़ पर जाँचें।",
  ],
  retakeTip: [
    "For a better reading, take a new photo: lay the report flat in good light with no shadow, hold the phone straight above it, and fill the frame with the results.",
    "మెరుగైన చదువు కోసం కొత్త ఫోటో తీయండి: రిపోర్ట్‌ను నీడ లేకుండా మంచి వెలుతురులో సమంగా పెట్టి, ఫోన్‌ను దానిపై నేరుగా పట్టుకుని, ఫలితాలు ఫ్రేమ్ నిండేలా తీయండి.",
    "बेहतर पढ़ाई के लिए नई फ़ोटो लें: रिपोर्ट को बिना छाया के अच्छी रोशनी में सीधा रखें, फ़ोन को ठीक उसके ऊपर पकड़ें और नतीजे पूरे फ़्रेम में लें।",
  ],
  noValuesHelp: [
    "No blood test results could be read from this file. MedBridge reads blood test reports (such as blood count, sugar, kidney, liver and cholesterol tests). Lung function (spirometry), scan, X-ray and ECG reports are not read yet. You can type the values yourself instead.",
    "ఈ ఫైల్ నుంచి రక్త పరీక్ష ఫలితాలు చదవలేకపోయాను. MedBridge రక్త పరీక్ష రిపోర్ట్‌లను (రక్త కణాలు, షుగర్, కిడ్నీ, లివర్, కొలెస్ట్రాల్ వంటివి) చదువుతుంది. ఊపిరితిత్తుల పనితీరు (స్పైరోమెట్రీ), స్కాన్, ఎక్స్‌రే, ECG రిపోర్ట్‌లను ఇంకా చదవదు. బదులుగా మీరే విలువలు టైప్ చేయవచ్చు.",
    "इस फ़ाइल से खून की जाँच के नतीजे नहीं पढ़ पाया। MedBridge खून की जाँच की रिपोर्ट (जैसे खून की गिनती, शुगर, किडनी, लिवर और कोलेस्ट्रॉल) पढ़ता है। फेफड़ों की जाँच (स्पाइरोमेट्री), स्कैन, एक्स-रे और ECG रिपोर्ट अभी नहीं पढ़ी जातीं। आप ख़ुद मान टाइप कर सकते हैं।",
  ],
  // WS3 (N8.1, N8.2): the report summary block and the explanations shown without a click. Screen words only; every
  // clinical sentence under them is the existing v1 explanation (app/lib/explain.ts) and v1 strings. TE/HI: native review.
  summaryTitle: ["Summary of this report", "ఈ రిపోర్ట్ సారాంశం", "इस रिपोर्ट का सारांश"],
  summaryOutside: ["Outside the range printed on your report", "మీ రిపోర్ట్‌లో ముద్రించిన రేంజ్ బయట ఉన్నవి", "आपकी रिपोर्ट पर छपी रेंज से बाहर"],
  summaryCheck: ["Please check these values", "దయచేసి ఈ విలువలను సరిచూడండి", "कृपया ये मान जाँचें"],
  explainEach: ["What each result means", "ప్రతి ఫలితం అర్థం", "हर नतीजे का मतलब"],
} satisfies Record<string, [string, string, string]>;

export type RKey = keyof typeof S;
const IDX: Record<Lang, number> = { en: 0, te: 1, hi: 2 };
export function rt(lang: Lang, k: RKey): string {
  return S[k][IDX[lang]] || S[k][0];
}
export const R_STRINGS = S;
