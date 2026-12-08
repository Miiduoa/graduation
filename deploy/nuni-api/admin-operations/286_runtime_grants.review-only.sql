-- Review only. Do not apply from the API image, the migration runner, prepare.py, or this PR.
-- 286_platform_school_invites.sql itself contains no GRANT. These are the privileges the
-- two admin-operations patches use at runtime, derived from the queries they add.
--
-- No CREATE ROLE. `neondb_owner` below is the name the other review-only files in this
-- repo use for the API serving identity; substitute the LOGIN role nuni-api really
-- connects as if it differs. If that role already owns a table, its line is a no-op.
--
-- The tests behind these patches run on embedded PostgreSQL as a superuser, so they
-- prove the queries, not the privileges. Check before deploying:
--
--   SELECT has_table_privilege('neondb_owner', 'public.merchant_partner_interest', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.food_merchant_application_history', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.campuses', 'INSERT'),
--          has_table_privilege('neondb_owner', 'public.food_merchant_onboarding_policies', 'INSERT'),
--          has_table_privilege('neondb_owner', 'public.food_merchant_onboarding_policies', 'UPDATE');
--   -- after 286:
--   SELECT has_table_privilege('neondb_owner', 'public.platform_school_invites', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_school_invites', 'INSERT'),
--          has_table_privilege('neondb_owner', 'public.platform_school_invites', 'UPDATE');

-- ---------------------------------------------------------------------------
-- A. Pre-existing objects (0001-admin-operations.patch). May run before or after 286.
--    Every other table that patch touches is one the API already reads and writes the
--    same way today (tenants, platform_ops_audit, school_tenant_lifecycle_idempotency,
--    food_merchant_applications, platform_accounts, platform_account_credentials,
--    food_merchants, food_locations).
-- ---------------------------------------------------------------------------

GRANT SELECT ON TABLE public.merchant_partner_interest TO neondb_owner;
-- Justification: GET ops/merchants now lists the public "合作意向" leads, and deciding one
-- reads the lead back. Until now the API only INSERTed into this table (public form).
-- The patch never UPDATEs or DELETEs a lead; a decision is a platform_ops_audit row.

GRANT SELECT ON TABLE public.food_merchant_application_history TO neondb_owner;
-- Justification: GET ops/audit now also lists filings an operator made for a store owner;
-- they are read from the application's own history (reason_code
-- 'platform-operator-on-behalf'). Until now the API only INSERTed into this table.

GRANT INSERT ON TABLE public.campuses TO neondb_owner;
-- Justification: POST ops/schools/:tenantId/merchant-onboarding with open=true adds
-- (tenant_id, 'main-campus', '主校區') ON CONFLICT DO NOTHING when the school has no campus
-- row at all, so an applicant has a campus to choose. Until now only seeds INSERTed here.
-- No UPDATE or DELETE.

GRANT INSERT, UPDATE ON TABLE public.food_merchant_onboarding_policies TO neondb_owner;
-- Justification: the same route upserts (tenant_id, state, applicant_note) with
-- ON CONFLICT (tenant_id) DO UPDATE SET state, applicant_note, updated_at.
-- The API already SELECTs this table (and locks the row FOR UPDATE on a store's own filing).

-- ---------------------------------------------------------------------------
-- B. Object created by migration 286 (0002-school-invites.patch).
--    Execute only after 286 succeeds, as the owner of the new table (the migrator role),
--    and before the new API image serves traffic. Applying it earlier fails: the table
--    does not exist yet.
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_school_invites TO neondb_owner;
-- Justification:
--   SELECT  list pending holds; replay / duplicate / limit checks; one indexed lookup by
--           email after every successful sign-in; hold and cancel rows in ops/audit.
--   INSERT  hold a role.
--   UPDATE  cancel (state, closed_*), mark expired, mark redeemed (state, closed_at,
--           redeemed_*). SELECT ... FOR UPDATE on the row is covered by table UPDATE.
-- No DELETE: a hold is never removed, only closed. The table has text primary keys and
-- no sequence, so no SEQUENCE USAGE.
--
-- When a hold takes effect the patch writes the same rows a direct "add person" already
-- writes today (people, platform_tenant_personas, platform_school_people,
-- platform_role_admin_assignments, identity_subjects, account_credentials,
-- platform_ops_audit), so those need nothing new.
