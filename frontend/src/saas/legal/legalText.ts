// WS2 (owner UAT 2026-12-31, N2.1 and N2.2; owner decision D4): the six MedBridge policies shown from the footer of
// the home page, every sign-in screen and the doctor and clinic forms: Terms and Conditions, Privacy Policy,
// Cancellation and Refund Policy, Contact Us, Grievance Redressal, and Account and Data Deletion Policy.
// * English is the full text and the reference. Telugu and Hindi show a short summary of each policy (written with AI
//   help, marked for a native speaker's review) above the English text.
// * Every page shows "Draft under legal review" until counsel signs off (D4). Points only the owner can give are
//   written as [OWNER TO FILL: ...]; points counsel must decide are written as [COUNSEL TO CONFIRM: ...]. Nothing
//   here claims that MedBridge meets a law, standard or certification. The open questions are listed in
//   uat-prod/ws2/POLICIES-FOR-COUNSEL.md and in the review copies under docs/legal/ (made from this file by
//   scripts/legal-drafts.ts; legal.test.ts fails when a copy is out of date).
// * Each sentence about the product describes how MedBridge behaves today (the earlier Terms of Use and Privacy
//   Notice of 2026-12-18, the delete and export flows, the AI features). No em or en dash; dates in words on screen.
import { type Lang, pick, type T3 } from "../shell/i18n";

export type LegalDoc = "terms" | "privacy" | "refund" | "contact" | "grievance" | "deletion";
/** The footer order (owner UAT 2026-12-31 item 2). */
export const LEGAL_DOCS: readonly LegalDoc[] = ["terms", "privacy", "refund", "contact", "grievance", "deletion"];

export interface LegalSection {
  id: string;
  /** The heading (English). */
  h: string;
  /** The paragraphs (English; the reference text). */
  p: readonly string[];
}
export interface LegalText {
  title: T3;
  /** One short paragraph: in English the opening line; in Telugu and Hindi the summary of the whole policy. */
  summary: T3;
  sections: readonly LegalSection[];
}

/** The date the six drafts were last changed (shown in words, the same day in every language). */
export const LEGAL_VERSION = "2026-12-31";
export const UPDATED: T3 = ["Last updated: 31 December 2026", "చివరిగా మార్చిన తేదీ: 31 డిసెంబర్ 2026", "पिछला बदलाव: 31 दिसंबर 2026"];
/** Owner decision D4: shown on every policy page until counsel signs off. */
export const DRAFT_STATUS: T3 = ["Draft under legal review", "ముసాయిదా, న్యాయ సమీక్షలో ఉంది", "मसौदा, कानूनी समीक्षा में"];
export const DRAFT_STATUS_LINE: T3 = [
  "This policy is a draft under legal review. It may change before MedBridge is offered commercially.",
  "ఈ విధానం న్యాయ సమీక్షలో ఉన్న ముసాయిదా. MedBridge వాణిజ్యపరంగా అందించే ముందు ఇది మారవచ్చు.",
  "यह नीति कानूनी समीक्षा में एक मसौदा है। MedBridge के व्यावसायिक रूप से शुरू होने से पहले यह बदल सकती है।",
];
/** Telugu and Hindi only: the summary is not the policy; the English text below is. */
export const SUMMARY_NOTE: T3 = [
  "",
  "ఇది సారాంశం మాత్రమే, AI సహాయంతో రాసింది, స్థానిక భాష నిపుణుల సమీక్ష కోసం వేచి ఉంది. పూర్తి విధానం కింద ఇంగ్లీష్‌లో ఉంది, అదే ప్రామాణికం.",
  "यह केवल सारांश है, AI की मदद से लिखा गया है और मूल भाषी समीक्षा की प्रतीक्षा में है। पूरी नीति नीचे अंग्रेज़ी में है, वही मानक है।",
];

