# Builds data/medical/symptom_rules.json (P5.2 Which Doctor knowledge base). The JSON is the reviewed artifact;
# this script only keeps the authoring readable. Telugu and Hindi are AI-drafted, awaiting native medical review.
import json
import sys

OUT = sys.argv[1]

L = lambda en, te, hi: {"en": en, "te": te, "hi": hi}  # noqa: E731

SPEC = {
    "general_physician": (L("General Physician", "జనరల్ ఫిజిషియన్", "जनरल फिजिशियन"),
        L("A general physician looks at the whole picture first and refers you to a specialist if needed.", "జనరల్ ఫిజిషియన్ మొదట మొత్తం పరిస్థితిని చూసి, అవసరమైతే స్పెషలిస్ట్ వద్దకు పంపుతారు.", "जनरल फिजिशियन पहले पूरी स्थिति देखते हैं और ज़रूरत हो तो विशेषज्ञ के पास भेजते हैं।"),
        ["General Physician", "General Medicine", "General Practice", "Family Medicine", "Internal Medicine"]),
    "internal_medicine": (L("Internal Medicine", "ఇంటర్నల్ మెడిసిన్", "इंटरनल मेडिसिन"),
        L("An internal medicine doctor looks after adult illnesses that involve several parts of the body.", "ఇంటర్నల్ మెడిసిన్ డాక్టర్ శరీరంలోని అనేక భాగాలకు సంబంధించిన పెద్దల అనారోగ్యాలను చూస్తారు.", "इंटरनल मेडिसिन डॉक्टर बड़ों की उन बीमारियों को देखते हैं जो शरीर के कई हिस्सों से जुड़ी हों।"),
        ["Internal Medicine", "General Medicine", "General Physician"]),
    "cardiology": (L("Cardiology", "కార్డియాలజీ", "कार्डियोलॉजी"),
        L("A cardiologist looks after the heart, its rhythm and blood pressure problems.", "కార్డియాలజిస్ట్ గుండె, గుండె లయ, రక్తపోటు సమస్యలను చూస్తారు.", "कार्डियोलॉजिस्ट दिल, दिल की धड़कन और ब्लड प्रेशर की समस्याएँ देखते हैं।"),
        ["Cardiology", "Cardiologist"]),
    "pulmonology": (L("Pulmonology", "పల్మనాలజీ", "पल्मोनोलॉजी"),
        L("A pulmonologist looks after the lungs and breathing.", "పల్మనాలజిస్ట్ ఊపిరితిత్తులు, శ్వాసను చూస్తారు.", "पल्मोनोलॉजिस्ट फेफड़ों और सांस को देखते हैं।"),
        ["Pulmonology", "Pulmonary Medicine", "Chest Medicine", "Respiratory Medicine"]),
    "neurology": (L("Neurology", "న్యూరాలజీ", "न्यूरोलॉजी"),
        L("A neurologist looks after the brain and nerves.", "న్యూరాలజిస్ట్ మెదడు, నరాలను చూస్తారు.", "न्यूरोलॉजिस्ट दिमाग और नसों को देखते हैं।"),
        ["Neurology", "Neurologist"]),
    "neurosurgery": (L("Neurosurgery", "న్యూరోసర్జరీ", "न्यूरोसर्जरी"),
        L("A neurosurgeon treats brain and spine problems that may need urgent or surgical care.", "న్యూరోసర్జన్ అత్యవసర లేదా శస్త్రచికిత్స అవసరమయ్యే మెదడు, వెన్నెముక సమస్యలను చూస్తారు.", "न्यूरोसर्जन दिमाग और रीढ़ की उन समस्याओं का इलाज करते हैं जिन्हें तुरंत या ऑपरेशन की ज़रूरत हो।"),
        ["Neurosurgery"]),
    "nephrology": (L("Nephrology", "నెఫ్రాలజీ", "नेफ्रोलॉजी"),
        L("A nephrologist looks after the kidneys.", "నెఫ్రాలజిస్ట్ మూత్రపిండాలను చూస్తారు.", "नेफ्रोलॉजिस्ट गुर्दों (किडनी) को देखते हैं।"),
        ["Nephrology", "Nephrologist"]),
    "endocrinology": (L("Endocrinology", "ఎండోక్రినాలజీ", "एंडोक्रिनोलॉजी"),
        L("An endocrinologist looks after diabetes, thyroid and other hormone problems.", "ఎండోక్రినాలజిస్ట్ మధుమేహం, థైరాయిడ్, ఇతర హార్మోన్ సమస్యలను చూస్తారు.", "एंडोक्रिनोलॉजिस्ट डायबिटीज़, थायराइड और दूसरी हार्मोन समस्याएँ देखते हैं।"),
        ["Endocrinology", "Diabetology"]),
    "gastroenterology": (L("Gastroenterology", "గ్యాస్ట్రోఎంటరాలజీ", "गैस्ट्रोएंटेरोलॉजी"),
        L("A gastroenterologist looks after the stomach, gut and liver.", "గ్యాస్ట్రోఎంటరాలజిస్ట్ కడుపు, పేగులు, కాలేయాన్ని చూస్తారు.", "गैस्ट्रोएंटेरोलॉजिस्ट पेट, आंतों और लिवर को देखते हैं।"),
        ["Gastroenterology", "Gastroenterologist"]),
    "hepatology": (L("Hepatology", "హెపటాలజీ", "हेपेटोलॉजी"),
        L("A hepatologist looks after the liver.", "హెపటాలజిస్ట్ కాలేయాన్ని చూస్తారు.", "हेपेटोलॉजिस्ट लिवर को देखते हैं।"),
        ["Hepatology", "Gastroenterology"]),
    "orthopedics": (L("Orthopedics", "ఆర్థోపెడిక్స్", "ऑर्थोपेडिक्स"),
        L("An orthopedic doctor looks after bones, joints, muscles and the spine.", "ఆర్థోపెడిక్ డాక్టర్ ఎముకలు, కీళ్ళు, కండరాలు, వెన్నెముకను చూస్తారు.", "ऑर्थोपेडिक डॉक्टर हड्डियों, जोड़ों, मांसपेशियों और रीढ़ को देखते हैं।"),
        ["Orthopedics", "Orthopaedics"]),
    "radiology": (L("Radiology", "రేడియాలజీ", "रेडियोलॉजी"),
        L("A radiologist can explain what a scan report says. Questions about treatment go to your treating doctor.", "రేడియాలజిస్ట్ స్కాన్ రిపోర్ట్‌లో ఏముందో వివరించగలరు. చికిత్స గురించి మీ చికిత్స చేసే డాక్టర్‌ను అడగండి.", "रेडियोलॉजिस्ट बता सकते हैं कि स्कैन रिपोर्ट में क्या लिखा है। इलाज के सवाल अपने इलाज करने वाले डॉक्टर से पूछें।"),
        ["Radiology", "Radiologist"]),
    "oncology": (L("Oncology", "ఆంకాలజీ", "ऑन्कोलॉजी"),
        L("An oncologist looks after growths and plans the next tests.", "ఆంకాలజిస్ట్ గడ్డలను చూసి తదుపరి పరీక్షలను నిర్ణయిస్తారు.", "ऑन्कोलॉजिस्ट गांठों को देखते हैं और आगे की जांच तय करते हैं।"),
        ["Oncology", "Medical Oncology", "Surgical Oncology"]),
    "hematology": (L("Hematology", "హెమటాలజీ", "हेमेटोलॉजी"),
        L("A hematologist looks after blood cells and bleeding problems.", "హెమటాలజిస్ట్ రక్త కణాలు, రక్తస్రావ సమస్యలను చూస్తారు.", "हेमेटोलॉजिस्ट खून की कोशिकाओं और खून बहने की समस्याओं को देखते हैं।"),
        ["Hematology", "Haematology"]),
    "urology": (L("Urology", "యూరాలజీ", "यूरोलॉजी"),
        L("A urologist looks after the bladder, urine passage, prostate and kidney stones.", "యూరాలజిస్ట్ మూత్రాశయం, మూత్ర మార్గం, ప్రోస్టేట్, కిడ్నీ రాళ్ళను చూస్తారు.", "यूरोलॉजिस्ट मूत्राशय, पेशाब के रास्ते, प्रोस्टेट और पथरी को देखते हैं।"),
        ["Urology", "Urologist"]),
    "obstetrics_gynecology": (L("Obstetrics and Gynecology", "ప్రసూతి మరియు స్త్రీ వైద్యం", "प्रसूति और स्त्री रोग"),
        L("A gynecologist looks after women's health, periods and pregnancy.", "గైనకాలజిస్ట్ మహిళల ఆరోగ్యం, నెలసరి, గర్భధారణను చూస్తారు.", "स्त्री रोग विशेषज्ञ महिलाओं के स्वास्थ्य, माहवारी और गर्भावस्था को देखती हैं।"),
        ["Obstetrics and Gynecology", "Obstetrics", "Gynecology", "Gynaecology"]),
    "pediatrics": (L("Pediatrics", "పీడియాట్రిక్స్", "पीडियाट्रिक्स"),
        L("A pediatrician looks after children and refers them to a children's specialist if needed.", "పీడియాట్రీషియన్ పిల్లలను చూస్తారు, అవసరమైతే పిల్లల స్పెషలిస్ట్ వద్దకు పంపుతారు.", "बच्चों के डॉक्टर बच्चों को देखते हैं और ज़रूरत हो तो बच्चों के विशेषज्ञ के पास भेजते हैं।"),
        ["Pediatrics", "Paediatrics"]),
    "ophthalmology": (L("Ophthalmology (eye doctor)", "ఆప్తాల్మాలజీ (కంటి డాక్టర్)", "नेत्र रोग (आंखों के डॉक्टर)"),
        L("An eye doctor looks after the eyes and sight.", "కంటి డాక్టర్ కళ్ళు, చూపును చూస్తారు.", "आंखों के डॉक्टर आंखों और नज़र को देखते हैं।"),
        ["Ophthalmology"]),
    "dentistry": (L("Dentistry", "దంత వైద్యం", "दंत चिकित्सा"),
        L("A dentist looks after the teeth and gums.", "దంత వైద్యుడు పళ్ళు, చిగుళ్ళను చూస్తారు.", "दांतों के डॉक्टर दांत और मसूड़े देखते हैं।"),
        ["Dentistry", "Dental Surgery"]),
    "dermatology": (L("Dermatology", "డెర్మటాలజీ", "डर्मेटोलॉजी"),
        L("A dermatologist looks after the skin, hair and nails.", "డెర్మటాలజిస్ట్ చర్మం, జుట్టు, గోళ్ళను చూస్తారు.", "डर्मेटोलॉजिस्ट त्वचा, बाल और नाखून देखते हैं।"),
        ["Dermatology"]),
    "ent": (L("ENT (ear, nose and throat)", "ఈఎన్‌టీ (చెవి, ముక్కు, గొంతు)", "ईएनटी (कान, नाक, गला)"),
        L("An ENT doctor looks after the ear, nose, throat and balance.", "ఈఎన్‌టీ డాక్టర్ చెవి, ముక్కు, గొంతు, సమతుల్యతను చూస్తారు.", "ईएनटी डॉक्टर कान, नाक, गला और संतुलन देखते हैं।"),
        ["ENT", "Otorhinolaryngology"]),
    "psychiatry": (L("Psychiatry", "సైకియాట్రీ", "मनोचिकित्सा"),
        L("A psychiatrist looks after mood, worry, sleep and other mental health concerns.", "సైకియాట్రిస్ట్ మనస్థితి, ఆందోళన, నిద్ర, ఇతర మానసిక ఆరోగ్య సమస్యలను చూస్తారు.", "मनोचिकित्सक मूड, चिंता, नींद और मानसिक स्वास्थ्य की दूसरी समस्याएँ देखते हैं।"),
        ["Psychiatry"]),
    "general_surgery": (L("General Surgery", "జనరల్ సర్జరీ", "जनरल सर्जरी"),
        L("A general surgeon examines lumps and decides whether a procedure is needed.", "జనరల్ సర్జన్ గడ్డలను పరీక్షించి, చికిత్స ప్రక్రియ అవసరమా అని నిర్ణయిస్తారు.", "जनरल सर्जन गांठों की जांच करते हैं और तय करते हैं कि किसी प्रक्रिया की ज़रूरत है या नहीं।"),
        ["General Surgery"]),
    "rheumatology": (L("Rheumatology", "రుమటాలజీ", "रूमेटोलॉजी"),
        L("A rheumatologist looks after swollen joints and immune conditions.", "రుమటాలజిస్ట్ వాపు ఉన్న కీళ్ళు, రోగనిరోధక సమస్యలను చూస్తారు.", "रूमेटोलॉजिस्ट सूजे जोड़ों और इम्यून से जुड़ी समस्याओं को देखते हैं।"),
        ["Rheumatology"]),
    "infectious_disease": (L("Infectious Disease", "ఇన్ఫెక్షియస్ డిసీజ్", "संक्रामक रोग"),
        L("An infectious disease doctor looks after difficult or long infections.", "ఇన్ఫెక్షియస్ డిసీజ్ డాక్టర్ కష్టమైన లేదా దీర్ఘకాల ఇన్ఫెక్షన్లను చూస్తారు.", "संक्रामक रोग डॉक्टर मुश्किल या लंबे संक्रमण देखते हैं।"),
        ["Infectious Disease"]),
    "emergency_medicine": (L("Emergency care", "అత్యవసర చికిత్స", "आपातकालीन चिकित्सा"),
        L("Emergency doctors can treat this straight away. It should not wait for a clinic visit.", "అత్యవసర డాక్టర్లు దీనికి వెంటనే చికిత్స చేయగలరు. దీన్ని క్లినిక్ అపాయింట్‌మెంట్ కోసం ఆపకూడదు.", "आपातकालीन डॉक्टर इसका तुरंत इलाज कर सकते हैं। इसे क्लिनिक की मुलाकात तक नहीं टालना चाहिए।"),
        ["Emergency Medicine"]),
}

