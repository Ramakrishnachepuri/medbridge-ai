# Security incident and personal-data breach runbook (P5.S)

Scope: a security incident on the MedBridge SaaS (review or production): a leaked secret, an account taken over,
someone reading records they should not, tampering with the audit log, a malicious upload, a provider breach.
Operational outages (sleeping service, full database, email caps) stay in
[MAINTENANCE.md](../handover/MAINTENANCE.md) section 16; restores in [RECOVERY.md](../handover/RECOVERY.md).

This runbook is engineering guidance, not legal advice. The legal duties below are quoted from the source and must be
confirmed with counsel before launch (SECURITY-LIMITATIONS: regulatory advice is outside P5.S).

## 1. Roles

| Role | Who (pilot) | Does |
|---|---|---|
| Incident lead | the owner | decides severity, containment, notices; the only person who changes Render, Neon, Google or Resend settings |
| Engineer on call | the developer the owner names | collects evidence, runs the checks below, prepares fixes on a branch |
| Contact for affected people | the owner (business contact in the privacy notice) | answers questions from affected people (DPDP Rule 7(1)(e)) |

## 2. First hour

1. **Write down the time you became aware** (with zone). The legal clock in section 5 starts here.
2. **Open an incident record** (template in section 7). Record facts, not guesses; never paste personal data, codes,
   passwords or keys into it.
3. **Preserve evidence before changing anything**: run the security check and the audit verification and keep the
   output (counts only):
   ```
   python -m medbridge.saas.security_jobs check --hours 72 > check.json
   python -m medbridge.saas.audit_verify --anchors <your anchor file> > verify.json
   ```
   Take an encrypted backup ([PRODUCTION-BACKUPS.md](../handover/PRODUCTION-BACKUPS.md)) before any data change.
4. **Contain** with the narrowest switch that stops the harm (section 3).

## 3. Containment switches (smallest first)

| Situation | Switch | Effect |
|---|---|---|
| One account taken over | Platform Admin: suspend the user; revoke their devices (`POST /devices/{id}/revoke`) | sessions end at the next request |
| Many sessions suspect | rotate `SAAS_JWT_SECRET` in Render and redeploy | everyone signs in again |
| A provider key leaked (Resend, Google, Razorpay test) | create a new key at the provider, paste it in Render, redeploy, delete the old one | as MAINTENANCE.md section 12 |
| Uploads abused | `SAAS_FLAG_RECORDS_LIBRARY=off` | library routes answer 404; saved files stay sealed |
| Messaging abused | `SAAS_FLAG_MESSAGING=off` (Message a Doctor flag) | threads hidden; nothing deleted |
| AI path suspect | AI is already off for real accounts (`pilot.py`); keep the provider adapter on `mock` | no data leaves |
| Audit chain broken | do not "repair" rows; keep the database as it is, take a backup, verify against the anchor file | evidence kept |
| `SAAS_FIELD_KEY` exposed | cannot be rotated today (finding PROD-G2): treat sealed data as exposed; decide with counsel | see section 5 |

## 4. Investigate

- **Who did what**: the audit log (`mb.audit_log`, hash-chained) records every view, download, upload, change, share,
  delete, restore and purge of a document, and messaging and credit actions, with actor, patient, outcome and request
  id, never content. Read it through the admin audit search or as the owner.
- **Was the log changed?** `audit_verify --anchors FILE`: a cut tail or a deleted row behind any signed anchor fails.
- **What was refused?** `security_jobs check` lists refused actions by name and count; a spike of
  `records.document.view` denials points at someone trying other people's ids.
- **Uploads held**: `quarantined_new` and `quarantined_held` in the check output; held files are never opened by the app.

## 5. Notices (personal-data breach)

DPDP Rules 2025, Rule 7 (text: https://www.dpdpa.in/dpdpa_rules_2025/Rule_7.htm, read 2026-12-29; in force 18
months after publication on 13 November 2025, Rule 1(4), that is from May 2027):

- **Each affected person, without delay**, through their account or registered contact: what happened (nature,
  extent, timing), the likely consequences for them, what MedBridge has done, what they can do to protect
  themselves, and a business contact (Rule 7(1)(a) to (e)).
- **The Data Protection Board, without delay**: a description of the breach (nature, extent, timing, location,
  likely impact) (Rule 7(2)(a)).
- **The Board, within 72 hours of becoming aware** (or longer if the Board allows on a written request): updated
  details, the facts and reasons, mitigation, findings on who caused it, measures against recurrence, and a report on
  the notices given to people (Rule 7(2)(b)(i) to (vi)).
- Other duties (CERT-In incident reporting, health-sector rules, provider contracts) are not assessed here: confirm
  with counsel before launch.

MedBridge has no automatic breach notice; notices are written by the owner. In-app notices use the existing fixed
notification path; email uses the email adapter within its daily cap.

## 6. Routine that prevents and detects (owner-run until a scheduler is approved)

| When | Command | Why |
|---|---|---|
| daily | `SAAS_AUDIT_ANCHOR_KEY=… python -m medbridge.saas.security_jobs anchor --file <anchor file kept off the server>` | external anchor of the audit chain |
| daily | `python -m medbridge.saas.security_jobs check` (exit 1 means an alert) | refused actions, quarantine, sign-in attempts, storage, anchor age, chain |
| daily | `python -m medbridge.saas.security_jobs retention` | removes bin files whose 30 days passed (legal hold and retention dates respected) |
| weekly | `python -m medbridge.saas.audit_verify --anchors <anchor file>` | full chain plus every anchor |
| quarterly | restore drill ([RECOVERY.md](../handover/RECOVERY.md)), tabletop (section 8) | practice |

The anchor key (`SAAS_AUDIT_ANCHOR_KEY`, at least 32 characters) is made and kept by the owner in their password
manager; it is never put in the database or in Render's API service. Render Free has no cron jobs; scheduling these
needs a paid cron service or the owner's own computer (SECURITY-LIMITATIONS).

## 7. Incident record template

```
Incident id:            Became aware (time, zone):        Lead:
Severity (1 low .. 4 critical):      Systems:             Data categories (no data itself):
Timeline (time, zone, what happened, who):
Containment done:
Evidence kept (file names and SHA-256 only):
People affected (count only):        Notices sent (who, when, channel):
Board intimation (time) / detailed report (time):
Root cause:                          Fix (branch, SHA):   Follow-ups:
```

## 8. Tabletop exercise template (quarterly)

Pick one scenario, walk it through with the record template, time each step, and write down what was missing.
Scenarios: (a) a doctor's session cookie stolen; (b) the security check reports `denied_actions_high` on
`records.document.view`; (c) `audit_chain_broken` after a restore; (d) the Resend key posted in a public chat;
(e) a PDF with a script uploaded and held in quarantine. No tabletop has been held yet; the first one is an owner
action before launch.