const GRIEVANCE_OFFICER = "[OWNER TO FILL: name of the Grievance Officer]";
const GRIEVANCE_EMAIL = "[OWNER TO FILL: grievance email address]";
const SUPPORT_EMAIL = "[OWNER TO FILL: support email address]";
const POSTAL = "[OWNER TO FILL: registered postal address in India]";
const OPERATOR = "[OWNER TO FILL: legal name of the operator of MedBridge, its form (for example a private limited company) and its registration number]";

export const TERMS: LegalText = {
  title: ["Terms and Conditions", "నిబంధనలు మరియు షరతులు", "नियम और शर्तें"],
  summary: [
    "These terms explain how you may use MedBridge. By creating an account or signing in, you agree to them.",
    "MedBridgeను మీరు ఎలా ఉపయోగించవచ్చో ఈ నిబంధనలు వివరిస్తాయి. MedBridge ఆరోగ్య రికార్డులు, సందర్శనలు, కుటుంబ సంరక్షణకు సహాయం చేస్తుంది. ఇది డాక్టర్‌కు బదులు కాదు, అత్యవసర సేవ కాదు. AI ఫీచర్లు వివరణలు మాత్రమే ఇస్తాయి, రోగనిర్ధారణ చేయవు, మందులు సూచించవు. ప్రిస్క్రిప్షన్లు నమోదైన డాక్టర్ మాత్రమే సంతకం చేస్తారు. చెల్లింపులు ఇంకా ప్రారంభం కాలేదు.",
    "ये शर्तें बताती हैं कि आप MedBridge का उपयोग कैसे कर सकते हैं। MedBridge स्वास्थ्य रिकॉर्ड, मुलाक़ात और परिवार की देखभाल में मदद करता है। यह डॉक्टर की जगह नहीं है और आपातकालीन सेवा नहीं है। AI सुविधाएँ केवल समझाती हैं, बीमारी तय नहीं करतीं और दवा नहीं लिखतीं। पर्चे पर केवल पंजीकृत डॉक्टर हस्ताक्षर करते हैं। भुगतान अभी शुरू नहीं हुए हैं।",
  ],
  sections: [
    {
      id: "who",
      h: "Who we are",
      p: [
        `MedBridge is operated by ${OPERATOR}, with its registered office at ${POSTAL} ("MedBridge", "we", "us").`,
        "In these terms, \"you\" means the person using MedBridge: a patient, a family member looking after someone, a doctor, or a member of a clinic's staff.",
      ],
    },
    {
      id: "what",
      h: "What MedBridge is",
      p: [
        "MedBridge is a health software service. It helps patients and families keep health records in one place, book visits with clinics, share records with the family members and doctors they choose, and understand their reports. It helps doctors and clinics run their day, write notes and sign prescriptions.",
        "MedBridge is not a hospital, a clinic or a medical practitioner. MedBridge explains health information and does not replace a doctor. Medical advice, diagnosis and treatment come only from the doctor you consult.",
        "[COUNSEL TO CONFIRM: whether MedBridge is an intermediary under the Information Technology Act, 2000 for content that doctors, clinics and patients add, and the wording that follows from that.]",
      ],
    },
    {
      id: "emergency",
      h: "Not for emergencies",
      p: [
        "MedBridge is not an emergency service. If you or someone near you needs urgent help, call your local emergency number or go to the nearest hospital straight away. Do not wait for a reply in MedBridge.",
      ],
    },
    {
      id: "eligibility",
      h: "Who can use MedBridge",
      p: [
        "You must be 18 or older to hold your own account. A parent or guardian can look after a profile for a child, and a family member can look after a profile for an adult who has agreed to it.",
        "[COUNSEL TO CONFIRM: the age rule and the consent of a parent or lawful guardian for children's data under the Digital Personal Data Protection Act, 2023 and its Rules.]",
      ],
    },
    {
      id: "account",
      h: "Your account",
      p: [
        "You sign in with Google or with a one-time code sent to your email. Doctors, clinic staff and our own team also enter a second code before they can open any patient's records.",
        "Keep your sign-in codes to yourself. If you think someone else used your account, sign out of your other devices from your profile and tell us at the contact details on the Contact Us page.",
        "The details you give us must be true and your own. Doctors must give their real medical registration, which our team checks before the doctor can see patients.",
      ],
    },
    {
      id: "ai",
      h: "AI features",
      p: [
        "Some MedBridge features use artificial intelligence: answers to general health questions in Ask MedBridge, plain-language explanations of report values, and drafts of visit notes that a doctor asks for.",
        "AI features give explanations, not a diagnosis. They do not prescribe medicines or doses, and no AI output is ever a prescription. An AI answer can be incomplete or wrong; check anything important with your doctor.",
        "For doctors: an AI draft is only a draft. The doctor reads, corrects and signs every note and prescription and stays responsible for it. The AI Medical Scribe is used only after the patient agrees.",
        "We follow the limits of the Telemedicine Practice Guidelines of India (2020): AI and other software may support a registered medical practitioner but may not counsel patients or prescribe medicines on their own. [COUNSEL TO CONFIRM: the current version of the guidelines and any later rules that apply to AI in health care.]",
      ],
    },
    {
      id: "consultations",
      h: "Consultations",
      p: [
        "Doctors who see patients through MedBridge are registered medical practitioners checked by our team. They are responsible for their own medical advice, notes and prescriptions. [COUNSEL TO CONFIRM: whether doctors are independent of MedBridge or engaged by it, and the wording of this paragraph.]",
        "Online consultations follow the Telemedicine Practice Guidelines (2020). A doctor may decide that you need to be seen in person, and may decline to prescribe online.",
        "Visit times, places and fees are set by each clinic or doctor. Booking, changing and cancelling visits are explained in the Cancellation and Refund Policy.",
      ],
    },
    {
      id: "subscriptions",
      h: "Subscriptions and payments",
      p: [
        "Payments are not active in MedBridge yet. Nobody is charged through MedBridge today, and any price shown is indicative only.",
        "Before any paid plan, subscription or online consultation fee starts, we will publish its price, what it includes, how it renews and how to cancel it, and we will ask for your agreement before the first charge. [OWNER TO FILL: payment provider, plans and prices, when payments are activated.] [COUNSEL TO CONFIRM: consumer protection terms for subscriptions and automatic renewal.]",
      ],
    },
    {
      id: "use",
      h: "Using MedBridge fairly",
      p: [
        "Use MedBridge only for yourself, the people you look after, or your own patients. Do not open records you were not given, upload harmful files, copy MedBridge, or try to break or overload it.",
        "Do not use MedBridge to share content that is unlawful or that breaks someone else's privacy. We may remove such content and suspend an account that breaks these terms, as the law allows.",
      ],
    },
    {
      id: "data",
      h: "Your records and your data",
      p: [
        "Your health records belong to you. How we keep, protect and share them is explained in the Privacy Policy, and how to delete them in the Account and Data Deletion Policy.",
      ],
    },
    {
      id: "limits",
      h: "When things go wrong",
      p: [
        "We work to keep MedBridge available and correct, but it may sometimes be slow, unavailable or wrong.",
        "[COUNSEL TO CONFIRM: the limitation of liability, the indemnity, and any warranty disclaimer, within what Indian law allows for a health service offered to consumers.]",
      ],
    },
    {
      id: "law",
      h: "Law and disputes",
      p: [
        "These terms are governed by the laws of India. [COUNSEL TO CONFIRM: the courts with jurisdiction and whether disputes go first to the grievance process and then to mediation or arbitration.]",
        "If you have a complaint, please use the Grievance Redressal page first; we answer within the times stated there.",
      ],
    },
    {
      id: "changes",
      h: "Changes to these terms",
      p: [
        "We may update these terms. The new date is shown at the top, and we tell you in MedBridge before an important change applies.",
      ],
    },
  ],
};