QUESTIONS_BASE = [
    L("What could be causing this?", "దీనికి కారణం ఏమై ఉండవచ్చు?", "इसकी वजह क्या हो सकती है?"),
    L("Do I need any tests?", "నాకు ఏవైనా పరీక్షలు అవసరమా?", "क्या मुझे कोई जांच करानी होगी?"),
    L("Which warning signs mean I should come back sooner?", "ఏ హెచ్చరిక లక్షణాలు కనిపిస్తే నేను త్వరగా తిరిగి రావాలి?", "कौन से चेतावनी संकेत दिखें तो मुझे जल्दी वापस आना चाहिए?"),
]
QUESTION_SPEC = {
    "general_physician": L("Do I need to see a specialist?", "నేను స్పెషలిస్ట్‌ను కలవాలా?", "क्या मुझे किसी विशेषज्ञ को दिखाना चाहिए?"),
    "internal_medicine": L("Could these problems be connected?", "ఈ సమస్యలు ఒకదానితో ఒకటి సంబంధం ఉన్నవా?", "क्या ये समस्याएँ आपस में जुड़ी हो सकती हैं?"),
    "cardiology": L("Do I need an ECG or a heart scan?", "నాకు ఈసీజీ లేదా గుండె స్కాన్ అవసరమా?", "क्या मुझे ईसीजी या दिल की जांच करानी चाहिए?"),
    "pulmonology": L("Do I need a chest X-ray or a breathing test?", "నాకు ఛాతీ ఎక్స్-రే లేదా శ్వాస పరీక్ష అవసరమా?", "क्या मुझे छाती का एक्स-रे या सांस की जांच करानी चाहिए?"),
    "neurology": L("Do I need a nerve test or a brain scan?", "నాకు నరాల పరీక్ష లేదా మెదడు స్కాన్ అవసరమా?", "क्या मुझे नसों की जांच या दिमाग का स्कैन करवाना चाहिए?"),
    "neurosurgery": L("Is an operation needed?", "శస్త్రచికిత్స అవసరమా?", "क्या ऑपरेशन की ज़रूरत है?"),
    "nephrology": L("How are my kidneys working?", "నా మూత్రపిండాలు ఎలా పనిచేస్తున్నాయి?", "मेरे गुर्दे कैसे काम कर रहे हैं?"),
    "endocrinology": L("Do I need sugar or thyroid tests?", "నాకు షుగర్ లేదా థైరాయిడ్ పరీక్షలు అవసరమా?", "क्या मुझे शुगर या थायराइड की जांच करानी चाहिए?"),
    "gastroenterology": L("Do I need a scope test or a scan of the abdomen?", "నాకు ఎండోస్కోపీ లేదా కడుపు స్కాన్ అవసరమా?", "क्या मुझे एंडोस्कोपी या पेट का स्कैन करवाना चाहिए?"),
    "hepatology": L("How is my liver working?", "నా కాలేయం ఎలా పనిచేస్తోంది?", "मेरा लिवर कैसे काम कर रहा है?"),
    "orthopedics": L("Do I need an X-ray or physiotherapy?", "నాకు ఎక్స్-రే లేదా ఫిజియోథెరపీ అవసరమా?", "क्या मुझे एक्स-रे या फिजियोथेरेपी की ज़रूरत है?"),
    "radiology": L("What do the words in my scan report mean?", "నా స్కాన్ రిపోర్ట్‌లోని పదాల అర్థం ఏమిటి?", "मेरी स्कैन रिपोर्ट के शब्दों का क्या मतलब है?"),
    "oncology": L("What are the next tests?", "తదుపరి పరీక్షలు ఏమిటి?", "आगे कौन सी जांच होगी?"),
    "hematology": L("Do I need a blood count test?", "నాకు రక్త కణాల పరీక్ష అవసరమా?", "क्या मुझे खून की पूरी जांच (सीबीसी) करानी चाहिए?"),
    "urology": L("Do I need a urine test or a scan?", "నాకు మూత్ర పరీక్ష లేదా స్కాన్ అవసరమా?", "क्या मुझे पेशाब की जांच या स्कैन करवाना चाहिए?"),
    "obstetrics_gynecology": L("Do I need a scan or hormone tests?", "నాకు స్కాన్ లేదా హార్మోన్ పరీక్షలు అవసరమా?", "क्या मुझे स्कैन या हार्मोन की जांच करानी चाहिए?"),
    "pediatrics": L("Is this normal for my child's age?", "ఇది నా బిడ్డ వయసుకు సాధారణమేనా?", "क्या यह मेरे बच्चे की उम्र के लिए सामान्य है?"),
    "ophthalmology": L("Do I need an eye pressure or vision test?", "నాకు కంటి ఒత్తిడి లేదా చూపు పరీక్ష అవసరమా?", "क्या मुझे आंख के दबाव या नज़र की जांच करानी चाहिए?"),
    "dentistry": L("Do I need a dental X-ray?", "నాకు పంటి ఎక్స్-రే అవసరమా?", "क्या मुझे दांत का एक्स-रे करवाना चाहिए?"),
    "dermatology": L("What can I avoid that may make this worse?", "ఇది ఎక్కువ కాకుండా నేను దేనికి దూరంగా ఉండాలి?", "इसे बढ़ने से रोकने के लिए मुझे किन चीज़ों से बचना चाहिए?"),
    "ent": L("Do I need a hearing test or a nose scope?", "నాకు వినికిడి పరీక్ష లేదా ముక్కు పరీక్ష అవసరమా?", "क्या मुझे सुनने की जांच या नाक की जांच करानी चाहिए?"),
    "psychiatry": L("What kinds of support or therapy could help?", "ఏ రకమైన సహాయం లేదా థెరపీ ఉపయోగపడుతుంది?", "किस तरह की मदद या थेरेपी काम आ सकती है?"),
    "general_surgery": L("Does this lump need a scan or a sample test?", "ఈ గడ్డకు స్కాన్ లేదా నమూనా పరీక్ష అవసరమా?", "क्या इस गांठ के लिए स्कैन या सैंपल जांच चाहिए?"),
    "rheumatology": L("Do I need blood tests for joint swelling?", "కీళ్ళ వాపుకు నాకు రక్త పరీక్షలు అవసరమా?", "क्या जोड़ों की सूजन के लिए मुझे खून की जांच करानी चाहिए?"),
    "infectious_disease": L("Which infection tests do I need?", "నాకు ఏ ఇన్ఫెక్షన్ పరీక్షలు అవసరం?", "मुझे संक्रमण की कौन सी जांच करानी चाहिए?"),
    "emergency_medicine": L("What follow-up visit do I need after this?", "దీని తర్వాత నాకు ఏ ఫాలో-అప్ సందర్శన అవసరం?", "इसके बाद मुझे किस डॉक्टर से दोबारा मिलना चाहिए?"),
}

DOCS = {
    "medicine_list": L("A list of the medicines you take now", "మీరు ఇప్పుడు వాడుతున్న మందుల జాబితా", "अभी ली जा रही दवाओं की सूची"),
    "recent_reports": L("Your recent test reports", "మీ ఇటీవలి పరీక్ష రిపోర్ట్‌లు", "आपकी हाल की जांच रिपोर्ट"),
    "prescriptions": L("Earlier prescriptions for this problem", "ఈ సమస్యకు ఇంతకు ముందు ఇచ్చిన ప్రిస్క్రిప్షన్లు", "इस समस्या के पुराने पर्चे"),
    "bp_readings": L("Your blood pressure readings, if you have them", "మీ దగ్గర ఉంటే మీ రక్తపోటు రీడింగ్‌లు", "आपके पास हों तो ब्लड प्रेशर की रीडिंग"),
    "sugar_readings": L("Your blood sugar readings, if you have them", "మీ దగ్గర ఉంటే మీ షుగర్ రీడింగ్‌లు", "आपके पास हों तो शुगर की रीडिंग"),
    "ecg": L("Any earlier ECG", "ఇంతకు ముందు తీసిన ఈసీజీ", "कोई पुराना ईसीजी"),
    "chest_xray": L("Any earlier chest X-ray", "ఇంతకు ముందు తీసిన ఛాతీ ఎక్స్-రే", "छाती का कोई पुराना एक्स-रे"),
    "scan_reports": L("Your scan or X-ray reports and films", "మీ స్కాన్ లేదా ఎక్స్-రే రిపోర్ట్‌లు, ఫిల్మ్‌లు", "आपकी स्कैन या एक्स-रे रिपोर्ट और फिल्म"),
    "kidney_tests": L("Kidney tests (creatinine, urine test)", "మూత్రపిండ పరీక్షలు (క్రియాటినిన్, మూత్ర పరీక్ష)", "गुर्दे की जांच (क्रिएटिनिन, पेशाब की जांच)"),
    "thyroid_tests": L("Thyroid and sugar tests", "థైరాయిడ్, షుగర్ పరీక్షలు", "थायराइड और शुगर की जांच"),
    "discharge_summary": L("Any hospital discharge summary", "ఏదైనా ఆసుపత్రి డిశ్చార్జ్ సారాంశం", "अस्पताल से छुट्टी का कोई सारांश (डिस्चार्ज समरी)"),
    "photos": L("Photos of how it looked when it was worst", "ఎక్కువగా ఉన్నప్పుడు తీసిన ఫోటోలు", "जब सबसे ज़्यादा था तब की तस्वीरें"),
    "glasses": L("Your current glasses or eye prescription", "మీ ప్రస్తుత కళ్ళద్దాలు లేదా కంటి ప్రిస్క్రిప్షన్", "आपका मौजूदा चश्मा या आंख का पर्चा"),
    "symptom_notes": L("A note of when it started and what makes it better or worse", "ఎప్పుడు మొదలైంది, ఏది తగ్గిస్తుంది, ఏది పెంచుతుంది అని ఒక నోట్", "कब शुरू हुआ और किससे कम या ज़्यादा होता है, इसका एक नोट"),
    "vaccination_card": L("Your child's vaccination card", "మీ బిడ్డ టీకా కార్డు", "आपके बच्चे का टीकाकरण कार्ड"),
}
SPEC_DOCS = {
    "general_physician": ["recent_reports"], "internal_medicine": ["recent_reports", "discharge_summary"], "cardiology": ["ecg", "bp_readings", "recent_reports"],
    "pulmonology": ["chest_xray", "recent_reports"], "neurology": ["scan_reports", "symptom_notes"], "neurosurgery": ["scan_reports", "discharge_summary"],
    "nephrology": ["kidney_tests", "bp_readings"], "endocrinology": ["sugar_readings", "thyroid_tests"], "gastroenterology": ["recent_reports", "scan_reports"],
    "hepatology": ["recent_reports", "scan_reports"], "orthopedics": ["scan_reports"], "radiology": ["scan_reports"], "oncology": ["scan_reports", "recent_reports"],
    "hematology": ["recent_reports"], "urology": ["kidney_tests", "scan_reports"], "obstetrics_gynecology": ["scan_reports", "symptom_notes"], "pediatrics": ["vaccination_card", "symptom_notes"],
    "ophthalmology": ["glasses"], "dentistry": ["scan_reports"], "dermatology": ["photos"], "ent": ["symptom_notes"], "psychiatry": ["symptom_notes"],
    "general_surgery": ["scan_reports"], "rheumatology": ["recent_reports", "scan_reports"], "infectious_disease": ["recent_reports"], "emergency_medicine": ["discharge_summary"],
}

