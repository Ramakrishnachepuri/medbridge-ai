-- MedBridge SaaS | seed 0006 (M10, BRAND-01, owner decision 2026-12-16: no "RSPRS AI" on any MedBridge
-- screen). The seeded synthetic platform organisation (fixed id) is named "MedBridge platform".
--
-- Why a new seed file and not an edit of seed 0001: medbridge.saas.migrate refuses a file that changed
-- after it was applied (checksum drift), and the review database applied seed 0001 long ago, so an edit
-- there stops the review API from starting. Seeds run after every migration, so on a fresh database
-- migration 0028's rename finds no row yet; this file renames it once seed 0001 has inserted it. On a
-- database that already ran 0028 it changes nothing. Data only, synthetic only, idempotent; no account,
-- membership or record is touched.
SET search_path = mb, public;

UPDATE tenants SET name = 'MedBridge platform'
 WHERE id = '00000000-0000-0000-0000-000000000001' AND kind = 'platform' AND is_synthetic AND name = 'RSPRS AI platform';