export const PRIVACY: LegalText = {
  title: ["Privacy Policy", "గోప్యతా విధానం", "गोपनीयता नीति"],
  summary: [
    "This policy explains, in plain words, what personal and health information MedBridge keeps, why, who can see it, how long we keep it and the choices you have.",
    "MedBridge ఏ వ్యక్తిగత, ఆరోగ్య సమాచారం ఉంచుతుంది, ఎందుకు, ఎవరు చూడగలరు, ఎంతకాలం ఉంచుతాం అనేది ఈ విధానం వివరిస్తుంది. మేము మీ సమాచారాన్ని అమ్మము, ప్రకటనలు చూపించము. మీరు అనుమతించిన కుటుంబ సభ్యులు, డాక్టర్లు మాత్రమే మీ రికార్డులు చూస్తారు. మీరు మీ రికార్డులను డౌన్‌లోడ్ చేయవచ్చు, సరిచేయవచ్చు, తొలగించవచ్చు, అనుమతిని వెనక్కి తీసుకోవచ్చు.",
    "MedBridge कौन सी निजी और स्वास्थ्य जानकारी रखता है, क्यों, कौन देख सकता है और कितने समय तक रखते हैं, यह नीति यही बताती है। हम आपकी जानकारी नहीं बेचते और विज्ञापन नहीं दिखाते। आपके रिकॉर्ड सिर्फ़ आपकी अनुमति वाले परिवारजन और डॉक्टर देखते हैं। आप अपने रिकॉर्ड डाउनलोड कर सकते हैं, सुधार सकते हैं, हटा सकते हैं और अनुमति वापस ले सकते हैं।",
  ],
  sections: [
    {
      id: "fiduciary",
      h: "Who is responsible for your data",
      p: [
        `${OPERATOR} decides why and how your personal data is processed in MedBridge (the Data Fiduciary under the Digital Personal Data Protection Act, 2023). [COUNSEL TO CONFIRM: when a clinic adds its own patients' records, whether the clinic or MedBridge is the Data Fiduciary for those records, and how this policy should say it.]`,
        `Questions about your data go to our Grievance Officer: ${GRIEVANCE_OFFICER}, ${GRIEVANCE_EMAIL}.`,
      ],
    },
    {
      id: "keep",
      h: "What we keep",
      p: [
        "Account details: your name, email, language, the way you sign in, and for doctors their medical registration.",
        "Health records you or your doctor add: reports and their values, medicines, visits, visit notes and prescriptions, and the profiles of the family members you look after.",
        "Activity: when you sign in, and every time someone opens a patient's records, so that you can see it on your Privacy page.",
        "Photos and PDFs of reports and prescriptions are read on your own device; the file is not uploaded. Only the values you check and save are kept.",
      ],
    },
    {
      id: "why",
      h: "Why we keep it",
      p: [
        "Only to run MedBridge for you: to show your records on the devices you sign in on, to book and run visits, to send the reminders and emails you asked for, and to keep MedBridge safe and stop misuse.",
        "We process your health data on the basis of your consent, which you give when you create your account and when you share records. You can withdraw a consent at any time from Privacy in your profile; this does not undo what was done before. [COUNSEL TO CONFIRM: the consent notice and the legitimate uses relied on under the Digital Personal Data Protection Act, 2023 and its Rules.]",
      ],
    },
    {
      id: "who",
      h: "Who can see your records",
      p: [
        "You, and the people whose profiles you look after. Family members see only what you chose to share. A doctor sees your records only for a visit you booked or a permission you gave, and only for a limited time.",
        "Our own team cannot open your health records in ordinary work. Each time someone opens your records, it is listed on your Privacy page.",
      ],
    },
    {
      id: "ai",
      h: "AI features",
      p: [
        "Your name and your health records are not sent to any AI service. Ask MedBridge answers general health questions from a medical reference library, sometimes written with help from an AI model. When you look up a medicine, only the medicine name is sent to public medicine websites, never who takes it.",
        "The AI Medical Scribe is used only after the patient agrees, and the doctor checks and signs every note. [COUNSEL TO CONFIRM: before any AI service outside MedBridge receives health data, the consent wording and the contract with that service.]",
      ],
    },
    {
      id: "share",
      h: "Sharing and service providers",
      p: [
        "We do not sell your information and we do not show advertising.",
        "We use service providers to run MedBridge: hosting and database, email delivery, Google sign-in for people who choose it, and a bot check on sign-up. They may handle your information only to provide that service to us. [OWNER TO FILL: the list of service providers and the countries where data is stored.] [COUNSEL TO CONFIRM: transfer of personal data outside India and the wording required.]",
        "We share information with a public authority only when the law requires it.",
      ],
    },
    {
      id: "protect",
      h: "How it is protected",
      p: [
        "Names, notes and doctors' notes are stored locked with a secret key. Doctors, clinic staff and admins sign in with an extra code. Important actions are written in an activity log that nobody can change.",
        "If a personal data breach happens, we will inform the people affected and the authorities as the law requires. [COUNSEL TO CONFIRM: breach notice timelines under the Digital Personal Data Protection Rules and the CERT-In directions.]",
      ],
    },
    {
      id: "retention",
      h: "How long we keep it",
      p: [
        "We keep your records while your account is open. When you delete your account, your data is removed as explained in the Account and Data Deletion Policy, except records that the law or a clinic must keep.",
        "[COUNSEL TO CONFIRM: retention periods for clinical records, prescriptions, activity logs and backups, and the period after which an inactive account is erased.]",
      ],
    },
    {
      id: "rights",
      h: "Your rights and choices",
      p: [
        "From Privacy in your profile you can download all your records, see who opened them, correct them, withdraw a consent, and delete parts of your records, one person, or your whole account.",
        "You can also ask us for a summary of the data we hold about you, name someone to act for you if you die or cannot act, and make a complaint through the Grievance Redressal page. If you are not satisfied with our answer, you may complain to the Data Protection Board of India. [COUNSEL TO CONFIRM: how each right under the Digital Personal Data Protection Act, 2023 and its Rules is offered, and the response times.]",
      ],
    },
    {
      id: "device",
      h: "On your device",
      p: [
        "MedBridge remembers your language and a few settings on this device. Your sign-in is kept in a secure cookie, and signing out ends it. We do not use advertising or tracking cookies.",
      ],
    },
    {
      id: "children",
      h: "Children and family profiles",
      p: [
        "A parent or lawful guardian can look after a profile for a child, and a family member for an adult without a phone who agrees to it. Each person's records are kept apart.",
      ],
    },
    {
      id: "changes",
      h: "Changes to this policy",
      p: ["When this policy changes, the new date is shown at the top, and we tell you in MedBridge before an important change applies."],
    },
  ],
};