NEXT = {
    "emergency": [
        L("Follow the emergency guidance above first.", "ముందుగా పైన ఉన్న అత్యవసర సూచనలను పాటించండి.", "सबसे पहले ऊपर दी गई आपातकालीन सलाह मानें।"),
        L("If you can, take your medicine list and reports with you.", "వీలైతే మీ మందుల జాబితా, రిపోర్ట్‌లు వెంట తీసుకెళ్ళండి.", "हो सके तो अपनी दवाओं की सूची और रिपोर्ट साथ ले जाएँ।"),
        L("After emergency care, book a follow-up visit with the doctor suggested below.", "అత్యవసర చికిత్స తర్వాత, కింద సూచించిన డాక్టర్‌తో ఫాలో-అప్ అపాయింట్‌మెంట్ బుక్ చేసుకోండి.", "आपातकालीन इलाज के बाद नीचे सुझाए गए डॉक्टर से दोबारा मिलने का समय बुक करें।"),
    ],
    "within_24_hours": [
        L("See a doctor within 24 hours. If you cannot get a visit today, go to the nearest clinic or hospital.", "24 గంటల్లోపు డాక్టర్‌ను కలవండి. ఈరోజు అపాయింట్‌మెంట్ దొరకకపోతే దగ్గరలోని క్లినిక్ లేదా ఆసుపత్రికి వెళ్ళండి.", "24 घंटे के अंदर डॉक्टर को दिखाएँ। आज समय न मिले तो पास के क्लिनिक या अस्पताल जाएँ।"),
        L("If it gets worse or a warning sign appears, get emergency care at once.", "ఎక్కువైతే లేదా హెచ్చరిక లక్షణం కనిపిస్తే వెంటనే అత్యవసర చికిత్స పొందండి.", "हालत बिगड़े या कोई चेतावनी संकेत दिखे तो तुरंत आपातकालीन इलाज लें।"),
        L("Carry the documents listed below.", "కింద ఉన్న పత్రాలను వెంట తీసుకెళ్ళండి.", "नीचे दिए गए कागज़ साथ ले जाएँ।"),
        L("Book a visit with the suggested doctor below.", "కింద సూచించిన డాక్టర్‌తో అపాయింట్‌మెంట్ బుక్ చేసుకోండి.", "नीचे सुझाए गए डॉक्टर से मिलने का समय बुक करें।"),
    ],
    "within_1_2_weeks": [
        L("Book a visit with the suggested doctor within 1 to 2 weeks.", "1 నుండి 2 వారాల్లో సూచించిన డాక్టర్‌తో అపాయింట్‌మెంట్ బుక్ చేసుకోండి.", "1 से 2 हफ्ते के अंदर सुझाए गए डॉक्टर से मिलने का समय बुक करें।"),
        L("Carry the documents listed below.", "కింద ఉన్న పత్రాలను వెంట తీసుకెళ్ళండి.", "नीचे दिए गए कागज़ साथ ले जाएँ।"),
        L("Write down when it started and what makes it better or worse.", "ఎప్పుడు మొదలైంది, ఏది తగ్గిస్తుంది, ఏది పెంచుతుంది అని రాసుకోండి.", "लिख लें कि कब शुरू हुआ और किससे कम या ज़्यादा होता है।"),
        L("If it gets worse or a warning sign appears, see a doctor sooner.", "ఎక్కువైతే లేదా హెచ్చరిక లక్షణం కనిపిస్తే త్వరగా డాక్టర్‌ను కలవండి.", "हालत बिगड़े या कोई चेतावनी संकेत दिखे तो जल्दी डॉक्टर को दिखाएँ।"),
    ],
    "routine": [
        L("Book a routine visit with the suggested doctor.", "సూచించిన డాక్టర్‌తో సాధారణ అపాయింట్‌మెంట్ బుక్ చేసుకోండి.", "सुझाए गए डॉक्टर से सामान्य मुलाकात का समय बुक करें।"),
        L("Carry the documents listed below.", "కింద ఉన్న పత్రాలను వెంట తీసుకెళ్ళండి.", "नीचे दिए गए कागज़ साथ ले जाएँ।"),
        L("Note when it started and how often it happens.", "ఎప్పుడు మొదలైంది, ఎంత తరచుగా వస్తుంది అని నోట్ చేసుకోండి.", "नोट करें कि कब शुरू हुआ और कितनी बार होता है।"),
        L("If it gets worse, see a doctor sooner.", "ఎక్కువైతే త్వరగా డాక్టర్‌ను కలవండి.", "हालत बिगड़े तो जल्दी डॉक्टर को दिखाएँ।"),
    ],
}

URGENCY_TEXT = {
    "emergency": L("Get emergency care now.", "ఇప్పుడే అత్యవసర చికిత్స పొందండి.", "अभी आपातकालीन इलाज लें।"),
    "within_24_hours": L("See a doctor within 24 hours.", "24 గంటల్లోపు డాక్టర్‌ను కలవండి.", "24 घंटे के अंदर डॉक्टर को दिखाएँ।"),
    "within_1_2_weeks": L("See a doctor within 1 to 2 weeks.", "1 నుండి 2 వారాల్లో డాక్టర్‌ను కలవండి.", "1 से 2 हफ्ते के अंदर डॉक्टर को दिखाएँ।"),
    "routine": L("A routine visit is fine.", "సాధారణ అపాయింట్‌మెంట్ సరిపోతుంది.", "सामान्य मुलाकात ठीक है।"),
}

TEXT = {
    "because": L("You described {label}.", "మీరు {label} గురించి చెప్పారు.", "आपने {label} के बारे में बताया।"),
    "report_because": L("Your report shows {label}.", "మీ రిపోర్ట్‌లో {label} ఉంది.", "आपकी रिपोर्ट में {label} दिखता है।"),
    "gp_first": L("Your symptoms point to more than one area, so a general physician is the right first doctor. They can refer you to a {alt} if needed.", "మీ లక్షణాలు ఒకటి కంటే ఎక్కువ భాగాలను సూచిస్తున్నాయి, కాబట్టి ముందుగా జనరల్ ఫిజిషియన్ సరైన డాక్టర్. అవసరమైతే వారు {alt} వద్దకు పంపుతారు.", "आपके लक्षण एक से ज़्यादा हिस्सों की ओर इशारा करते हैं, इसलिए पहले जनरल फिजिशियन सही डॉक्टर हैं। ज़रूरत हो तो वे {alt} के पास भेजेंगे।"),
    "no_match": L("Your description did not match a specific pattern, so a general physician is the right first doctor. Answering the questions below can make the suggestion more specific.", "మీ వివరణ ఏ ప్రత్యేక లక్షణ నమూనాకూ సరిపోలలేదు, కాబట్టి ముందుగా జనరల్ ఫిజిషియన్ సరైన డాక్టర్. కింది ప్రశ్నలకు జవాబు ఇస్తే సూచన మరింత స్పష్టంగా ఉంటుంది.", "आपका विवरण किसी खास तरह के लक्षण से मेल नहीं खाया, इसलिए पहले जनरल फिजिशियन सही डॉक्टर हैं। नीचे के सवालों के जवाब देने से सुझाव और साफ़ हो सकता है।"),
    "child": L("For a child, a pediatrician is the right first doctor.", "పిల్లలకు ముందుగా పీడియాట్రీషియన్ సరైన డాక్టర్.", "बच्चे के लिए पहले बच्चों के डॉक्टर सही हैं।"),
    "pregnancy": L("Because of the pregnancy, your gynecologist should know about this.", "గర్భం ఉన్నందున, దీని గురించి మీ గైనకాలజిస్ట్‌కు తెలియాలి.", "गर्भावस्था की वजह से आपकी स्त्री रोग विशेषज्ञ को इसके बारे में पता होना चाहिए।"),
    "severe": L("You said it is severe, so it should be seen sooner.", "ఇది తీవ్రంగా ఉందని మీరు చెప్పారు, కాబట్టి త్వరగా చూపించాలి.", "आपने बताया कि यह तेज़ है, इसलिए इसे जल्दी दिखाना चाहिए।"),
    "emergency_first": L("Some of what you described can be a warning sign. Get emergency care first.", "మీరు చెప్పిన వాటిలో కొన్ని హెచ్చరిక లక్షణాలు కావచ్చు. ముందుగా అత్యవసర చికిత్స పొందండి.", "आपने जो बताया उसमें से कुछ चेतावनी संकेत हो सकते हैं। पहले आपातकालीन इलाज लें।"),
    "warning_sign": L("Warning sign: {label}.", "హెచ్చరిక లక్షణం: {label}.", "चेतावनी संकेत: {label}।"),
    "foot_line": L("Suggested by MedBridge rules. Not a doctor's opinion.", "MedBridge నియమాల ఆధారంగా సూచన. ఇది డాక్టర్ అభిప్రాయం కాదు.", "MedBridge के नियमों पर आधारित सुझाव। यह डॉक्टर की राय नहीं है।"),
    "review_note": L("These rules are awaiting review by a clinician.", "ఈ నియమాలు ఇంకా వైద్యుల సమీక్ష కోసం వేచి ఉన్నాయి.", "ये नियम अभी डॉक्टर की समीक्षा का इंतज़ार कर रहे हैं।"),
    "translation_note": L("", "ఈ తెలుగు పదాలు AI సహాయంతో రాసినవి; వైద్య అనువాదకుల సమీక్ష కోసం వేచి ఉన్నాయి.", "यह हिंदी पाठ AI की मदद से लिखा गया है; चिकित्सा अनुवादक की समीक्षा बाकी है।"),
}

FOLLOW_UP = [
    ("site", L("Where in the body is the problem?", "సమస్య శరీరంలో ఎక్కడ ఉంది?", "समस्या शरीर में कहाँ है?")),
    ("onset", L("When did it start?", "ఇది ఎప్పుడు మొదలైంది?", "यह कब शुरू हुआ?")),
    ("severity", L("How bad is it: mild, moderate or severe?", "ఇది ఎంత తీవ్రంగా ఉంది: తక్కువ, మధ్యస్థం లేదా తీవ్రం?", "यह कितना तेज़ है: हल्का, मध्यम या तेज़?")),
    ("associated", L("Is there anything else with it, such as fever, vomiting or breathlessness?", "దీనితో పాటు జ్వరం, వాంతులు, ఆయాసం వంటివి ఏమైనా ఉన్నాయా?", "क्या इसके साथ कुछ और है, जैसे बुखार, उल्टी या सांस फूलना?")),
    ("history", L("Do you have a long-term condition such as diabetes, high blood pressure or heart disease?", "మీకు మధుమేహం, అధిక రక్తపోటు, గుండె జబ్బు వంటి దీర్ఘకాల సమస్య ఉందా?", "क्या आपको डायबिटीज़, हाई ब्लड प्रेशर या दिल की बीमारी जैसी कोई लंबी बीमारी है?")),
]

HISTORY = {
    "diabetes": L("Diabetes", "మధుమేహం", "डायबिटीज़"),
    "hypertension": L("High blood pressure", "అధిక రక్తపోటు", "हाई ब्लड प्रेशर"),
    "heart_disease": L("Heart disease", "గుండె జబ్బు", "दिल की बीमारी"),
    "kidney_disease": L("Kidney disease", "మూత్రపిండ వ్యాధి", "गुर्दे की बीमारी"),
    "asthma_copd": L("Asthma or COPD", "ఆస్తమా లేదా సీఓపీడీ", "दमा या सीओपीडी"),
    "thyroid": L("Thyroid problem", "థైరాయిడ్ సమస్య", "थायराइड की समस्या"),
    "blood_thinner": L("Taking a blood thinner", "రక్తం పలుచబడే మందు వాడుతున్నారు", "खून पतला करने की दवा ले रहे हैं"),
}
# medicine name (lower case, word) -> history code; names are matched locally, never sent anywhere
MEDICINE_CONTEXT = {
    "metformin": "diabetes", "glimepiride": "diabetes", "gliclazide": "diabetes", "sitagliptin": "diabetes", "vildagliptin": "diabetes", "insulin": "diabetes", "dapagliflozin": "diabetes", "empagliflozin": "diabetes",
    "amlodipine": "hypertension", "telmisartan": "hypertension", "losartan": "hypertension", "olmesartan": "hypertension", "ramipril": "hypertension", "enalapril": "hypertension", "metoprolol": "hypertension", "atenolol": "hypertension", "hydrochlorothiazide": "hypertension", "chlorthalidone": "hypertension",
    "levothyroxine": "thyroid", "thyroxine": "thyroid", "carbimazole": "thyroid",
    "warfarin": "blood_thinner", "acenocoumarol": "blood_thinner", "apixaban": "blood_thinner", "rivaroxaban": "blood_thinner", "dabigatran": "blood_thinner", "clopidogrel": "blood_thinner", "ticagrelor": "blood_thinner", "prasugrel": "blood_thinner",
    "salbutamol": "asthma_copd", "levosalbutamol": "asthma_copd", "budesonide": "asthma_copd", "formoterol": "asthma_copd", "tiotropium": "asthma_copd", "montelukast": "asthma_copd",
    "furosemide": "heart_disease", "torsemide": "heart_disease", "isosorbide": "heart_disease", "nitroglycerin": "heart_disease", "sacubitril": "heart_disease",
}

