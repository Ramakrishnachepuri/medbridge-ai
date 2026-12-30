# MedBridge incident response plan

Version 2026-12-30. Owner: the MedBridge owner (incident lead). Applies to the SaaS (review and production), its providers (Render, Neon, Resend, Google, Cloudflare, GitHub) and the rsprsai.com domain. Operational detail (commands, containment switches, record template) stays in INCIDENT-RESPONSE.md; legal notices and their templates are in BREACH-NOTIFICATION.md. This plan sets who decides, how fast, and in what order. Engineering guidance, not legal advice.

## 1. Goals

1. Stop harm to patients and their data first; keep clinical safety ahead of convenience.
2. Keep evidence intact (audit chain, logs, backups) before changing anything.
3. Meet the legal clocks: CERT-In 6 hours; DPDP Board "without delay" and detailed report within 72 hours (from 2027-05-13); affected people "without delay"; HIPAA only if it ever applies (BREACH-NOTIFICATION.md).
4. Learn: every incident ends with a written review and at least one control change.

## 2. Roles

| Role | Pilot holder | Responsibilities |
|---|---|---|
| Incident lead | owner | declares the incident and severity, approves containment, approves every notice, the only person who changes provider settings |
| Engineer on call | developer named by the owner | evidence, containment steps, fixes on a branch, timeline |
| Communications | owner | affected people, doctors and clinics, the Board, CERT-In |
| Legal counsel | to be appointed | confirms whether a notice is required and its wording |
| Provider contacts | Render, Neon, Resend, Google support | provider-side logs and actions |

Keep a contact sheet (phone, email, provider support links) in the owner's password manager, not in the repository.

## 3. Severity

| Level | Examples | First response | Lead informed |
|---|---|---|---|
| S1 Critical | patient records read or changed by someone without a grant; leaked database or backup; SAAS_FIELD_KEY or SAAS_JWT_SECRET exposed; ransomware | immediate | at once, any hour |
| S2 High | one account taken over; audit chain broken; leaked provider key; malicious file opened by the app | within 1 hour | at once |
| S3 Medium | brute-force spike blocked by limits; malicious file held in quarantine; dependency advisory affecting shipped code | same day | same day |
| S4 Low | scanner noise; failed phishing aimed at staff | next working day | weekly summary |

A personal-data breach (any unauthorised processing, loss of access, or disclosure of personal data) is at least S2 and starts the notice process in BREACH-NOTIFICATION.md.

## 4. Phases and clocks

| Phase | Target time from awareness | Actions | Output |
|---|---|---|---|
| 0. Awareness | T0 | write down the time and zone; open the incident record (INCIDENT-RESPONSE.md section 7) | T0 recorded |
| 1. Triage | T0 + 30 min | confirm it is real; severity; is personal data involved; which tenants | severity, scope guess |
| 2. Preserve | T0 + 1 h | security_jobs check and audit_verify output saved with SHA-256; encrypted backup taken; provider logs exported (Render logs are kept only 7 to 14 days) | evidence list |
| 3. Contain | T0 + 2 h (S1), 4 h (S2) | narrowest switch first (INCIDENT-RESPONSE.md section 3): suspend user, revoke devices, flag off, rotate key | containment log |
| 4. Report to CERT-In | within 6 h of noticing, if the incident is a listed type | form and email to incident@cert-in.org.in (BREACH-NOTIFICATION.md section 4) | CERT-In acknowledgement |
| 5. Notify (personal-data breach) | without delay; Board detailed report within 72 h | BREACH-NOTIFICATION.md sections 2 and 3 | notices sent, times recorded |
| 6. Eradicate and recover | as soon as safe | fix on a branch with a regression test, CI green, owner approval, deploy; restore from backup if data changed | fix SHA, restore record |
| 7. Review | within 10 working days | timeline, root cause, what worked, control changes, matrix update (SECURITY-MATRIX.csv) | written review |

## 5. Playbooks (summary)

| Scenario | Contain | Evidence | Notify |
|---|---|---|---|
| Stolen session or account takeover | suspend user, revoke devices, force password reset, check TOTP enrolment | audit rows for the actor and patient, sign-in attempts | affected patient if records were viewed |
| Cross-tenant data access | flag off the feature; patch; rotate SAAS_JWT_SECRET if tokens were forged | audit denials and views per tenant; probe rerun | each affected patient, clinic, Board, CERT-In if listed |
| Leaked secret (provider key, JWT secret) | create a new key, update Render, redeploy, delete the old key | gitleaks run, where it was posted, provider usage logs | CERT-In if systems were accessed; Board if data was exposed |
| SAAS_FIELD_KEY exposed | no rotation exists today: treat sealed data as exposed; restrict access; plan re-key | where and when it leaked | counsel decides; likely Board and patients |
| Malicious upload | keep SAAS_FLAG_RECORDS_LIBRARY off; leave the file in quarantine | quarantine counts, file hash | none if never opened; else as breach |
| Audit chain broken | do not repair rows; back up; verify against anchors | audit_verify output | as breach if records changed |
| Provider breach (Render, Neon, Resend) | follow provider guidance; rotate credentials | provider notice | Board and patients if MedBridge data affected |
| Ransomware or deletion | stop writes; restore from the last good encrypted backup | backup checksums | CERT-In (listed type), Board, patients |
| Email spoofing of MedBridge | DMARC to reject (owner DNS, SEC-04) | message headers | warn users in app |

## 6. Communication rules

- Facts only, no guesses; never put personal data, codes, passwords or keys in tickets, chat or email.
- One voice: the incident lead approves every outside message.
- Patients get plain language in their chosen language (English, Telugu or Hindi), through the account and the registered contact.
- Keep a sent-notices log: who, when, channel, version of the text.

## 7. Evidence handling

Store exported logs and outputs encrypted, outside the production systems, named with time and SHA-256. Record who touched each item. Keep incident records at least one year (DPDP Rules, Rule 6) and longer if a claim or investigation is open.

## 8. Readiness checklist (owner)

- [ ] SAAS_AUDIT_ANCHOR_KEY created and daily anchor running off the server
- [ ] contact sheet in the password manager (providers, counsel, CERT-In)
- [ ] Render Pro or a log drain so logs survive longer than 7 days
- [ ] DMARC and CAA records (SEC-04)
- [ ] first tabletop held and recorded
- [ ] counsel appointed for DPDP notices

## 9. Tabletop exercises

Quarterly, 60 minutes. Use a scenario from section 5 or INCIDENT-RESPONSE.md section 8, run the clock from T0, and check: was the 6-hour CERT-In report possible; could the Board intimation go out the same day; were patient notices ready in three languages; which evidence was missing. Record the result and add follow-ups to SECURITY-MATRIX.csv.
