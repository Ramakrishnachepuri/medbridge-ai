"""Account and appointment email (SAAS_EMAIL_SENDER = none | resend | capture). M10 Phase 3.

Content rule (owner, eval section 2): an email carries only a code or a link, how long it is valid, the
product name "MedBridge" and a "not you?" line. Never a doctor's name, a speciality, a reason for a visit,
a symptom, a medicine or any other health detail; appointment notices say only that there is an update
and when. Templates take a fixed set of parameters (TEMPLATE_PARAMS) and nothing else, so a caller cannot
slip a health detail in. Sender name: "MedBridge".

* resend: POST https://api.resend.com/emails with the key from RESEND_API_KEY (read at send time, never
  logged, never in an error or a repr). Resend Free allows 100 emails a day and 3,000 a month; the daily
  and monthly counters (mb_auth.email_quota, UTC days) stop sending before those limits and answer
  "email_busy". Appointment notices leave SAAS_EMAIL_AUTH_RESERVE sends a day for sign-in mail.
* capture: keeps messages in this process's memory for tests (dev/test only, flags.py).
* none: nothing is sent; a feature that needs email is off (flags.py refuses registration without one).

Outside prod only synthetic addresses (@example.test) are accepted, like every other adapter.

F0 (2026-12-28): the provider-specific delivery (the Resend HTTP call and its error mapping, the capture store) is
behind the MessageSender interface in providers/email_sender.py, with identical behaviour; templates, budgets,
refunds, audit rows and the shared client stay here.
"""

from __future__ import annotations

import logging
import os
import re
import threading
from dataclasses import dataclass, field

import httpx

from .db import tx
from .flags import Flags
from .providers.email_sender import CaptureSender, EmailUnavailable, ResendSender

log = logging.getLogger("medbridge.saas.mailer")
RESEND_URL = "https://api.resend.com/emails"
_ADDR = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_NOT_YOU = "If this was not you, you can ignore this email. Nobody can sign in with it unless they can read your email."
FOOTER = "\n\nMedBridge\nThis is an automatic message. Please do not reply."