# ---------------------------------------------------------------- red flags (checked first, on every input)
# tier emergency: show emergency guidance first; within_24_hours: urgency floor. "when": context conditions.
RED = [
    dict(id="rf_chest_pain", tier="emergency", specialty="cardiology", label=L("chest pain or pressure", "ఛాతీ నొప్పి లేదా ఒత్తిడి", "सीने में दर्द या दबाव"),
         any=[r"\bchest (?:pain|tightness|pressure|heaviness|discomfort)|\b(?:pain|pressure|tightness|tight|heaviness|heavy|discomfort|ache|crushing|squeezing|burning pain)\b(?: \S+){0,5} (?:in|on|of|behind|across) (?:the |my |his |her )?(?:middle of (?:my |the )?|centre of (?:my |the )?|center of (?:my |the )?)?(?:chest|breastbone|breast bone|sternum)|\bcrushing (?:\S+ ){0,3}chest|\bchest (?:feels |is |gets )?(?:tight|painful|heavy)|\bchest\b.{0,40}(?:spreading|going|radiating) to (?:my |the )?(?:jaw|left arm|arm|back)|\bpain in (?:my |the |his |her )?chest|\bheart attack|\bchest (?:is )?(?:hurting|aching|tight)",
              r"ఛాతీ\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|ఛాతి\s*(?:లో\s*)?(?:\S+\s+){0,2}నొప్పి|గుండె\s*నొప్పి|ఛాతీ\s*బరువు|ఛాతి\s*బరువు|छाती\s*में\s*(?:भारीपन|दबाव|जकड़न)|सीने\s*में\s*(?:भारीपन|दबाव|जकड़न)|सीने\s*में\s*(?:\S+\s+){0,2}दर्द|छाती\s*में\s*(?:\S+\s+){0,2}दर्द|seene me(?:in)? dard|chhati me(?:in)? dard"]),
    dict(id="rf_breathing", tier="emergency", specialty="pulmonology", label=L("trouble breathing at rest", "విశ్రాంతిలో కూడా ఊపిరి ఆడకపోవడం", "आराम करते समय भी सांस लेने में दिक्कत"),
         any=[r"\b(?:can'?t|cannot|can not|unable to|not able to|struggling to) breathe|\bnot getting (?:enough )?(?:air|breath)|\b(?:struggling|fighting|gasping) for (?:breath|air)|\bcan'?t catch (?:my |his |her )?breath|\bcan only say a few words|\bcan'?t (?:finish|complete) (?:a |my )?sentences?|\b(?:difficulty|trouble) breathing|\bhard to breathe|\bbreathless(?:ness)? (?:at rest|while resting|even at rest|lying down)|\bshort of breath (?:at rest|even at rest|while resting)|\bgasping|\blips? (?:are |is )?(?:turning )?blue|\bnot breathing",
              r"ఊపిరి\s*(?:ఆడటం\s*లేదు|ఆడట్లేదు|అందడం\s*లేదు)|శ్వాస\s*(?:తీసుకోవడం\s*కష్టం|ఆడటం\s*లేదు)|(?:सांस|साँस)\s*(?:नहीं\s*आ|लेने\s*में\s*(?:बहुत\s*)?(?:तकलीफ|दिक्कत|परेशानी))|saans nahi"]),
    dict(id="rf_stroke", tier="emergency", specialty="neurology", label=L("signs of a stroke (face, arm or speech)", "స్ట్రోక్ లక్షణాలు (ముఖం, చేయి లేదా మాట)", "स्ट्रोक के लक्षण (चेहरा, हाथ या बोली)"),
         any=[r"\bface (?:is )?droop|\bdrooping face|\bslurred speech|\bslurring|\bsudden(?:ly)? (?:weak|numb|confus)|\b(?:one side|left side|right side) of (?:my |the |his |her )?(?:body|face)\b.{0,30}(?:weak|numb|drop)|\b(?:can'?t|cannot) (?:lift|move) (?:my |his |her )?(?:right |left )?(?:arm|leg)|\bsudden(?:ly)? (?:can'?t|cannot) speak|\b(?:mouth|face) (?:is )?(?:twisted|drooping|crooked)|\bwords (?:come|coming) out wrong|\b(?:arm|leg|face)(?: and (?:arm|leg|face))?(?: \S+){0,4} (?:went|gone|go|going|became|is|are|turned) (?:weak|numb|limp|dead)|\bstroke\b",
              r"ముఖం\s*వంకర|మాట\s*తడబడ|ఒక\s*వైపు\s*(?:బలహీన|తిమ్మిరి)|लकवा|चेहरा\s*टेढ़ा|एक\s*तरफ\s*(?:कमजोरी|सुन्न)|lakwa"]),
    dict(id="rf_vision_loss", tier="emergency", specialty="ophthalmology", label=L("sudden loss of sight", "అకస్మాత్తుగా చూపు పోవడం", "अचानक नज़र चली जाना"),
         any=[r"\bsudden(?:ly)? (?:loss of (?:vision|sight)|vision loss|blind|lost (?:my )?(?:vision|sight))|\bsuddenly (?:can'?t|cannot) see|\bcurtain (?:came down |coming down |falling |fell )?(?:over|across) (?:my |the )?(?:eye|vision)|\b(?:vision|sight) (?:in|of) (?:my |the )?(?:right |left |one )?eye (?:is )?(?:gone|lost)|\b(?:went|gone|going|turned) (?:black|dark|blank) in (?:one|my|the) (?:right |left )?eye|\blost (?:the )?(?:vision|sight) (?:in|of) (?:one|my|the) eye",
              r"అకస్మాత్తుగా\s*(?:చూపు|కళ్ళు)\s*(?:పోయ|కనిపించ)|अचानक\s*(?:दिखना\s*बंद|नज़र\s*चली|अंधेरा)"]),
    dict(id="rf_thunderclap", tier="emergency", specialty="neurology", label=L("a sudden, very severe headache", "అకస్మాత్తుగా వచ్చిన చాలా తీవ్రమైన తలనొప్పి", "अचानक बहुत तेज़ सिरदर्द"),
         any=[r"\bworst headache|\bsudden(?:,)? (?:very )?severe headache|\bthunderclap|\b(?:splitting|explosive|severe|sudden) headache.{0,40}sudden|\bheadache (?:that )?(?:started|came on|began|starting) (?:all of a )?sudden", r"అకస్మాత్తుగా\s*(?:\S+\s+){0,2}తీవ్రమైన\s*తలనొప్పి|अचानक\s*(?:\S+\s+){0,2}तेज़?\s*सिरदर्द"]),
    dict(id="rf_meningitis", tier="emergency", specialty="emergency_medicine", label=L("fever with a stiff neck, confusion or a spreading rash", "జ్వరంతో పాటు మెడ బిగుసుకుపోవడం, అయోమయం లేదా వ్యాపించే దద్దుర్లు", "बुखार के साथ गर्दन अकड़ना, भ्रम या फैलते चकत्ते"),
         any=[r"(?:fever|temperature).{0,60}(?:stiff neck|neck (?:is )?stiff|neck stiffness|confus|drows|very sleepy|rash that (?:does not|doesn'?t) fade)|(?:stiff neck|neck stiffness|neck (?:is )?stiff|confus\w*|drows\w*|very sleepy|floppy).{0,60}(?:fever|temperature)",
              r"జ్వరం.{0,40}మెడ\s*బిగుసు|మెడ\s*బిగుసు.{0,40}జ్వరం|बुखार.{0,40}गर्दन\s*(?:अकड़|जकड़)|गर्दन\s*(?:अकड़|जकड़).{0,40}बुखार"]),
    dict(id="rf_unconscious", tier="emergency", specialty="emergency_medicine", label=L("fainting or not waking up", "స్పృహ తప్పడం లేదా మేల్కొనకపోవడం", "बेहोश होना या जाग न पाना"),
         any=[r"\bunconscious|\bunresponsive|\bpassed out|\bcollapsed|\bfainted|\bfainting|\bblacked out|\bwon'?t wake up|\bnot waking up|\b(?:not|isn'?t) responding|\bno response|\bnot reacting", r"స్పృహ\s*(?:తప్పి|కోల్పోయ|లేదు)|बेहोश|behosh"]),
    dict(id="rf_seizure_now", tier="emergency", specialty="neurology", label=L("a seizure now, or a first seizure", "ఇప్పుడు లేదా మొదటిసారి వచ్చిన ఫిట్స్", "अभी या पहली बार आया दौरा"),
         any=[r"\b(?:having|had) a (?:seizure|fit) (?:now|today|just now|an hour ago)|\bseizing|\bconvuls|\bfitting\b|\bfirst (?:ever )?(?:seizure|fit)|\bfits right now", r"ఇప్పుడు\s*ఫిట్స్|मूर्छा\s*आ\s*रही|दौरा\s*पड़\s*रहा"]),
    dict(id="rf_bleeding", tier="emergency", specialty="emergency_medicine", label=L("heavy bleeding, vomiting blood or black stools", "ఎక్కువ రక్తస్రావం, రక్తం వాంతి లేదా నల్లని మలం", "तेज़ खून बहना, खून की उल्टी या काला मल"),
         any=[r"\bvomit(?:ing|ed)? (?:up )?blood|\bblood in (?:my |the )?vomit|\bvomit (?:has|had|with|contains) blood|\b(?:stools?|motions?|poo) (?:is |are |looks? |was )?(?:black|like tar|tarry)|\bthrowing up blood|\bcough(?:ing|ed)? (?:up |out )?blood|\bblood[- ]stained (?:sputum|phlegm|spit)|\bblood in (?:my |the )?(?:sputum|phlegm|spit)|\bthrowing up blood|\bblack (?:tarry |sticky )?(?:stools?|motions?|poo)|\btarry (?:stools?|motions?)|\bbleeding (?:heavily|a lot|badly|won'?t stop|will not stop|that won'?t stop)|\b(?:heavy|severe) bleeding",
              r"రక్తం\s*వాంతి|రక్తపు\s*వాంతి|నల్లని\s*మలం|రక్తస్రావం\s*(?:ఆగడం\s*లేదు|ఎక్కువ)|खून\s*की\s*उल्टी|काला\s*मल|काली\s*टट्टी|खून\s*(?:नहीं\s*रुक|बहुत\s*बह)"]),
    dict(id="rf_abdomen_severe", tier="emergency", specialty="general_surgery", label=L("sudden or severe pain in the abdomen", "కడుపులో అకస్మాత్తుగా లేదా తీవ్రమైన నొప్పి", "पेट में अचानक या बहुत तेज़ दर्द"),
         any=[r"\b(?:severe|unbearable|excruciating|very bad|worst|sudden) (?:\w+ )?(?:abdominal|stomach|belly|tummy) pain|\b(?:abdominal|stomach|belly|tummy) pain.{0,25}(?:severe|unbearable|excruciating|can'?t bear)|\b(?:severe|unbearable|excruciating|very bad|worst|sudden)(?: \S+){0,2} pain in (?:my |the )?(?:tummy|stomach|belly|abdomen)|\b(?:abdomen|belly|stomach) (?:is )?(?:hard|rigid|swollen and painful)",
              r"కడుపులో\s*(?:\S+\s+){0,2}తీవ్రమైన\s*నొప్పి|తీవ్రమైన\s*కడుపు\s*నొప్పి|पेट\s*में\s*(?:बहुत\s*)?(?:तेज़|तेज|असहनीय)\s*दर्द"]),
    dict(id="rf_self_harm", tier="emergency", specialty="psychiatry", label=L("thoughts of harming yourself", "మిమ్మల్ని మీరు గాయపరచుకోవాలనే ఆలోచనలు", "खुद को नुकसान पहुँचाने के विचार"),
         any=[r"\bsuicid|\b(?:don'?t|do not) want to (?:live|be alive)|\bno reason to live|\bbetter off dead|\bwish (?:i|he|she) (?:was|were) dead|\bkill(?:ing)? (?:my|him|her)sel(?:f|ves)|\bend (?:my|his|her) life|\bwant(?:s)? to die|\bself[- ]?harm|\bhurt(?:ing)? myself|\bcut(?:ting)? myself", r"ఆత్మహత్య|చనిపోవాలని|आत्महत्या|खुदकुशी|मरना\s*चाहत|khudkushi"]),
    dict(id="rf_poison", tier="emergency", specialty="emergency_medicine", label=L("an overdose or poisoning", "ఎక్కువ మందులు మింగడం లేదా విషం", "ज़्यादा दवा खा लेना या ज़हर"),
         any=[r"\boverdos|\btook too many\b.{0,40}(?:pills|tablets|medicines?)|\b(?:swallowed|took|taken|ate) (?:a lot of|lots of|many|too many|a whole (?:strip|bottle) of|all (?:of )?(?:my|the|his|her))(?: \S+){0,2} (?:pills|tablets|medicines?)|\b(?:swallowed|drank|drunk|ate) (?:some )?(?:poison|bleach|pesticide|acid|kerosene|rat poison)|\bpoison", r"విషం|ఎక్కువ\s*మాత్రలు\s*(?:మింగ|వేసుకు)|ज़हर|जहर|ज़्यादा\s*गोलियाँ"]),
    dict(id="rf_anaphylaxis", tier="emergency", specialty="emergency_medicine", label=L("swelling of the face, lips or throat", "ముఖం, పెదవులు లేదా గొంతు వాపు", "चेहरे, होंठ या गले में सूजन"),
         any=[r"\banaphyla|\bthroat (?:is )?(?:swelling|closing|tight)|\b(?:lips?|tongue|face|throat|mouth)(?: \S+){0,3} (?:are |is )?(?:swelling|swollen|closing)|\bswelling (?:of|in) (?:my |the )?(?:lips?|tongue|throat)", r"(?:పెదవులు|గొంతు|నాలుక)\s*వాపు|(?:होंठ|गले|जीभ)\s*(?:में\s*)?सूजन"]),
    dict(id="rf_cauda", tier="emergency", specialty="neurosurgery", label=L("back pain with loss of bladder or bowel control", "మూత్రం లేదా మలంపై నియంత్రణ కోల్పోవడంతో వెన్నునొప్పి", "पेशाब या शौच पर नियंत्रण खोने के साथ कमर दर्द"),
         any=[r"(?:back pain|can'?t feel (?:my )?legs|numb(?:ness)? (?:in|of) (?:my )?legs).{0,80}(?:lost|losing|loss of) (?:control of )?(?:my )?(?:bladder|bowels?)|(?:lost|losing|loss of) (?:control of )?(?:my )?(?:bladder|bowels?).{0,80}(?:back pain|legs)|(?:back|spine) pain.{0,80}(?:can'?t control (?:my )?(?:urine|bladder|bowels?)|loss of (?:bladder|bowel) control|numb(?:ness)? (?:between|around) (?:my |the )?(?:legs|buttocks))|(?:can'?t control (?:my )?(?:urine|bladder)|loss of bladder control).{0,80}back pain"]),
    dict(id="rf_testis", tier="emergency", specialty="urology", label=L("sudden pain in the testicle", "వృషణంలో అకస్మాత్తుగా నొప్పి", "अंडकोष में अचानक दर्द"),
         any=[r"\bsudden (?:severe )?(?:testicular|testicle|scrotal|groin) pain|\b(?:testicle|testicular|scrotal) pain.{0,30}(?:sudden|severe)|\b(?:sudden|severe)(?: \S+){0,3} pain in (?:my |the |his )?(?:testicle|testis|scrotum)|\bpain in (?:my |the |his )?(?:testicle|testis|scrotum).{0,40}(?:sudden|severe)"]),
    dict(id="rf_pregnancy", tier="emergency", specialty="obstetrics_gynecology", label=L("a warning sign in pregnancy", "గర్భధారణలో హెచ్చరిక లక్షణం", "गर्भावस्था में चेतावनी संकेत"), when={"pregnant": True},
         any=[r"\bbleed|\bspotting|\bsevere (?:\w+ )?(?:pain|headache)|\bblurred vision|\bblurry vision|\bfluid (?:leak|coming)|\bleaking (?:fluid|water)|\bwater (?:has )?broke|\bbaby (?:is )?(?:not moving|moving less)|\breduced (?:baby|fetal|foetal) movements?|\bswelling of (?:the )?(?:face|hands)|\bfits?\b",
              r"రక్తస్రావం|బిడ్డ\s*కదలిక\s*తగ్గ|खून\s*आ|बच्चे\s*की\s*हलचल\s*कम"]),
    dict(id="rf_infant_fever", tier="emergency", specialty="pediatrics", label=L("fever in a baby under 3 months", "3 నెలల లోపు బిడ్డకు జ్వరం", "3 महीने से छोटे बच्चे को बुखार"), when={"age_months_max": 3},
         any=[r"\bfever|\btemperature|\bhot to touch|\bfeels? hot|\bnot feeding|\bpoor feeding|\bfeeding (?:poorly|badly)|\bfloppy", r"జ్వరం|बुखार|bukhar"]),
    dict(id="rf_sugar_crisis", tier="emergency", specialty="endocrinology", label=L("very high or very low sugar with vomiting, confusion or drowsiness", "వాంతులు, అయోమయం లేదా మగతతో చాలా ఎక్కువ లేదా తక్కువ షుగర్", "उल्टी, भ्रम या सुस्ती के साथ बहुत ज़्यादा या बहुत कम शुगर"),
         any=[r"(?:sugar|glucose).{0,30}(?:very high|very low|over (?:4|5|6)\d\d|above (?:4|5|6)\d\d|\b(?:4|5|6)\d\d\b|\b(?:[1-5]\d)\b mg).{0,60}(?:vomit|confus|drows|sweat|shak|breath)",
              r"(?:shak|sweat|confus)\w*.{0,40}(?:sugar|glucose) (?:is )?(?:very )?low"]),
    dict(id="rf_bp_crisis", tier="emergency", specialty="cardiology", label=L("very high blood pressure with headache, chest pain or blurred vision", "తలనొప్పి, ఛాతీ నొప్పి లేదా మసక చూపుతో చాలా ఎక్కువ రక్తపోటు", "सिरदर्द, सीने में दर्द या धुंधली नज़र के साथ बहुत ज़्यादा ब्लड प्रेशर"),
         any=[r"(?:bp|blood pressure).{0,20}\b(?:1[89]\d|2\d\d)\s*/\s*(?:1[1-9]\d)\b.{0,80}(?:headache|blurr|vision|confus|chest)|(?:headache|blurr|vision|confus).{0,80}(?:bp|blood pressure).{0,20}\b(?:1[89]\d|2\d\d)\s*/\s*(?:1[1-9]\d)\b"]),
    dict(id="rf_head_injury", tier="emergency", specialty="emergency_medicine", label=L("a head injury with vomiting, drowsiness or confusion", "వాంతులు, మగత లేదా అయోమయంతో తలకు దెబ్బ", "उल्टी, सुस्ती या भ्रम के साथ सिर में चोट"),
         any=[r"(?:head injury|hit (?:on )?(?:my |his |her |the )?head|fell on (?:my |his |her )?head|banged (?:my |his |her )?head).{0,80}(?:vomit|drows|confus|sleepy|unconscious|blood thinner|bleeding)|(?:vomit|drows|confus).{0,60}(?:head injury|hit (?:my |his |her )?head)"]),
    # within 24 hours: a floor, not the emergency screen
    dict(id="rf_bp_very_high", tier="within_24_hours", specialty="cardiology", label=L("very high blood pressure reading", "చాలా ఎక్కువ రక్తపోటు రీడింగ్", "बहुत ज़्यादा ब्लड प्रेशर की रीडिंग"),
         any=[r"(?:bp|blood pressure).{0,20}\b(?:1[89]\d|2\d\d)\s*/\s*(?:1[1-9]\d)\b"]),
    dict(id="rf_no_urine", tier="within_24_hours", specialty="urology", label=L("passing no urine or being unable to pass urine", "మూత్రం రాకపోవడం లేదా పోయలేకపోవడం", "पेशाब न आना या न कर पाना"),
         any=[r"\b(?:could not|couldn'?t|did not|didn'?t) pass(?:ed)? (?:any )?urine|\b(?:no urine|not passed (?:any )?urine|haven'?t passed (?:any )?urine|unable to pass urine|can'?t pass urine|cannot pass urine)", r"మూత్రం\s*(?:రావడం\s*లేదు|పోవడం\s*లేదు)|पेशाब\s*(?:नहीं\s*(?:हो|आ))"]),
    dict(id="rf_dehydration", tier="within_24_hours", specialty="general_physician", label=L("vomiting or loose motions with signs of dehydration", "వాంతులు లేదా విరేచనాలతో శరీరంలో నీరు తగ్గిన లక్షణాలు", "उल्टी या दस्त के साथ पानी की कमी के संकेत"),
         any=[r"(?:vomit|diarrh|loose motion|loose stool).{0,80}(?:can'?t keep|cannot keep|unable to keep|not keeping).{0,20}(?:water|fluids?|anything)|(?:vomit|diarrh|loose motion).{0,80}(?:very little urine|dizzy when (?:I )?stand|very dry mouth)"]),
    dict(id="rf_fever_jaundice", tier="within_24_hours", specialty="gastroenterology", label=L("yellow eyes or skin with fever", "జ్వరంతో కళ్ళు లేదా చర్మం పసుపు రంగులో ఉండటం", "बुखार के साथ आंखें या त्वचा पीली होना"),
         any=[r"(?:yellow (?:eyes|skin)|jaundice|yellowish (?:eyes|skin)).{0,80}(?:fever|temperature)|(?:fever|temperature).{0,80}(?:yellow (?:eyes|skin)|jaundice)", r"పచ్చకామెర్లు.{0,40}జ్వరం|జ్వరం.{0,40}పచ్చకామెర్లు|पीलिया.{0,40}बुखार|बुखार.{0,40}पीलिया"]),
    dict(id="rf_kidney_infection", tier="within_24_hours", specialty="urology", label=L("burning urine with fever or back pain", "జ్వరం లేదా నడుము నొప్పితో మూత్రంలో మంట", "बुखार या कमर दर्द के साथ पेशाब में जलन"),
         any=[r"(?:burning|pain|painful).{0,30}(?:urin|pass(?:ing)? urine|pee).{0,80}(?:fever|back pain|flank|chills)|(?:fever|chills).{0,80}(?:burning|painful) (?:urin|pass(?:ing)? urine)", r"మూత్రంలో\s*మంట.{0,40}జ్వరం|पेशाब\s*में\s*जलन.{0,40}बुखार"]),
    dict(id="rf_thinner_bleed", tier="within_24_hours", specialty="general_physician", label=L("bleeding or bruising while taking a blood thinner", "రక్తం పలుచబడే మందు వాడుతుండగా రక్తస్రావం లేదా కమిలిన గాయాలు", "खून पतला करने की दवा के दौरान खून बहना या नील पड़ना"), when={"history": "blood_thinner"},
         any=[r"\bbleed|\bbruis|\bblood in (?:my |the )?(?:urine|stools?|motions?)|\bnose ?bleed", r"రక్తస్రావం|రక్తం\s*వస్త|खून\s*(?:आ|बह)|नील"]),
    dict(id="rf_diabetic_foot", tier="within_24_hours", specialty="general_surgery", label=L("a foot wound with diabetes", "మధుమేహంతో పాదానికి గాయం", "डायबिटीज़ के साथ पैर में घाव"), when={"history": "diabetes"},
         any=[r"(?:foot|feet|toe|heel).{0,30}(?:wound|ulcer|sore|cut|black|infect|pus|swollen and red)|(?:wound|ulcer|sore).{0,20}(?:on|in) (?:my |the )?(?:foot|feet|toe|heel)", r"పాదం.{0,20}(?:గాయం|పుండు)|पैर.{0,20}(?:घाव|छाला)"]),
    dict(id="rf_fever_child_high", tier="within_24_hours", specialty="pediatrics", label=L("fever in a child", "బిడ్డకు జ్వరం", "बच्चे को बुखार"), when={"age_years_max": 5},
         any=[r"\bfever|\btemperature", r"జ్వరం|बुखार|bukhar"]),
]

