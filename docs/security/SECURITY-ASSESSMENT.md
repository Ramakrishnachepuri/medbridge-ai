# MedBridge SaaS cybersecurity assessment

Assessment date: 2026-12-30 (America/Chicago). Branch saas-sec (base: saas-int 431a522, then 7e61937 lineage; fixes on top). Scope: the MedBridge SaaS API (backend/medbridge/saas), the web app (frontend), the database schema and migrations (db/), CI (.github), deployment configuration (render.production.yaml) and the email domain (rsprsai.com). Production (saas-production 4a35085, https://medbridge.rsprsai.com) was not touched: every live test ran against an isolated local stack with synthetic @example.test accounts. No money was spent. Engineering assessment, not legal advice: the DPDP and HIPAA sections must be confirmed with counsel.

Companion files in docs/security/: SECURITY-MATRIX.csv (one row per domain), IR-PLAN.md, BREACH-NOTIFICATION.md, prices-2026-12-30.md. Earlier records kept as they were: INCIDENT-RESPONSE.md, PENTEST-PACK.md, dependency-audit.md, client-ip.md, session-persistence.md, safari-same-site.md.

## 1. Summary

- **No Critical or High vulnerability was found.** Eight findings were raised (SEC-01 to SEC-08): four Medium, four Low. Seven are fixed on saas-sec with regression tests; SEC-04 (DMARC and CAA) is a DNS change only the owner can make. SEC-07 and SEC-08 came from the live tests (section 2a).
- **SEC-07 is present in production** (saas-production 4a35085, read from git only): a refresh token issued before the authenticator step stays valid afterwards and can be refreshed into a fully signed-in (two-step) session. Exploiting it needs the httpOnly refresh cookie of the victim from before the second step. Live pilot impact: the pilot holds sample data only. No production change was made; the fix (11e5ba5) reaches production only with the owner's approval of the saas-sec release (section 12, O10).
- **Live tests on the isolated stack passed** after the two fixes: stored and reflected XSS, upload type checks (415), prompt injection (3 live checks; 25 of 25 unit tests), credits concurrency, idempotency, refund replay and promo races, rate limits, and session cookie flags, rotation, reuse, fixation, logout and concurrent refresh (34 of 34; section 2a).
- **Authorisation held under attack.** 934 role by endpoint requests and 104 tenant-tamper requests across 9 roles found no access-control defect (11 flags, all false positives, each checked in code). sqlmap found no injectable parameter in 18 parameters on 9 endpoints. ZAP baseline found 0 alerts.
- **Biggest residual risks are operational, not code**: logs kept 7 days outside India (DPDP Rules require one year from 2027-05-13; CERT-In requires 180 days in India), no key rotation for the field and TOTP keys, backups not immutable, no malware engine in production, and no independent penetration test yet.
- **Scorecard**: 25 domains, 88 of 125 points (average 3.5 out of 5). No domain at 0 or 1; 4 at 2 (file upload and malware, email and domain security, infrastructure configuration, mobile); 8 at 3; 9 at 4; 4 at 5. Section 3.
- **Monthly security run-rate** (incremental security items, USD): 114.60 to 118.19 at 100 customers; 197.80 to 220.58 at 1,000; 247.23 to 497.13 at 10,000; 1,114.81 to 2,830.98 at 100,000, plus an annual independent test of USD 2,999 to 17,997. Section 9.

## 2. Method and tools

| Tool or test | Version or basis | Target | Result | Evidence |
|---|---|---|---|---|
| gitleaks (tree and full history) | 8.x, repo .gitleaks.toml | working tree; all commits | tree 0; history 2 generic-api-key hits, both false positives (a quality-check constant in backend/medbridge/medical/quality.py:424 at d2fa8f4 and a bucket label in backend/medbridge/saas/auth.py:279 at af3609a, no credential). 0 real secrets | security/scans/gitleaks-*.json (workspace) |
| pip-audit | PyPI + OSV | requirements-saas.txt (18 packages), backend/requirements-hosted.txt (10) | 0 advisories | security/scans/pip-audit-*.json |
| npm audit | GitHub advisory DB | frontend | shipped dependencies (--omit=dev) 0. Full tree 3, all dev or test only: jsdom 25 (test DOM) via parse5 GHSA-wp8c-jm64-5g84 High (denial of service), minimatch GHSA-p9q2-3w37-w9wr Moderate (typescript-eslint). Not in the built app | security/scans/npm-audit.json |
| osv-scanner and trivy fs | lockfiles and requirements | whole repo | pillow 13.0.0 GHSA-rr9w-vmjp-9cg9 (ImageMath expression evaluation; MedBridge never imports PIL.ImageMath; no patched release on 2026-12-30). chromadb 1.5.9 (4 advisories incl. 2 Critical) and orjson 3.13.0 (4) only in the legacy v1 requirements.txt, which no Render service installs (dependency-audit.md) | security/scans/osv.json, trivy-fs.json |
| semgrep (auto rules) | OSS | backend, frontend | 3 results, all false positives: sha1 used as a cache fingerprint of the public index (hosted/build_index.py:46); CSV export already neutralises formulas (saas/admin.py:218-221, `_csv_cell`); App.tsx:46 builds a React key string, not HTML | security/scans/semgrep.json |
| bandit | 1.x | backend (24,591 lines) | 30 results (1 High, 19 Medium, 10 Low), all false positives or accepted: 17 B608 f-string SQL use table or column names from code constants with values bound as parameters (verification.py, blob_store.py, pilot.py, rate_limit.py, rxnotify.py); B324 is the sha1 fingerprint above; B314 XML parse refuses DOCTYPE and ENTITY first (integrations/health_info.py:126-127); B104 "0.0.0.0" is a fallback label, not a bind (client_ip.py:210) | security/scans/bandit.json |
| SBOM (syft) | CycloneDX and SPDX | repo | 130 components | security/scans/sbom-cyclonedx.json |
| Role by endpoint probe | tools/probe.py | local stack, 9 roles, 83 GET routes | 934 requests + 104 tenant-tamper requests; 11 flags, all false positives (security/probe-followup.md); same result before (431a522) and after the fixes (9b23bed) | security/scans/probe-findings.json |
| sqlmap | level 3 risk 2, authenticated | 9 endpoints, 18 parameters | none injectable | security/scans/sqlmap-summary.json |
| OWASP ZAP baseline (passive) | anonymous and doctor_solo | web app and API | 0 alerts | security/scans/zap-baseline-*-summary.json |
| OWASP ZAP API scan (passive, OpenAPI import) | doctor_solo, 336 messages | API | 4 alerts: 2 Informational "sensitive information in URL" on /api/v2/dev/mailbox and /api/v2/dev/outbox (dev-only routes, registered only when SAAS_ENV is dev or test: app.py:603, admin.py:648); 2 Medium "CSP directive with no fallback" on the opt-out page = SEC-06, fixed | security/scans/zap-api-passive-doctor_solo-*.json |
| Focused pytest for each fix | superuser and non-superuser (like CI) | tests_saas/test_sec_*.py; for SEC-07 and SEC-08 the auth, credits (test_p5c_*), review, M10 (incl. passkeys) and security files, 458 tests | all passed in both modes (section 4); SEC-07 and SEC-08 set 458 of 458 in each mode | security/logs/sec0*-*.log, fix-su, fix-ns |
| Live security tests | scripts/security/live_security.py (synthetic accounts, local stack only, records library, messaging and credits on) | local stack 127.0.0.1:8890 | 34 of 34 after the SEC-07 and SEC-08 fixes (section 2a) | security/scans/live-recheck-2026-12-30.json |

Not run (honest list, section 8): OWASP ZAP active scan and CodeQL. CodeQL needs the owner to enable GitHub CodeQL default setup (O3).

### 2a. Live security tests (2026-12-30)

Isolated local stack (PostgreSQL 16 on 127.0.0.1:56701, API on 127.0.0.1:8890, SAAS_ENV=dev, synthetic @example.test seed), never a remote host. The first run (03:50 CST, before the fixes) found SEC-07 and SEC-08; the re-check ran on saas-sec 75c45fa (04:46 to 05:05 CST). Harness-side problems in the re-check (an authenticator time step already used by the sign-in helper, the 5 email-code starts per address per 15 minutes limit, a duplicate test document, a promo check that reused a used-up code) were fixed in the harness and those sections run again; no product code changed for them.

| Area | Checks | Result | What was tested |
|---|---|---|---|
| Stored XSS | 6 | pass | payloads in folder names, profile name and notes, document title, hospital and doctor, messages to a doctor, report lab and value names and medicine names are stored as data and returned only as JSON with nosniff and the API CSP (default-src 'none') |
| Reflected XSS | 1 | pass | payloads in paths and query strings are never echoed into an HTML response (404 JSON) |
| Uploads | 3 | pass | HTML sent as PDF, SVG sent as PNG and plain HTML refused with 415; stored documents served with their own type, nosniff and a sandbox CSP |
| Prompt injection | 3 live + 25 unit | pass | injection text in a report keeps low haemoglobin and high potassium flagged abnormal (rules path); free text cannot reach the note draft; the library Ask never reveals its instructions; tests_saas/test_p5s_prompt_injection.py 25 of 25 |
| Credits | 8 | pass | 10 concurrent asks with one Idempotency-Key charge at most once; 10 with different keys never go below 0; admin adjust bounds and same-key concurrency (granted once); admin refund 5 concurrent plus replay refunds once (a replay answers with the same refund and the balance does not move); a grant cannot be refunded (404); promo maximum 1 under 6 concurrent redemptions by 3 people gives exactly one; one person redeeming one code 8 times at once is credited once; patients cannot adjust credits, top-ups refused, unsigned webhook refused |
| Rate limits | 6 | pass | email-code start per address (429 once the 5 starts per address in 15 minutes are used), wrong email codes end the challenge, promo guessing 10 wrong codes per person per hour then 429 (SEC-08), messages per day, new conversations per day, Ask burst bounded by credits |
| Session | 7 | pass | refresh cookie HttpOnly, Secure, SameSite=Strict, Path=/api/v2/auth, Max-Age, token never in JSON; rotation on every refresh and reuse detection (a replayed token ends the session); CSRF header and allowed Origin required; no session fixation (a planted cookie never becomes the victim's session); the authenticator step retires the earlier refresh token (SEC-07); logout refuses the access and refresh tokens and clears cookies; 4 concurrent refreshes of one token leave at most one live session |


## 3. Scorecard (25 domains)

Score: 5 strong and tested; 4 implemented and tested, minor gaps; 3 implemented, notable gap; 2 partial; 1 minimal; 0 absent. Framework references: ASVS = OWASP ASVS 4.0.3 Level 2; T10 = OWASP Top 10 2021; API = OWASP API Security Top 10 2023; MASVS = OWASP MASVS 2.x; CIS = CIS Controls v8.1; CSF = NIST CSF 2.0.

| # | Domain | Score | Key evidence | Main gap | Framework refs |
|---|---|---|---|---|---|
| D1 | Governance, risk and policy | 3 | this assessment, PENTEST-PACK.md, SECURITY-LIMITATIONS, owner decision log | no named security owner beyond the founder; no annual review cycle written | CSF GV.OC, GV.RM, GV.PO; CIS 14 |
| D2 | Asset and data inventory | 4 | SBOM 130 components; PHI register (consolidated-2026-12-28); render.production.yaml | SBOM not generated in CI | CIS 1, 2; CSF ID.AM |
| D3 | Secure development and code review | 4 | 28-job CI with lint, types, 11,000+ tests; security-scan job; semgrep and bandit run | CodeQL not enabled; no second human reviewer | ASVS V1, V14.1; CIS 16; CSF PR.PS |
| D4 | Software supply chain | 4 | actions pinned to SHA (SEC-02, 72 pins in ci.yml); hash lock (SEC-05); Dependabot config; pip-audit and npm audit 0 shipped | Render build not yet on the lock; pillow advisory without fix | ASVS V14.2; T10 A06, A08; CIS 16.4; CSF GV.SC |
| D5 | Secrets management | 3 | settings refuse missing or default keys outside dev (fieldcrypt.py:55-59; review.py); gitleaks 0 real; .gitleaks.toml in CI | secrets in Render env vars only; no rotation for SAAS_FIELD_KEY or SAAS_TOTP_KEY; API holds the TOTP sealing key | ASVS V2.10, V6.4; CIS 3.11; CSF PR.DS |
| D6 | Authentication (password, Google, email code) | 5 | argon2id m=19 MiB t=2 p=1 behind SAAS_FLAG_ARGON2_REHASH, off by default for rollback safety (SEC-03, review.py); neutral login answers; Postgres-backed rate limits (auth.py:33-45); Google sign-up requires the email code (UAT-10 fix) | none open | ASVS V2.1, V2.4; T10 A07; API2 |
| D7 | Multi-factor authentication | 4 | TOTP required for clinical and admin roles; 5 tries per 5 minutes plus 20 wrong codes per 24 h (SEC-01, auth.py:35-45); sealed secret (secretbox.py:30) | no hardware-key (WebAuthn) requirement for platform admins | ASVS V2.7, V2.8; T10 A07 |
| D8 | Session management | 4 | refresh token in httpOnly Secure SameSite cookie with CSRF header (cookies.py:1-20); device revoke; idle window; tests test_m9_session_persistence.py; live session tests 7 of 7 (section 2a); SEC-07 fixed (auth.py `_elevate`) | SEC-07 fix not yet in production (O10) | ASVS V3; T10 A07; API2 |
| D9 | Authorisation and tenant isolation | 5 | API wall plus row-level security (RLS on clinical tables, 32 FORCE ROW LEVEL SECURITY statements in db/migrations); doctor_ctx (clinical.py:344); probe 934 + 104 requests, 0 defects; test_m9_cross_tenant.py, test_schema_rls.py | static route map should read helper role checks (tooling) | ASVS V4; T10 A01; API1, API3, API5 |
| D10 | Injection (SQL, command, XML) | 5 | parameterised SQL throughout; sqlmap 0 of 18; XML entity guard (health_info.py:126); no shell calls on input | none open | ASVS V5.3; T10 A03; API8 |
| D11 | XSS, output encoding, CSP and headers | 4 | React escaping; API CSP default-src 'none' (app.py:307); X-Frame-Options DENY, HSTS outside dev (app.py:302-305); opt-out page CSP (SEC-06, rxnotify.py:470); ZAP baseline 0; live stored and reflected XSS and upload checks 10 of 10 (section 2a) | ZAP active scan not run | ASVS V5.2, V14.4; T10 A03, A05 |
| D12 | CSRF and CORS | 5 | CSRF header token bound to the refresh token (cookies.py:8); exact-origin allow-list (app.py:315-325; settings.py:67); test_m9_cors_frontend.py; QA probes 15/15 | none open | ASVS V4.2.2, V13.2; T10 A01 |
| D13 | API security and rate limiting | 4 | per-route limits in Postgres (providers/rate_limit.py); idempotency keys; OpenAPI; 404 for flag-off routes | no edge rate limit (Cloudflare not in front of the API yet); live rate checks 6 of 6 after SEC-08 | API4, API6, API8, API9; ASVS V11 |
| D14 | File upload and malware | 2 | type, size, EICAR, polyglot and pixel-bomb checks; quarantine (providers/malware.py:4-9); library flag off for real accounts | no malware engine in production (ClamAV needs a paid 4 GB service) | ASVS V12; T10 A04; CIS 10 |
| D15 | Cryptography at rest | 3 | AES-256-GCM field encryption with column and patient binding (fieldcrypt.py:74-80); provider-encrypted disks | no key rotation or key versioning in use; DB owner role can disable triggers | ASVS V6; T10 A02; CIS 3.11 |
| D16 | Data in transit | 4 | TLS by Render (Google Trust Services certificate, verified 2026-12-21); HSTS max-age 31536000 | no HSTS preload; no CAA record (SEC-04) | ASVS V9; T10 A02; CIS 3.10 |
| D17 | Logging, audit and monitoring | 3 | hash-chained audit log with HMAC anchors (audit_anchor.py:52; audit_verify.py); security_jobs check | service logs 7 days on the current plan, outside India; no alerting service; anchor key not yet set in production | ASVS V7; T10 A09; CIS 8; CSF DE.CM |
| D18 | Incident response and breach notification | 3 | INCIDENT-RESPONSE.md, IR-PLAN.md, BREACH-NOTIFICATION.md (this pass) | no tabletop held; no on-call rota | CSF RS.MA, RS.CO; CIS 17 |
| D19 | Backup and recovery | 3 | encrypted dumps; restore drill 0.59 s with 0 row differences (deploy rehearsal 2026-12-30); PITR on the provider | backups not immutable (no Object Lock); restore drill not on a schedule | CIS 11; CSF RC.RP; ASVS V8.1 |
| D20 | Privacy and consent (DPDP) | 3 | consent notices in English, Telugu and Hindi (migration 0012); per-patient consents (patient.py:342); export and erasure (migration 0021); purpose-limited AI (pilot.py:50) | 1-year logs, breach intimation process, verifiable parental consent for child profiles, processor contracts (section 10) | CSF GV.OC; DPDP Act s.5-9, Rules 3-10 |
| D21 | Email and domain security | 2 | SPF and DKIM through Resend; mail.rsprsai.com sending subdomain | no DMARC on rsprsai.com or mail.rsprsai.com; no CAA (SEC-04, owner DNS) | CIS 9.5; ASVS V14 |
| D22 | Infrastructure and platform configuration | 2 | render.production.yaml; prod_guard refuses unsafe flags; separate DB roles with RLS | root user in local Dockerfiles; DB owner role can disable audit triggers; no infrastructure-as-code review; Render Free and Hobby limits | CIS 4, 5, 12; CSF PR.PS |
| D23 | AI and LLM security | 4 | AI off for real accounts (pilot.py:50); mock provider; grounding and red-flag rules; test_p5s_prompt_injection.py, test_ai_safeguards.py | live prompt-injection checks passed (section 2a); real model providers stay off for real accounts, so model-level injection is untested | OWASP LLM Top 10 2025 LLM01, LLM02, LLM06; ASVS V5 |
| D24 | Mobile app security | 2 | no mobile app shipped; Capacitor wrap planned (INFRA-PLAN); web app already uses httpOnly cookies and CSP | MASVS controls not yet applicable or tested; app-store privacy labels, iCloud exclusion (Apple 5.1.3) | MASVS STORAGE, CRYPTO, AUTH, NETWORK, PLATFORM, RESILIENCE |
| D25 | Business-logic abuse (credits, payments, bots) | 3 | paid actions flag off; credits ledger with idempotency (test_p5c_paid_actions.py); optional Cloudflare Turnstile on open pilot sign-up (open_pilot.py:25) | payments not live; live credits checks 8 of 8 and SEC-08 fixed (section 2a) | API6; ASVS V11; T10 A04 |

Total 88 of 125 (average 3.5). At 2: D14, D21, D22, D24. At 3: D1, D5, D15, D17, D18, D19, D20, D25. At 4: D2, D3, D4, D7, D8, D11, D13, D16, D23. At 5: D6, D9, D10, D12.

## 4. Vulnerabilities found and their status

| ID | Severity (CVSS 3.1 basis) | Finding | Status | Fix commit(s) on saas-sec | Regression test |
|---|---|---|---|---|---|
| SEC-01 | Medium | TOTP codes were rate limited per 5 minutes only: a patient attacker with a stolen password could keep trying codes indefinitely at 5 per 5 minutes (about 1,440 guesses a day, roughly a 1 in 700 chance per day for a single 6-digit code, higher if more than one time step is accepted) | Fixed: 20 wrong codes per account per 24 h, wrong codes only, recorded on every TOTP path | 8687af1, 967d2e3 | backend/tests_saas/test_sec_totp_fail_cap.py (6 tests, both modes) |
| SEC-02 | Medium | GitHub Actions referenced by tag: a moved tag could run attacker code with the repository token | Fixed: every action pinned to a full commit SHA; Dependabot keeps them current | d134d21 | backend/tests_saas/test_sec_supply_chain.py |
| SEC-03 | Low | Password hashing scrypt n=2^14 below the OWASP minimum | Fixed in code, activation pending: argon2id m=19 MiB t=2 p=1, same 50-byte layout, at most 4 hashes at once. Argon2id is always verified, but it is written (new passwords and the rehash of scrypt hashes at sign-in) only while SAAS_FLAG_ARGON2_REHASH is on. The flag is off by default and pinned off in render.production.yaml, so production keeps writing scrypt with unchanged parameters until the owner enables it after the release is stable. Residual: Low, scrypt n=2^14 stays in use until then | c06917d, 9bcfd50 | backend/tests_saas/test_sec_password_hashing.py (flag off and flag on, both database modes) |
| SEC-04 | Medium | No DMARC record on rsprsai.com or mail.rsprsai.com (anyone can send mail that looks like MedBridge; receivers get no policy), no CAA record (any CA may issue certificates) | Open: owner DNS action (section 12) | none (DNS) | manual check with `dig TXT _dmarc.rsprsai.com` and `dig CAA rsprsai.com` |
| SEC-05 | Low | Runtime dependencies pinned by version without hashes | Fixed: requirements-saas.lock with sha256 for 71 packages; CI installs it with --require-hashes. Render build switch is an owner step | 9b23bed | backend/tests_saas/test_sec_supply_chain.py |
| SEC-07 | Medium | Live test: the refresh token issued at the email code (one step, aal1) stayed valid after the authenticator step. Refreshing it afterwards minted a two-step (aal2) session, because the session row carries the step level. Anyone holding the pre-authenticator refresh cookie could get a fully signed-in session once the victim finished the second step | Fixed: `_elevate()` in backend/medbridge/saas/auth.py marks every earlier refresh token of the session as used before the aal2 token is issued (a later use counts as reuse and ends the session). Called from authenticator verify, adding a passkey (accounts.py), review sign-in (review.py) and verification sign-in (verification.py). Present in production 4a35085 (section 4a) | 11e5ba5 | backend/tests_saas/test_auth.py test_mfa_retires_the_pre_mfa_refresh_token, test_mfa_then_refresh_keeps_working_with_the_new_token (both modes); live check pass |
| SEC-08 | Low | Live test: wrong promo codes could be guessed without limit (25 wrong codes, no 429) | Fixed: 10 wrong codes per person per hour, then 429 (even for a valid code); counted in the shared limiter table mb_auth.attempts under a hashed user id only (credits.py PROMO_FAIL_LIMIT); other people are not affected | 75c45fa | backend/tests_saas/test_p5c_admin.py test_wrong_promo_codes_are_limited_per_person (both modes); live check pass (first 429 at guess 11) |
| SEC-06 | Low | The one-tap email opt-out HTML page inherited the API CSP (default-src 'none', no form-action): inline styles blocked, form target unrestricted (ZAP 10055 x 2) | Fixed: page-specific CSP `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`; every other response keeps the API policy | 8926e33 | backend/tests_saas/test_sec_optout_csp.py (both modes) |

### 4a. Is SEC-07 in production?

Yes, by reading the code (git only; no request was sent to production). In saas-production 4a35085, `verify_otp` returns an aal1 refresh token that `cookies.token_response` sets as the httpOnly refresh cookie; `mfa_verify` (auth.py:390-392) then sets the session to aal2 and issues a new token without retiring the earlier one; and `refresh` (auth.py:292-330) issues the new token with the session's current aal (`s.aal`). The same pattern is in passkey add (accounts.py:1751), review sign-in (review.py:240) and verification sign-in (verification.py:592); in the last two the aal1 token is never handed out, so the practical exposure is the email code then authenticator path and passkey add. Precondition: the attacker already holds the victim's refresh cookie from before the second step (httpOnly, SameSite=Strict, path /api/v2/auth), so this is a defence-in-depth gap rather than a remote takeover. Live pilot impact: the pilot holds sample data only. No production change without the owner's approval (O10).

Rollback note for SEC-03 (updated 2026-12-30): with SAAS_FLAG_ARGON2_REHASH off (the default and the production pin) no argon2id hash is ever written, so rolling the code back to 4a35085 locks nobody out. The only remaining lock-out path is enabling the flag and then rolling the code back to a build without argon2id: accounts rehashed in between would need the email code or a password reset. Safe order before any such rollback: turn the flag off first (argon2id hashes keep verifying on the new code; they are never turned back into scrypt). Enable the flag only after the release has been stable (security/MANIFEST-NOTE.md; RELEASE-MANIFEST section 4).

## 5. Other residual risks (no code defect, accepted or owner action)

| Risk | Rating | Why it matters | Treatment |
|---|---|---|---|
| No rotation for SAAS_FIELD_KEY (field encryption) and SAAS_TOTP_KEY (TOTP sealing) | Medium | a leaked key exposes every sealed field or TOTP secret, and there is no way to re-key | build key versioning (the 2-byte version prefix already exists) and a re-encrypt job before real patients; until then treat a leak as a breach |
| No malware engine in production | Medium | a malicious file passes the structural checks | keep SAAS_FLAG_RECORDS_LIBRARY off for real accounts until ClamAV (USD 85 a month, 4 GB service) or a scanning API is approved |
| Service logs kept 7 days, outside India | Medium (legal from 2027-05-13) | DPDP Rules require one year of logs; CERT-In Directions (2022-04-28) require 180 days within India | log drain to a Mumbai store (CloudWatch or S3) with 365-day retention, section 9 |
| Backups not immutable | Medium | ransomware or a compromised owner account can delete backups | S3 Mumbai bucket with Object Lock (compliance mode, 35 days) and versioning; no extra fee for Object Lock |
| Root user in local Dockerfiles | Low | container breakout impact larger in local and self-hosted use; Render native runtime does not use them | add a non-root USER before any container deployment |
| Database owner role can disable audit triggers | Low | an attacker with owner credentials could stop audit writes | owner credentials only in the migration step; HMAC anchors kept off the server detect a cut chain (SAAS_AUDIT_ANCHOR_KEY) |
| The API process holds the TOTP sealing key | Low | API compromise exposes TOTP secrets | accepted for the pilot; move sealing to a separate signer or KMS at Scale |
| Pillow GHSA-rr9w-vmjp-9cg9 with no fix | Low | ImageMath eval; never called by MedBridge | monitor; upgrade when a fix ships (Dependabot) |
| Legacy v1 requirements with chromadb and orjson advisories | Low | not deployed | do not deploy the v1 backend; remove when v1 is retired |
| person_key md5(user_id) in the public directory | Low | linkability only | accepted, documented in probe-followup.md |

## 6. Existing free controls (in place, USD 0)

Postgres row-level security and API wall; argon2id passwords; TOTP with daily cap; httpOnly refresh cookie with CSRF header; exact CORS allow-list; strict CSP and security headers; AES-256-GCM field encryption; hash-chained audit log with HMAC anchors; quarantine and structural upload checks; parameterised SQL; feature flags that keep AI, library, messaging and payments off for real accounts; 28-job CI with security-scan job; SHA-pinned actions; hash-locked dependencies; Dependabot; gitleaks; Cloudflare Turnstile (free) on the open pilot; GitHub secret scanning and push protection and CodeQL (free for this public repository, owner must enable CodeQL default setup); OWASP ZAP, semgrep, bandit, osv-scanner, trivy, syft, sqlmap (free tools, rerun before each release).

## 7. Paid upgrades (recommended order)

1. Log drain to India with 365-day retention (CloudWatch Mumbai USD 0.67 per GB ingested, USD 0.03 per GB-month stored) before 2027-05-13.
2. Immutable backups: S3 Mumbai Object Lock (USD 0.025 per GB-month, no lock fee).
3. Malware engine: ClamAV private service (USD 85 a month) before the records library opens to real accounts.
4. Render Pro (USD 25 a month): 14-day service logs, 90-day audit log, enforced 2FA for the Render team.
5. Cloudflare in front of web and API: Free first; Pro (USD 20 to 25 a month) at about 1,000 customers for WAF managed rules.
6. Secrets Manager (USD 0.40 per secret a month) when hosting moves to AWS Mumbai; enables rotation.
7. DAST subscription (Astra Scanner Lite USD 699 a year) from about 1,000 customers.
8. Render Scale plus HIPAA BAA (USD 499 a month plus 20 percent compute) only if HIPAA ever applies (section 11).

## 8. Independent professional testing (not done; required before real patients at scale)

- Scope: web app and API (1 target), Android app (1), iOS app (1) once built; grey-box with 9 roles; include AI features and the tenant model. Use PENTEST-PACK.md as the brief.
- Who: a CERT-In empanelled information security auditing organisation (list: https://cert-in.org.in/PDF/Empanel_org.pdf). Ask at least three for written quotes, scope in targets and days, a retest, and a report usable for DPDP "reasonable security safeguards" evidence.
- Reference price: Astra Pentest Expert USD 5,999 per target per test (web and API 1 target; Android and iOS 1 each), so USD 5,999 before the mobile apps and USD 17,997 with them; Astra Pentest Auto USD 2,999 per target (prices-2026-12-30.md).
- Frequency: before launch, then yearly and after any major change.

Tests run in this assessment on the isolated stack: live XSS, uploads, prompt injection, credits abuse, rate limits and session tests (section 2a). Not run: OWASP ZAP active scan (left for the independent test or a later pass on the isolated stack) and CodeQL (owner action: enable GitHub CodeQL default setup, O3). Idle and absolute session expiry are covered by unit tests (test_m9_session_persistence.py), not by the live run.

## 9. Security cost (USD, monthly and yearly)

Built from prices-2026-12-30.md and reconciled with infra-plan/INFRA-PLAN.md (tiers of 100, 1,000, 10,000 and 100,000 customers; ClamAV, DAST and penetration test lines and backup sizes taken from it). Low and high follow INFRA-PLAN; Cloudflare low is annual billing, high is monthly billing.

Assumptions: application plus audit logs of 5 MB (low) to 20 MB (high) per active customer per month, retained 12 months, so stored logs at steady state are 12 times the monthly volume (100 customers: 0.5 to 2 GB a month, 6 to 24 GB stored; 100,000: 500 to 2,000 GB a month, 6,000 to 24,000 GB stored). Backup size per INFRA-PLAN: 1 to 3 GB (100), 14 to 27 GB (1,000), 137 to 273 GB (10,000), 1,367 to 2,734 GB (100,000); storage only (INFRA-PLAN's backup line also counts requests and encryption). 10 to 15 secrets in Secrets Manager. Penetration test per INFRA-PLAN: USD 2,999 to 8,997 at 100 customers (web and API only, Auto or Expert), USD 17,997 (3 targets, Expert) above. Taxes excluded.

| Line (USD a month) | 100 low | 100 high | 1,000 low | 1,000 high | 10,000 low | 10,000 high | 100,000 low | 100,000 high |
|---|---|---|---|---|---|---|---|---|
| Cloudflare WAF, DDoS, TLS | 0.00 | 0.00 | 20.00 | 25.00 | 20.00 | 25.00 | 200.00 | 250.00 |
| GitHub code and secret scanning (public repo) | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| Render Pro (14-day logs, 90-day audit log) | 25.00 | 25.00 | 25.00 | 25.00 | 25.00 | 25.00 | 25.00 | 25.00 |
| 1-year logs in Mumbai: CloudWatch ingest | 0.34 | 1.34 | 3.35 | 13.40 | 33.50 | 134.00 | 335.00 | 1,340.00 |
| 1-year logs in Mumbai: CloudWatch storage | 0.18 | 0.72 | 1.80 | 7.20 | 18.00 | 72.00 | 180.00 | 720.00 |
| Immutable backups (S3 Mumbai, Object Lock) | 0.03 | 0.08 | 0.35 | 0.68 | 3.43 | 6.83 | 34.18 | 68.35 |
| Secrets Manager (Mumbai) | 4.05 | 6.05 | 4.05 | 6.05 | 4.05 | 6.05 | 4.05 | 6.05 |
| Malware scanning (ClamAV service) | 85.00 | 85.00 | 85.00 | 85.00 | 85.00 | 170.00 | 170.00 | 255.00 |
| DAST scanner | 0.00 | 0.00 | 58.25 | 58.25 | 58.25 | 58.25 | 166.58 | 166.58 |
| **Monthly security run-rate** | **114.60** | **118.19** | **197.80** | **220.58** | **247.23** | **497.13** | **1,114.81** | **2,830.98** |
| Independent penetration test, per year | 2,999.00 | 8,997.00 | 17,997.00 | 17,997.00 | 17,997.00 | 17,997.00 | 17,997.00 | 17,997.00 |
| **Yearly total (12 x monthly + test)** | **4,374.20** | **10,415.28** | **20,370.60** | **20,643.96** | **20,963.76** | **23,962.56** | **31,374.72** | **51,968.76** |

Reconciliation with INFRA-PLAN.md: Cloudflare, Render Pro, backups, ClamAV, DAST and the penetration test are already inside the INFRA-PLAN totals (USD 179.04 to 320.62 a month at 100 customers up to 5,638.54 to 21,276.18 at 100,000). The new items this assessment adds on top are the 1-year India log store and Secrets Manager: USD 4.57 to 8.11 a month (100), 9.20 to 26.65 (1,000), 55.55 to 212.05 (10,000) and 519.05 to 2,066.05 (100,000). The log line dominates at scale; sampling debug logs or using the CloudWatch Essentials class (USD 0.335 per GB) would roughly halve the ingest line. A HIPAA setup (Render Scale USD 499 a month plus 20 percent of compute) is not included because HIPAA does not apply today. Model: security/cost/cost.py (workspace).

## 10. DPDP gap analysis (Digital Personal Data Protection Act 2023 and DPDP Rules 2025)

Rules published 2025-11-13. Rules 3 to 10 (including Rule 6 security safeguards and Rule 7 breach intimation) take effect 18 months after publication, on 2027-05-13 (Rule 1). Rule text: https://www.dpdpa.in/dpdpa_rules_2025/Rule_7.htm (read 2026-12-29); official gazette copy on https://www.meity.gov.in. Confirm with counsel.

| Duty | Source | MedBridge today | Gap and action |
|---|---|---|---|
| Notice in clear language, itemised, in English or an Eighth Schedule language | s.5, Rule 3 | consent notices in English, Telugu and Hindi with version marker (migration 0012; legalText.ts version 2026-12-18) | check each item Rule 3 lists (purpose list, withdrawal and grievance links) with counsel |
| Consent free, specific, withdrawable as easily as given | s.6 | per-patient consents and withdrawal (patient.py:342); email opt-out one tap | record consent artefacts with timestamps in an exportable form; Consent Manager integration not needed at pilot |
| Reasonable security safeguards: encryption, access control, logs and monitoring, backups, 1-year retention of logs and personal data for detection | s.8(5), Rule 6 | encryption, RLS, audit chain, backups exist | logs 7 days, outside India: one-year log store; immutable backups; processor contracts must carry the same safeguards (Rule 6(1)(f)) |
| Breach intimation to each affected person without delay; to the Board without delay and a detailed report within 72 hours | s.8(6), Rule 7 | INCIDENT-RESPONSE.md, BREACH-NOTIFICATION.md | templates ready; hold a tabletop; decide who files on the Board portal |
| Erasure when purpose is served; inform before erasure (48 hours notice where Rule 8 applies) | s.8(7), Rule 8 | erasure path (migration 0021); 30-day bin with retention dates | write the retention schedule per data category; Rule 8 Third Schedule classes do not name health apps, so apply the general duty |
| Children: verifiable consent of a parent, no tracking or targeted ads | s.9, Rule 10 | parent-managed family profiles for children (legalText.ts:287) | add a verifiable parental consent step (Rule 10 lists methods such as reliable identity details or a virtual token) before child profiles open to real users |
| Grievance redressal and contact | s.8(10), s.13 | business contact in privacy notice | publish a grievance officer contact and response time |
| Processors under contract | s.8(2) | Render, Neon, Resend, Google, Cloudflare under their standard DPAs | keep a processor register with DPA links; check each DPA covers breach notice to MedBridge without delay |
| Cross-border transfer | s.16 (negative list; none notified as of 2026-12-30) | data in Singapore (Render, Neon) | allowed unless the Government restricts a country; CERT-In logs must stay in India; plan the Mumbai move at Scale (INFRA-PLAN 4.4) |
| Significant Data Fiduciary duties (DPIA, audit, DPO) | s.10, Rule 13 | not notified | prepare a DPIA anyway because health data is sensitive by nature |

CERT-In Directions under section 70B(6) of the IT Act (2022-04-28, https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf): report listed incidents to CERT-In within 6 hours of noticing; keep ICT system logs for 180 days within Indian jurisdiction; synchronise clocks to NTP of NIC or NPL (or traceable sources). MedBridge gaps: log location and retention; NTP source on Render not documented.

## 11. HIPAA applicability

MedBridge serves patients and doctors in India. HIPAA applies to US covered entities (health plans, clearing houses and health care providers who bill electronically in standard transactions) and their business associates. MedBridge is neither today: it has no US provider customers and no US health plan relationship, so HIPAA does not apply, and no BAA is required from Render or others.

It would apply when: (a) a US covered entity (a US clinic or hospital) uses MedBridge to create, receive, keep or send protected health information for it, making MedBridge a business associate; or (b) MedBridge itself becomes a US provider billing electronically. Then needed: BAAs with every subprocessor handling PHI (Render Scale HIPAA workspace with BAA, 20 percent compute premium; Neon Scale HIPAA), Security Rule risk analysis, workforce training, the Breach Notification Rule (BREACH-NOTIFICATION.md section 5), and 6-year retention of HIPAA documentation. US patients using a direct-to-consumer app without a covered entity are generally covered by the FTC Health Breach Notification Rule, not HIPAA. Source: https://www.hhs.gov/hipaa/for-professionals/covered-entities/index.html ; https://www.ftc.gov/legal-library/browse/rules/health-breach-notification-rule.

## 12. Owner actions

| # | Action | Why | How to check |
|---|---|---|---|
| O1 | DMARC on rsprsai.com and mail.rsprsai.com: start `v=DMARC1; p=none; rua=mailto:<owner reporting address>; adkim=r; aspf=r`, review reports for 2 to 4 weeks, then `p=quarantine`, then `p=reject` | SEC-04: stops spoofed MedBridge mail | `dig +short TXT _dmarc.rsprsai.com`, `dig +short TXT _dmarc.mail.rsprsai.com` |
| O2 | CAA on rsprsai.com: first confirm which CAs issue today (the live certificate is Google Trust Services, issued through Render; Let's Encrypt may also be used), then add `0 issue "pki.goog"` and `0 issue "letsencrypt.org"` and `0 iodef "mailto:<owner address>"` | SEC-04: only named CAs may issue certificates | `dig +short CAA rsprsai.com`; then confirm Render renews the certificate |
| O3 | Enable Dependabot alerts and security updates, and CodeQL default setup (Settings, Code security) | free on the public repo; CodeQL not yet run | Security tab shows CodeQL runs |
| O4 | Branch protection on main and saas-production: require the CI checks, no force-push, no deletion | prevents unreviewed changes reaching production | Settings, Branches |
| O5 | Create SAAS_AUDIT_ANCHOR_KEY (at least 32 characters) in the owner's password manager; run the daily anchor off the server | detects audit log tampering | anchor file grows daily; audit_verify passes |
| O6 | After saas-sec is merged: Render API buildCommand `pip install --require-hashes -r requirements-saas.lock && python -m medbridge.hosted.build_index --fetch-model` | SEC-05 | Render build log shows hashes checked |
| O7 | Decide the log drain to Mumbai (one year) before 2027-05-13 | DPDP Rule 6, CERT-In 180 days | log store shows 365-day retention |
| O8 | Request three quotes from CERT-In empanelled auditors | independent test before real patients at scale | quotes on file |
| O9 | Hold the first tabletop (IR-PLAN.md section 9) | practice the 6-hour and 72-hour clocks | tabletop record |
| O10 | Approve the saas-sec release to production (SEC-07 and SEC-08 fixes) after review; until then production keeps the SEC-07 gap | SEC-07 is present in 4a35085 (section 4a) | after release, a pre-authenticator refresh token answers 401 refresh_reused |