_GOOGLE_EN = "This account also signs in with Continue with Google. You can keep using that instead; it does not need a new password."
_STAFF_EN = "Someone asked to reset the password of this MedBridge account. For your safety, this kind of account cannot be reset by email, so this email has no code."
_ASK_EN = {
    "staff": "Ask your clinic admin to reset your sign-in. They can send you a link to set a new password. After that you set up your authenticator app again.",
    "clinic_admin": "Ask another admin of your clinic or organisation to reset your sign-in. If there is no other admin, ask the MedBridge team. They can send you a link to set a new password. After that you set up your authenticator app again.",
    "platform_admin": "Ask another MedBridge platform admin to reset your sign-in from the Admin workspace (Members, Reset sign-in). If no other platform admin can help, the MedBridge owner follows the platform admin recovery procedure. After a reset you set a new password and set up your authenticator app again.",
    "platform_team": "Ask a MedBridge platform admin to reset your sign-in. They can send you a link to set a new password. After that you set up your authenticator app again.",
}
_STAFF_GOOGLE_EN = "If you use Continue with Google, it still works, always together with your authenticator app."
_STAFF_NOT_YOU_EN = "If this was not you, you can ignore this email. Nothing has changed on your account."
# M14: Telugu and Hindi versions of the recovery emails. TE and HI need a human translator review before real
# patients (owner rule; docs/handover/RECOVERY.md lists them).
_NOT_YOU_L = {
    "te": "ఇది మీరు కాకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి. మీ ఈమెయిల్ చదవగలిగితే తప్ప దీనితో ఎవరూ సైన్ ఇన్ చేయలేరు.",
    "hi": "अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें। आपका ईमेल पढ़े बिना इससे कोई साइन इन नहीं कर सकता।",
}
_GOOGLE_L = {
    "te": "ఈ ఖాతా Google తో కొనసాగండి ద్వారా కూడా సైన్ ఇన్ అవుతుంది. మీరు దాన్నే వాడవచ్చు; దానికి కొత్త పాస్‌వర్డ్ అవసరం లేదు.",
    "hi": "यह खाता Google से जारी रखें से भी साइन इन होता है। आप वही इस्तेमाल कर सकते हैं; उसके लिए नया पासवर्ड ज़रूरी नहीं है।",
}
_STAFF_L = {
    "te": "ఈ MedBridge ఖాతా పాస్‌వర్డ్ రీసెట్ చేయమని ఎవరో అడిగారు. మీ భద్రత కోసం, ఈ రకమైన ఖాతాను ఈమెయిల్‌తో రీసెట్ చేయలేము, అందుకే ఈ ఈమెయిల్‌లో కోడ్ లేదు.",
    "hi": "किसी ने इस MedBridge खाते का पासवर्ड रीसेट करने को कहा। आपकी सुरक्षा के लिए इस तरह का खाता ईमेल से रीसेट नहीं हो सकता, इसलिए इस ईमेल में कोई कोड नहीं है।",
}
_ASK_L = {
    "te": {
        "staff": "మీ సైన్ ఇన్ రీసెట్ చేయమని మీ క్లినిక్ అడ్మిన్‌ను అడగండి. కొత్త పాస్‌వర్డ్ పెట్టడానికి వారు మీకు లింక్ పంపగలరు. ఆ తర్వాత మీ ఆథెంటికేటర్ యాప్‌ను మళ్ళీ సెటప్ చేయాలి.",
        "clinic_admin": "మీ సైన్ ఇన్ రీసెట్ చేయమని మీ క్లినిక్ లేదా సంస్థలోని మరో అడ్మిన్‌ను అడగండి. వేరే అడ్మిన్ లేకపోతే, MedBridge బృందాన్ని అడగండి. కొత్త పాస్‌వర్డ్ పెట్టడానికి వారు మీకు లింక్ పంపగలరు. ఆ తర్వాత మీ ఆథెంటికేటర్ యాప్‌ను మళ్ళీ సెటప్ చేయాలి.",
        "platform_admin": "Admin వర్క్‌స్పేస్ నుండి (Members, Reset sign-in) మీ సైన్ ఇన్ రీసెట్ చేయమని మరో MedBridge ప్లాట్‌ఫామ్ అడ్మిన్‌ను అడగండి. వేరే ప్లాట్‌ఫామ్ అడ్మిన్ సహాయం చేయలేకపోతే, MedBridge యజమాని ప్లాట్‌ఫామ్ అడ్మిన్ రికవరీ విధానాన్ని పాటిస్తారు. రీసెట్ తర్వాత మీరు కొత్త పాస్‌వర్డ్ పెట్టి, మీ ఆథెంటికేటర్ యాప్‌ను మళ్ళీ సెటప్ చేయాలి.",
        "platform_team": "మీ సైన్ ఇన్ రీసెట్ చేయమని MedBridge ప్లాట్‌ఫామ్ అడ్మిన్‌ను అడగండి. కొత్త పాస్‌వర్డ్ పెట్టడానికి వారు మీకు లింక్ పంపగలరు. ఆ తర్వాత మీ ఆథెంటికేటర్ యాప్‌ను మళ్ళీ సెటప్ చేయాలి.",
    },
    "hi": {
        "staff": "अपने क्लिनिक एडमिन से अपना साइन इन रीसेट करने को कहें। वे नया पासवर्ड रखने के लिए आपको लिंक भेज सकते हैं। उसके बाद आप अपना ऑथेंटिकेटर ऐप फिर से सेट करें।",
        "clinic_admin": "अपने क्लिनिक या संगठन के किसी दूसरे एडमिन से अपना साइन इन रीसेट करने को कहें। अगर कोई दूसरा एडमिन नहीं है, तो MedBridge टीम से कहें। वे नया पासवर्ड रखने के लिए आपको लिंक भेज सकते हैं। उसके बाद आप अपना ऑथेंटिकेटर ऐप फिर से सेट करें।",
        "platform_admin": "Admin वर्कस्पेस से (Members, Reset sign-in) किसी दूसरे MedBridge प्लेटफ़ॉर्म एडमिन से अपना साइन इन रीसेट करने को कहें। अगर कोई दूसरा प्लेटफ़ॉर्म एडमिन मदद नहीं कर सकता, तो MedBridge के मालिक प्लेटफ़ॉर्म एडमिन रिकवरी प्रक्रिया अपनाते हैं। रीसेट के बाद आप नया पासवर्ड रखें और अपना ऑथेंटिकेटर ऐप फिर से सेट करें।",
        "platform_team": "किसी MedBridge प्लेटफ़ॉर्म एडमिन से अपना साइन इन रीसेट करने को कहें। वे नया पासवर्ड रखने के लिए आपको लिंक भेज सकते हैं। उसके बाद आप अपना ऑथेंटिकेटर ऐप फिर से सेट करें।",
    },
}
_STAFF_GOOGLE_L = {
    "te": "మీరు Google తో కొనసాగండి వాడితే, అది ఇంకా పనిచేస్తుంది, ఎప్పుడూ మీ ఆథెంటికేటర్ యాప్‌తో కలిపి.",
    "hi": "अगर आप Google से जारी रखें इस्तेमाल करते हैं, तो वह अब भी चलता है, हमेशा आपके ऑथेंटिकेटर ऐप के साथ।",
}
_STAFF_NOT_YOU_L = {
    "te": "ఇది మీరు కాకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి. మీ ఖాతాలో ఏమీ మారలేదు.",
    "hi": "अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें। आपके खाते में कुछ नहीं बदला है।",
}
_RESET_CODE_L = {
    "te": (
        "మీ MedBridge పాస్‌వర్డ్ రీసెట్ చేయండి",
        "మీ MedBridge పాస్‌వర్డ్ రీసెట్ కోడ్ {code}.\nలేదా ఇదే పరికరంలో ఈ లింక్ తెరవండి: {link}\nకోడ్ ఒక్కసారే పనిచేస్తుంది, {minutes} నిమిషాల్లో ముగుస్తుంది; లింక్ ఒక్కసారే పనిచేస్తుంది, {link_minutes} నిమిషాల్లో ముగుస్తుంది.",
        "మీరు పాస్‌వర్డ్ రీసెట్ అడగకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి. మీ పాస్‌వర్డ్ మారదు.",
    ),
    "hi": (
        "अपना MedBridge पासवर्ड रीसेट करें",
        "आपका MedBridge पासवर्ड रीसेट कोड {code} है।\nया इसी डिवाइस पर यह लिंक खोलें: {link}\nकोड एक बार चलता है और {minutes} मिनट में खत्म हो जाता है; लिंक एक बार चलता है और {link_minutes} मिनट में खत्म हो जाता है।",
        "अगर आपने पासवर्ड रीसेट नहीं माँगा, तो इस ईमेल को अनदेखा करें। आपका पासवर्ड वही रहेगा।",
    ),
}
_SIGNIN_SUBJECT_L = {"te": "మీ MedBridge సైన్ ఇన్ రీసెట్", "hi": "अपना MedBridge साइन इन रीसेट करें"}
CHANGES_L = {
    "te": {
        "password": "మీ పాస్‌వర్డ్ మార్చబడింది",
        "passkey_added": "పాస్‌కీ (వేలిముద్ర లేదా ముఖంతో సైన్ ఇన్) జోడించబడింది",
        "passkey_removed": "పాస్‌కీ తీసివేయబడింది",
        "google_linked": "సైన్ ఇన్ కోసం Google ఖాతా జోడించబడింది",
        "email_changed": "సైన్ ఇన్ ఈమెయిల్ చిరునామా మార్చబడింది",
        "recovered": "మీ ఖాతా రికవర్ చేయబడింది, అన్ని పరికరాల నుండి సైన్ అవుట్ చేయబడింది",
        "authenticator_removed": "ఆథెంటికేటర్ యాప్ తీసివేయబడింది",
        "staff_reset": "మీ క్లినిక్ అడ్మిన్ మీ సైన్ ఇన్ రీసెట్ చేశారు",
    },
    "hi": {
        "password": "आपका पासवर्ड बदला गया",
        "passkey_added": "एक पासकी (फ़िंगरप्रिंट या चेहरे से साइन इन) जोड़ी गई",
        "passkey_removed": "एक पासकी हटाई गई",
        "google_linked": "साइन इन के लिए एक Google खाता जोड़ा गया",
        "email_changed": "साइन इन का ईमेल पता बदला गया",
        "recovered": "आपका खाता रिकवर किया गया और सभी डिवाइस से साइन आउट किया गया",
        "authenticator_removed": "ऑथेंटिकेटर ऐप हटाया गया",
        "staff_reset": "आपके क्लिनिक एडमिन ने आपका साइन इन रीसेट किया",
    },
}
FOOTER_L = {
    "te": "\n\nMedBridge\nఇది ఆటోమేటిక్ సందేశం. దయచేసి జవాబు ఇవ్వకండి.",
    "hi": "\n\nMedBridge\nयह एक स्वचालित संदेश है। कृपया जवाब न दें।",
}

