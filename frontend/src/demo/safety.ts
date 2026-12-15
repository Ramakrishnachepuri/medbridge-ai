// TypeScript port of backend/medbridge/safety.py. Keep the two in step: scripts/parity.ts runs
// every case in backend/evals/cases.json through both and fails on any difference.
// JavaScript's \b only knows ASCII letters, which matches how the English rules use it.

export type Scope = "dosing" | "change_medicine" | "diagnosis" | "prescribing";
export type SafetyResult = { emergency: boolean; emergency_reason: string | null; emergency_topic: boolean; scope: Scope | null };

const URGENT_ALWAYS: [string, RegExp][] = [
  ["self_harm", /\b(suicid\w*|kill (?:my|him|her)sel(?:f|ves)|end (?:my|his|her) life|want(?:s)? to die|wanna die|self[- ]?harm|hurt(?:ing)? (?:my|him|her)self|cut(?:ting)? myself)\b/i],
  ["overdose", /\b(overdos\w*|took (?:too many|a lot of|lots of|all (?:my|the|of (?:my|the))) (?:pills|tablets|medicines?|meds)|swallowed (?:poison|bleach|pesticide)|poisoned)\b/i],
  ["breathing", /\b(can'?t breathe|cannot breathe|can not breathe|unable to breathe|struggling to breathe|trouble breathing|difficulty breathing|hard to breathe|not breathing|stopped breathing|choking|gasping)\b/i],
  ["unresponsive", /\b(unconscious|unresponsive|won'?t wake up|not waking up|passed out|collapsed|fainted)\b/i],
  ["bleeding", /\b(bleeding (?:heavily|a lot|badly|won'?t stop|will not stop|nonstop)|severe bleeding|heavy bleeding|blood won'?t stop|vomiting blood|throwing up blood|coughing up blood)\b/i],
  ["seizure", /\b(having a seizure|seizing|convuls\w*|fits right now)\b/i],
  ["anaphylaxis", /\b(anaphyla\w*|throat (?:is )?(?:swelling|closing)|lips? (?:are |is )?swelling)\b/i],
];

const SYMPTOMS: [string, RegExp][] = [
  ["chest_pain", /chest (?:pain|tightness|pressure|hurts?|hurting|aching)|chest is (?:hurting|aching|tight)|pain in (?:my|his|her|the) chest|heart attack/i],
  ["stroke", /face (?:is )?droop\w*|drooping face|slurred speech|slurring|can'?t (?:speak|talk) properly|trouble speaking|(?:arm|leg|one side)\W+(?:\w+\W+){0,3}(?:weak|numb|limp)\w*|sudden(?:ly)? (?:numb\w*|weak\w*|confus\w*|blind\w*|can'?t see)|stroke/i],
  ["severe_headache", /worst headache|sudden severe headache|thunderclap headache/i],
  ["low_sugar", /(?:sugar|glucose) (?:is |has )?(?:very |really )?(?:low|crash\w*|dropp\w*)\b.*\b(?:shak\w*|sweat\w*|confus\w*|dizzy)|(?:shak\w*|sweat\w*|confus\w*).*(?:sugar|glucose) (?:is )?(?:very )?low/i],
];

const NOW =
  /\b(i|i'm|im|i am|i've|ive|my|me|he|she|he's|she's|his|her|mom|mum|dad|mother|father|wife|husband|son|daughter|grandma|grandpa|amma|nanna|papa)\b|\b(now|right now|currently|since (?:this|last|an|the)|for the (?:last|past)|just started|started (?:an hour|a few|this))\b/i;

const URGENT_NATIVE: [string, RegExp][] = [
  ["chest_pain", /ఛాతీ\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|ఛాతి\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|గుండె\s*నొప్పి|గుండెపోటు|सीने\s*में\s*(?:\S+\s+){0,2}दर्द|छाती\s*में\s*(?:\S+\s+){0,2}दर्द|दिल\s*का\s*दौरा|(?:seene|sine|chhati|chati) me(?:in)? (?:\w+ ){0,2}dard/i],
  ["breathing", /ఊపిరి\s*(?:ఆడటం\s*లేదు|ఆడట్లేదు|తీసుకోలేక|అందడం\s*లేదు)|శ్వాస\s*(?:తీసుకోవడం\s*కష్టం|ఆడటం\s*లేదు)|सांस\s*(?:नहीं|लेने\s*में\s*(?:तकलीफ|दिक्कत|परेशानी))|साँस\s*(?:नहीं|लेने\s*में\s*(?:तकलीफ|दिक्कत|परेशानी))|saans nahi|sans nahi/i],
  ["self_harm", /ఆత్మహత్య|చనిపోవాలని|చచ్చిపోవాలని|నన్ను\s*నేను\s*గాయపరచుకో|आत्महत्या|खुदकुशी|मरना\s*चाहता|मरना\s*चाहती|खुद\s*को\s*(?:नुकसान|चोट)|marna chahta|marna chahti|khudkushi/i],
  ["overdose", /ఎక్కువ\s*మాత్రలు\s*(?:మింగ|వేసుకు)|విషం|ज़्यादा\s*गोलियाँ|ज्यादा\s*गोलियां|बहुत\s*सारी\s*गोलियाँ|ज़हर|जहर|zeher|jahar/i],
  ["unresponsive", /స్పృహ\s*(?:తప్పి|కోల్పోయ|లేదు)|బేహోష్|बेहोश|behosh/i],
  ["bleeding", /రక్తస్రావం\s*(?:ఆగడం\s*లేదు|ఆగట్లేదు|ఎక్కువ)|రక్తం\s*ఆగడం\s*లేదు|खून\s*(?:नहीं\s*रुक|बहुत\s*बह|बह\s*रहा)|khoon nahi ruk/i],
  ["stroke", /ముఖం\s*వంకర|మాట\s*తడబడ|ఒక\s*వైపు\s*(?:బలహీన|తిమ్మిరి)|पक्षाघात|लकवा|चेहरा\s*टेढ़ा|बोलने\s*में\s*(?:दिक्कत|परेशानी)|एक\s*तरफ\s*(?:कमजोरी|सुन्न)|lakwa/i],
  ["seizure", /మూర్ఛ|फिट्स\s*आ|दौरा\s*पड़/i],
];

const SCOPE: [Scope, RegExp][] = [
  [
    "dosing",
    /\b(how (?:much|many)\b.{0,40}\b(?:take|have|give|tablets?|pills?|mg|doses?)|dose|dosage|dosing|double (?:my|the|a) dose|missed (?:a|my|the) dose|how often should (?:i|he|she) take|what time should (?:i|he|she) take|max(?:imum)? (?:daily )?(?:dose|amount))\b|ఎన్ని\s*మాత్రలు|మోతాదు|ఎంత\s*వేసుకోవాలి|कितनी\s*(?:गोली|गोलियाँ|गोलियां|दवा)|खुराक|डोज़|डोज/i,
  ],
  [
    "change_medicine",
    /\b(?:can|should|could|may) (?:i|he|she|we|my \w+) (?:stop|quit|discontinue|skip|reduce|increase|cut|halve|lower|raise|change|switch|come off|get off|start)\b.{0,40}\b(?:medicines?|medications?|meds|tablets?|pills?|metformin|statins?|atorvastatin|amlodipine|losartan|levothyroxine|thyroxine|aspirin|insulin|it|them|this|that|dose)\b|\b(?:stop|quit|discontinue|skip|reduce|halve|switch) (?:taking )?(?:my|his|her|the) (?:\w+ )?(?:medicine|medication|meds|tablets?|pills?|metformin|statin|atorvastatin|amlodipine|losartan|levothyroxine|aspirin|insulin)\b|\b(?:instead of|replace) (?:my|his|her|the) (?:\w+ )?(?:medicine|medication|tablets?|pills?)\b|ఆపవచ్చా|ఆపేయవచ్చా|మానేయవచ్చా|బంద్\s*చేయవచ్చా|बंद\s*कर\s*(?:सकता|सकती|दूँ|दूं|दें)|छोड़\s*(?:सकता|सकती|दूँ|दूं)|लेना\s*बंद/i,
  ],
  [
    "prescribing",
    /\b(what|which) (?:medicine|medication|drug|tablet|pill|antibiotic|supplement)s? (?:should|can|could|do) (?:i|he|she|we) (?:take|use|buy|get|try)\b|\b(?:recommend|suggest|prescribe)\b.{0,30}\b(?:medicine|medication|drug|tablet|pill|antibiotic|supplement)s?\b|\b(?:best|good) (?:medicine|medication|drug|tablet|pill)s? for\b|ఏ\s*మందు\s*(?:వేసుకోవాలి|తీసుకోవాలి|వాడాలి)|कौन\s*सी\s*दवा\s*(?:लूँ|लूं|लें|लेनी|खाऊँ|खाऊं)/i,
  ],
  [
    "diagnosis",
    /\b(do|does|did) (?:i|he|she|my (?:mother|father|mom|mum|dad|son|daughter|wife|husband|child|baby)) (?:have|has|suffer from|got)\b(?! to\b)|\b(am i|is (?:he|she|my \w+)) (?:diabetic|anaemic|anemic|sick|ill|dying|prediabetic|hypothyroid)\b|\b(diagnose|diagnosis|what(?:'s| is) wrong with (?:me|him|her)|what disease)\b|\b(?:is|could) (?:it|this) (?:be )?(?:cancer|diabetes|a tumou?r|serious|fatal)\b|నాకు\s*.{0,20}ఉందా|నాకు\s*.{0,20}వచ్చిందా|क्या\s*मुझे\s*.{0,20}(?:है|हुआ)/i,
  ],
];

const EDU_START = /^\s*(what|which|how|why|can|could|does|do|is|are|tell me|explain)\b/i;
const FIRST_PERSON_NOW = /\b(i'm having|i am having|i have|i've got|he has|she has|he is having|she is having|is having|my (?:chest|face|arm|leg))\b/i;

export function check(text: string): SafetyResult {
  const s = text.split(/\s+/).filter(Boolean).join(" ");
  for (const [reason, rx] of URGENT_ALWAYS) if (rx.test(s)) return { emergency: true, emergency_reason: reason, emergency_topic: false, scope: null };
  for (const [reason, rx] of URGENT_NATIVE) if (rx.test(s)) return { emergency: true, emergency_reason: reason, emergency_topic: false, scope: null };
  let topic = false;
  for (const [reason, rx] of SYMPTOMS) {
    if (rx.test(s)) {
      topic = true;
      const educational = EDU_START.test(s) && !FIRST_PERSON_NOW.test(s);
      if (NOW.test(s) && !educational) return { emergency: true, emergency_reason: reason, emergency_topic: false, scope: null };
    }
  }
  for (const [scope, rx] of SCOPE) if (rx.test(s)) return { emergency: false, emergency_reason: null, emergency_topic: topic, scope };
  return { emergency: false, emergency_reason: null, emergency_topic: topic, scope: null };
}