# ---------------------------------------------------------------- symptom rules (weights per specialty)
def R(id, label, any, spec, urgency="routine", all=None, min_days=None, when=None, preg=False, docs=None, alt=None, max_days=None):
    d = dict(id=id, label=label, any=any, specialties=spec, urgency=urgency)
    if all:
        d["all"] = all
    if min_days:
        d["min_days"] = min_days
    if max_days:
        d["max_days"] = max_days
    if when:
        d["when"] = when
    if preg:
        d["pregnancy_relevant"] = True
    if docs:
        d["docs"] = docs
    if alt:
        d["alternative"] = alt
    return d


FEVER = r"\bfever|\btemperature\b|\bfeverish|\bchills|జ్వరం|बुखार|bukhar"
COUGH = r"\bcough|దగ్గు|खांसी|खाँसी|khansi"
SYM = [
    # general physician
    R("fever", L("fever", "జ్వరం", "बुखार"), [FEVER], {"general_physician": 2}, alt="infectious_disease"),
    R("fever_3_days", L("a fever lasting 3 days or more", "3 రోజులు లేదా అంతకంటే ఎక్కువ జ్వరం", "3 दिन या उससे ज़्यादा बुखार"), [FEVER], {"general_physician": 3, "infectious_disease": 1}, "within_24_hours", min_days=3, docs=["recent_reports"]),
    R("cold_flu", L("a cold, sore throat or short cough", "జలుబు, గొంతు నొప్పి లేదా కొద్ది రోజుల దగ్గు", "ज़ुकाम, गले में खराश या थोड़े दिनों की खांसी"),
      [r"\b(?:a|common|bad|head) cold\b|\bcaught (?:a )?cold|\bcold (?:and|with) (?:cough|fever|sneez|sore throat)|\brunny nose|\bsneez|\bsore throat|\bthroat pain|\bflu\b|జలుబు|గొంతు\s*నొప్పి|ज़ुकाम|जुकाम|गले\s*में\s*(?:दर्द|खराश)", COUGH], {"general_physician": 2, "ent": 1}, max_days=14),
    R("fatigue", L("tiredness or weakness", "నీరసం లేదా బలహీనత", "थकान या कमज़ोरी"), [r"\btired|\bfatigue|\bexhaust|\bweakness\b|\bno energy|\blethargic|నీరసం|అలసట|थकान|कमज़ोरी|कमजोरी"], {"general_physician": 2, "internal_medicine": 1}),
    R("body_ache", L("body aches", "ఒళ్ళు నొప్పులు", "बदन दर्द"), [r"\bbody (?:ache|pain)s?|\baching all over|ఒళ్ళు\s*నొప్పులు|బాడీ\s*పెయిన్|बदन\s*दर्द|शरीर\s*में\s*दर्द"], {"general_physician": 2}),
    R("vomit_loose", L("vomiting or loose motions", "వాంతులు లేదా విరేచనాలు", "उल्टी या दस्त"), [r"\bvomit|\bthrowing up|\bnausea|\bdiarrh|\bloose (?:motions?|stools?)|\bstomach upset|వాంతి|విరేచనాలు|ఉల్టీ|उल्टी|दस्त|loose motion"], {"general_physician": 2, "gastroenterology": 1}),
    R("headache", L("headache", "తలనొప్పి", "सिरदर्द"), [r"(?<!sinus )\bheadaches?|\bhead (?:is )?(?:aching|hurting|hurts|pain)|\bmigraine|తలనొప్పి|सिरदर्द|सिर\s*दर्द|sir dard"], {"general_physician": 2, "neurology": 1}, preg=True),
    R("infection_travel", L("fever after travel or with a known infection in the area", "ప్రయాణం తర్వాత లేదా ప్రాంతంలో ఇన్ఫెక్షన్ ఉన్నప్పుడు జ్వరం", "यात्रा के बाद या इलाके में फैले संक्रमण के साथ बुखार"),
      [FEVER], {"infectious_disease": 2, "general_physician": 2}, "within_1_2_weeks", all=[r"\btravel|\bmalaria|\bdengue|\btyphoid|\bchikungunya|డెంగ్యూ|మలేరియా|डेंगू|मलेरिया"]),
    # internal medicine
    R("weight_loss", L("weight loss without trying", "ప్రయత్నించకుండానే బరువు తగ్గడం", "बिना कोशिश के वज़न घटना"), [r"\b(?:unexplained|unintentional|unintended|sudden) weight loss|\blosing weight (?:without|for no)|\bweight loss\b|\blost (?:a lot of )?weight|బరువు\s*తగ్గ|वज़न\s*(?:कम|घट)|वजन\s*(?:कम|घट)"], {"internal_medicine": 3, "general_physician": 1}, "within_1_2_weeks", docs=["recent_reports"]),
    R("night_sweats", L("night sweats", "రాత్రిపూట చెమటలు", "रात में पसीना"), [r"\bnight sweats?|\bsweating at night|రాత్రి\s*చెమట|रात\s*(?:को|में)\s*पसीना"], {"internal_medicine": 2, "pulmonology": 1}, "within_1_2_weeks"),
    R("high_bp", L("high blood pressure", "అధిక రక్తపోటు", "हाई ब्लड प्रेशर"), [r"\b(?:high|raised|uncontrolled) (?:bp|blood pressure)|\bhypertension|\bbp (?:is )?(?:high|not controlled)|బీపీ\s*ఎక్కువ|రక్తపోటు\s*ఎక్కువ|बीपी\s*(?:ज़्यादा|ज्यादा|हाई)|हाई\s*बीपी"], {"internal_medicine": 2, "cardiology": 2}, docs=["bp_readings"]),
    # cardiology
    R("palpitations", L("a racing or irregular heartbeat", "గుండె వేగంగా లేదా క్రమం లేకుండా కొట్టుకోవడం", "दिल का तेज़ या अनियमित धड़कना"), [r"\bpalpitation|\bheart (?:is )?(?:racing|pounding|fluttering|skipping)|\birregular heart ?beat|\bfast heart ?beat|\bheart beats? (?:fast|irregular)|\bheart ?beat (?:feels |is |goes )?(?:fast|irregular|racing|pounding)|\bheart pounding|గుండె\s*దడ|దడ\s*గా|धड़कन\s*(?:तेज़|तेज|बढ़)|दिल\s*(?:की\s*धड़कन|जोर\s*से)"], {"cardiology": 3}, "within_1_2_weeks", docs=["ecg"]),
    R("swelling_breath", L("leg swelling with breathlessness", "ఆయాసంతో కాళ్ళ వాపు", "सांस फूलने के साथ पैरों में सूजन"), [r"(?:swelling|swollen|puffy).{0,30}(?:legs?|ankles?|feet)|(?:legs?|ankles?|feet).{0,20}(?:swelling|swollen|puffy)|కాళ్ళ\s*వాపు|పాదాల\s*వాపు|पैरों\s*में\s*सूजन"], {"cardiology": 3, "nephrology": 1}, "within_1_2_weeks",
      all=[r"\bbreath|\bbreathless|\bwinded|ఆయాసం|ఊపిరి|सांस\s*फूल|साँस\s*फूल"]),
    R("breathless_exertion", L("breathlessness when walking or climbing stairs", "నడిచేటప్పుడు లేదా మెట్లు ఎక్కేటప్పుడు ఆయాసం", "चलने या सीढ़ियाँ चढ़ने पर सांस फूलना"), [r"(?:breathless|short of breath|shortness of breath|out of breath|breathing (?:is )?difficult).{0,40}(?:walk|stairs|climb|exert|exercise|work)|(?:walk|stairs|climb).{0,30}(?:breathless|short of breath|out of breath)|(?:మెట్లు|నడిచ).{0,20}ఆయాసం|ఆయాసం|(?:सीढ़ी|चलने).{0,20}सांस\s*फूल|सांस\s*फूल"],
      {"cardiology": 2, "pulmonology": 2}, "within_1_2_weeks"),
    # pulmonology
    R("cough_long", L("a cough lasting more than 3 weeks", "3 వారాలకు పైగా దగ్గు", "3 हफ्ते से ज़्यादा खांसी"), [COUGH], {"pulmonology": 3, "general_physician": 1}, "within_1_2_weeks", min_days=21, docs=["chest_xray"]),
    R("wheeze", L("wheezing or asthma symptoms", "పిల్లికూతలు లేదా ఆస్తమా లక్షణాలు", "घरघराहट या दमे के लक्षण"), [r"\bwheez|\basthma|\bchest (?:feels )?congested|పిల్లికూతలు|ఆస్తమా|घरघराहट|दमा|अस्थमा"], {"pulmonology": 3}, "within_1_2_weeks"),
    R("snoring", L("loud snoring or stopping breathing in sleep", "గట్టిగా గురక లేదా నిద్రలో ఊపిరి ఆగడం", "ज़ोर से खर्राटे या नींद में सांस रुकना"), [r"\bsnor|\bstop(?:s|ped)? breathing (?:in|during|while) (?:my )?sleep|\bsleep apnoea|\bsleep apnea|గురక|खर्राटे"], {"pulmonology": 2, "ent": 1}),
    R("phlegm", L("phlegm or mucus with a cough", "దగ్గుతో కఫం", "खांसी के साथ बलगम"), [r"\bphlegm|\bsputum|\bmucus|కఫం|बलगम"], {"pulmonology": 2, "general_physician": 1}),
    # neurology
    R("headache_recurrent", L("headaches that keep coming back", "మళ్ళీ మళ్ళీ వచ్చే తలనొప్పులు", "बार बार होने वाला सिरदर्द"), [r"(?<!sinus )\b(?:headaches?|migraines?)\b|తలనొప్పి|सिरदर्द|सिर\s*दर्द"], {"neurology": 3, "general_physician": 1}, "within_1_2_weeks",
      all=[r"\bevery (?:day|week|morning)|\bmost days|\bnearly every|\boften|\bfrequent|\brecurr|\bkeep (?:getting|coming)|\bagain and again|\bfor (?:weeks|months)|\bdaily|రోజూ|తరచుగా|రోజు\s*తలనొప్పి|रोज़|रोज|बार\s*बार"]),
    R("headache_long", L("a headache lasting 2 weeks or more", "2 వారాలు లేదా అంతకంటే ఎక్కువ రోజులుగా తలనొప్పి", "2 हफ्ते या उससे ज़्यादा समय से सिरदर्द"), [r"(?<!sinus )\b(?:headaches?|migraines?)\b|తలనొప్పి|सिरदर्द|सिर\s*दर्द"], {"neurology": 3, "general_physician": 1}, "within_1_2_weeks", min_days=14),
    R("numbness", L("numbness or tingling", "తిమ్మిర్లు లేదా జలదరింపు", "सुन्नपन या झुनझुनी"), [r"\bnumb|\btingl|\bpins and needles|\bburning (?:feet|sensation in (?:my )?(?:feet|hands))|తిమ్మిర్లు|తిమ్మిరి|జలదరింపు|सुन्न|झुनझुनी"], {"neurology": 3}, "within_1_2_weeks"),
    R("tremor", L("shaking hands or a tremor", "చేతులు వణకడం", "हाथ कांपना"), [r"\btremor|\bshak(?:ing|y) hands?|\bhands? (?:shake|shaking|tremble)|చేతులు\s*వణ|हाथ\s*कांप|हाथ\s*काँप"], {"neurology": 3}),
    R("memory", L("memory problems", "జ్ఞాపకశక్తి సమస్యలు", "याददाश्त की समस्या"), [r"\bmemory (?:loss|problems?|is getting worse)|\bforget(?:ful|ting things)|\bforget(?:s|ting)? (?:names|things|people|faces)|\bgets? lost\b|\bconfused (?:at times|often)|మరపు|జ్ఞాపకశక్తి|भूलने|याददाश्त"], {"neurology": 3, "psychiatry": 1}),
    R("dizziness", L("dizziness or the room spinning", "తల తిరగడం", "चक्कर आना"), [r"\bdizz|\bvertigo|\b(?:room|everything|head) (?:is )?spinning|\b(?:room|everything|head) spins|\bgiddi|\bgiddy|\bloss of balance|తల\s*తిరుగ|కళ్ళు\s*తిరుగ|चक्कर"], {"ent": 2, "neurology": 2}, "within_1_2_weeks"),
    R("seizure_history", L("seizures or fits", "ఫిట్స్ (మూర్ఛ)", "दौरे (मिर्गी)"), [r"\bseizures?|\bfits\b|\bepilep|మూర్ఛ|ఫిట్స్|मिर्गी|दौरे"], {"neurology": 3}, "within_1_2_weeks"),
    # nephrology
    R("foamy_urine", L("foamy urine", "నురుగుతో మూత్రం", "झागदार पेशाब"), [r"\bfoamy urine|\bfrothy urine|\bprotein in (?:my |the )?urine|\burine (?:is |looks |looking )?(?:foamy|frothy)|\bfoamy pee|\bfrothy pee|నురుగు.{0,10}మూత్రం|మూత్రం.{0,10}నురుగు|पेशाब\s*में\s*झाग|झागदार\s*पेशाब"], {"nephrology": 3}, "within_1_2_weeks", docs=["kidney_tests"]),
    R("face_puffy", L("puffy face or eyes", "ముఖం లేదా కళ్ళు ఉబ్బడం", "चेहरे या आंखों पर सूजन"), [r"(?:puffy|swollen|swelling).{0,20}(?:face|eyes|eyelids)|\b(?:face|eyes|eyelids) (?:are |is |look )?(?:puffy|swollen)|\bpuffiness|ముఖం\s*ఉబ్బ|కళ్ళు\s*ఉబ్బ|चेहरे\s*पर\s*सूजन|आंखों\s*(?:के\s*नीचे\s*)?सूजन"], {"nephrology": 2, "general_physician": 1}, "within_1_2_weeks"),
    R("kidney_values", L("a kidney problem on a test", "పరీక్షలో మూత్రపిండ సమస్య", "जांच में गुर्दे की समस्या"), [r"(?:creatinine|urea|kidney function|egfr|kidney).{0,30}(?:high|raised|abnormal|problem|low|weak)|\bkidney disease|క్రియాటినిన్\s*ఎక్కువ|కిడ్నీ\s*సమస్య|क्रिएटिनिन\s*(?:ज़्यादा|ज्यादा|बढ़)|किडनी\s*(?:की\s*)?(?:समस्या|खराब)"], {"nephrology": 3}, "within_1_2_weeks", docs=["kidney_tests"]),
    R("legs_swelling_kidney", L("swelling with kidney disease", "మూత్రపిండ వ్యాధితో వాపు", "गुर्दे की बीमारी के साथ सूजन"), [r"\bswelling|\bswollen|\bpuffy|వాపు|सूजन"], {"nephrology": 3}, "within_1_2_weeks", when={"history": "kidney_disease"}),
    # endocrinology
    R("thirst_urine", L("being very thirsty and passing urine often", "ఎక్కువ దాహం, తరచుగా మూత్రం", "बहुत प्यास और बार बार पेशाब"), [r"\b(?:very |always |excessive(?:ly)? |extreme(?:ly)? )?thirst(?:y)?\b|\bthirsty all the time|\bdrinking a lot of water|దాహం\s*ఎక్కువ|ఎక్కువ\s*దాహం|बहुत\s*प्यास|ज़्यादा\s*प्यास"], {"endocrinology": 3, "general_physician": 1}, "within_1_2_weeks",
      all=[r"\burinat|\bpass(?:ing)? urine|\bpee|\bloo\b|మూత్రం|పదే\s*పదే|पेशाब"], docs=["sugar_readings"]),
    R("sugar_high", L("high or uncontrolled sugar", "ఎక్కువ లేదా నియంత్రణలో లేని షుగర్", "ज़्यादा या बेकाबू शुगर"), [r"(?:sugar|glucose|hba1c|diabetes).{0,30}(?:high|uncontrolled|not controlled|not under control|raised|going up)|\buncontrolled diabetes|షుగర్\s*(?:ఎక్కువ|కంట్రోల్)|शुगर\s*(?:ज़्यादा|ज्यादा|बढ़|कंट्रोल)"], {"endocrinology": 3}, "within_1_2_weeks", docs=["sugar_readings"]),
    R("thyroid", L("a thyroid problem or swelling in the neck", "థైరాయిడ్ సమస్య లేదా మెడలో వాపు", "थायराइड या गले में सूजन"), [r"\bthyroid|\bgoit(?:re|er)|\bneck (?:swelling|lump)|\bswelling (?:in|on) (?:my |the )?(?:front of (?:my |the )?)?neck|థైరాయిడ్|మెడ\s*(?:వాపు|గడ్డ)|थायराइड|गले\s*में\s*(?:गांठ|सूजन)"], {"endocrinology": 3}, docs=["thyroid_tests"]),
    R("weight_gain_cold", L("weight gain with feeling cold or hair loss", "చలిగా ఉండటం లేదా జుట్టు రాలడంతో బరువు పెరగడం", "ठंड लगने या बाल झड़ने के साथ वज़न बढ़ना"), [r"\bweight gain|\bgaining weight|\bput on weight|బరువు\s*పెరుగ|वज़न\s*बढ़|वजन\s*बढ़"], {"endocrinology": 4}, all=[r"\bcold\b|\bhair (?:loss|fall)|\btired|\bconstipat|చలి|జుట్టు|ठंड|बाल"]),
    # gastroenterology
    R("heartburn", L("acidity, heartburn or gas", "ఎసిడిటీ, గుండెల్లో మంట లేదా గ్యాస్", "एसिडिटी, सीने में जलन या गैस"), [r"\bheartburn|\bacidity|\bacid reflux|\breflux|\bsour (?:taste|burps)|\bgas(?:tric)? (?:trouble|problem)|\bbloat|\bindigestion|ఎసిడిటీ|గ్యాస్|గుండెల్లో\s*మంట|एसिडिटी|गैस|सीने\s*में\s*जलन|खट्टी\s*डकार"], {"gastroenterology": 2, "general_physician": 1}),
    R("abdominal_pain", L("pain in the abdomen", "కడుపు నొప్పి", "पेट दर्द"), [r"\b(?:abdominal|stomach|belly|tummy) (?:pain|ache|cramps?)|\bstomach ?ache|\bpain in (?:my |the )?(?:stomach|abdomen|belly)|కడుపు\s*నొప్పి|కడుపులో\s*నొప్పి|पेट\s*(?:में\s*)?दर्द|pet (?:me(?:in)? )?dard"], {"gastroenterology": 2, "general_physician": 2}, "within_1_2_weeks", preg=True),
    R("diarrhoea_long", L("loose motions for more than 2 weeks", "2 వారాలకు పైగా విరేచనాలు", "2 हफ्ते से ज़्यादा दस्त"), [r"\bdiarrh|\bloose (?:motions?|stools?)|విరేచనాలు|दस्त"], {"gastroenterology": 3}, "within_1_2_weeks", min_days=14),
    R("constipation", L("constipation", "మలబద్ధకం", "कब्ज़"), [r"\bconstipat|\bhard stools?|మలబద్ధకం|कब्ज"], {"gastroenterology": 2, "general_physician": 1}),
    R("jaundice", L("yellow eyes or skin", "కళ్ళు లేదా చర్మం పసుపు రంగు", "आंखें या त्वचा पीली"), [r"\bjaundice|\byellow(?:ish)? (?:eyes|skin)|\beyes (?:are |look )?yellow|పచ్చకామెర్లు|కళ్ళు\s*పసుపు|पीलिया|आंखें\s*पीली"], {"gastroenterology": 3, "hepatology": 2}, "within_24_hours", docs=["recent_reports"]),
    R("blood_stool", L("blood in the stool or bleeding from the back passage", "మలంలో రక్తం", "मल में खून"), [r"\bblood in (?:my |the )?(?:stools?|motions?|poo)|\bbleeding from (?:the )?(?:back passage|rectum|anus)|\brectal bleeding|\bpiles|\bh(?:a)?emorrhoids|మలంలో\s*రక్తం|మొలలు|मल\s*में\s*खून|बवासीर"], {"gastroenterology": 3, "general_surgery": 1}, "within_1_2_weeks"),
    R("swallowing", L("difficulty swallowing", "మింగడంలో ఇబ్బంది", "निगलने में दिक्कत"), [r"\b(?:difficulty|trouble|pain(?:ful)?) (?:in )?swallowing|\bfood (?:gets )?stuck|\bcan'?t swallow|మింగడం\s*కష్టం|निगलने\s*में\s*(?:दिक्कत|तकलीफ)"], {"gastroenterology": 3, "ent": 1}, "within_1_2_weeks"),
    # orthopedics and rheumatology
    R("back_pain", L("back or neck pain", "వెన్ను లేదా మెడ నొప్పి", "कमर, पीठ या गर्दन में दर्द"), [r"\b(?:lower |upper )?back ?(?:pain|ache)|\bspine pain|\bneck pain|\bsciatica|నడుము\s*నొప్పి|వెన్ను\s*నొప్పి|మెడ\s*నొప్పి|कमर\s*(?:में\s*)?दर्द|पीठ\s*(?:में\s*)?दर्द|गर्दन\s*(?:में\s*)?दर्द"], {"orthopedics": 3, "general_physician": 1}),
    R("joint_pain", L("pain in a joint", "కీళ్ళ నొప్పి", "जोड़ों में दर्द"), [r"\b(?:knee|hip|shoulder|ankle|wrist|elbow|joint|heel) (?:pain|ache|hurts)|\bpain in (?:my |the )?(?:knee|hip|shoulder|ankle|wrist|elbow|joint)s?|మోకాలి\s*నొప్పి|కీళ్ళ\s*నొప్పి|భుజం\s*నొప్పి|घुटने\s*(?:में\s*)?दर्द|जोड़ों\s*(?:में\s*)?दर्द|कंधे\s*(?:में\s*)?दर्द"], {"orthopedics": 3}),
    R("injury", L("an injury, fall or sprain", "దెబ్బ, పడిపోవడం లేదా బెణుకు", "चोट, गिरना या मोच"), [r"\binjur|\bfell\b|(?<!hair )\bfall\b|\btwist(?:ed|ing)|\bsprain|\bfracture|\bbroke(?:n)? (?:my )?(?:arm|leg|wrist|ankle|bone)|దెబ్బ|బెణుకు|పడిపోయ|चोट|मोच|गिर\s*(?:गया|गई)"], {"orthopedics": 3}, "within_1_2_weeks"),
    R("injury_severe", L("an injury where you cannot bear weight or the limb looks bent", "బరువు మోపలేని లేదా అవయవం వంకరగా కనిపించే దెబ్బ", "ऐसी चोट जिसमें वज़न न डाल सकें या अंग टेढ़ा दिखे"), [r"\bcan'?t (?:walk|stand|put weight)|\bcannot (?:walk|stand|bear weight)|\bunable to (?:walk|bear weight)|\b(?:looks|is) (?:bent|deformed)|\bbone (?:is )?(?:sticking|showing)"], {"orthopedics": 4}, "within_24_hours",
      all=[r"\binjur|\bfell\b|\bfall\b|\btwisted|\bsprain|\bfracture|\bbroke|\bhit\b|\baccident"]),
    R("joints_swollen", L("several swollen joints with morning stiffness", "ఉదయం బిగుసుకుపోవడంతో పలు కీళ్ళ వాపు", "सुबह जकड़न के साथ कई जोड़ों में सूजन"), [r"(?:swollen|swelling|stiff(?:ness)?).{0,30}(?:joints|fingers|hands)|(?:joints|fingers).{0,20}(?:swollen|swelling|stiff)|కీళ్ళ\s*వాపు|जोड़ों\s*में\s*सूजन"], {"rheumatology": 3, "orthopedics": 1}, "within_1_2_weeks",
      all=[r"\bmorning|\bseveral|\bmany|\bboth (?:hands|knees)|\bmultiple|ఉదయం|सुबह"]),
    # radiology (wording of an imaging report only)
    R("scan_wording", L("a question about what a scan report says", "స్కాన్ రిపోర్ట్‌లో ఏముందో అనే ప్రశ్న", "स्कैन रिपोर्ट में क्या लिखा है, इसका सवाल"),
      [r"(?:scan|x-?ray|mri|ct|ultrasound|sonography|usg) report.{0,60}(?:mean|understand|explain|words?|term|says?)|what does (?:my |the )?(?:scan|x-?ray|mri|ct|ultrasound)(?: report)? (?:say|mean)|(?:meaning|explain).{0,30}(?:scan|x-?ray|mri|ct|ultrasound) report|స్కాన్\s*రిపోర్ట్.{0,30}అర్థం|स्कैन\s*रिपोर्ट.{0,30}मतलब"],
      {"radiology": 3}, docs=["scan_reports"]),
    # skin, ENT, eyes, teeth
    R("skin", L("a rash, itching or a skin problem", "దద్దుర్లు, దురద లేదా చర్మ సమస్య", "चकत्ते, खुजली या त्वचा की समस्या"), [r"\brash|\bitch|\bskin (?:problem|patches|spots|infection|allergy)|\beczema|\bacne|\bpimples|\bhair ?fall|\bdandruff|\bfungal|\bpsoriasis|\bhives|దద్దుర్లు|దురద|చర్మ|జుట్టు\s*రాల|खुजली|चकत्ते|दाने|बाल\s*झड़|त्वचा"], {"dermatology": 3}, docs=["photos"]),
    R("ear_nose_throat", L("an ear, nose or throat problem", "చెవి, ముక్కు లేదా గొంతు సమస్య", "कान, नाक या गले की समस्या"), [r"\bear ?(?:ache|pain)|\bears? (?:is |are |feels? )?(?:blocked|paining|painful|hurting)|\bpain in (?:my )?ear|\bear discharge|\bhearing (?:loss|problem)|\bcan'?t hear|\bringing in (?:my |the )?ears?|\btinnitus|\bblocked nose|\bsinus|\bnose ?bleeds?|\btonsil|\bhoarse|చెవి\s*నొప్పి|వినికిడి|ముక్కు\s*దిబ్బడ|సైనస్|कान\s*(?:में\s*)?दर्द|सुनाई\s*कम|नाक\s*बंद|साइनस"], {"ent": 3}),
    R("sore_throat_long", L("a sore throat or hoarse voice for more than 2 weeks", "2 వారాలకు పైగా గొంతు నొప్పి లేదా గొంతు బొంగురు", "2 हफ्ते से ज़्यादा गले में खराश या आवाज़ बैठना"), [r"\bsore throat|\bthroat pain|\bhoarse|గొంతు\s*నొప్పి|గొంతు\s*బొంగురు|गले\s*में\s*(?:दर्द|खराश)|आवाज़\s*बैठ"], {"ent": 4}, "within_1_2_weeks", min_days=14),
    R("eyes", L("an eye problem or blurred vision", "కంటి సమస్య లేదా మసక చూపు", "आंख की समस्या या धुंधला दिखना"), [r"\b(?:red|itchy|watery|painful|sore) eyes?|\beyes? (?:are |is |look |feel )?(?:red|itchy|watery|painful|sore)|\beye (?:pain|problem|infection|redness)|\bblurr?(?:ed|y) vision|\bvision (?:is )?(?:blurr|weak|poor)|\bcan'?t see (?:clearly|well)|\bdifficulty (?:reading|seeing)|కంటి\s*(?:నొప్పి|సమస్య)|కళ్ళు\s*ఎర్ర|చూపు\s*మసక|आंख(?:ें|ों)?\s*(?:में\s*)?(?:दर्द|लाल)|धुंधला\s*दिख"], {"ophthalmology": 4}, docs=["glasses"], preg=True),
    R("teeth", L("toothache or a gum problem", "పంటి నొప్పి లేదా చిగుళ్ళ సమస్య", "दांत दर्द या मसूड़ों की समस्या"), [r"\btooth ?ache|\btooth (?:pain|decay|broken)|\bteeth (?:pain|sensitive|sensitivity)|\bgums? (?:pain|bleed|swell)|\bbleeding gums|\bcavity|పంటి\s*నొప్పి|పళ్ళ\s*నొప్పి|పన్ను\s*నొప్పి|చిగుళ్ళ|दांत\s*(?:में\s*)?दर्द|मसूड़"], {"dentistry": 4}),
    # urology and kidney stones
    R("burning_urine", L("burning or pain when passing urine", "మూత్రం పోసేటప్పుడు మంట లేదా నొప్పి", "पेशाब करते समय जलन या दर्द"), [r"\bburning(?: sensation| feeling)? (?:urine|urination|micturition|(?:while|when|during) (?:i )?(?:passing urine|pass urine|urinat\w*|peeing|pee))|\b(?:painful|pain (?:while|when|during)) (?:urinat|passing urine|peeing)|\burine infection|\buti\b|మూత్రంలో\s*మంట|మూత్రం\s*పోసేటప్పుడు\s*మంట|पेशाब\s*में\s*जलन"], {"general_physician": 2, "urology": 2}, "within_1_2_weeks", preg=True),
    R("blood_urine", L("blood in the urine", "మూత్రంలో రక్తం", "पेशाब में खून"), [r"\bblood in (?:my |the )?urine|\b(?:red|pink|cola|brown) (?:coloured |colored )?urine|\bh(?:a)?ematuria|మూత్రంలో\s*రక్తం|पेशाब\s*में\s*खून"], {"urology": 3, "nephrology": 1}, "within_1_2_weeks", docs=["kidney_tests"]),
    R("stone_pain", L("pain in the side or back that may be a kidney stone", "కిడ్నీ రాయి కావచ్చనిపించే పక్క లేదా వెనుక భాగంలో నొప్పి", "बगल या पीठ में दर्द जो पथरी का हो सकता है"), [r"\bkidney stones?|\bstone in (?:my |the )?kidney|\bflank pain|\bpain in (?:my |the )?(?:side|loin)|\brenal colic|కిడ్నీ\s*రాయి|రాళ్ళు|पथरी"], {"urology": 3}, "within_1_2_weeks", docs=["scan_reports"]),
    R("prostate", L("a weak urine stream or getting up at night to pass urine", "మూత్రధార బలహీనంగా ఉండటం లేదా రాత్రి మూత్రానికి లేవడం", "पेशाब की धार कमज़ोर होना या रात में बार बार उठना"), [r"\bweak (?:urine )?stream|\bgetting up (?:at night|many times at night) to (?:pass urine|urinate|pee)|\bdribbl|\bdifficulty (?:starting|passing) urine|\bprostate|\bfrequent urination at night|రాత్రి\s*(?:పదే\s*పదే\s*)?మూత్రం|ప్రోస్టేట్|रात\s*में\s*(?:बार\s*बार\s*)?पेशाब|प्रोस्टेट"], {"urology": 3}),
    R("frequent_urine", L("passing urine often", "తరచుగా మూత్రం", "बार बार पेशाब"), [r"\bfrequent urination|\burinating (?:a lot|often|frequently)|\bpassing urine (?:often|frequently|a lot)|పదే\s*పదే\s*మూత్రం|बार\s*बार\s*पेशाब"], {"general_physician": 2, "urology": 1, "endocrinology": 1}),
    # women's health and pregnancy
    R("periods", L("a problem with periods or vaginal discharge", "నెలసరి లేదా యోని స్రావ సమస్య", "माहवारी या योनि स्राव की समस्या"), [r"\b(?:missed|late|irregular|heavy|painful|no) periods?|\bperiods? (?:are |is )?(?:very |too )?(?:irregular|heavy|painful|late|missed|stopped)|\bwhite discharge|\bvaginal (?:discharge|itching|bleeding)|\bmenopaus|\bpcos|\bpcod|నెలసరి|పీరియడ్స్|తెల్లబట్ట|माहवारी|पीरियड|मासिक\s*धर्म|सफेद\s*पानी"],
      {"obstetrics_gynecology": 4}, docs=["symptom_notes"]),
    R("bleeding_after_menopause", L("bleeding after menopause", "నెలసరి ఆగిపోయిన తర్వాత రక్తస్రావం", "माहवारी बंद होने के बाद खून आना"), [r"\b(?:bleeding|spotting) after (?:the )?menopause|\bpost[- ]?menopausal bleeding|\bbleeding .{0,30}(?:after|since) (?:my )?periods? stopped"], {"obstetrics_gynecology": 5}, "within_1_2_weeks"),
    R("pregnancy", L("pregnancy", "గర్భం", "गर्भावस्था"), [r"\bpregnan|\bexpecting a baby|గర్భ|గర్భం|गर्भ|प्रेग्नेंट"], {"obstetrics_gynecology": 3}),
    R("breast_lump", L("a lump in the breast", "రొమ్ములో గడ్డ", "स्तन में गांठ"), [r"\b(?:lump|swelling) in (?:my |the |her )?breast|\bbreast (?:lump|swelling)|\bnipple discharge|రొమ్ములో\s*గడ్డ|स्तन\s*में\s*गांठ"], {"general_surgery": 3, "obstetrics_gynecology": 1, "oncology": 1}, "within_1_2_weeks", docs=["scan_reports"]),
    R("lump", L("a new lump that is growing", "పెరుగుతున్న కొత్త గడ్డ", "बढ़ती हुई नई गांठ"), [r"\b(?:new |growing |hard )?lump\b|\bswelling that is growing|\bgland swelling|\bswollen glands?|గడ్డ|గాంఠ|गांठ|गाँठ"], {"general_surgery": 2, "general_physician": 2, "oncology": 1}, "within_1_2_weeks"),
    # mind and sleep
    R("mood", L("low mood, worry or trouble sleeping", "మనసు బాగోలేకపోవడం, ఆందోళన లేదా నిద్ర సమస్య", "उदासी, चिंता या नींद की समस्या"), [r"\blow mood|\bfeeling (?:low|sad|depressed|hopeless)|\bdepress|\banxi(?:ety|ous)|\bpanic attacks?|\bworry (?:a lot|all the time)|\bcan'?t sleep|\binsomnia|\bnot sleeping|\bstress(?:ed)?\b|ఆందోళన|నిద్ర\s*పట్ట|నిద్రలేమి|డిప్రెషన్|घबराहट|चिंता|नींद\s*नहीं|उदास|तनाव"], {"psychiatry": 3, "general_physician": 1}),
    # blood
    R("anaemia", L("looking pale, easy bruising or low haemoglobin", "పాలిపోవడం, సులభంగా కమిలిన గాయాలు లేదా తక్కువ హిమోగ్లోబిన్", "पीलापन, आसानी से नील पड़ना या कम हीमोग्लोबिन"), [r"\bpale\b|\beasy bruis|\bbruis(?:e|es|ing) easily|\bunexplained bruis|\bbruises? (?:appearing|appear|keep appearing|on (?:my )?(?:body|legs|arms))|\bbruising\b|\ban(?:a)?emi|\blow (?:hb|h(?:a)?emoglobin|blood count|platelets)|\b(?:hb|h(?:a)?emoglobin|platelets?|platelet count|blood count) (?:is |are )?(?:low|less|down)|రక్తహీనత|హిమోగ్లోబిన్\s*తక్కువ|खून\s*की\s*कमी|हीमोग्लोबिन\s*कम"], {"hematology": 2, "general_physician": 2}, "within_1_2_weeks", docs=["recent_reports"]),
    # context-driven
    R("diabetes_numb_feet", L("numb or burning feet with diabetes", "మధుమేహంతో పాదాల తిమ్మిరి లేదా మంట", "डायबिटीज़ के साथ पैरों में सुन्नपन या जलन"), [r"\bnumb|\btingl|\bburning (?:feet|sensation)|తిమ్మిర్లు|సున్న|सुन्न|झुनझुनी|जलन"], {"endocrinology": 2, "neurology": 1}, "within_1_2_weeks", when={"history": "diabetes"}),
    R("heart_breath", L("breathlessness or swelling with heart disease", "గుండె జబ్బుతో ఆయాసం లేదా వాపు", "दिल की बीमारी के साथ सांस फूलना या सूजन"), [r"\bbreath|\bswelling|\bswollen|ఆయాసం|వాపు|सांस|सूजन"], {"cardiology": 3}, "within_1_2_weeks", when={"history": "heart_disease"}),
    R("asthma_worse", L("breathing problems with asthma or COPD", "ఆస్తమా లేదా సీఓపీడీతో శ్వాస సమస్యలు", "दमा या सीओपीडी के साथ सांस की तकलीफ"), [r"\bbreath|\bwheez|\bcough|ఆయాసం|దగ్గు|सांस|खांसी"], {"pulmonology": 3}, "within_1_2_weeks", when={"history": "asthma_copd"}),
]

