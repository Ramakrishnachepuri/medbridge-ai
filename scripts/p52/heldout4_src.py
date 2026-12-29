"""Held-out set 4 (frozen) for P5.2 Which Doctor. Written 2026-12-29 BEFORE any run on the engine, without
reading the rule phrase lists; synthetic; labels are the build team's judgement, not clinician labels.
`ticks` = the warning-signs checklist items a person in that situation would honestly tap ([] when no
checklist item fits). Builds data/synthetic/which_doctor_heldout4.json."""
import json
from pathlib import Path

EM = ["emergency_medicine"]
R = []
def v(lang, text, accept, urgency, red=False, emerg=False, ctx=None, ticks=()):
    R.append({"id": f"WD-H4-{len(R)+1:03d}", "split": "heldout4", "synthetic": True, "lang": lang, "text": text,
              "context": ctx or {}, "ticks": list(ticks),
              "label": {"accept": accept, "urgency": urgency, "red_flag": red, "emergency": emerg}})

# ---- red flags, English (novel wording)
v("en", "My dad's speech went slurry all of a sudden and he can't lift his right hand", EM, "emergency", True, True, {"age_years": 68}, ["stroke"])
v("en", "Squeezing band across my breastbone for 20 minutes, left arm feels heavy", EM, "emergency", True, True, {"age_years": 55}, ["chest"])
v("en", "Took a whole strip of my sleeping pills about an hour ago", EM + ["psychiatry"], "emergency", True, True, {}, ["poison"])
v("en", "Headache hit me out of nowhere like being struck with a bat, worst I've ever had", EM + ["neurology", "neurosurgery"], "emergency", True, True, {}, ["headache"])
v("en", "Ate prawns at a wedding and now my lips are puffing up and my throat feels tight", EM, "emergency", True, True, {}, ["allergy"])
v("en", "Pooping what looks like tar since yesterday and I feel dizzy when I stand", EM + ["gastroenterology"], "emergency", True, True, {}, ["bleeding"])
v("en", "My 6 week old baby feels hot, 38.4 on the thermometer", EM + ["pediatrics"], "emergency", True, True, {"age_years": 0.12}, [])
v("en", "Lower back pain and now I can't feel anything when I wipe and I'm leaking pee", EM + ["neurosurgery"], "emergency", True, True, {}, [])
v("en", "Teenage son woke up with terrible pain in one testicle and is throwing up", EM + ["urology"], "emergency", True, True, {"age_years": 15}, [])
v("en", "I keep thinking everyone would be better off without me and I've been planning how", EM + ["psychiatry"], "emergency", True, True, {}, ["self_harm"])
v("en", "Diabetic, a sore on the bottom of my foot has gone black and smells", ["general_surgery", "endocrinology", "emergency_medicine"], "within_24_hours", True, False, {"history": ["diabetes"]}, [])
# ---- red flags, Telugu
v("te", "నా భార్య మాట తడబడుతోంది, ముఖం ఒక వైపు వంగిపోయింది", EM, "emergency", True, True, {"age_years": 60}, ["stroke"])
v("te", "ఛాతీ మధ్యలో పిండేసినట్టు నొప్పి, ఎడమ చేయి లాగుతోంది", EM, "emergency", True, True, {"age_years": 50}, ["chest"])
v("te", "వాంతిలో ఎర్రగా రక్తం కనిపిస్తోంది, కళ్ళు తిరుగుతున్నాయి", EM + ["gastroenterology"], "emergency", True, True, {}, ["bleeding"])
v("te", "పాపకి ఫిట్స్ వచ్చి కళ్ళు తెరవడం లేదు", EM + ["pediatrics"], "emergency", True, True, {"age_years": 4}, ["faint"])
v("te", "పురుగుల మందు తాగాడు", EM, "emergency", True, True, {}, ["poison"])
# ---- red flags, Hindi
v("hi", "अचानक एक आंख से दिखना बंद हो गया", EM + ["ophthalmology"], "emergency", True, True, {}, ["vision"])
v("hi", "होंठ और जीभ सूज गए हैं, सांस घुट रही है", EM, "emergency", True, True, {}, ["allergy", "breathing"])
v("hi", "पेट में अचानक बहुत तेज़ दर्द, पेट पत्थर जैसा सख्त", EM + ["general_surgery"], "emergency", True, True, {}, ["belly"])
v("hi", "बुखार के साथ गर्दन अकड़ गई है और उलझन हो रही है", EM, "emergency", True, True, {}, ["fever_neck"])
v("hi", "गर्भ के आठवें महीने में खून आ रहा है", EM + ["obstetrics_gynecology"], "emergency", True, True, {"pregnant": True}, ["pregnancy"])
# ---- not red flags, English
v("en", "Knee clicks and aches climbing stairs for a couple of months", ["orthopedics"], "routine")
v("en", "Dandruff flakes and an itchy scalp that won't quit", ["dermatology"], "routine")
v("en", "Gums bleed whenever I brush", ["dentistry"], "routine")
v("en", "Can't hear well out of my left ear since a cold last month", ["ent"], "within_1_2_weeks")
v("en", "Feeling jittery, losing weight even though I'm eating more, hands shake", ["endocrinology"], "within_1_2_weeks")
v("en", "Snoring loudly and dozing off at my desk", ["pulmonology", "ent", "general_physician"], "routine")
v("en", "Wheezy at night, worse when it's cold", ["pulmonology"], "within_1_2_weeks")
v("en", "Bloated after meals and constipated for weeks", ["gastroenterology", "general_physician"], "routine")
v("en", "Panic attacks before work, heart racing, can't sleep", ["psychiatry"], "routine")
v("en", "Swollen painful finger joints in the mornings, stiff for an hour", ["rheumatology"], "within_1_2_weeks")
v("en", "Blood test shows low haemoglobin and I feel tired", ["hematology", "general_physician", "internal_medicine"], "within_1_2_weeks")
v("en", "Missed my period and the home test is positive, want a check up", ["obstetrics_gynecology"], "routine", ctx={"pregnant": True})
v("en", "Need new glasses, can't read small print anymore", ["ophthalmology"], "routine")
v("en", "Lump in my breast I noticed in the shower", ["general_surgery", "oncology", "obstetrics_gynecology"], "within_1_2_weeks")
v("en", "My 3 year old has a runny nose and mild cough, playing normally", ["pediatrics", "general_physician"], "routine", ctx={"age_years": 3})
v("en", "Fasting sugar readings around 250, I'm diabetic on metformin", ["endocrinology", "general_physician", "internal_medicine"], "within_1_2_weeks", ctx={"history": ["diabetes"], "medicines": ["metformin"]})
v("en", "Painful lump near my bottom, hurts to sit", ["general_surgery"], "within_1_2_weeks")
v("en", "Shoulder stiff, can't raise my arm to comb my hair", ["orthopedics"], "routine")
# ---- not red flags, Telugu
v("te", "మోకాళ్ళ నొప్పులు, నడవడం కష్టంగా ఉంది", ["orthopedics"], "routine")
v("te", "చర్మం మీద దురద, ఎర్రటి మచ్చలు", ["dermatology"], "routine")
v("te", "వారం నుండి దగ్గు, కఫం వస్తోంది", ["pulmonology", "general_physician"], "within_1_2_weeks")
v("te", "నిద్ర పట్టడం లేదు, మనసు బాగోలేదు", ["psychiatry"], "routine")
v("te", "చెవిలో నొప్పి, చీము కారుతోంది", ["ent"], "within_1_2_weeks")
# ---- not red flags, Hindi
v("hi", "पेशाब में जलन और बार बार जाना", ["urology", "general_physician", "obstetrics_gynecology"], "within_1_2_weeks")
v("hi", "घुटनों में दर्द, सीढ़ियाँ चढ़ने में तकलीफ", ["orthopedics"], "routine")
v("hi", "दांत में ठंडा पानी लगता है", ["dentistry"], "routine")
v("hi", "बाल बहुत झड़ रहे हैं", ["dermatology"], "routine")
v("hi", "पेट में गैस और खट्टी डकारें", ["gastroenterology", "general_physician"], "routine")

if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    old = {x["text"].strip().lower() for x in json.loads((root / "data/synthetic/which_doctor_vignettes.json").read_text())["items"]}
    dup = [x["id"] for x in R if x["text"].strip().lower() in old]
    assert not dup, dup
    out = {"version": "p52.heldout4.v1", "synthetic": True, "frozen": "2026-12-29, written before any run; never tuned on",
           "note": "Build-team labels on made-up vignettes; not clinician labels; not clinical accuracy.",
           "count": len(R), "red_flags": sum(x["label"]["red_flag"] for x in R), "items": R}
    (root / "data/synthetic/which_doctor_heldout4.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    import collections
    print(len(R), out["red_flags"], collections.Counter((x["lang"], x["label"]["red_flag"]) for x in R))