export const REFUND: LegalText = {
  title: ["Cancellation and Refund Policy", "రద్దు మరియు రీఫండ్ విధానం", "रद्दीकरण और रिफ़ंड नीति"],
  summary: [
    "This policy explains how to cancel visits and, once payments start, subscriptions, and when money is refunded.",
    "సందర్శనలను ఎలా రద్దు చేయాలో, చెల్లింపులు మొదలైన తర్వాత సభ్యత్వాలను ఎలా రద్దు చేయాలో, డబ్బు ఎప్పుడు తిరిగి ఇస్తామో ఈ విధానం వివరిస్తుంది. ప్రస్తుతం MedBridgeలో చెల్లింపులు లేవు, కాబట్టి ఎవరి నుంచీ డబ్బు తీసుకోవడం లేదు. మీరు మీ సందర్శనలను MedBridgeలో ఉచితంగా రద్దు చేయవచ్చు లేదా మార్చవచ్చు.",
    "यह नीति बताती है कि मुलाक़ात और, भुगतान शुरू होने के बाद, सदस्यता कैसे रद्द करें और पैसा कब वापस मिलता है। अभी MedBridge में भुगतान नहीं होते, इसलिए किसी से पैसा नहीं लिया जाता। आप अपनी मुलाक़ात MedBridge में बिना शुल्क रद्द कर सकते हैं या बदल सकते हैं।",
  ],
  sections: [
    {
      id: "now",
      h: "Today: no payments",
      p: [
        "Payments are not active in MedBridge yet. Nobody is charged through MedBridge, so there is nothing to refund today.",
      ],
    },
    {
      id: "visits",
      h: "Cancelling or changing a visit",
      p: [
        "You can cancel or change a booked visit from Visits in MedBridge. Please cancel as early as you can so that someone else can take the time.",
        "A clinic or doctor may also cancel or move a visit; MedBridge tells you, and you can book another time.",
        "Any fee for a visit paid directly to a clinic is refunded by that clinic under its own policy.",
      ],
    },
    {
      id: "paid",
      h: "When payments start",
      p: [
        "Before any paid consultation or subscription starts, this policy will say: how to cancel a subscription and when the cancellation takes effect; whether a consultation fee is refunded when you cancel, when the doctor cancels, or when a consultation cannot take place for a technical reason; how long a refund takes and how it is paid back.",
        "[OWNER TO FILL: cancellation windows, refund amounts and refund timelines.] [COUNSEL TO CONFIRM: the Consumer Protection Act, 2019 and the Consumer Protection (E-Commerce) Rules, 2020, and the payment provider's rules.]",
      ],
    },
    {
      id: "contact",
      h: "Questions",
      p: [`For a question about a cancellation or a refund, write to ${SUPPORT_EMAIL}. If you are not satisfied with our answer, use the Grievance Redressal page.`],
    },
  ],
};