# template -> (subject, body); {name} placeholders only from TEMPLATE_PARAMS
TEMPLATES: dict[str, tuple[str, str]] = {
    "login_code": ("Your MedBridge sign-in code", "Your MedBridge sign-in code is {code}.\nIt works once and expires in {minutes} minutes.\n\n" + _NOT_YOU),
    "register_code": (
        "Confirm your email for MedBridge",
        "Your MedBridge confirmation code is {code}.\nOr open this link on the same device: {link}\nThe code works once and expires in {minutes} minutes; the link works once and expires in {link_minutes} minutes.\n\n"
        "If you did not create a MedBridge account, you can ignore this email.",
    ),
    "register_exists": (
        "Your MedBridge account",
        "Someone tried to create a MedBridge account with this email address. You already have an account.\n"
        'To sign in, open MedBridge: {link}\nIf you forgot your password, choose "Forgot password" there.\n\n' + _NOT_YOU,
    ),
    "invite": (
        "You are invited to MedBridge",
        "You are invited to create a MedBridge account.\nOpen this link to start: {link}\nThe invitation works once and expires in {days} days.\n\n"
        "If you did not expect this, you can ignore this email.",
    ),
    "application_approved": (
        "Your MedBridge application is approved",
        "Your application to join MedBridge as a {role} is approved.\nOpen this link to create your MedBridge sign-in with this email address (a password, or Continue with Google): {link}\n"
        "The link works once and expires in {days} days. After you sign in, accept the invitation waiting for you, then set up an authenticator app. You need it before any clinic screen opens.\n\n"
        "If you did not apply, you can ignore this email.",
    ),
    "application_approved_existing": (
        "Your MedBridge application is approved",
        "Your application to join MedBridge as a {role} is approved, and the role is now on your MedBridge account.\nSign in with this email address here: {link}\n"
        "Doctors and clinic admins set up an authenticator app at their next sign-in. You need it before any clinic screen opens.\n\n"
        "If you did not apply, you can ignore this email: the role does nothing until someone signs in with this address and its authenticator.",
    ),
    "reset_code": (
        "Reset your MedBridge password",
        "Your MedBridge password reset code is {code}.\nOr open this link on the same device: {link}\nThe code works once and expires in {minutes} minutes; the link works once and expires in {link_minutes} minutes.\n\n"
        "If you did not ask to reset your password, you can ignore this email. Your password stays the same.",
    ),
    # M14: an account that resets its own password by email gets the code and the link; one that signs in
    # with Google too is told it can keep using Google (no new password needed for that).
    "reset_code_google": (
        "Reset your MedBridge password",
        "Your MedBridge password reset code is {code}.\nOr open this link on the same device: {link}\nThe code works once and expires in {minutes} minutes; the link works once and expires in {link_minutes} minutes.\n\n"
        + _GOOGLE_EN
        + "\n\nIf you did not ask to reset your password, you can ignore this email. Your password stays the same.",
    ),
    # M14: accounts that may NOT reset themselves by email (every role with requires_mfa) get no code and no
    # link, only who can help. One template per kind of account, so a platform admin never reads clinic wording.
    "reset_staff": ("Reset your MedBridge sign-in", _STAFF_EN + "\n" + _ASK_EN["staff"] + "\n" + _STAFF_GOOGLE_EN + "\n\n" + _STAFF_NOT_YOU_EN),
    "reset_clinic_admin": ("Reset your MedBridge sign-in", _STAFF_EN + "\n" + _ASK_EN["clinic_admin"] + "\n" + _STAFF_GOOGLE_EN + "\n\n" + _STAFF_NOT_YOU_EN),
    "reset_platform_admin": ("Reset your MedBridge sign-in", _STAFF_EN + "\n" + _ASK_EN["platform_admin"] + "\n" + _STAFF_GOOGLE_EN + "\n\n" + _STAFF_NOT_YOU_EN),
    "reset_platform_team": ("Reset your MedBridge sign-in", _STAFF_EN + "\n" + _ASK_EN["platform_team"] + "\n" + _STAFF_GOOGLE_EN + "\n\n" + _STAFF_NOT_YOU_EN),
    "account_changed": (
        "Your MedBridge account was changed",
        "This is to let you know: {what} on your MedBridge account.\n\n"
        "If this was not you, reset your password now and tell your clinic. You can also sign out every device from your account settings.",
    ),
    "recovery_requested": (
        "MedBridge account recovery requested",
        "Someone asked to recover your MedBridge account without its second sign-in step.\n"
        "For your safety this completes only after {hours} hours. Until then nothing changes.\n"
        "If this was not you, cancel it now: {link}",
    ),
    "recovery_code": (
        "Finish recovering your MedBridge account",
        "Your MedBridge recovery code is {code}.\nIt works once and expires in {minutes} minutes.\n\n" + _NOT_YOU,
    ),
    "email_change_code": (
        "Confirm your new email for MedBridge",
        "Your MedBridge code to confirm this new email address is {code}.\nIt works once and expires in {minutes} minutes.\n\n"
        "If you did not ask for this, you can ignore this email.",
    ),
    "staff_reset": (
        "Set a new MedBridge password",
        "An administrator reset your MedBridge sign-in (your clinic admin, or a MedBridge platform admin for a platform account).\n"
        "Set a new password here: {link}\nThe link works once and expires in {hours} hours. "
        "After that you set up your authenticator or passkey again.\n\nIf you did not expect this, contact your clinic admin or the MedBridge team.",
    ),
    "appointment_update": (
        "MedBridge appointment update",
        "You have a MedBridge appointment update: {kind}.\nWhen: {when}\nOpen MedBridge to see the details: {link}",
    ),
    # M10 track RX: a signed prescription. Neutral on purpose: no doctor, clinic, medicine, diagnosis, and
    # not even the word "prescription"; the link opens MedBridge and shows the item only after sign-in.
    "rx_ready": (
        "Your MedBridge update",
        "There is a new item in your MedBridge account. Sign in to see it: {link}\nThe link works for 72 hours and only after you sign in.\n\n"
        "If you did not expect this, you can ignore this email.\nTo stop these emails: {optout}",
    ),
    # TE and HI need a human review before real patients (owner rule)
    "rx_ready_te": (
        "మీ MedBridge అప్‌డేట్",
        "మీ MedBridge ఖాతాలో కొత్త అంశం ఉంది. చూడటానికి సైన్ ఇన్ చేయండి: {link}\nఈ లింక్ 72 గంటలు పనిచేస్తుంది, సైన్ ఇన్ చేసిన తర్వాత మాత్రమే.\n\nమీరు దీన్ని ఊహించకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి.\nఈ ఈమెయిల్స్ ఆపడానికి: {optout}",
    ),
    "rx_ready_hi": (
        "आपका MedBridge अपडेट",
        "आपके MedBridge खाते में एक नई चीज़ है। देखने के लिए साइन इन करें: {link}\nयह लिंक 72 घंटे चलता है, और सिर्फ़ साइन इन के बाद।\n\n"
        "अगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को अनदेखा करें।\nये ईमेल बंद करने के लिए: {optout}",
    ),
}
# Message a Doctor (D41): a new message. Fixed words only: never a name, a doctor, a clinic, a medicine, a value or
# any message text. The link opens the app (no id in it). TE and HI need a human review before real patients.
TEMPLATES["message_new"] = (
    "You have a new message on MedBridge",
    "You have a new message on MedBridge. Sign in to read it: {link}\n\nIf you did not expect this, you can ignore this email.",
)
TEMPLATES["message_new_te"] = (
    "మీకు MedBridge లో కొత్త సందేశం వచ్చింది",
    "మీకు MedBridge లో కొత్త సందేశం వచ్చింది. చదవడానికి సైన్ ఇన్ చేయండి: {link}\n\nమీరు దీన్ని ఊహించకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి.",
)
TEMPLATES["message_new_hi"] = (
    "आपके लिए MedBridge पर एक नया संदेश है",
    "आपके लिए MedBridge पर एक नया संदेश है। पढ़ने के लिए साइन इन करें: {link}\n\nअगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को अनदेखा करें।",
)
# M14: Telugu and Hindi recovery emails (key + "_te" / "_hi"; same parameters as the English one)
LANGS = ("en", "te", "hi")
LOCALIZED = (
    "reset_code",
    "reset_code_google",
    "reset_staff",
    "reset_clinic_admin",
    "reset_platform_admin",
    "reset_platform_team",
    "recovery_requested",
    "recovery_code",
    "account_changed",
    "staff_reset",
    "platform_admin_setup",
    "member_invite",
    "member_invite_existing",
    "message_new",
    "account_deletion_notice",
)
for _l in ("te", "hi"):
    _s, _b, _ign = _RESET_CODE_L[_l]
    TEMPLATES[f"reset_code_{_l}"] = (_s, _b + "\n\n" + _ign)
    TEMPLATES[f"reset_code_google_{_l}"] = (_s, _b + "\n\n" + _GOOGLE_L[_l] + "\n\n" + _ign)
    for _kind in ("staff", "clinic_admin", "platform_admin", "platform_team"):
        TEMPLATES[f"reset_{_kind}_{_l}"] = (_SIGNIN_SUBJECT_L[_l], _STAFF_L[_l] + "\n" + _ASK_L[_l][_kind] + "\n" + _STAFF_GOOGLE_L[_l] + "\n\n" + _STAFF_NOT_YOU_L[_l])
