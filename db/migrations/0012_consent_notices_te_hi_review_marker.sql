-- MedBridge SaaS | hardening 0012: Telugu and Hindi consent notices, version 2026-12-r1, for every
-- purpose (health_record_storage, family_sharing, telemedicine_consult, consult_recording).
-- Each one is clearly marked "AI-written, not medically or legally reviewed": in the notice body
-- (first sentence, in the notice's own language), in the new review_note column, and in the API's
-- language_note. The English notice stays the reference and is unchanged.
-- health_record_storage now carries the same withdrawal and grievance sentences as the English text
-- (the M1 Telugu/Hindi versions left them out).
SET search_path = mb, public;

ALTER TABLE consent_notices ADD COLUMN review_note TEXT;
ALTER TABLE consent_notices ADD CONSTRAINT consent_notices_ai_marked
  CHECK (NOT ai_written OR version < '2026-12-r1' OR review_note IS NOT DISTINCT FROM 'AI-written, not medically or legally reviewed');

-- Marker sentences (the same meaning as review_note, in Telugu and Hindi).
CREATE TEMP TABLE _marker (language lang_code PRIMARY KEY, txt TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO _marker VALUES
 ('te', 'ఈ నోటీసును AI సహాయంతో రాశారు; దీనిని వైద్య నిపుణులు గానీ న్యాయ నిపుణులు గానీ ఇంకా సమీక్షించలేదు. ఆంగ్ల నోటీసే ప్రామాణికం.'),
 ('hi', 'यह सूचना AI की मदद से लिखी गई है; इसकी अभी किसी चिकित्सा या कानूनी विशेषज्ञ ने समीक्षा नहीं की है। अंग्रेज़ी सूचना ही मान्य है।');

INSERT INTO consent_notices (version, purpose, language, title, body, ai_written, review_note) VALUES
('2026-12-r1','health_record_storage','te','మీ ఆరోగ్య రికార్డులను భద్రపరచడం',
 (SELECT txt FROM _marker WHERE language = 'te') || ' ' ||
 'మీరు జోడించిన రిపోర్టులు, మందులు, నోట్స్‌ను మీరు మళ్లీ చూడటానికి, మీరు కోరినప్పుడు పంచుకోవడానికి మేము భద్రపరుస్తాము. వాటిని మీకు, మీరు అనుమతించిన వ్యక్తులు మరియు డాక్టర్లకు చూపించడానికి మాత్రమే ఉపయోగిస్తాము. My data నుండి ఎప్పుడైనా వాటిని డౌన్‌లోడ్ చేసుకోవచ్చు లేదా తొలగించమని అడగవచ్చు. ఈ అనుమతిని ఎప్పుడైనా వెనక్కి తీసుకోవచ్చు; అప్పుడు మీ రికార్డులను కొత్త అవసరాలకు ఉపయోగించడం ఆపివేస్తాము. మీకు ఫిర్యాదు ఉంటే మా గ్రీవెన్స్ అధికారికి రాయవచ్చు, భారత డేటా ప్రొటెక్షన్ బోర్డును కూడా సంప్రదించవచ్చు. ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం.',
 true, 'AI-written, not medically or legally reviewed'),
('2026-12-r1','health_record_storage','hi','आपके स्वास्थ्य रिकॉर्ड रखना',
 (SELECT txt FROM _marker WHERE language = 'hi') || ' ' ||
 'आपकी जोड़ी गई रिपोर्ट, दवाइयाँ और नोट्स हम इसलिए रखते हैं ताकि आप उन्हें फिर देख सकें और जब चाहें साझा कर सकें। हम उनका उपयोग केवल आपको और उन लोगों और डॉक्टरों को दिखाने के लिए करते हैं जिन्हें आप अनुमति देते हैं। My data से आप कभी भी उन्हें डाउनलोड कर सकते हैं या मिटाने के लिए कह सकते हैं। आप यह सहमति कभी भी वापस ले सकते हैं; तब हम आपके रिकॉर्ड का नए कामों के लिए उपयोग बंद कर देंगे। अगर आपको कोई शिकायत है, तो आप हमारे शिकायत अधिकारी को लिख सकते हैं, और भारत के डेटा संरक्षण बोर्ड से भी संपर्क कर सकते हैं। यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है।',
 true, 'AI-written, not medically or legally reviewed');

-- family_sharing, telemedicine_consult, consult_recording: the M1/M2 texts already match the English
-- meaning sentence for sentence; the new version adds the marker in front.
INSERT INTO consent_notices (version, purpose, language, title, body, ai_written, review_note)
SELECT '2026-12-r1', n.purpose, n.language, n.title, m.txt || ' ' || n.body, true, 'AI-written, not medically or legally reviewed'
FROM consent_notices n JOIN _marker m ON m.language = n.language
WHERE n.purpose IN ('family_sharing','telemedicine_consult','consult_recording')
  AND n.version = (SELECT max(x.version) FROM consent_notices x WHERE x.purpose = n.purpose AND x.language = n.language);

-- Every Telugu and Hindi notice that is current must be the marked one.
DO $$
BEGIN
  IF (SELECT count(*) FROM consent_notices WHERE version = '2026-12-r1' AND language IN ('te','hi')) <> 8 THEN
    RAISE EXCEPTION '0012: expected 8 Telugu/Hindi notices';
  END IF;
END $$;
