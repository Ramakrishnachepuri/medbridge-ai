# Account email with Resend (free plan, $0)

Written 2026-12-23 (M13, branch saas-m13). **Status: done, Resend live on production since 2026-12-23**
(steps 6 to 11 of the M13 owner session, 21:17 to 21:43 CST): Resend Free account, sending domain
`mail.rsprsai.com` Verified 21:29 CST (one DKIM TXT and two CNAME records added in Namecheap Advanced DNS, nothing else
changed), a Sending-access API key limited to `mail.rsprsai.com` kept in the owner's Bitwarden ("MB Resend API key"),
and on Render `medbridge-saas-api` the four values below set with Save only, then a manual deploy of 14f479f. After it
`auth/options` showed `password_reset: true` with registration off, patient onboarding false and professional
onboarding false, and the post-production checks passed with `EXPECT_GOOGLE=on EXPECT_EMAIL=on`. The owner's
Forgot password test on the platform admin account then found the wrong staff wording fixed in M14
([RECOVERY.md](RECOVERY.md)). The steps below are kept as the record and for a rebuild.

## What email turns on

With a sender, MedBridge can send its fixed account emails (`backend/medbridge/saas/mailer.py`): sign-in and
registration codes, password reset (`reset_code`), account recovery, "your account changed", staff invitations
and application decisions. The text is fixed per template with a fixed set of parameters, so no health detail can
be put in an email. On production this opens **password reset and account recovery for existing accounts only**.
Public registration and real patient onboarding stay off: they are separate switches, pinned off in
`render.production.yaml`.

## Cost and limits

* Resend Free plan. MedBridge caps itself at the free limits: `SAAS_EMAIL_DAILY_CAP` 100 a day,
  `SAAS_EMAIL_MONTHLY_CAP` 3,000 a month, and keeps `SAAS_EMAIL_AUTH_RESERVE` 20 a day for sign-in mail only.
* Check the current free limits on resend.com when you sign up. If they are lower, set the two caps to match
  (Render, Save only). If Resend asks for a card or a paid plan for anything below, stop: the rule is $0.

## Owner steps

1. **Resend account.** Sign up on resend.com with the owner's own email. Free plan.
2. **Sending domain.** In Resend, add the domain `mail.rsprsai.com` (a subdomain keeps it apart from any other
   mail on rsprsai.com). Resend shows DNS records (SPF as TXT and MX on a `send` name, DKIM as TXT on
   `resend._domainkey`, optionally DMARC).
3. **DNS.** Add exactly those records where rsprsai.com's DNS is managed. Do not change any existing record for
   medbridge.rsprsai.com or the root. Wait until Resend says the domain is **Verified**.
4. **API key.** In Resend, create an API key with **Sending access** only, limited to `mail.rsprsai.com`. Copy it
   once. Never paste it in chat, email or a file in the repository.
5. **Review first.** On the review API service (`medbridge-review-api`), Environment, set the four values below
   (review base URL instead of production) and press **Save** (no Blueprint sync, no manual deploy beyond what
   Save does). Outside production MedBridge sends only to `@example.test` addresses, so review can prove the
   path but cannot reach a real inbox; check the Resend dashboard **Emails** list for the attempts.
6. **Production.** On `medbridge-saas-api`, Environment, set:

   | Key | Value |
   |---|---|
   | `SAAS_EMAIL_SENDER` | `resend` |
   | `RESEND_API_KEY` | the key from step 4 (the owner types it; secret) |
   | `SAAS_EMAIL_FROM` | `MedBridge <no-reply@mail.rsprsai.com>` |
   | `SAAS_APP_BASE_URL` | `https://medbridge.rsprsai.com` |

   Press **Save** only. Never press Blueprint sync: `render.production.yaml` pins `SAAS_EMAIL_SENDER` to `none`, so
   a sync would turn email off again (by design until the owner approves changing the pin).
   Leave `SAAS_RESEND_API_URL` unset (tests only; production refuses to start with it).
   Optional, later: delivery status webhook `SAAS_FLAG_RESEND_WEBHOOKS=on` with `RESEND_WEBHOOK_SECRET` (`whsec_...`).

## What to verify

* The API starts. If a value is wrong it refuses to start with a clear message (tested in
  `backend/tests_saas/test_m13_email_resend.py`): missing key, a From without the `Name <address>` shape, an
  `http://` base URL, a test Resend URL, or the `capture` sender.
* `GET https://medbridge.rsprsai.com/api/v2/auth/options` shows `"password_reset": true` while `registration` is
  `"off"` and `patient_onboarding` is `false`.
* `scripts/prod/post-production-checks.sh` section 12 will then report password reset on: update its expectation
  in the same change (it currently expects reset off, decision D3).
* Real delivery: on the sign-in page, "Forgot password?" for the owner's own existing account. The reset email
  arrives from `no-reply@mail.rsprsai.com` (check Gmail and Outlook, including spam), the code works once, the
  old password stops working, and an "account changed" email follows. In Resend, Emails shows each as Delivered.
* Nothing else changes: no account can be created; Google sign-in, the authenticator and roles behave as before.

## What the tests already prove (no real email)

`backend/tests_saas/test_m13_email_resend.py` runs the real app with a fake Resend in place of api.resend.com:
the registration code, the reset code and the account-changed notice each leave as one POST to
`https://api.resend.com/emails` with `Authorization: Bearer <key>`, a fresh Idempotency-Key, the configured From,
exactly one recipient and only from, to, subject, text; the codes in the emails work; the key, the passwords and
the address never appear in the logs; an unknown address sends nothing. Older tests
(`test_m10_email_scheduling.py`) cover the quota, the auth reserve, 429 and outage handling, and the fixed
template parameters.

## Turning it off

Set `SAAS_EMAIL_SENDER=none` (Save). Password reset and recovery disappear from the sign-in page again. Revoke the
key in Resend if it may have leaked.