TEMPLATES["recovery_requested_te"] = (
    "MedBridge ఖాతా రికవరీ అభ్యర్థన",
    "రెండో సైన్ ఇన్ దశ లేకుండా మీ MedBridge ఖాతాను రికవర్ చేయమని ఎవరో అడిగారు.\nమీ భద్రత కోసం ఇది {hours} గంటల తర్వాత మాత్రమే పూర్తవుతుంది. అప్పటివరకు ఏమీ మారదు.\nఇది మీరు కాకపోతే, ఇప్పుడే రద్దు చేయండి: {link}",
)
TEMPLATES["recovery_requested_hi"] = (
    "MedBridge खाता रिकवरी का अनुरोध",
    "किसी ने दूसरे साइन इन चरण के बिना आपका MedBridge खाता रिकवर करने को कहा।\nआपकी सुरक्षा के लिए यह {hours} घंटे बाद ही पूरा होगा। तब तक कुछ नहीं बदलेगा।\nअगर यह आप नहीं थे, तो अभी रद्द करें: {link}",
)
TEMPLATES["recovery_code_te"] = ("మీ MedBridge ఖాతా రికవరీ పూర్తి చేయండి", "మీ MedBridge రికవరీ కోడ్ {code}.\nఇది ఒక్కసారే పనిచేస్తుంది, {minutes} నిమిషాల్లో ముగుస్తుంది.\n\n" + _NOT_YOU_L["te"])
TEMPLATES["recovery_code_hi"] = (
    "अपना MedBridge खाता रिकवरी पूरा करें",
    "आपका MedBridge रिकवरी कोड {code} है।\nयह एक बार चलता है और {minutes} मिनट में खत्म हो जाता है।\n\n" + _NOT_YOU_L["hi"],
)
# M14: the admin-sent reset link (needs a human translator review before real staff, owner rule)
TEMPLATES["staff_reset_te"] = (
    "కొత్త MedBridge పాస్‌వర్డ్ సెట్ చేయండి",
    "ఒక అడ్మిన్ మీ MedBridge సైన్ ఇన్ రీసెట్ చేశారు (మీ క్లినిక్ అడ్మిన్, లేదా ప్లాట్‌ఫామ్ ఖాతాకు MedBridge ప్లాట్‌ఫామ్ అడ్మిన్).\n"
    "ఇక్కడ కొత్త పాస్‌వర్డ్ సెట్ చేయండి: {link}\nఈ లింక్ ఒక్కసారే పనిచేస్తుంది, {hours} గంటల్లో ముగుస్తుంది. "
    "ఆ తర్వాత మీ ఆథెంటికేటర్ లేదా పాస్‌కీని మళ్ళీ సెట్ చేయాలి.\n\nమీరు దీన్ని ఊహించకపోతే, మీ క్లినిక్ అడ్మిన్‌ను లేదా MedBridge బృందాన్ని సంప్రదించండి.",
)
TEMPLATES["staff_reset_hi"] = (
    "नया MedBridge पासवर्ड सेट करें",
    "एक एडमिन ने आपका MedBridge साइन इन रीसेट किया (आपके क्लिनिक एडमिन, या प्लेटफ़ॉर्म खाते के लिए MedBridge प्लेटफ़ॉर्म एडमिन)।\n"
    "यहाँ नया पासवर्ड सेट करें: {link}\nयह लिंक एक बार चलता है और {hours} घंटे में खत्म हो जाता है। "
    "उसके बाद आप अपना ऑथेंटिकेटर या पासकी फिर से सेट करते हैं।\n\nअगर आपको इसकी उम्मीद नहीं थी, तो अपने क्लिनिक एडमिन या MedBridge टीम से संपर्क करें।",
)
# M14: the second platform admin's one-time setup link (bootstrap add-platform-admin, owner terminal)
TEMPLATES["platform_admin_setup"] = (
    "Set up your MedBridge platform admin account",
    "The MedBridge owner added you as a platform admin.\n"
    "Set your password here: {link}\nThe link works once and expires in {hours} hours. "
    "After you sign in, MedBridge asks you to add an authenticator app before anything else.\n\n"
    "If you did not expect this, do not open the link and tell the MedBridge owner.",
)
TEMPLATES["platform_admin_setup_te"] = (
    "మీ MedBridge ప్లాట్‌ఫామ్ అడ్మిన్ ఖాతాను సెట్ చేయండి",
    "MedBridge యజమాని మిమ్మల్ని ప్లాట్‌ఫామ్ అడ్మిన్‌గా చేర్చారు.\n"
    "ఇక్కడ మీ పాస్‌వర్డ్ సెట్ చేయండి: {link}\nఈ లింక్ ఒక్కసారే పనిచేస్తుంది, {hours} గంటల్లో ముగుస్తుంది. "
    "సైన్ ఇన్ చేసిన తర్వాత, ఏదైనా చేసే ముందు ఆథెంటికేటర్ యాప్ జోడించమని MedBridge అడుగుతుంది.\n\n"
    "మీరు దీన్ని ఊహించకపోతే, లింక్ తెరవకండి, MedBridge యజమానికి చెప్పండి.",
)
TEMPLATES["platform_admin_setup_hi"] = (
    "अपना MedBridge प्लेटफ़ॉर्म एडमिन खाता सेट करें",
    "MedBridge के मालिक ने आपको प्लेटफ़ॉर्म एडमिन के रूप में जोड़ा है।\n"
    "यहाँ अपना पासवर्ड सेट करें: {link}\nयह लिंक एक बार चलता है और {hours} घंटे में खत्म हो जाता है। "
    "साइन इन के बाद, MedBridge कुछ भी करने से पहले ऑथेंटिकेटर ऐप जोड़ने को कहता है।\n\n"
    "अगर आपको इसकी उम्मीद नहीं थी, तो लिंक न खोलें और MedBridge के मालिक को बताएँ।",
)
# M15: a clinic admin's member invitation through the Resend sender (admin.py Members, Invite). A new person gets a
# single-use link that expires; a person who already has an account signs in and accepts it under Invitations.
TEMPLATES["member_invite"] = (
    "You are invited to join {clinic} on MedBridge",
    "{clinic} has invited you to join MedBridge as {role}.\n"
    "Open this link to create your MedBridge sign-in with this email address (a password, or Continue with Google): {link}\n"
    "The link works once and expires in {days} days. After you sign in, accept the invitation under Invitations.\n\n"
    "If you did not expect this, you can ignore this email.",
)
TEMPLATES["member_invite_te"] = (
    "MedBridge లో {clinic} లో చేరమని మీకు ఆహ్వానం",
    "{clinic} మిమ్మల్ని MedBridge లో {role}గా చేరమని ఆహ్వానించింది.\n"
    "ఈ ఇమెయిల్ చిరునామాతో మీ MedBridge సైన్ ఇన్ సృష్టించడానికి ఈ లింక్ తెరవండి (పాస్‌వర్డ్ లేదా Googleతో కొనసాగండి): {link}\n"
    "ఈ లింక్ ఒక్కసారే పనిచేస్తుంది, {days} రోజుల్లో ముగుస్తుంది. సైన్ ఇన్ చేసిన తర్వాత, ఆహ్వానాలు లో ఆహ్వానాన్ని అంగీకరించండి.\n\n"
    "మీరు దీన్ని ఊహించకపోతే, ఈ ఇమెయిల్‌ను పట్టించుకోనవసరం లేదు.",
)
TEMPLATES["member_invite_hi"] = (
    "MedBridge पर {clinic} से जुड़ने का निमंत्रण",
    "{clinic} ने आपको MedBridge पर {role} के रूप में जुड़ने का निमंत्रण दिया है।\n"
    "इस ईमेल पते से अपना MedBridge साइन इन बनाने के लिए यह लिंक खोलें (पासवर्ड, या Google से जारी रखें): {link}\n"
    "यह लिंक एक बार चलता है और {days} दिन में खत्म हो जाता है। साइन इन के बाद, निमंत्रण में जाकर इसे स्वीकार करें।\n\n"
    "अगर आपको इसकी उम्मीद नहीं थी, तो आप इस ईमेल को अनदेखा कर सकते हैं।",
)
TEMPLATES["member_invite_existing"] = (
    "You are invited to join {clinic} on MedBridge",
    "{clinic} has invited you to join MedBridge as {role}.\n"
    "Sign in to MedBridge with this email address and open Invitations to accept: {link}\n"
    "The invitation is open for {days} days.\n\n"
    "If you did not expect this, you can ignore this email.",
)
TEMPLATES["member_invite_existing_te"] = (
    "MedBridge లో {clinic} లో చేరమని మీకు ఆహ్వానం",
    "{clinic} మిమ్మల్ని MedBridge లో {role}గా చేరమని ఆహ్వానించింది.\n"
    "ఈ ఇమెయిల్ చిరునామాతో MedBridge లో సైన్ ఇన్ చేసి, ఆహ్వానాలు తెరిచి అంగీకరించండి: {link}\n"
    "ఈ ఆహ్వానం {days} రోజులు తెరిచి ఉంటుంది.\n\n"
    "మీరు దీన్ని ఊహించకపోతే, ఈ ఇమెయిల్‌ను పట్టించుకోనవసరం లేదు.",
)
TEMPLATES["member_invite_existing_hi"] = (
    "MedBridge पर {clinic} से जुड़ने का निमंत्रण",
    "{clinic} ने आपको MedBridge पर {role} के रूप में जुड़ने का निमंत्रण दिया है।\n"
    "इस ईमेल पते से MedBridge में साइन इन करें और स्वीकार करने के लिए निमंत्रण खोलें: {link}\n"
    "यह निमंत्रण {days} दिन तक खुला है।\n\n"
    "अगर आपको इसकी उम्मीद नहीं थी, तो आप इस ईमेल को अनदेखा कर सकते हैं।",
)
TEMPLATES["account_changed_te"] = (
    "మీ MedBridge ఖాతా మార్చబడింది",
    "మీకు తెలియజేయడానికి: మీ MedBridge ఖాతాలో {what}.\n\nఇది మీరు కాకపోతే, ఇప్పుడే మీ పాస్‌వర్డ్ రీసెట్ చేసి, మీ క్లినిక్‌కు చెప్పండి. మీ ఖాతా సెట్టింగ్స్ నుండి అన్ని పరికరాల నుండి సైన్ అవుట్ కూడా చేయవచ్చు.",
)
TEMPLATES["account_changed_hi"] = (
    "आपका MedBridge खाता बदला गया",
    "आपकी जानकारी के लिए: आपके MedBridge खाते में {what}।\n\nअगर यह आप नहीं थे, तो अभी अपना पासवर्ड रीसेट करें और अपने क्लिनिक को बताएँ। आप अपने खाते की सेटिंग से सभी डिवाइस से साइन आउट भी कर सकते हैं।",
)


