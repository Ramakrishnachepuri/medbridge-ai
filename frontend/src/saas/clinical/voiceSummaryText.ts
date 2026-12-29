// P5.V (6.9): the words of the doctor view of consented voice summaries in English, Telugu and Hindi. Telugu and
// Hindi are drafts a human reviewer checks before real use. No em or en dashes.
import type { T3 } from "../shell/i18n";

export const VS = Object.freeze({
  title: [
    "Voice summaries shared by the patient",
    "రోగి పంచుకున్న వాయిస్ సారాంశాలు",
    "मरीज़ के साझा किए वॉइस सारांश",
  ],
  lead: [
    "The patient said these in the Voice Health Assistant and agreed to share them. Information from the patient, not a diagnosis.",
    "రోగి వాయిస్ హెల్త్ అసిస్టెంట్‌లో ఇవి చెప్పి, పంచుకోవడానికి అంగీకరించారు. ఇది రోగి నుండి వచ్చిన సమాచారం, రోగ నిర్ధారణ కాదు.",
    "मरीज़ ने ये बातें वॉइस हेल्थ असिस्टेंट में कहीं और साझा करने की सहमति दी। यह मरीज़ की दी हुई जानकारी है, निदान नहीं।",
  ],
  open: ["Read summary", "సారాంశం చదవండి", "सारांश पढ़ें"],
  hide: ["Hide", "దాచండి", "छिपाएँ"],
  shared: ["Shared on {date}", "{date}న పంచుకున్నారు", "{date} को साझा किया"],
  failed: [
    "This summary could not be opened. Please try again.",
    "ఈ సారాంశం తెరవలేకపోయాము. దయచేసి మళ్ళీ ప్రయత్నించండి.",
    "यह सारांश खुल नहीं सका। कृपया फिर से कोशिश करें।",
  ],
} satisfies Record<string, T3>);
