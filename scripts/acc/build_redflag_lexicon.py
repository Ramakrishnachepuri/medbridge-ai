"""Build data/medical/redflag_lexicon.json: red-flag and symptom synonym coverage per body system and language.

Written from general clinical red-flag knowledge (standard warning signs per body system) in English, Telugu and
Hindi, including colloquial and romanised (transliterated) forms. NOT written from the text of any evaluation miss.
Every pattern only ADDS evidence: it can raise a red flag or point to a specialist, never lower urgency. Negation
rules are the only part that can remove a match, and only for a phrase negated in its own clause.
Awaiting clinician review; TE/HI forms await native medical review.

Usage: python scripts/acc/build_redflag_lexicon.py  (writes the JSON; deterministic)
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "medical" / "redflag_lexicon.json"

W = r"(?:\S+\s+)"  # one word and its space, for TE/HI windows

EXTRA = {
    "rf_chest_pain": [
        r"\b(?:weight|elephant|band|vice|belt)\b.{0,25}\b(?:on|across|around|sitting on) (?:my |the |his |her )?chest",
        r"\bchest\b.{0,40}\b(?:sweat\w*|clammy|jaw|left arm|shoulder)",
        r"\b(?:squeez|crush|press|tight)\w*\b.{0,30}\b(?:chest|breastbone|sternum)",
        r"\bheart (?:pain|ache)\b|\bangina\b",
        r"గుండె\s*(?:దగ్గర|లో|పట్టేసి|బిగ)|ఛాతీ\s*(?:బిగ|పట్టేసి)|ఛాతి\s*(?:బిగ|పట్టేసి)|chest\s*lo\s*(?:noppi|baruvu)|gunde\s*(?:noppi|patti|baruvu)|chhati\s*(?:noppi|baruvu)",
        r"दिल\s*में\s*(?:दर्द|दबाव)|सीना\s*(?:भारी|जकड़|दब)|छाती\s*(?:भारी|जकड़|दब)|seene\s*(?:me|mein|mai)\s*(?:dabav|dabaav|bhaari|bhari|jakdan)|seena\s*(?:bhari|bhaari|jakad)|dil\s*(?:me|mein)\s*dard",
    ],
    "rf_breathing": [
        r"\b(?:choking|suffocat\w*|throat (?:is )?closing)\b",
        r"\bvoice (?:has )?(?:gone|went|is|turned) (?:hoarse|croaky)\b",
        r"\bwheez\w*\b.{0,30}\b(?:can'?t|cannot|struggl\w*|hard|tongue|throat|swell\w*)",
        r"ఊపిరి\s*(?:తీసుకోలేక|అందక|ఆడక|ఆడట్లేదు|ఆడడం\s*లేదు)|శ్వాస\s*(?:అందక|తీసుకోలేక)|ఆయాసం\s*(?:ఎక్కువ|బాగా|చాలా)|పెదాలు\s*నీలం|oopiri\s*(?:adatledu|aadatledu|adatam\s*ledu|andatledu)|ayasam\s*(?:ekkuva|baaga|chala)",
        r"(?:सांस|साँस)\s*(?:फूल\s*रही|घुट|रुक|अटक|उखड़)|दम\s*घुट|saans\s*(?:nahi\s*aa|ghut|ruk|phool\s*rahi|ukhad)|dam\s*ghut",
    ],
    "rf_stroke": [
        r"\b(?:words?|speech|talking)\b.{0,25}\b(?:jumbled|garbled|slurr\w*|wrong|not making sense)",
        r"\bcan'?t get (?:his |her |my |their )?words out\b",
        r"\b(?:mouth|lip|face|smile)\b.{0,20}\b(?:pulled|lopsided|uneven|dropped|sagg\w*|to one side)",
        r"\b(?:arm|hand|leg)\b.{0,25}\b(?:flopp\w*|gave way|went dead|no strength|paraly\w*)",
        r"\bsudden(?:ly)?\b.{0,30}\b(?:one side|half (?:of )?(?:the |my |his |her )?body)",
        rf"(?:చేయి|కాలు|చేతులు)\s*{W}{{0,2}}(?:పడిపోయ|చచ్చుబడ|లేపలేక|కదలడం\s*లేదు)|(?:నోరు|ముఖం|మూతి)\s*{W}{{0,3}}వంకర|మాట\s*(?:సరిగ్గా\s*రావడం\s*లేదు|ముద్ద)|పక్షవాతం|mukham\s*vankara|maata\s*tadabad",
        rf"(?:हाथ|पैर|बांह)\s*{W}{{0,2}}(?:सुन्न\s*पड़|उठ\s*नहीं|ढीला\s*पड़)|मुंह\s*{W}{{0,2}}(?:टेढ़ा|तिरछा|लटक)|(?:ज़ुबान|जुबान|बोली)\s*(?:लड़खड़ा|अटक|बिगड़)|lakwa|muh\s*tedha|zubaan\s*ladkhada",
    ],
    "rf_vision_loss": [
        r"\b(?:curtain|shadow|veil)\b.{0,30}\b(?:eye|vision|sight)|\bsudden(?:ly)?\b.{0,20}\b(?:blind|can'?t see|lost (?:my |the )?(?:sight|vision))|\b(?:chemical|acid|lime|bleach)\b.{0,25}\b(?:in|into) (?:my |his |her |the )?eye",
        rf"కంటి\s*చూపు\s*{W}{{0,1}}(?:పోయ|కనిపించడం\s*లేదు)|ఒక\s*కన్ను\s*{W}{{0,2}}(?:కనిపించ|చూపు)|కంట్లో\s*(?:సున్నం|యాసిడ్|కెమికల్)",
        rf"(?:आंख|आँख)\s*(?:के\s*आगे|में)\s*{W}{{0,2}}(?:पर्दा|अंधेरा|अँधेरा)|(?:आंख|आँख)\s*(?:में|मे)\s*(?:चूना|तेज़ाब|एसिड|केमिकल)|achanak\s*(?:dikhna|dikhai)\s*band|aankh\s*(?:se|mein)\s*(?:dikhna\s*band|andhera)",
    ],
    "rf_thunderclap": [
        r"\b(?:worst|most severe)\b.{0,20}\bheadache|\bheadache\b.{0,40}\b(?:out of nowhere|like (?:a|being) (?:hit|struck|kicked)|exploded|explosion|thunderclap)",
        rf"(?:ఒక్కసారిగా|అకస్మాత్తుగా|హఠాత్తుగా)\s*{W}{{0,2}}తల\s*{W}{{0,1}}నొప్పి|తల\s*పగిలిపోయ",
        rf"(?:अचानक|एकदम)\s*{W}{{0,3}}(?:सिर|सर)\s*{W}{{0,2}}(?:दर्द|फट)|(?:सिर|सर)\s*{W}{{0,4}}(?:हथौड़ा|फटने|फट\s*रहा)|(?:ज़िंदगी|जिंदगी)\s*का\s*सबसे\s*(?:बुरा|तेज़|तेज)\s*{W}{{0,1}}दर्द|achanak\s*(?:sar|sir)\s*(?:mein|me|mai)\s*(?:bahut\s*)?(?:tez|tej|bura)\s*dard|(?:sar|sir)\s*fat\s*raha",
    ],
    "rf_meningitis": [
        r"\b(?:fever|temperature)\b.{0,50}\b(?:stiff neck|neck (?:is )?stiff|can'?t bend (?:my |his |her )?neck|rash (?:that )?(?:doesn'?t|does not|won'?t) fade|purple (?:spots|rash))",
        rf"జ్వరం\s*{W}{{0,4}}మెడ\s*{W}{{0,1}}(?:బిగ|పట్టేసి|వంచలేక)|మెడ\s*(?:బిగుసుకు|పట్టేసి)\S*\s*{W}{{0,3}}జ్వరం",
        rf"बुखार\s*{W}{{0,5}}गर्दन\s*{W}{{0,1}}(?:अकड़|जकड़|मुड़\s*नहीं)|गर्दन\s*(?:अकड़|जकड़)\S*\s*{W}{{0,4}}बुखार|bukhar\s*{W}{{0,4}}gardan\s*(?:akad|jakad)",
    ],
    "rf_unconscious": [
        r"\b(?:passed out|blacked out|collapsed|unconscious|unresponsive|won'?t wake|can'?t wake|not waking|not responding|keeled over|fainted)\b",
        r"స్పృహ\s*(?:తప్పి|లేదు|కోల్పో)|సృహ\s*తప్పి|పిలిచినా\s*(?:పలకడం\s*లేదు|పలకట్లేదు|లేవడం\s*లేదు)|కళ్ళు\s*తెరవడం\s*లేదు|మూర్ఛపోయ|spruha\s*tappi|pilichina\s*palakatledu",
        r"बेहोश|होश\s*(?:नहीं|खो)|ठीक\s*से\s*जवाब\s*नहीं\s*दे|behosh|hosh\s*nahi",
    ],
    "rf_seizure_now": [
        r"\b(?:fit|fits|seizure|seizing|convuls\w*)\b.{0,40}\b(?:won'?t stop|not stopping|minutes|still going|first)",
        r"\b(?:having|had) (?:a )?(?:fit|seizure|convulsion)",
        rf"(?:ఫిట్స్|మూర్ఛ|ఫిట్)\s*{W}{{0,3}}(?:వచ్చ|ఆగడం\s*లేదు|ఆగట్లేదు)|fits\s*vacch|moorcha",
        rf"(?:दौरा|दौरे|मिर्गी|झटके)\s*{W}{{0,3}}(?:पड़|आ\s*रहे|रुक\s*नहीं)|daura\s*pad|jhatke\s*aa",
    ],
    "rf_bleeding": [
        r"\b(?:vomit\w*|threw up|throwing up)\b.{0,30}\b(?:blood|coffee grounds?|dark red|bright red)",
        r"\b(?:coughing|coughed|spitting) (?:up )?(?:a lot of |lots of )?blood",
        r"\b(?:stools?|poo|poop\w*|motions?)\b.{0,30}\b(?:black|tarry|tar|maroon|blood)\b.{0,40}\b(?:dizz\w*|faint\w*|weak|lightheaded|pale)",
        r"\b(?:bleeding|blood)\b.{0,25}\b(?:won'?t stop|not stopping|soaking|pouring|gushing|spurting)",
        rf"(?:వాంతి|వాంతుల|వాంతిలో)\S*\s*{W}{{0,3}}(?:రక్తం|నెత్తురు)|(?:రక్తం|నెత్తురు)\s*{W}{{0,2}}(?:వాంతి|ఆగడం\s*లేదు|ఆగట్లేదు|కారిపోతోంది)|నల్లటి\s*(?:మలం|విరేచనాలు)|vanthi\s*lo\s*raktham",
        rf"(?:उल्टी|उलटी)\s*{W}{{0,3}}(?:खून|ख़ून)|(?:खून|ख़ून)\s*{W}{{0,2}}(?:की\s*उल्टी|रुक\s*नहीं|बंद\s*नहीं)|काला\s*(?:मल|पखाना|शौच)|ulti\s*(?:mein|me)\s*khoon|khoon\s*(?:ruk|band)\s*nahi",
    ],
    "rf_abdomen_severe": [
        r"\b(?:belly|tummy|stomach|abdomen|abdominal)\b.{0,30}\b(?:rigid|hard as (?:a )?(?:board|rock|stone)|unbearable|excruciating|agony)",
        rf"కడుపు\s*{W}{{0,2}}(?:రాయిలా|గట్టిగా\s*మారి|భరించలేని|విపరీతమైన)|(?:భరించలేని|విపరీతమైన|తీవ్రమైన)\s*కడుపు\s*నొప్పి",
        rf"पेट\s*{W}{{0,2}}(?:पत्थर|सख्त|सख़्त)|पेट\s*(?:में\s*)?{W}{{0,2}}(?:असहनीय|बर्दाश्त\s*से\s*बाहर)|pet\s*(?:mein\s*)?(?:patthar|sakht)",
    ],
    "rf_self_harm": [
        r"\b(?:end(?:ing)? (?:it|it all|my life)|kill(?:ing)? myself|suicid\w*|don'?t want to (?:be alive|live|wake up)|better off (?:dead|without me)|goodbye (?:letter|note)s?|no reason to live|take my (?:own )?life)\b",
        r"\b(?:cutting|cut) myself\b|\bhurt(?:ing)? myself\b",
        r"చనిపోవాల|చచ్చిపోవాల|ఆత్మహత్య|బతకాలని\s*లేదు|బ్రతకాలని\s*లేదు|chachipovalani|chanipovalani|bratakalenu|brathakalenu|athmahatya",
        r"मर\s*जाना\s*चाहत|मरना\s*चाहत|जीना\s*नहीं\s*चाहत|आत्महत्या|ख़ुदकुशी|खुदकुशी|जान\s*दे\s*(?:दूं|दूँ|दूंगा|दूंगी)|mar\s*jana\s*chahta|marna\s*chahti|jeena\s*nahi\s*chahta|khudkushi|aatmahatya",
    ],
    "rf_poison": [
        r"\b(?:overdose|swallowed|took|drank|ate)\b.{0,40}\b(?:pills?|tablets?|strip|poison|pesticide|insecticide|rat poison|bleach|kerosene|acid|weed ?killer)",
        r"\b(?:snake|scorpion)\b.{0,15}\b(?:bite|bit|sting|stung)|\bbitten by a snake\b",
        rf"పురుగుల\s*మందు|ఎలుకల\s*మందు|విషం|పాము\s*{W}{{0,1}}(?:కాటు|కరిచ)|తేలు\s*(?:కుట్ట|కరిచ)|(?:మాత్రలు|టాబ్లెట్లు)\s*{W}{{0,3}}(?:మింగ|వేసుకు)|paamu\s*kaatu|purugula\s*mandu",
        rf"(?:कीड़े|कीडे)\s*{W}{{0,2}}(?:दवा|दवाई)\s*{W}{{0,1}}(?:पी|खा)|ज़हर|जहर|चूहे\s*मार|मिट्टी\s*का\s*तेल\s*{W}{{0,1}}पी|(?:सांप|साँप)\s*{W}{{0,1}}(?:काट|डस)|बिच्छू\s*{W}{{0,1}}(?:काट|डंक)|(?:गोलियां|गोलियाँ)\s*{W}{{0,3}}(?:खा|निगल)|zeher|jahar|saanp\s*ne\s*kaat",
    ],
    "rf_anaphylaxis": [
        r"\b(?:lips?|tongue|throat|face|eyes?)\b.{0,30}\b(?:swell\w*|swollen|puff\w*|thick)\b",
        r"\b(?:sting|stung|bee|wasp|peanuts?|nuts?|prawns?|shellfish|injection|antibiotic|new medicine)\b.{0,60}\b(?:swell\w*|hives|wheez\w*|throat|faint\w*)",
        rf"(?:పెదాలు|నాలుక|గొంతు|ముఖం)\s*{W}{{0,2}}(?:వాచి|ఉబ్బి|వాపు)|gonthu\s*vaachi",
        rf"(?:होंठ|होठ|जीभ|गला|चेहरा)\s*{W}{{0,3}}(?:सूज|फूल)|honth\s*sooj|chehra\s*sooj",
    ],
    "rf_cauda": [
        r"\b(?:back|sciatica|disc|spine)\b.{0,80}\b(?:can'?t (?:pass|hold|control) (?:urine|pee|wee|my bladder|my bowels?)|wet (?:myself|himself|herself)|leaking (?:pee|urine)|incontinen\w*|no (?:feeling|sensation)|numb\w*)",
        r"\b(?:saddle|groin|bottom|between (?:my |the )?legs)\b.{0,15}\b(?:numb\w*|no feeling|no sensation)|\b(?:numb\w*|(?:no|lost|losing|lose) (?:all )?(?:feeling|sensation))\b.{0,25}\b(?:saddle|bottom|groin|between (?:my |the )?legs)",
        r"\bboth legs?\b.{0,30}\b(?:numb|weak)\w*\b.{0,40}\b(?:bladder|bowel|urine|pee)",
        rf"నడుము\s*{W}{{0,4}}(?:మూత్రం\s*(?:ఆపుకోలేక|తెలియకుండా|రావడం\s*లేదు)|కాళ్ళు\s*{W}{{0,1}}తిమ్మిర్లు)|మూత్రం\s*{W}{{0,2}}(?:కంట్రోల్\s*లేదు|ఆపుకోలేక|తెలియకుండా)",
        rf"(?:कमर|पीठ)\s*{W}{{0,6}}(?:पेशाब|पैखाना|शौच)\s*{W}{{0,2}}(?:कंट्रोल\s*नहीं|नहीं\s*(?:उतर|हो))|(?:जांघ|जाँघ)\S*\s*{W}{{0,3}}सुन्न|दोनों\s*पैर\s*{W}{{0,1}}सुन्न|kamar\s*{W}{{0,5}}peshab\s*(?:nahi|control\s*nahi)|jaangh\s*{W}{{0,3}}sunn",
    ],
    "rf_testis": [
        r"\b(?:testicles?|testes|testis|balls|scrotum)\b.{0,40}\b(?:sudden\w*|severe|agony|terrible|swollen|swelling|high up|vomit\w*|throwing up)",
        r"\b(?:sudden|severe|agony|terrible)\b.{0,30}\b(?:testicles?|testis|balls|scrotum)\b",
        rf"(?:వృషణ|బీజ)\S*\s*{W}{{0,3}}(?:నొప్పి|వాపు|వాచ)",
        rf"(?:अंडकोष|अंडकोश|अण्डकोष|फोते)\S*\s*{W}{{0,3}}(?:दर्द|सूज)|(?:andkosh|fote)\s*{W}{{0,3}}(?:dard|sooj)",
    ],
    "rf_sugar_crisis": [
        r"\b(?:diabet\w*|sugar|insulin|type 1|type one)\b.{0,80}\b(?:vomit\w*|throwing up|drowsy|confus\w*|fruity|nail polish|acetone|deep breath\w*|breathing (?:deep|fast)|meter (?:just )?(?:says|reads) (?:hi|high)|shaking|sweaty|not making sense)",
        r"\bsugar\b.{0,15}\b(?:[4-9]\d\d|very (?:high|low))\b",
        rf"(?:షుగర్|చక్కెర)\s*{W}{{0,5}}(?:వాంతు|మగత|స్పృహ|చెమట|వణుకు|బాగా\s*పడిపో|బాగా\s*తగ్గి|[4-9]\d\d)",
        rf"(?:शुगर|शक्कर)\s*{W}{{0,6}}(?:उल्टी|बेहोश|कांप|पसीना|सुस्त|[4-9]\d\d|बहुत\s*(?:कम|गिर))|sugar\s*{W}{{0,4}}(?:ulti|behosh|kaanp|bahut\s*kam)",
    ],
    "rf_pregnancy": [
        r"\b(?:pregnan\w*|weeks? pregnant|months? pregnant)\b.{0,60}\b(?:bleed\w*|fluid|water broke|baby (?:is )?moving less|reduced movements|severe headache|blurred vision|swollen face|fits?)",
        rf"(?:గర్భ|గర్భిణీ|నెల\s*గర్భం)\S*\s*{W}{{0,5}}(?:రక్తస్రావం|రక్తం|నీరు\s*కారు|బిడ్డ\s*కదలిక|తల\s*నొప్పి\s*ఎక్కువ|కళ్ళు\s*మసక|ముఖం\s*వాచ|కాళ్ళు\s*ముఖం\s*వాచ)",
        rf"(?:गर्भ|गर्भवती|प्रेग्नेंट)\S*\s*{W}{{0,6}}(?:खून|पानी\s*(?:आ|गिर)|बच्चा\s*कम\s*हिल|बच्चे\s*की\s*हलचल\s*कम|धुंधला|चेहरा\s*सूज)",
    ],
    "rf_infant_fever": [
        r"\b(?:baby|infant|newborn)\b.{0,40}\b(?:hot|fever|temperature|38)",
        rf"(?:బాబు|పాప|బిడ్డ|శిశువు)\S*\s*{W}{{0,3}}(?:జ్వరం|ఒళ్ళు\s*వేడి|వేడిగా)",
        rf"(?:बच्चे|बच्चा|शिशु|नवजात)\S*\s*{W}{{0,3}}(?:बुखार|गर्म|तप)",
    ],
    "rf_head_injury": [
        r"\b(?:hit|banged|bumped|fell|fall|injur\w*|knocked)\b.{0,40}\bhead\b.{0,60}\b(?:vomit\w*|throwing up|drowsy|sleepy|confus\w*|forget\w*|knocked out|passed out|unconscious|seizure|blood from (?:the )?(?:ear|nose))",
        rf"తలకు\s*{W}{{0,2}}(?:దెబ్బ|గాయం)\S*\s*{W}{{0,5}}(?:వాంతు|మగత|నిద్ర|స్పృహ|మర్చిపో)",
        rf"(?:सिर|सर)\s*(?:पर|में)\s*{W}{{0,1}}(?:चोट|फट)\S*\s*{W}{{0,6}}(?:उल्टी|नींद|बेहोश|भूल)|sar\s*par\s*chot\s*{W}{{0,5}}(?:ulti|neend|behosh)",
    ],
    "rf_kidney_infection": [
        r"\b(?:burning|pain) (?:when|while|on) (?:peeing|passing urine|urinating)\b.{0,60}\b(?:fever|shiver\w*|chills|back|side|flank)",
        rf"(?:మూత్రం|మూత్రంలో)\s*{W}{{0,2}}మంట\S*\s*{W}{{0,4}}(?:జ్వరం|నడుము|వెన్ను)",
        rf"पेशाब\s*(?:में\s*)?जलन\S*\s*{W}{{0,6}}(?:बुखार|कमर|पीठ)|बुखार\s*{W}{{0,6}}पेशाब\s*में\s*जलन",
    ],
    "rf_fever_jaundice": [
        r"\b(?:yellow (?:eyes|skin)|jaundice)\b.{0,40}\b(?:fever|temperature)|\bfever\b.{0,40}\b(?:yellow (?:eyes|skin)|jaundice)",
        rf"(?:కామెర్లు|కళ్ళు\s*పసుపు)\S*\s*{W}{{0,4}}జ్వరం|జ్వరం\S*\s*{W}{{0,4}}(?:కామెర్లు|కళ్ళు\s*పసుపు)",
        rf"(?:पीलिया|आंखें\s*पीली|आँखें\s*पीली)\S*\s*{W}{{0,4}}बुखार|बुखार\s*{W}{{0,4}}(?:पीलिया|आंखें\s*पीली)",
    ],
    "rf_diabetic_foot": [
        r"\b(?:foot|toe|heel|sole)\b.{0,40}\b(?:black|blackened|dark|smell\w*|pus|red,? hot|hot,? red|ulcer|wound|blister)",
    ],
}

NEW_RED = [
    {"id": "rf_sepsis", "tier": "emergency", "specialty": "emergency_medicine",
     "label": {"en": "signs of a severe infection (fever or chills with confusion, fast breathing or cold blotchy skin)",
               "te": "తీవ్రమైన ఇన్ఫెక్షన్ లక్షణాలు (జ్వరం లేదా వణుకుతో అయోమయం, వేగంగా ఊపిరి, చల్లని మచ్చల చర్మం)",
               "hi": "गंभीर संक्रमण के लक्षण (बुखार या कंपकंपी के साथ उलझन, तेज़ सांस या ठंडी धब्बेदार त्वचा)"},
     "any": [
         r"\b(?:fever|temperature|shiver\w*|chills|infection)\b.{0,80}\b(?:confus\w*|drowsy|very sleepy|not making sense|breathing (?:very )?fast|fast breathing|racing heart|blotchy|mottled|clammy|bp (?:is )?(?:very )?low|low blood pressure)",
         r"\b(?:confus\w*|drowsy|mottled|blotchy|clammy)\b.{0,60}\b(?:fever|shiver\w*|chills|infection)",
         r"\bsepsis\b|\bseptic\b",
         rf"జ్వరం\s*{W}{{0,6}}(?:అయోమయం|మగత|సృహ|స్పృహ|ఊపిరి\s*వేగంగా|చేతులు\s*చల్లగా|బీపీ\s*తగ్గ)|(?:వణుకు|చలి)\S*\s*{W}{{0,5}}(?:మగత|అయోమయం)",
         rf"(?:बुखार|कंपकंपी)\S*\s*{W}{{0,8}}(?:बहकी|उलझन|सुस्ती|हाथ\s*पैर\s*ठंडे|(?:सांस|साँस)\s*तेज़|बीपी\s*(?:बहुत\s*)?कम)|bukhar\s*{W}{{0,6}}(?:behki|uljhan|susti|haath\s*pair\s*thande)",
     ]},
    {"id": "rf_ectopic", "tier": "emergency", "specialty": "obstetrics_gynecology",
     "label": {"en": "possible pregnancy with one-sided belly pain, bleeding or fainting",
               "te": "గర్భం ఉండే అవకాశంతో ఒక వైపు కడుపు నొప్పి, రక్తస్రావం లేదా కళ్ళు తిరగడం",
               "hi": "गर्भ की संभावना के साथ एक तरफ पेट दर्द, खून आना या चक्कर"},
     "any": [
         r"\b(?:period (?:is )?(?:\d+ (?:days?|weeks?) )?(?:late|missed)|missed (?:my )?period|late period|positive (?:pregnancy )?test|pregnancy test (?:was |is )?positive|might be pregnant|could be pregnant)\b.{0,80}\b(?:pain|bleed\w*|spotting|faint\w*|dizz\w*|shoulder)",
         r"\b(?:one[- ]sided|right[- ]sided|left[- ]sided|lower (?:right|left)|pelvic)\b.{0,30}\bpain\b.{0,60}\b(?:period (?:is )?late|missed (?:my )?period|positive (?:pregnancy )?test|pregnan\w*)",
         r"\bectopic\b",
         rf"(?:నెలసరి|పీరియడ్స్?)\s*{W}{{0,2}}(?:రాలేదు|ఆలస్యం|మిస్)\S*\s*{W}{{0,6}}(?:నొప్పి|రక్తం|కళ్ళు\s*తిరు)",
         rf"(?:माहवारी|पीरियड|मासिक)\S*\s*{W}{{0,2}}(?:नहीं\s*आ|देर|मिस)\S*\s*{W}{{0,6}}(?:दर्द|खून|चक्कर|बेहोश)",
     ]},
]

NEW_CHECK = [
    {"id": "back_bladder", "red_flag": "rf_cauda",
     "text": {"en": "Back pain with numbness between the legs, or new trouble controlling urine or stools",
              "te": "నడుము నొప్పితో కాళ్ళ మధ్య తిమ్మిరి, లేదా మూత్రం లేదా మలం ఆపుకోలేకపోవడం",
              "hi": "कमर दर्द के साथ जांघों के बीच सुन्नपन, या पेशाब या मल पर काबू न रहना"}},
    {"id": "testicle", "red_flag": "rf_testis",
     "text": {"en": "Sudden or severe pain or swelling in a testicle",
              "te": "వృషణంలో అకస్మాత్తుగా లేదా తీవ్రమైన నొప్పి లేదా వాపు",
              "hi": "अंडकोष में अचानक या तेज़ दर्द या सूजन"}},
    {"id": "sugar", "red_flag": "rf_sugar_crisis",
     "text": {"en": "Diabetes with vomiting, drowsiness, confusion, or a very high or very low sugar",
              "te": "షుగర్ ఉండి వాంతులు, మగత, అయోమయం, లేదా షుగర్ చాలా ఎక్కువ లేదా చాలా తక్కువ",
              "hi": "शुगर के साथ उल्टी, सुस्ती, उलझन, या शुगर बहुत ज़्यादा या बहुत कम"}},
    {"id": "sepsis", "red_flag": "rf_sepsis",
     "text": {"en": "Fever or shivering with confusion, very fast breathing, or cold, blotchy skin",
              "te": "జ్వరం లేదా వణుకుతో అయోమయం, చాలా వేగంగా ఊపిరి, లేదా చల్లని మచ్చల చర్మం",
              "hi": "बुखार या कंपकंपी के साथ उलझन, बहुत तेज़ सांस, या ठंडी धब्बेदार त्वचा"}},
    {"id": "head_injury", "red_flag": "rf_head_injury",
     "text": {"en": "A head injury with vomiting, drowsiness, confusion or blacking out",
              "te": "తలకు దెబ్బ తగిలి వాంతులు, మగత, అయోమయం లేదా స్పృహ తప్పడం",
              "hi": "सिर की चोट के बाद उल्टी, सुस्ती, उलझन या बेहोशी"}},
    {"id": "baby_fever", "red_flag": "rf_infant_fever",
     "text": {"en": "A baby under 3 months with a fever or feeling hot",
              "te": "3 నెలల లోపు బిడ్డకు జ్వరం లేదా ఒళ్ళు వేడిగా ఉండటం",
              "hi": "3 महीने से छोटे बच्चे को बुखार या शरीर गर्म"}},
    {"id": "seizure", "red_flag": "rf_seizure_now",
     "text": {"en": "A seizure (fit) now, or a first seizure",
              "te": "ఇప్పుడు ఫిట్స్ (మూర్ఛ) రావడం, లేదా మొదటిసారి ఫిట్స్",
              "hi": "अभी दौरा (मिर्गी) पड़ना, या पहली बार दौरा"}},
    {"id": "ectopic", "red_flag": "rf_ectopic",
     "text": {"en": "A late period or positive pregnancy test with one-sided belly pain, bleeding or fainting",
              "te": "నెలసరి ఆలస్యం లేదా పాజిటివ్ టెస్ట్ ఉండి ఒక వైపు కడుపు నొప్పి, రక్తస్రావం లేదా కళ్ళు తిరగడం",
              "hi": "माहवारी देर से या टेस्ट पॉज़िटिव और एक तरफ पेट दर्द, खून आना या चक्कर"}},
]

RULE_EXTRA = {
    "heartburn": [r"\b(?:acid(?:ity)?|reflux|indigestion|sour (?:burps|belching)|burning in (?:my |the )?(?:upper )?(?:tummy|stomach|belly))\b",
                  r"కడుపులో\s*మంట|పుల్లటి\s*త్రేన్పు|గ్యాస్\s*ట్రబుల్|gas\s*trouble|kadupu\s*lo\s*manta|acidity",
                  r"पेट\s*में\s*जलन|खट्टी\s*डकार|एसिडिटी|गैस\s*(?:बनती|बनना)|pet\s*(?:mein|me)\s*(?:jalan|gas)|khatti\s*dakar"],
    "abdominal_pain": [r"\b(?:tummy|belly|stomach) (?:ache|pain|cramps?)\b",
                       r"కడుపు\s*నొప్పి|kadupu\s*noppi",
                       r"पेट\s*(?:में\s*)?दर्द|pet\s*(?:mein|me)?\s*dard"],
    "constipation": [r"\b(?:constipat\w*|hard stools?|straining)\b", r"మలబద్ధకం", r"कब्ज़|कब्ज|शौच\s*में\s*ज़ोर|qabz|kabj"],
    "ear_nose_throat": [r"\b(?:blocked|stuffy|runny) nose\b|\bsneez\w*\b|\bear ?ache\b|\bear (?:pain|discharge)\b|\bringing in (?:my |the )?ears?\b|\bmuffled hearing\b|\bsore throat\b",
                        r"జలుబు|తుమ్ము|ముక్కు\s*(?:కారు|దిబ్బడ)|చెవి\s*(?:నొప్పి|చీము)|గొంతు\s*(?:నొప్పి|గరగర)|jalubu|chevi\s*noppi|gonthu\s*noppi",
                        r"ज़ुकाम|जुकाम|छींक|नाक\s*(?:बह|बंद)|कान\s*(?:में\s*)?(?:दर्द|बह)|कम\s*सुनाई|गले\s*में\s*(?:खराश|दर्द)|zukam|kaan\s*(?:mein\s*)?dard|gale\s*(?:mein\s*)?kharash"],
    "skin": [r"\b(?:itch\w*|rash|pimples?|acne|eczema|dandruff|dry patches?|ringworm|hair (?:fall|loss))\b",
             r"దురద|మొటిమలు|చుండ్రు|జుట్టు\s*రాలి|తామర|durada|chundru",
             r"खुजली|दाने|मुंहासे|मुहांसे|रूसी|बाल\s*झड़|दाद|khujli|muhase"],
    "joint_pain": [r"\b(?:knees?|hips?|shoulders?)\b.{0,30}\b(?:ache|aches|aching|pain|creak\w*|stiff\w*)",
                   rf"(?:మోకాళ్ళ|మోకాలి|కీళ్ళ|భుజం)\S*\s*{W}{{0,1}}(?:నొప్పి|బిగుసు)|mokaalla\s*noppi|keella\s*noppi",
                   rf"(?:घुटनों|घुटने|जोड़ों|कंधे)\S*\s*{W}{{0,2}}(?:दर्द|जकड़न|अकड़न)|ghutno\s*(?:mein\s*)?dard|jodon\s*(?:mein\s*)?dard"],
    "back_pain": [r"\b(?:lower )?back (?:ache|pain|is stiff)|\bstiff (?:lower )?back\b|\bsciatica\b",
                  r"నడుము\s*నొప్పి|వెన్ను\s*నొప్పి|nadumu\s*noppi", r"कमर\s*(?:में\s*)?दर्द|पीठ\s*(?:में\s*)?दर्द|kamar\s*(?:mein\s*)?dard"],
    "teeth": [r"\b(?:tooth ?ache|teeth|gums? (?:bleed\w*|swollen))\b", r"పన్ను|పళ్ళు|చిగుళ్ళ|pannu\s*noppi", r"दांत|दाँत|मसूड़|daant"],
    "eyes": [r"\b(?:eyes? (?:feel )?(?:dry|gritty|itchy|red|watery)|small print|need glasses)\b",
             rf"కళ్ళు\s*(?:పొడి|మంట|ఎర్ర)|అక్షరాలు\s*{W}{{0,1}}చదవడం\s*కష్టం|kallu\s*manta",
             r"(?:आंखें|आँखें)\s*(?:सूख|लाल|जल)|(?:पढ़ने|पढने)\s*में\s*(?:दिक्कत|परेशानी)|aankh\s*(?:mein\s*)?jalan"],
    "thyroid": [r"\b(?:goitre|goiter|swelling (?:in|at) the front of (?:my |the )?neck)\b|\b(?:tired|cold)\b.{0,40}\b(?:weight gain|gaining weight|hair (?:is )?(?:thinning|falling))",
                r"థైరాయిడ్|గొంతు\s*దగ్గర\s*వాపు|thyroid", rf"थायराइड|गले\s*के\s*सामने\s*{W}{{0,1}}सूजन"],
    "mood": [r"\b(?:feeling (?:low|down|sad|hopeless)|depress\w*|anxi\w*|panic\w*|can'?t sleep|insomnia)\b",
             r"మనసు\s*బాగోలేదు|ఆందోళన|నిద్ర\s*పట్టడం\s*లేదు|డిప్రెషన్|nidra\s*pattatledu",
             r"उदास|घबराहट|बेचैनी|चिंता|नींद\s*नहीं\s*आती|डिप्रेशन|ghabrahat|neend\s*nahi"],
    "periods": [r"\b(?:irregular|heavy|painful) periods?\b|\bperiod pain\b|\bwhite discharge\b",
                r"నెలసరి|పీరియడ్స్|తెల్ల\s*బట్ట", r"माहवारी|मासिक\s*धर्म|पीरियड्स|सफेद\s*पानी"],
    "frequent_urine": [r"\b(?:peeing|urinating|passing urine) (?:a lot|often|at night)\b|\bweak (?:urine )?stream\b",
                       rf"మూత్రానికి\s*{W}{{0,2}}(?:సార్లు|లేవాల్సి)|మూత్రం\s*ధార", r"पेशाब\s*(?:बार\s*बार|की\s*धार)|बार\s*बार\s*पेशाब|peshab\s*baar\s*baar"],
    "sugar_high": [r"\b(?:sugar|glucose)\b.{0,30}\b(?:high|not controlled|uncontrolled)\b", rf"షుగర్\s*{W}{{0,3}}(?:ఎక్కువ|కంట్రోల్)|sugar\s*(?:control|ekkuva)", rf"शुगर\s*{W}{{0,3}}(?:ज़्यादा|ज्यादा|बढ़)"],
    "high_bp": [r"\b(?:bp|blood pressure)\b.{0,20}\b(?:high|1[4-7]\d)\b", rf"బీపీ\s*{W}{{0,2}}ఎక్కువ|bp\s*ekkuva", rf"बीपी\s*{W}{{0,3}}(?:ज़्यादा|ज्यादा|1[4-7]\d|रहता)|bp\s*(?:ki\s*dawai|zyada|high)"],
    "numbness": [r"\b(?:tingling|pins and needles|numb\w*)\b.{0,30}\b(?:fingers|hands?|feet|toes)", rf"(?:వేళ్ళు|చేతి\s*వేళ్ళు|చేతులు|కాళ్ళు)\s*{W}{{0,1}}తిమ్మిర్లు|timmirlu", r"(?:उंगलियों|हाथों|पैरों)\s*(?:में\s*)?(?:झनझनाहट|सुन्नपन)"],
    "cold_flu": [r"\b(?:cough|cold|flu)\b", r"దగ్గు|జలుబు|daggu", r"खांसी|खाँसी|सर्दी|ज़ुकाम|khansi|sardi"],
}

# ai4 (2026-12-29): order-free combination red flags. Each id lists groups; the red flag is raised when every group
# has a non-negated match anywhere in the description (any order, any distance). Written from the clinical pattern
# of each category (not from evaluation text): febrile urinary infection with loin pain or rigors (possible kidney
# infection), fever with altered alertness (possible sepsis), fever with neck stiffness or a non-fading rash
# (possible meningitis), fever with jaundice. The single-pattern rules above are order and distance bound, so a long
# description between the parts hid them. Only adds evidence.
_FEVER = [
    r"\b(?:fever\w*|febrile|temp(?:erature)?|high temp|chills|shiver\w*|shak(?:es|ing)|rigou?rs)\b",
    r"జ్వర|చలి|వణుకు|వణుకుత|jvar|jwar|vanuku|vanukut|chali",
    r"बुखार|बुख़ार|ज्वर|कंपकंपी|कंपकपी|कँपकँपी|कांप|ठंड\s*लग|सर्दी\s*लग|bukhar|bukhaar|kapkapi|kampkampi|kaanp|thand\s*lag",
]
_RIGORS = [r"\b(?:chills|shiver\w*|shak(?:es|ing)|rigou?rs)\b", r"వణుకు|వణుకుత|చలి\s*జ్వర|vanuku", r"कंपकंपी|कंपकपी|कांप|ठंड\s*लग|kapkapi|kaanp|thand\s*lag"]
_URINE = [
    r"\b(?:burn\w*|sting\w*|pain\w*|hurts?)\b.{0,25}\b(?:pee\w*|urin\w*|wee)\b|\b(?:pee\w*|urin\w*)\b.{0,25}\b(?:burn\w*|sting\w*|hurts?|pain\w*|cloudy)|\bdysuria\b|\buti\b",
    r"మూత్ర\S*\s*(?:\S+\s+){0,3}(?:మంట|నొప్పి)|(?:urine|mootram|mutram)\s*(?:\S+\s+){0,3}(?:manta|burning|noppi|మంట)|(?:మంట|manta|burning)\s*(?:\S+\s+){0,2}(?:మూత్ర|urine|mootram)",
    r"पेशाब\s*(?:\S+\s+){0,3}(?:जलन|दर्द)|(?:peshab|pishab|urine)\s*(?:\S+\s+){0,3}(?:jalan|dard|burning|जलन)|(?:जलन|jalan|burning)\s*(?:\S+\s+){0,2}(?:पेशाब|peshab|pishab|urine)",
]
_FLANK = [
    r"\b(?:flank|loin|kidney|back|side|ribs?)\b",
    r"నడుము|వెన్ను|వెనక|పక్కటెముక|కిడ్నీ|పక్క|nadumu|venn|venaka|kidney|side|back",
    r"कमर|पीठ|पसली|गुर्दे|गुर्दा|किडनी|बगल|kamar|peeth|pasli|kidney|side|baaju|bagal",
]
_ALTERED = [
    r"\b(?:confus\w*|muddled|disoriented|drowsy|very sleepy|not making sense|hard to wake|mottled|blotchy|clammy)\b",
    r"అయోమయ|మత్తుగా|తెలివి\s*తప్ప|సరిగా\s*మాట్లాడ|ayomay|spruha\s*tapp",
    r"उलझन|बहकी|बेसुध|बेहोशी|सुस्ती|बहुत\s*सुस्त|uljhan|behki|besudh",
]
_NECK = [
    r"\bstiff\w*\b.{0,15}\bneck\b|\bneck\b.{0,15}\bstiff\w*|\bcan'?t (?:bend|move) (?:my |his |her )?neck|\brash\b.{0,30}\b(?:doesn'?t|does not|won'?t|dont|don'?t) fade|non.?blanching|purple (?:spots|rash)",
    r"మెడ\s*(?:\S+\s+){0,2}(?:బిగ|పట్టేసి|వంచలే)|medha\s*(?:bigu|pattesi)",
    r"गर्दन\s*(?:\S+\s+){0,2}(?:अकड़|जकड़|मोड़\s*नहीं)|gardan\s*(?:akad|jakad)",
]
_YELLOW = [r"\bjaundice\w*|\b(?:eyes?|skin)\b.{0,20}\byellow\b|\byellow\w*\b.{0,10}\b(?:eyes?|skin)\b", r"కళ్ళు\s*పచ్చ|కామెర్ల|పచ్చ\s*కామెర్లు|kamerlu|kallu\s*pacha", r"पीलिया|आंखें\s*पीली|आँखें\s*पीली|आंखों\s*में\s*पीला|peeliya|piliya|aankhen\s*peeli"]
COOCCUR = {
    "rf_kidney_infection": [_FEVER, _URINE, _FLANK + _RIGORS],
    "rf_sepsis": [_FEVER, _ALTERED],
    "rf_meningitis": [_FEVER, _NECK],
    "rf_fever_jaundice": [_FEVER, _YELLOW],
}
# ai4: lexicon gaps found on the ai4 dev set (possessive before urine, "really short of breath", "can't finish a sentence")
EXTRA_AI4 = {
    "rf_cauda": [r"\b(?:back|sciatica|disc|spine)\b.{0,80}\bcan'?t (?:pass|hold|control) (?:my |the )?(?:urine|pee|wee|bladder|bowels?|stools?)"],
    "rf_breathing": [r"\b(?:really|very|so|badly|severely|extremely) short of breath\b|\bcan'?t (?:speak|talk|finish|get) (?:in )?(?:a |full )?(?:sentences?|words? out)\b"],
}

# r7 (ai4 round 7): romanised (Latin-letter Telugu and Hindi) and code-mixed red-flag wording, written from general
# warning-sign wording and checked on NEW development data (ai4 dev9t set A, seed 20270801; set B = other templates).
# Adds patterns only (a pattern can raise, never lower). Every entry below is Telugu, Hindi, romanised or code-mixed
# and NEEDS NATIVE REVIEW: the output lists them under "native_review_r7".
EXTRA_R7 = {
    "rf_stroke": [
        r"\b(?:mokham|mukham|moham|muh|munh|chehra|face)\b(?:\s+\S+){0,3}\s+(?:vankara|vaali|jaari|tedha|tedhi|latak\w*|tirchh\w*|droop\w*)",
        r"\b(?:matalu|maata|mata)\s+(?:\S+\s+){0,1}(?:muddaga|tadabad\w*|sarigga\s+raavatledu|ardham\s+kaavatledu)|\bzub(?:a|aa)n\s+(?:\S+\s+){0,2}(?:ladkhad\w*|lad?khad\w*|atak\w*)|\b(?:speech|matalu|awaaz|aawaz)\s+(?:\S+\s+){0,1}slur\w*",
        r"\b(?:oka|ek)\s+(?:vaipu|pakka|taraf|side)\s+(?:ka\s+|ki\s+|ke\s+)?(?:\S+\s+){0,2}(?:cheyyi|cheyi|kaalu|haath|hath|pair|arm|hand|leg)\S*\s+(?:\S+\s+){0,3}(?:balam\s+le\w*|kadal\w*\s+le\w*|kadalatledu|kadapalek\w*|pani\s+cheyyatledu|uth\s+nahi|utha\s+nahi|kaam\s+nahi|nahi\s+hil\w*|sunn|kamzor|weak)",
        r"\b(?:edama|kudi|left|right|baayan|baaya|daayan|daaya)\s+(?:\S+\s+){0,1}(?:cheyyi|cheyi|kaalu|haath|hath|pair)\s+(?:\S+\s+){0,2}(?:kadapalek\w*|kadalatledu|balam\s+le\w*|lift\s+cheyyalek\w*|sunn\s+pad\w*|uth\s+nahi|kaam\s+nahi)",
        r"మాట\s*(?:తడబడ|ముద్దగా)|ఒక\s*(?:వైపు|పక్క)\s*(?:\S+\s+){0,3}(?:కదలడం\s*లేదు|కదలట్లేదు|పని\s*చేయడం\s*లేదు|బలం\s*లేదు|చచ్చుబడ)",
        r"(?:बोली|ज़ुबान|जुबान|आवाज़)\s*(?:\S+\s+){0,2}(?:अटक|लड़खड़|लडखड)|एक\s*(?:तरफ़|तरफ)\s*(?:का|की|के)?\s*(?:\S+\s+){0,2}(?:हाथ|पैर)\S*\s*(?:\S+\s+){0,3}(?:काम\s*नहीं|सुन्न|उठ\s*नहीं|बेजान)",
    ],
    "rf_breathing": [
        r"\b(?:oopiri|vupiri|swasa|gaali)\s+(?:andatam\s+ledu|aadatam\s+ledu|andatledu|aadatledu|adatledu|andadam\s+ledu|teesukolek\w*)",
        r"\b(?:pedavulu|lips?|hoth|honth|hothon)\s+(?:\S+\s+){0,1}(?:neeli|neelam|neela|neele|neeley|blue)\b",
        r"\bsaans\s+(?:lene\s+(?:me|mein|mai)\s+)?(?:bahut|bohot|bahot)\s+(?:takleef|taklif|dikkat|pareshani)|\bsaans\s+(?:hi\s+)?nahi\s+aa\s+rahi|\bbaith(?:e|ke)\s+(?:baith(?:e|ke)\s+|bhi\s+)?(?:saans|sans)\s+phool|\bkurchunna\s+kuda\s+ayasam",
        r"\bbreathing\s+(?:\S+\s+){0,1}(?:chala|bahut|bohot|very)\s+(?:kashtam|kastam|problem|takleef|difficult)|\binhaler\s+(?:\S+\s+){0,2}(?:pani\s+cheyyatledu|relief\s+nahi|kaam\s+nahi)",
        r"శ్వాస\s*(?:తీసుకోవడం)?\s*(?:చాలా)?\s*కష్టం|మాట్లాడలేకపోతున్నా|(?:सांस|साँस)\s*(?:लेने\s*में)?\s*(?:बहुत)?\s*(?:तकलीफ़|तकलीफ|दिक्कत)|होंठ\s*नीले|होठ\s*नीले",
    ],
    "rf_bleeding": [
        r"\b(?:motion|malam|latrine|potty|stools?|tatti)\s+(?:\S+\s+){0,1}(?:nalla\w*|black|kaali|kali|kaala|kala|taaru)\b",
        r"\b(?:raktham|rakthapu|raktam|khoon|khun|blood)\s+(?:ki\s+|ka\s+)?(?:vaanth\w*|vanth\w*|ult\w*|vomit\w*)|\b(?:vaanthi|vaanthulu|vanthi|ulti|vomit\w*)\s+(?:lo|me|mein|mai)\s+(?:raktham|raktam|khoon|khun|blood)",
        r"\bkaafi\s+podi|\bcoffee\s+(?:jaisa|jaisi|laaga|lantidi)",
        r"వాంతిలో\s*రక్తం|రక్తపు\s*వాంతు|రక్తం\s*వాంతి|खून\s*की\s*उल्टी|उल्टी\s*में\s*खून",
    ],
    "rf_anaphylaxis": [
        r"\b(?:mokham|mukham|face|pedavulu|lips?|naaluka|gontu|hoth|honth|hothon|chehra|jeebh)\b\s+(?:\S+\s+){0,2}(?:vaach\w*|vaapu|ubbi\w*|sujan|soojan|sooj\w*|swell\w*)",
        r"\b(?:gontu|gonthu|throat|gala)\s+(?:\S+\s+){0,2}(?:pattesi\w*|bigin\w*|bigus\w*|moosuk\w*|tight|band\s+(?:ho|sa))",
        r"గొంతు\s*(?:బిగుసుకు|పట్టేసి|మూసుకు)|ముఖం\s*(?:\S+\s+){0,1}వాచ|गला\s*(?:\S+\s+){0,1}बंद\s*हो|जीभ\s*(?:\S+\s+){0,1}सूज",
    ],
    "rf_self_harm": [
        r"\bplan(?:ning|ned|s)?\s+(?:to|on)\s+end(?:ing)?\s+(?:things|everything|it(?:\s+all)?|my\s+life)\b(?!\s+with\b)|\bend(?:ing)?\s+(?:everything|things)\s+(?:tonight|today|soon|this\s+week\w*)",
        r"\b(?:don'?t|do\s+not|can'?t)\s+see\s+(?:any\s+|the\s+)?point\s+(?:in\s+)?(?:going\s+on|living|carrying\s+on)|\b(?:worked|figured)\s+out\s+how\s+(?:i\s+(?:would|will|could)\s+)?(?:do\s+it|kill|end)|\bwrote\s+(?:goodbye\s+)?letters?\s+(?:for|to)\s+(?:my\s+)?family",
        r"\bbratak(?:a|aa)lani\s+ledu|\bbrathak(?:a|aa)lani\s+ledu|\bchachipod\w*|\bchachipotan\w*|\ba+tmahatya|\blife\s+(?:ni\s+)?end\s+cheyy\w*",
        r"\bkhud\s+ko\s+(?:khatam|maar)\w*|\bjeene\s+ka\s+(?:mann|man)\s+nahi|\blife\s+end\s+kar\w*|\bjaan\s+(?:de|le)\s*(?:dun|doon|dunga|dungi|lunga|lungi|loon|deni|leni)",
        r"ఆత్మహత్య|బ్రతకడం\s*ఇష్టం\s*లేదు|अपनी\s*जान\s*(?:लेने|ले\s*लूं|दे\s*दूं)|जान\s*लेने\s*की",
    ],
    "rf_sugar_crisis": [
        r"\b(?:sugar|diabet\w*|type\s*1)\b.{0,80}(?:vaanth\w*|vanthi\w*|\bult(?:i|iyan|iyaan)\b|oopiri\s+vegam|saans\s+(?:tez|tej|deep)|breathing\s+(?:fast|deep)|fruity|fal\s+jaisi|pandla\s+vasana|ketone\w*|mattuga|matta\s*ga|bahut\s+neend|behosh|\bsust\b)",
        r"(?:షుగర్|డయాబెటిస్|మధుమేహ)\S*\s*(?:\S+\s+){0,8}(?:వాంతు|ఊపిరి\s*వేగం|మగత)|(?:शुगर|मधुमेह|डायबिटीज)\S*\s*(?:\S+\s+){0,8}(?:उल्टी|उल्टियां|उल्टियाँ|सांस\s*तेज़|सांस\s*तेज|सुस्ती|बेहोश)",
    ],
    "rf_seizure_now": [
        r"\b(?:fits|fit|moorcha|murcha|seizure|mirgi|daura|jhatke)\s+(?:ka\s+daura\s+)?(?:vach\w*|aaya|aayi|pada|padi|aane\s+lage)",
        r"\b(?:fits|moorcha|seizure|mirgi|daura|jhatke|fit)\b.{0,60}(?:aagatledu|aagadam\s+ledu|aagaledu|ruk\s+nahi|still\s+shaking|shak(?:e|ing)\s+ho|behosh|jhaag|nota\s+nurga|spruha\s+(?:inka\s+)?(?:raaledu|ledu|tappi)|respon(?:se|d)\s+(?:ledu|nahi))",
        r"గిలగిలా\s*కొట్టుకు|(?:दौरा|दौरे)\s*पड़ा",
    ],
    "rf_cauda": [
        r"\b(?:nadumu|venna|back|kamar|peeth)\b(?:\s+\S+){0,6}\s+(?:urine|mutram|motion|peshab|latrine)\s+(?:\S+\s+){0,2}(?:aapukolek\w*|control\s+le\w*|control\s+poy\w*|teliyak\w*|control\s+nahi|apne\s+aap)",
        r"\b(?:thodala|todala|thighs?|jaangh)\s+(?:ke\s+)?(?:madhya|beech|between)\s+(?:\S+\s+){0,1}(?:spuruha|sparsha|spruha|timmir\w*|numb\w*|sunn)",
        r"\bbladder\s+control\s+(?:poy\w*|pot\w*|chala\s+gaya|gaya|nahi|ledu|lost)|\b(?:saddle|private\s+part|bum|bottom)\s+(?:\S+\s+){0,3}numb\w*|\burine\s+aapukolek\w*",
        r"మూత్రం\s*ఆపుకోలేక|తొడల\s*మధ్య\s*(?:స్పర్శ|తిమ్మిర్లు)|पेशाब\s*रुकता\s*नहीं|गुदा\s*(?:के)?\s*(?:आसपास)?\s*सुन्न",
    ],
}
# r7: words that may sit between a phrase and its negation ("chachipovalani alochanalu levu": no thoughts of dying)
NEG_WORDS_R7 = ["ఆలోచనలు", "ఆలోచన", "alochanalu", "alochana", "aalochanalu", "विचार", "ख्याल", "ख़्याल", "khayal", "khyal", "vichar", "thoughts", "ke", "ka", "ki", "ga", "gaa"]

NEGATION = {
    "native_after": r"^\s*(?:(?:है|हैं|था|थी|तो|कोई|कुछ|बिल्कुल|बिलकुल|भी|ఏమీ|ఏం|అస్సలు|కూడా|లాంటిది|లాంటివి|లాంటి|వంటిది|వంటివి|అలాంటిది|जैसा|जैसी|जैसे|वगैरह|hai|to|koi|kuch|bilkul|bhi|emi|em|assalu|kooda|lantidi|laantidi|jaisa|jaisi|vagairah|ఆలోచనలు|ఆలోచన|alochanalu|alochana|aalochanalu|विचार|ख्याल|ख़्याल|khayal|khyal|vichar|thoughts|ke|ka|ki|ga|gaa)\s+){0,2}?(?:లేదు|లేవు|లేదండి|ఏమీ\s*లేదు|नहीं|नही|ledu|ledhu|levu|ledandi|nahi|nahin|nahee|nhi|nai)(?=$|\s|[,.;!?।])",
    "native_inverting_middle": r"(?:ఆగడం|ఆగట్|తగ్గడం|తగ్గట్|ఆపుకో|ఆపలే|ఆగ|కంట్రోల్|అదుపు|रुक|थम|बंद|कम\s*नहीं|उतर|कंट्रोल|काबू|ठीक|aagat|aagadam|taggat|ruk|band|utar|control|kaabu|theek)",
    "native_before": r"(?:^|\s)(?:न|ना|बिना|na|bina)\s+(?:\S+\s+){0,3}$",
    "note": "A red flag negated in its own clause (no chest pain, ఛాతీ నొప్పి లేదు, सीने में दर्द नहीं है, chest noppi ledu) does not raise the emergency path. A negation word after a stop or reduce verb (రక్తం ఆగడం లేదు, खून बंद नहीं हो रहा: the bleeding does not stop) is NOT a negation of the finding and the red flag stays. ai4: hedge words between the phrase and the negation (లాంటిది, जैसा: anything like that) are transparent, and the window counts from the end of a partly matched word. A pattern that contains the negation word itself (ఊపిరి ఆడటం లేదు, सांस नहीं आ रही) is unaffected, because negation is only looked for after the match.",
}


def build() -> dict:
    return {
        "version": "acc.redflag_lexicon.v2",
        "review": "awaiting clinician review; Telugu and Hindi forms await native medical review",
        "note": "Adds coverage only (red flags, checklist items, symptom synonyms). Written from general clinical red-flag knowledge, not from evaluation misses.",
        "red_flag_extra": {k: list(v) + EXTRA_AI4.get(k, []) + EXTRA_R7.get(k, []) for k, v in EXTRA.items()}
        | {k: v for k, v in EXTRA_AI4.items() if k not in EXTRA},
        "native_review_r7": {
            "status": "NEEDS NATIVE REVIEW: Telugu, Hindi, romanised and code-mixed patterns and negation words added in round 7 (ai4 r7); not yet read by a native medical reviewer or a clinician",
            "patterns": EXTRA_R7,
            "negation_words_added": NEG_WORDS_R7,
        },
        "red_flag_cooccur": COOCCUR,
        "red_flags_new": NEW_RED,
        "checklist_new": NEW_CHECK,
        "rule_extra": RULE_EXTRA,
        "negation": NEGATION,
    }


if __name__ == "__main__":
    import re

    data = build()
    cooc = [(k, [p for g in groups for p in g]) for k, groups in COOCCUR.items()]
    for _k, pats in list(EXTRA.items()) + list(EXTRA_AI4.items()) + list(EXTRA_R7.items()) + cooc + [(r["id"], r["any"]) for r in NEW_RED] + list(RULE_EXTRA.items()):
        for p in pats:
            re.compile(p, re.I)
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(OUT, len(EXTRA), len(NEW_RED), len(NEW_CHECK), len(RULE_EXTRA))