export const CONTACT: LegalText = {
  title: ["Contact Us", "మమ్మల్ని సంప్రదించండి", "संपर्क करें"],
  summary: [
    "How to reach MedBridge for help with your account, your records or a question about these policies.",
    "మీ ఖాతా, మీ రికార్డులు లేదా ఈ విధానాల గురించి సహాయం కోసం MedBridgeను ఎలా సంప్రదించాలో ఇక్కడ ఉంది. అత్యవసర పరిస్థితిలో MedBridgeకు రాయకండి, మీ స్థానిక అత్యవసర నంబర్‌కు కాల్ చేయండి.",
    "अपने खाते, अपने रिकॉर्ड या इन नीतियों के बारे में मदद के लिए MedBridge से कैसे संपर्क करें, यह यहाँ है। आपात स्थिति में MedBridge को न लिखें, अपने स्थानीय आपातकालीन नंबर पर कॉल करें।",
  ],
  sections: [
    {
      id: "help",
      h: "Help with MedBridge",
      p: [
        `Email: ${SUPPORT_EMAIL}`,
        "[OWNER TO FILL: support phone number, if any, and the days and hours when support answers, in India time.]",
        "Please do not send health details by email unless we ask for them. We will never ask for your sign-in code.",
      ],
    },
    {
      id: "post",
      h: "Postal address",
      p: [`${OPERATOR}`, POSTAL],
    },
    {
      id: "complaints",
      h: "Complaints",
      p: ["For a complaint, including about your personal data, please use the Grievance Redressal page so that it is tracked and answered within the stated times."],
    },
    {
      id: "emergency",
      h: "Emergencies",
      p: ["MedBridge is not an emergency service. In an emergency call your local emergency number."],
    },
  ],
};