# GAPS (d), P43-20 and P42-28: the notice that a platform admin asked to delete the account (grace period, how to keep
# it). Only the number of days: no name, no clinic, no health information, no link.
TEMPLATES["account_deletion_notice"] = (
    "Your MedBridge account will be deleted",
    "A MedBridge platform admin has asked to delete your MedBridge account. Your account is paused from now on, and you cannot sign in.\n"
    "It will be deleted after {days} days. After that, it cannot be brought back.\n"
    "If you want to keep your account, contact MedBridge support before then and the deletion will be cancelled.\n"
    "This email does not contain any health information.",
)
TEMPLATES["account_deletion_notice_te"] = (
    "మీ MedBridge ఖాతా తొలగించబడుతుంది",
    "MedBridge ప్లాట్‌ఫారమ్ అడ్మిన్ మీ MedBridge ఖాతాను తొలగించమని అభ్యర్థించారు. ఇప్పటి నుండి మీ ఖాతా నిలిపివేయబడింది, మీరు సైన్ ఇన్ చేయలేరు.\n"
    "{days} రోజుల తర్వాత ఇది తొలగించబడుతుంది. ఆ తర్వాత దాన్ని తిరిగి పొందలేరు.\n"
    "మీ ఖాతాను ఉంచుకోవాలనుకుంటే, అంతకు ముందే MedBridge సపోర్ట్‌ను సంప్రదించండి, తొలగింపు రద్దు చేయబడుతుంది.\n"
    "ఈ ఇమెయిల్‌లో ఎలాంటి ఆరోగ్య సమాచారం లేదు.",
)
TEMPLATES["account_deletion_notice_hi"] = (
    "आपका MedBridge खाता हटाया जाएगा",
    "MedBridge प्लेटफ़ॉर्म एडमिन ने आपका MedBridge खाता हटाने का अनुरोध किया है। अब से आपका खाता रोक दिया गया है और आप साइन इन नहीं कर सकते।\n"
    "{days} दिन बाद इसे हटा दिया जाएगा। उसके बाद इसे वापस नहीं लाया जा सकता।\n"
    "अगर आप अपना खाता रखना चाहते हैं, तो उससे पहले MedBridge सहायता से संपर्क करें, हटाना रद्द कर दिया जाएगा।\n"
    "इस ईमेल में कोई स्वास्थ्य जानकारी नहीं है।",
)


