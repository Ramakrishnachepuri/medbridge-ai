# MedBridge personal-data breach notification: timelines and templates

Version 2026-12-30. Use with IR-PLAN.md. Templates are drafts for counsel to confirm before first use; fill the brackets, keep facts only, and never include another person's data, codes or keys. Engineering guidance, not legal advice.

## 1. Timelines

| Recipient | When | Applies | Official source |
|---|---|---|---|
| CERT-In | within 6 hours of noticing or being told of a listed cyber incident (Annexure I includes data breaches, data leaks, unauthorised access to IT systems and data, ransomware) | now (Directions dated 2022-04-28, in force since 2022-06-27) | https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf ; https://cert-in.org.in/Directions70B.jsp |
| Each affected person (Data Principal) | without delay, through the user account or registered contact | DPDP Rules, Rule 7(1); in force from 2027-05-13 | https://meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf (G.S.R. 846(E), 2025-11-13) |
| Data Protection Board of India: intimation | without delay: nature, extent, timing, location and likely impact | Rule 7(2)(a); from 2027-05-13 | as above |
| Data Protection Board of India: detailed report | within 72 hours of becoming aware, or longer if the Board allows on written request | Rule 7(2)(b); from 2027-05-13 | as above |
| US individuals (HIPAA, only if MedBridge becomes a covered entity or business associate) | without unreasonable delay, no later than 60 calendar days after discovery | 45 CFR 164.404 | https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html |
| HHS Secretary (HIPAA) | 500 or more people: within 60 days of discovery; fewer than 500: within 60 days after the end of the calendar year | 45 CFR 164.408 | https://www.hhs.gov/hipaa/for-professionals/breach-notification/breach-reporting/index.html |
| Media (HIPAA) | more than 500 residents of a State or jurisdiction: within 60 days | 45 CFR 164.406 | https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html |
| Covered entity (if MedBridge is a HIPAA business associate) | without unreasonable delay, no later than 60 days after discovery (or sooner if the BAA says so) | 45 CFR 164.410 | as above |
| Clinics using MedBridge (contract) | as the clinic agreement says; recommended same day | contract | clinic agreement |

Before 2027-05-13 the DPDP duties are not yet in force, but CERT-In reporting applies now and notifying affected people promptly is still the right course; follow this document in full anyway so the process is practised.

Penalties for reference (DPDP Act Schedule): failure to take reasonable security safeguards up to INR 250 crore; failure to notify the Board or affected people of a breach up to INR 200 crore.

## 2. Template: notice to an affected patient (DPDP Rule 7(1))

Send in the person's chosen language (English, Telugu or Hindi) through the MedBridge account notification and the registered email or phone.

```
Subject: Important: a security incident affected your MedBridge information

Dear [name],

What happened: On [date, time, zone] we found that [plain description, for example "someone who was not
allowed to see it opened two of your uploaded reports"]. It happened between [start] and [end].

What information was involved: [categories only, for example "the report files and your name"; say clearly
what was not involved, for example "your password and payment details were not involved"].

What it may mean for you: [likely consequences in plain words].

What we have done: [containment and fixes, for example "we blocked the account, closed the gap and checked
every other record"].

What you can do: [specific steps, for example "sign in and review your recent activity; change your password;
contact your doctor if anything looks wrong"].

Contact: [name or role], [email], [phone], [hours]. You can also raise a grievance at [link].

MedBridge (RSPRS AI), [date]
```

## 3. Template: intimation to the Data Protection Board (Rule 7(2))

Submit through the Board's online channel as notified by the Board (check the current channel on the MeitY DPDP page https://www.meity.gov.in/documents/act-and-policies before filing).

Part A, without delay:

```
Data Fiduciary: [legal entity name], [address], [contact person, email, phone]
Date and time of awareness: [ISO date, time, zone]
Description of the breach:
  Nature: [unauthorised access / disclosure / loss of access / alteration]
  Extent: [number of Data Principals (estimate), data categories, systems]
  Timing: [start and end, ISO dates and zone]
  Location: [systems and hosting region, for example Render Singapore, Neon Singapore]
  Likely impact on Data Principals: [summary]
```

Part B, within 72 hours (or the extension the Board allows):

```
(i)   Updated and detailed information on the description above
(ii)  Broad facts on the events, circumstances and reasons leading to the breach
(iii) Measures implemented or proposed to mitigate the risk
(iv)  Findings on the person who caused the breach, if known
(v)   Remedial measures taken to prevent recurrence
(vi)  Report on the intimations given to affected Data Principals (count, dates, channels)
```

## 4. Template: CERT-In incident report (within 6 hours)

Use the incident reporting format published by CERT-In (https://www.cert-in.org.in) and send it to incident@cert-in.org.in. Minimum content:

```
Organisation: [name], sector: health technology, contact: [name, phone, email]
Point of contact designated under the Directions: [name, phone, email]
Time of occurrence and time noticed: [ISO, zone]
Type of incident (Annexure I): [for example "data breach", "unauthorised access of IT systems/data"]
Systems affected: [hostnames, IPs, cloud provider and region]
Description: [what happened, current status]
Indicators: [IP addresses, user agents, file hashes; no personal data]
Actions taken: [containment]
Logs preserved: [which, retention location]
```

## 5. Template: HIPAA notice to an individual (only if HIPAA applies)

```
[Date]
Dear [name],
We are writing to tell you about a breach of your protected health information.
What happened: [brief description, date of breach, date of discovery].
What information was involved: [types, for example name, date of birth, diagnosis, lab results].
What we are doing: [investigation, mitigation, protection against further breaches].
What you can do: [steps to protect yourself].
For more information: toll-free number [number], email [address], website [URL], postal address [address].
```

HHS is notified through the HHS breach portal linked from https://www.hhs.gov/hipaa/for-professionals/breach-notification/breach-reporting/index.html.

## 6. Record of notices

For each notice keep: recipient group, count, channel, time sent (ISO with zone), text version, who approved. Store with the incident record for at least one year.
