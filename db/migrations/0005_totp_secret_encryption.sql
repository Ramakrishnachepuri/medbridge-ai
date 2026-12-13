-- MedBridge AI SaaS | M2 migration 0005: TOTP secrets encrypted at rest (AES-256-GCM in the API,
-- key from SAAS_TOTP_KEY). The plaintext column stays only so an older row can be read once and
-- re-encrypted on its next successful check; new rows never use it.
SET search_path = mb, public;
ALTER TABLE mb_auth.totp_factors ADD COLUMN secret_enc BYTEA;
ALTER TABLE mb_auth.totp_factors ALTER COLUMN secret_b32 DROP NOT NULL;
ALTER TABLE mb_auth.totp_factors ADD CONSTRAINT totp_secret_present CHECK (secret_enc IS NOT NULL OR secret_b32 IS NOT NULL);
ALTER TABLE mb_auth.totp_factors ADD CONSTRAINT totp_secret_one_form CHECK (secret_enc IS NULL OR secret_b32 IS NULL);