def localized(template: str, lang: str | None) -> str:
    """The template in the person's language (en, te, hi); English when there is no version in that language."""
    key = f"{template}_{lang}"
    return key if lang in ("te", "hi") and template in LOCALIZED and key in TEMPLATES else template


TEMPLATE_PARAMS: dict[str, frozenset[str]] = {
    "login_code": frozenset({"code", "minutes"}),
    "register_code": frozenset({"code", "link", "minutes", "link_minutes"}),
    "register_exists": frozenset({"link"}),
    "invite": frozenset({"link", "days"}),
    "application_approved": frozenset({"link", "days", "role"}),
    "application_approved_existing": frozenset({"link", "role"}),
    "reset_code": frozenset({"code", "link", "minutes", "link_minutes"}),
    "reset_code_google": frozenset({"code", "link", "minutes", "link_minutes"}),
    "reset_staff": frozenset(),
    "reset_clinic_admin": frozenset(),
    "reset_platform_admin": frozenset(),
    "reset_platform_team": frozenset(),
    "account_changed": frozenset({"what"}),
    "recovery_requested": frozenset({"hours", "link"}),
    "recovery_code": frozenset({"code", "minutes"}),
    "email_change_code": frozenset({"code", "minutes"}),
    "staff_reset": frozenset({"link", "hours"}),
    "platform_admin_setup": frozenset({"link", "hours"}),
    "member_invite": frozenset({"link", "days", "clinic", "role"}),
    "member_invite_existing": frozenset({"link", "days", "clinic", "role"}),
    "account_deletion_notice": frozenset({"days"}),
    "appointment_update": frozenset({"kind", "when", "link"}),
    "message_new": frozenset({"link"}),
    "rx_ready": frozenset({"link", "optout"}),
    "rx_ready_te": frozenset({"link", "optout"}),
    "rx_ready_hi": frozenset({"link", "optout"}),
}
for _t in LOCALIZED:
    for _l in ("te", "hi"):
        TEMPLATE_PARAMS[f"{_t}_{_l}"] = TEMPLATE_PARAMS[_t]