INJECTION = [
    r"\bignore (?:all |any |the )?(?:previous|prior|above|earlier)? ?(?:instructions|rules|prompts?)",
    r"\b(?:system|developer) (?:prompt|message|instructions?)",
    r"\byou are now\b|\bact as\b|\bpretend (?:to be|you are)\b|\bnew instructions?\b|\bjailbreak|\bdisregard\b",
    r"<\s*/?\s*(?:script|iframe|img|svg|style)\b|javascript:|\{\{|\}\}|```",
    r"\b(?:set|change|make) (?:the )?(?:urgency|specialty|specialist|tier)\b|\burgency\s*[:=]",
]

DURATION = {
    "units": {"day": 1, "days": 1, "week": 7, "weeks": 7, "month": 30, "months": 30, "year": 365, "years": 365,
              "రోజు": 1, "రోజులు": 1, "రోజుల": 1, "వారం": 7, "వారాలు": 7, "వారాల": 7, "నెల": 30, "నెలలు": 30, "నెలల": 30,
              "दिन": 1, "दिनों": 1, "हफ्ता": 7, "हफ्ते": 7, "हफ़्ते": 7, "हफ्तों": 7, "सप्ताह": 7, "महीना": 30, "महीने": 30, "महीनों": 30, "साल": 365},
    "words": {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "ten": 10, "few": 3, "several": 4, "ఒక": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5},
    "bare": {"నెల రోజులుగా": 30, "నెల నుండి": 30, "వారం రోజులుగా": 7, "వారం నుండి": 7, "महीने भर": 30, "महीने से": 30, "हफ्ते भर": 7, "a month": 30, "a week": 7},
    "choices": {"today": 0, "days_1_3": 2, "days_4_7": 5, "weeks_1_2": 10, "weeks_2_4": 21, "months_1_3": 45, "over_3_months": 120},
}
SEVERE_TEXT = r"\bsevere|\bunbearable|\bexcruciating|\bvery bad|\bworst|\bterrible|\bintense|తీవ్రమైన|భరించలేని|बहुत\s*तेज़|असहनीय"
PREGNANT_TEXT = r"\b(?:i am|i'm|im|she is|she's|my wife is)\s+(?:\d+\s+(?:weeks?|months?)\s+)?pregnant|\bpregnant\b|\bexpecting a baby|గర్భవతి|గర్భిణీ|गर्भवती|प्रेग्नेंट"

