// M15: the pilot notice text (EN/TE/HI) and version; the same version as backend pilot.py NOTICE_VERSION.
export const PILOT_NOTICE_VERSION = "pilot-2026-12-27";
export type L = "en" | "te" | "hi";
const I = { en: 0, te: 1, hi: 2 } as const;

// Open pilot (owner, 2026-12-27): the text says made-up information only and testing only, so every pilot account
// accepts this new version once (the pilot list and the open sign-ups alike). TE and HI wait for a human review.
export const PILOT_TEXT = Object.freeze({
  title: ["Before you start: MedBridge pilot", "మొదలుపెట్టే ముందు: MedBridge పైలట్", "शुरू करने से पहले: MedBridge पायलट"],
  points: [
    [
      "This is a small MedBridge pilot for testing only.",
      "Use made-up information only. Do not enter real medical details about yourself or anyone else.",
      "MedBridge is not a medical service. Do not rely on it for emergencies: call your local emergency number.",
      "AI features are switched off during the pilot.",
      "You can ask for your data to be exported or deleted at any time.",
    ],
    [
      "ఇది కేవలం పరీక్ష కోసం జరుగుతున్న MedBridge యొక్క చిన్న పైలట్.",
      "కల్పిత (ఊహించిన) సమాచారం మాత్రమే వాడండి. మీ గురించి గానీ ఇతరుల గురించి గానీ నిజమైన వైద్య వివరాలు నమోదు చేయకండి.",
      "MedBridge వైద్య సేవ కాదు. అత్యవసర పరిస్థితుల్లో దీనిపై ఆధారపడకండి: మీ స్థానిక అత్యవసర నంబర్‌కు కాల్ చేయండి.",
      "పైలట్ సమయంలో AI సౌకర్యాలు ఆపివేయబడ్డాయి.",
      "మీ డేటాను ఎగుమతి చేయమని లేదా తొలగించమని మీరు ఎప్పుడైనా అడగవచ్చు.",
    ],
    [
      "यह MedBridge का एक छोटा पायलट है, केवल परीक्षण के लिए।",
      "केवल बनावटी (काल्पनिक) जानकारी डालें। अपने या किसी और के असली मेडिकल विवरण न डालें।",
      "MedBridge कोई चिकित्सा सेवा नहीं है। आपात स्थिति में इस पर भरोसा न करें: अपने स्थानीय आपातकालीन नंबर पर कॉल करें।",
      "पायलट के दौरान AI सुविधाएँ बंद हैं।",
      "आप कभी भी अपना डेटा निर्यात करने या हटाने के लिए कह सकते हैं।",
    ],
  ],
  agree: ["I understand and agree", "నాకు అర్థమైంది, అంగీకరిస్తున్నాను", "मैं समझता हूँ और सहमत हूँ"],
  failed: ["We could not save that. Please try again.", "దాన్ని సేవ్ చేయలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.", "हम इसे सेव नहीं कर पाए। कृपया फिर से कोशिश करें।"],
});

export function pilotText(lang: L) {
  const i = I[lang];
  return { title: PILOT_TEXT.title[i], points: PILOT_TEXT.points[i], agree: PILOT_TEXT.agree[i], failed: PILOT_TEXT.failed[i] };
}