export const GRIEVANCE: LegalText = {
  title: ["Grievance Redressal", "ఫిర్యాదుల పరిష్కారం", "शिकायत निवारण"],
  summary: [
    "How to make a complaint about MedBridge, including about content or your personal data, and how quickly we answer.",
    "MedBridge గురించి, కంటెంట్ లేదా మీ వ్యక్తిగత డేటా గురించి ఫిర్యాదు ఎలా చేయాలో, మేము ఎంత త్వరగా స్పందిస్తామో ఇక్కడ ఉంది. మా ఫిర్యాదుల అధికారికి ఈమెయిల్ లేదా పోస్ట్ ద్వారా రాయవచ్చు. మా సమాధానంతో మీకు సంతృప్తి లేకపోతే, భారత డేటా రక్షణ బోర్డుకు ఫిర్యాదు చేయవచ్చు.",
    "MedBridge के बारे में, किसी सामग्री या अपने निजी डेटा के बारे में शिकायत कैसे करें और हम कितनी जल्दी जवाब देते हैं, यह यहाँ है। आप हमारे शिकायत अधिकारी को ईमेल या डाक से लिख सकते हैं। हमारे जवाब से संतुष्ट न हों, तो भारत के डेटा संरक्षण बोर्ड में शिकायत कर सकते हैं।",
  ],
  sections: [
    {
      id: "officer",
      h: "Grievance Officer",
      p: [
        `Name: ${GRIEVANCE_OFFICER}`,
        `Email: ${GRIEVANCE_EMAIL}`,
        `Address: ${POSTAL}`,
        "[OWNER TO FILL: designation of the Grievance Officer and a phone number, if any.]",
      ],
    },
    {
      id: "how",
      h: "How to complain",
      p: [
        "Write to the Grievance Officer with your name, the email you use in MedBridge, what happened and what you would like us to do. Please do not include health details we do not need.",
        "We send you an acknowledgement with a reference so that you can follow your complaint.",
      ],
    },
    {
      id: "times",
      h: "How quickly we answer",
      p: [
        "[OWNER TO FILL: response times. COUNSEL TO CONFIRM: the times required by the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021 (acknowledgement and resolution of complaints, and faster removal of certain content) and by the Digital Personal Data Protection Rules for complaints about personal data.]",
      ],
    },
    {
      id: "board",
      h: "If you are not satisfied",
      p: [
        "If you are not satisfied with our answer to a complaint about your personal data, you may complain to the Data Protection Board of India after using this process. [COUNSEL TO CONFIRM: other forums, such as consumer commissions, and the wording.]",
      ],
    },
  ],
};