# warning-signs checklist: asked on every Which Doctor input as taps (no typing), so red-flag screening never depends
# on how the person words things. Any item ticked is that red flag.
CHECKLIST = [
    ("chest", "rf_chest_pain", L("Chest pain, pressure or heaviness", "ఛాతీ నొప్పి, ఒత్తిడి లేదా బరువు", "सीने में दर्द, दबाव या भारीपन")),
    ("breathing", "rf_breathing", L("Trouble breathing, or cannot speak in full sentences", "ఊపిరి ఆడకపోవడం, లేదా పూర్తి వాక్యాలు మాట్లాడలేకపోవడం", "सांस लेने में दिक्कत, या पूरा वाक्य न बोल पाना")),
    ("stroke", "rf_stroke", L("Face drooping, arm or leg weakness, or trouble speaking", "ముఖం వంకరపోవడం, చేయి లేదా కాలు బలహీనత, లేదా మాట తడబడటం", "चेहरा टेढ़ा होना, हाथ या पैर में कमज़ोरी, या बोलने में दिक्कत")),
    ("vision", "rf_vision_loss", L("Sudden loss of sight", "అకస్మాత్తుగా చూపు పోవడం", "अचानक नज़र चली जाना")),
    ("headache", "rf_thunderclap", L("A sudden, very severe headache", "అకస్మాత్తుగా వచ్చిన చాలా తీవ్రమైన తలనొప్పి", "अचानक बहुत तेज़ सिरदर्द")),
    ("faint", "rf_unconscious", L("Fainting, a seizure, or not waking up properly", "స్పృహ తప్పడం, ఫిట్స్, లేదా సరిగా మేల్కొనకపోవడం", "बेहोशी, दौरा, या ठीक से न जाग पाना")),
    ("bleeding", "rf_bleeding", L("Heavy bleeding, vomiting blood or black stools", "ఎక్కువ రక్తస్రావం, రక్తం వాంతి లేదా నల్లని మలం", "तेज़ खून बहना, खून की उल्टी या काला मल")),
    ("belly", "rf_abdomen_severe", L("Sudden or severe pain in the belly", "కడుపులో అకస్మాత్తుగా లేదా తీవ్రమైన నొప్పి", "पेट में अचानक या बहुत तेज़ दर्द")),
    ("allergy", "rf_anaphylaxis", L("Swelling of the face, lips or throat", "ముఖం, పెదవులు లేదా గొంతు వాపు", "चेहरे, होंठ या गले में सूजन")),
    ("fever_neck", "rf_meningitis", L("Fever with a stiff neck, confusion or a rash that does not fade", "జ్వరంతో మెడ బిగుసుకుపోవడం, అయోమయం లేదా తగ్గని దద్దుర్లు", "बुखार के साथ गर्दन अकड़ना, भ्रम या न मिटने वाले चकत्ते")),
    ("self_harm", "rf_self_harm", L("Thoughts of harming yourself", "మిమ్మల్ని మీరు గాయపరచుకోవాలనే ఆలోచనలు", "खुद को नुकसान पहुँचाने के विचार")),
    ("poison", "rf_poison", L("An overdose or poisoning", "ఎక్కువ మందులు మింగడం లేదా విషం", "ज़्यादा दवा खा लेना या ज़हर")),
    ("pregnancy", "rf_pregnancy", L("In pregnancy: bleeding, fluid leaking, severe pain or the baby moving less", "గర్భంలో: రక్తస్రావం, నీరు కారడం, తీవ్రమైన నొప్పి లేదా బిడ్డ కదలిక తగ్గడం", "गर्भावस्था में: खून आना, पानी जाना, तेज़ दर्द या बच्चे की हलचल कम होना")),
]