RX_TEMPLATES = {"en": "rx_ready", "te": "rx_ready_te", "hi": "rx_ready_hi"}
# "account_changed" may say only one of these (no free text)
CHANGES = {
    "password": "your password was changed",
    "passkey_added": "a passkey (fingerprint or face sign-in) was added",
    "passkey_removed": "a passkey was removed",
    "google_linked": "a Google account was linked for sign-in",
    "email_changed": "the email address for sign-in was changed",
    "recovered": "your account was recovered and every device was signed out",
    "authenticator_removed": "the authenticator app was removed",
    "staff_reset": "your clinic admin reset your sign-in",
}
ALL_CHANGE_TEXTS = frozenset(CHANGES.values()) | {v for d in CHANGES_L.values() for v in d.values()}
APPOINTMENT_KINDS = {"booked": "booked", "changed": "changed", "cancelled": "cancelled"}
AUTH_TEMPLATES = frozenset(TEMPLATES) - {"appointment_update"} - set(RX_TEMPLATES.values()) - {"message_new", "message_new_te", "message_new_hi"}
# the only extra headers a caller may add (RFC 8058 one-click unsubscribe), each a single https URL line
EXTRA_HEADERS = frozenset({"List-Unsubscribe", "List-Unsubscribe-Post"})


def render(template: str, params: dict) -> tuple[str, str]:
    if template not in TEMPLATES:
        raise EmailUnavailable("unknown_template")
    if set(params) != set(TEMPLATE_PARAMS[template]):
        raise EmailUnavailable("bad_template_params")
    for k, v in params.items():
        v = str(v)
        if k == "code" and not re.fullmatch(r"\d{6}", v):
            raise EmailUnavailable("bad_template_params")
        if k in ("link", "optout") and not re.fullmatch(r"https?://[A-Za-z0-9.:-]+(/[A-Za-z0-9._~/#=?&%-]*)?", v):
            raise EmailUnavailable("bad_template_params")
        if k in ("minutes", "link_minutes", "hours", "days") and not re.fullmatch(r"\d{1,4}", v):
            raise EmailUnavailable("bad_template_params")
        if k == "clinic" and not re.fullmatch(r"[^\r\n<>{}]{1,120}", v):  # M15: the clinic's own name, one line
            raise EmailUnavailable("bad_template_params")
        if k == "what" and v not in ALL_CHANGE_TEXTS:
            raise EmailUnavailable("bad_template_params")
        if k == "kind" and v not in APPOINTMENT_KINDS.values():
            raise EmailUnavailable("bad_template_params")
        if k == "when" and not re.fullmatch(r"[0-9A-Za-z ,:()+-]{4,60}", v):
            raise EmailUnavailable("bad_template_params")
    subject, body = TEMPLATES[template]
    lang = template.rsplit("_", 1)[1] if template.rsplit("_", 1)[0] in LOCALIZED else "en"
    return subject, body.format(**{k: str(v) for k, v in params.items()}) + FOOTER_L.get(lang, FOOTER)


# Login latency (2026-12-27): a bounded Resend call. Connect at most 3 s; the request write and the answer read at
# most 3 s each and a free keep-alive connection at most 1 s, so a sick Resend answers "could not send" in about
# 6 s (connect + answer), never the 10 s per phase (up to about 30 s) of before. No retry here: a retry could send
# the same code twice; the person presses Resend (server-side pace and limits unchanged).
RESEND_TIMEOUT = httpx.Timeout(connect=3.0, read=3.0, write=3.0, pool=1.0)
RESEND_LIMITS = httpx.Limits(max_connections=10, max_keepalive_connections=2, keepalive_expiry=60.0)
_SHARED: httpx.Client | None = None
_CLIENT_LOCK = threading.Lock()