export const DELETION: LegalText = {
  title: ["Account and Data Deletion Policy", "ఖాతా మరియు డేటా తొలగింపు విధానం", "खाता और डेटा हटाने की नीति"],
  summary: [
    "How to download your data, delete parts of it or close your account, and what MedBridge may have to keep.",
    "మీ డేటాను ఎలా డౌన్‌లోడ్ చేయాలో, అందులో కొంత భాగాన్ని లేదా మొత్తం ఖాతాను ఎలా తొలగించాలో, MedBridge ఏమి ఉంచాల్సి రావచ్చో ఇక్కడ ఉంది. మీ ప్రొఫైల్‌లోని గోప్యత నుంచే ఇవన్నీ చేయవచ్చు. చట్టం లేదా క్లినిక్ ఉంచాల్సిన రికార్డులు ఉంటే, తొలగించే ముందే MedBridge ప్రతిదాన్ని వివరిస్తుంది.",
    "अपना डेटा कैसे डाउनलोड करें, उसका कुछ हिस्सा या पूरा खाता कैसे हटाएँ और MedBridge को क्या रखना पड़ सकता है, यह यहाँ है। यह सब आप अपनी प्रोफ़ाइल में निजता से कर सकते हैं। अगर कानून या क्लिनिक को कोई रिकॉर्ड रखना हो, तो हटाने से पहले MedBridge हर एक के बारे में बताता है।",
  ],
  sections: [
    {
      id: "export",
      h: "Download your data first",
      p: ["From Privacy in your profile you can download all your records at any time, before or instead of deleting them."],
    },
    {
      id: "how",
      h: "How to delete",
      p: [
        "From Privacy in your profile you can delete parts of your records, the profile of one person you look after, or your whole account. MedBridge asks you to confirm before it deletes anything.",
        `If you cannot sign in, write to ${SUPPORT_EMAIL} from the email of your account and we will help you, after checking that the request is yours.`,
      ],
    },
    {
      id: "when",
      h: "What happens when you delete",
      p: [
        "Deleting is immediate in MedBridge: the deleted records no longer appear and nobody can open them.",
        "Records that a clinic or the law requires to be kept, such as a prescription a doctor signed, are not deleted at once. MedBridge explains each of those, and why, before you delete.",
        "Copies in our backups are removed when those backups expire. [COUNSEL TO CONFIRM: backup expiry period, retention periods for clinical records and activity logs, and the wording.]",
      ],
    },
    {
      id: "inactive",
      h: "Inactive accounts",
      p: ["[OWNER TO FILL AND COUNSEL TO CONFIRM: whether and when an account that has not been used is erased, and the notice we send before that under the Digital Personal Data Protection Rules.]"],
    },
    {
      id: "help",
      h: "Questions",
      p: ["For a question about deletion, use the Contact Us page, or the Grievance Redressal page for a complaint."],
    },
  ],
};