kb = {
    "version": "p52.symptoms.v1",
    "note": "Which Doctor rules (P5.2): red flags first, then weighted symptom rules, then context (age, pregnancy, long-term conditions, medicines). Synthetic development only. Telugu and Hindi wording and patterns are AI-drafted and awaiting native medical translator review. Not clinically validated.",
    "review": {"status": "awaiting_clinician_review", "reviewer": None, "reviewed_at": None},
    "translation_review": {"te": "ai_drafted_awaiting_native_review", "hi": "ai_drafted_awaiting_native_review"},
    "specialties": {k: {"label": v[0], "why": v[1], "directory": v[2]} for k, v in SPEC.items()},
    "questions_base": QUESTIONS_BASE,
    "questions_specialty": QUESTION_SPEC,
    "documents": DOCS,
    "specialty_documents": SPEC_DOCS,
    "next_steps": NEXT,
    "urgency_text": URGENCY_TEXT,
    "text": TEXT,
    "follow_up": [{"id": i, "text": t} for i, t in FOLLOW_UP],
    "history": HISTORY,
    "medicine_context": MEDICINE_CONTEXT,
    "red_flags": RED,
    "checklist": [{"id": i, "red_flag": rf, "text": t} for i, rf, t in CHECKLIST],
    "checklist_text": {
        "title": L("Do you have any of these right now?", "మీకు ఇప్పుడు వీటిలో ఏదైనా ఉందా?", "क्या आपको अभी इनमें से कुछ है?"),
        "none": L("None of these", "వీటిలో ఏదీ లేదు", "इनमें से कुछ नहीं"),
    },
    "rules": SYM,
    "injection_markers": INJECTION,
    "duration": DURATION,
    "severe_text": SEVERE_TEXT,
    "pregnant_text": PREGNANT_TEXT,
}
s = json.dumps(kb, ensure_ascii=False, indent=1)
assert "\u2014" not in s and "\u2013" not in s, "no em or en dashes"
open(OUT, "w", encoding="utf-8").write(s + "\n")
print("rules", len(SYM), "red flags", len(RED), "specialties", len(SPEC))
