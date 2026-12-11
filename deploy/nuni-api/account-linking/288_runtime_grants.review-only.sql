-- Review only. Do not apply from the API image, migration runner, prepare.py, or this PR.
-- 288 SQL itself has REVOKE PUBLIC and no GRANT. These lines are the minimum
-- privileges the serving role needs on the two new transaction tables.
-- No CREATE ROLE. `neondb_owner` is the name 285/286 review-only files use for
-- the API serving identity; substitute the LOGIN role nuni-api really connects
-- as if it differs. If that role already owns the table, the GRANT is a no-op.
--
-- Privilege REVIEW of this whole file stays before migration 288.
-- GRANT EXECUTION is split:
--   A. Pre-existing objects — 288 does not add DML on accounts/credentials/
--      sessions beyond what normal platform login already uses. No extra GRANT.
--   B. Objects created by 288 — two transaction tables; execute only after 288
--      succeeds, as the owner of those tables, and before enabling
--      NUNI_CAMPUS_LOGIN_ENABLED / NUNI_GOOGLE_ACCOUNT_LINK_ENABLED.
-- Applying B before 288 fails because those objects do not exist yet.
--
-- Migration 288 itself must run as the owner of platform_account_credentials
-- (and of platform_accounts / platform_account_sessions for the new FKs).
-- 285 run logs showed nuni_migrator is not that owner. Do not run 288 as
-- nuni_migrator. See README for the role recommendation.

-- ---------------------------------------------------------------------------
-- A. Pre-existing objects (no additional grants)
-- ---------------------------------------------------------------------------
-- Serving already SELECT/INSERT/UPDATE/DELETE platform_accounts,
-- platform_account_credentials and platform_account_sessions for normal login.
-- 288 ALTER/INDEX/REFERENCES on those tables requires table owner, not GRANT.

-- ---------------------------------------------------------------------------
-- B. Objects created by migration 288 (execute only after 288 succeeds)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_campus_login_transactions TO neondb_owner;
-- Justification: campus-login-service start/complete/cancel/deliver and
-- campus-login-retention bounded sweep. FOR UPDATE OF receipt SKIP LOCKED is
-- covered by table UPDATE. DELETE only the eligible transaction rows. Text
-- primary keys, no sequence.

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_google_link_transactions TO neondb_owner;
-- Justification: google-link-service start/complete/cancel replace pending
-- rows under an account lock. Session deletion cascades. Text primary keys,
-- no sequence. No DELETE of platform credentials.