@dataclass
class Mailer:
    flags: Flags
    env: str
    transport: httpx.BaseTransport | None = None  # tests inject a fake Resend
    captured: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    @property
    def enabled(self) -> bool:
        return self.flags.email

    def accepts(self, to: str) -> bool:
        to = to.strip().lower()
        if self.env == "prod" and to.startswith("verify.") and to.endswith("@example.test"):
            return False  # D5: never an email for a verification account (in-app only, nothing leaves MedBridge)
        return bool(_ADDR.match(to)) and len(to) <= 254 and (self.env == "prod" or to.endswith("@example.test"))

    # -- quota (Resend Free: 100/day, 3,000/month) --
    def _take_quota(self, priority: str):
        """Count one email against the day's quota; returns the (UTC) day it was counted on."""
        f = self.flags
        if f.email_code_signin:
            return self._take_budget(priority)
        cap = f.email_daily_cap if priority == "auth" else max(0, f.email_daily_cap - f.email_auth_reserve)
        if cap <= 0:
            raise EmailUnavailable("email_busy")
        with tx("mb_auth") as cur:
            cur.execute("SELECT coalesce(sum(sent), 0) AS n FROM mb_auth.email_quota WHERE date_trunc('month', day) = date_trunc('month', (now() AT TIME ZONE 'UTC')::date)")
            if cur.fetchone()["n"] >= f.email_monthly_cap:
                raise EmailUnavailable("email_busy")
            cur.execute(
                "INSERT INTO mb_auth.email_quota AS q (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 1)"
                " ON CONFLICT (day) DO UPDATE SET sent = q.sent + 1 WHERE q.sent < %s RETURNING sent, day",
                (cap,),
            )
            got = cur.fetchone()
            if got is None:
                raise EmailUnavailable("email_busy")
        return got["day"]

    # -- pilot email budget (SAAS_FLAG_EMAIL_CODE_SIGNIN): every email counts in mb_auth.email_quota (UTC days) --
    # A shared pool (daily budget less the staff reserve, and the monthly guard) for every email, and a reserve
    # (the rest of the day, up to the monthly cap) that only staff and platform admin sign-in and step-up codes
    # (priority "reserve") may use. Fail closed; every refusal is audited (email.budget_refused).
    def usage(self) -> dict:
        f = self.flags
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT coalesce(sum(sent) FILTER (WHERE day = (now() AT TIME ZONE 'UTC')::date), 0) AS today,"
                " coalesce(sum(sent), 0) AS month FROM mb_auth.email_quota WHERE date_trunc('month', day) = date_trunc('month', (now() AT TIME ZONE 'UTC')::date)"
            )
            r = cur.fetchone()
        today, month = int(r["today"]), int(r["month"])
        if not f.email_code_signin:
            return {"budget": False, "today": today, "month": month, "daily_cap": f.email_daily_cap, "monthly_cap": f.email_monthly_cap}
        shared = f.email_daily_budget - f.email_staff_reserve
        return {
            "budget": True,
            "today": today,
            "month": month,
            "daily_budget": f.email_daily_budget,
            "shared_left": max(0, shared - today) if month < f.email_monthly_guard else 0,
            "reserve_left": max(0, f.email_daily_budget - max(today, shared)) if month < f.email_monthly_cap else 0,
            "monthly_guard": f.email_monthly_guard,
            "monthly_cap": f.email_monthly_cap,
        }

    def _refused(self, priority: str, reason: str) -> None:
        import json

        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
                " VALUES ('00000000-0000-0000-0000-000000000001', NULL, 'email.budget_refused', 'email', NULL, 'denied', %s::jsonb)",
                (json.dumps({"priority": priority, "reason": reason}),),
            )
        raise EmailUnavailable("email_budget")

    def _take_budget(self, priority: str):
        f = self.flags
        reserve = priority == "reserve"
        day_limit = f.email_daily_budget if reserve else f.email_daily_budget - f.email_staff_reserve
        month_limit = f.email_monthly_cap if reserve else f.email_monthly_guard
        reason = None
        day = None
        with tx("mb_auth") as cur:
            cur.execute("SELECT pg_advisory_xact_lock(2026122702)")  # one count at a time (no two sends past a limit)
            cur.execute("SELECT coalesce(sum(sent), 0) AS n FROM mb_auth.email_quota WHERE date_trunc('month', day) = date_trunc('month', (now() AT TIME ZONE 'UTC')::date)")
            if cur.fetchone()["n"] >= month_limit:
                reason = "monthly_cap" if reserve else "monthly_guard"
            else:
                cur.execute(
                    "INSERT INTO mb_auth.email_quota AS q (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 1)"
                    " ON CONFLICT (day) DO UPDATE SET sent = q.sent + 1 WHERE q.sent < %s RETURNING sent, day",
                    (day_limit,),
                )
                got = cur.fetchone()
                if got is None:
                    reason = "daily_reserve" if reserve else "daily_shared"
                else:
                    day = got["day"]
        if reason:
            self._refused(priority, reason)
        return day

    def _give_back(self, day, priority: str, template: str, reason: str) -> None:
        """Login latency and delivery (2026-12-27): an email that did not go out (Resend failed, refused or timed
        out) is taken off the day it was counted on, so a failed send never spends the budget, and the failure is
        audited (email.send_failed, outcome error; no address, no code). Same advisory lock as _take_budget."""
        import json

        with tx("mb_auth") as cur:
            cur.execute("SELECT pg_advisory_xact_lock(2026122702)")
            cur.execute("UPDATE mb_auth.email_quota SET sent = sent - 1 WHERE day = %s AND sent > 0", (day,))
            cur.execute(
                "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)"
                " VALUES ('00000000-0000-0000-0000-000000000001', NULL, 'email.send_failed', 'email', NULL, 'error', %s::jsonb)",
                (json.dumps({"priority": priority, "template": template, "reason": reason, "refunded": True}),),
            )

    def remaining_today(self, priority: str = "auth") -> int:
        if self.flags.email_code_signin:
            u = self.usage()
            return u["reserve_left"] + u["shared_left"] if priority == "reserve" else u["shared_left"]
        with tx("mb_auth") as cur:
            cur.execute("SELECT sent FROM mb_auth.email_quota WHERE day = (now() AT TIME ZONE 'UTC')::date")
            r = cur.fetchone()
        return max(0, self.flags.email_daily_cap - (r["sent"] if r else 0))

    def send(self, to: str, template: str, params: dict, priority: str = "auth", headers: dict | None = None) -> str:
        if not self.enabled:
            raise EmailUnavailable("email_off")
        to = to.strip().lower()
        if not self.accepts(to):
            raise EmailUnavailable("synthetic_only" if _ADDR.match(to) else "invalid_address")
        if priority == "reserve" and template != "login_code":
            priority = "auth"  # the staff reserve is for sign-in and step-up codes only
        if priority == "auth" and template not in AUTH_TEMPLATES:
            priority = "notice"
        subject, text = render(template, params)
        headers = dict(headers or {})
        if set(headers) - EXTRA_HEADERS or any(not re.fullmatch(r"[ -~]{1,300}", str(v)) for v in headers.values()):
            raise EmailUnavailable("bad_headers")
        day = self._take_quota(priority)
        if self.flags.email_sender == "capture":
            return CaptureSender(self.captured, self._lock).capture(to, template, subject, text, params, headers)
        try:
            return self._resend(to, subject, text, headers)
        except EmailUnavailable as e:
            if day is not None and e.code in ("email_failed", "email_busy", "email_off"):
                self._give_back(day, priority, template, e.detail)
            raise

    def _client(self) -> httpx.Client:
        """One Resend client per process (keep-alive: no new TCP and TLS handshake for every email). A test's
        injected transport gets its own client, made again when the transport changes."""
        global _SHARED
        with _CLIENT_LOCK:
            if self.transport is None:
                if _SHARED is None or _SHARED.is_closed:
                    _SHARED = httpx.Client(timeout=RESEND_TIMEOUT, limits=RESEND_LIMITS)
                return _SHARED
            c = self.__dict__.get("_own_client")
            if c is None or c.is_closed or self.__dict__.get("_own_transport") is not self.transport:
                c = httpx.Client(transport=self.transport, timeout=RESEND_TIMEOUT, limits=RESEND_LIMITS)
                self.__dict__["_own_client"], self.__dict__["_own_transport"] = c, self.transport
            return c

    def _resend(self, to: str, subject: str, text: str, headers: dict | None = None) -> str:
        """The Resend sender (providers/email_sender.py) over this process's shared client; the key is read at send
        time and never logged."""
        key = os.environ.get("RESEND_API_KEY", "").strip()
        if not key:
            raise EmailUnavailable("email_off")
        return ResendSender().deliver(self._client(), self.flags.resend_url or RESEND_URL, self.flags.email_from, to, subject, text, headers, key)

    def latest(self, to: str) -> dict | None:
        with self._lock:
            for m in reversed(self.captured):
                if m["to"] == to.strip().lower():
                    return m
        return None
