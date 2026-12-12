-- Read-only precheck. Not a migration. Do not run from the API image, prepare.py,
-- or the numbered 288 SQL. Use apply-288-grants.mjs --precheck, or a read-only
-- session against a Neon branch. Zero rows required before 288.
--
-- Migration 288 creates UNIQUE INDEX platform_account_credentials_one_tronclass_owner_idx
-- without CONCURRENTLY, DISTINCT, or DELETE. Duplicate TronClass credentials on
-- one account fail the whole migration transaction; nothing is silently merged.
SELECT platform_account_id,
       count(*) AS tronclass_credentials
  FROM public.platform_account_credentials
 WHERE method = 'tronclass'
 GROUP BY platform_account_id
HAVING count(*) > 1
 ORDER BY platform_account_id;