export const LEGAL: Readonly<Record<LegalDoc, LegalText>> = { terms: TERMS, privacy: PRIVACY, refund: REFUND, contact: CONTACT, grievance: GRIEVANCE, deletion: DELETION };

/** The small words around the policies (links, back, the other policies). */
export const LEGAL_UI = Object.freeze({
  terms: TERMS.title,
  privacy: PRIVACY.title,
  refund: REFUND.title,
  contact: CONTACT.title,
  grievance: GRIEVANCE.title,
  deletion: DELETION.title,
  legalHeading: ["Policies", "విధానాలు", "नीतियाँ"],
  backHome: ["Back to home", "హోమ్‌కు తిరిగి", "होम पर वापस"],
  contents: ["On this page", "ఈ పేజీలో", "इस पेज पर"],
  alsoRead: ["Also read", "ఇది కూడా చదవండి", "यह भी पढ़ें"],
  fullText: ["Full policy (English)", "పూర్తి విధానం (ఇంగ్లీష్)", "पूरी नीति (अंग्रेज़ी)"],
  termsSub: ["How you may use MedBridge", "MedBridge ను ఎలా ఉపయోగించవచ్చు", "MedBridge का उपयोग कैसे करें"],
  privacySub: ["What we keep, who sees it, your choices", "మేము ఏమి ఉంచుతాం, ఎవరు చూస్తారు, మీ ఎంపికలు", "हम क्या रखते हैं, कौन देखता है, आपके विकल्प"],
} satisfies Record<string, T3>);
export type LegalUiKey = keyof typeof LEGAL_UI;
export const lt = (lang: Lang, k: LegalUiKey): string => pick(LEGAL_UI[k], lang);
export const lp = (lang: Lang, t: T3): string => pick(t, lang);

/** The hash on the public page (welcome.html, and the site root in production) that opens each policy. */
export const LEGAL_HASH: Readonly<Record<LegalDoc, string>> = {
  terms: "#terms",
  privacy: "#privacy",
  refund: "#refund-policy",
  contact: "#contact",
  grievance: "#grievance",
  deletion: "#data-deletion",
};
/** The policy a page address opens, or null (any other hash is a section of the home page). */
export function legalFromHash(hash: string): LegalDoc | null {
  return LEGAL_DOCS.find((d) => LEGAL_HASH[d] === hash) ?? null;
}
/** The address of a policy, from any page of this site (the sign-in page, a workspace page, the home page). */
export function legalHref(doc: LegalDoc, base: string = import.meta.env?.BASE_URL ?? "/"): string {
  return `${base.endsWith("/") ? base : `${base}/`}welcome.html${LEGAL_HASH[doc]}`;
}
