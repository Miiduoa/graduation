-- Review only. Do not apply from the API image, the migration runner, prepare.py, or this PR.
-- 291_platform_ops_audit_account_actions.sql itself contains no GRANT. It only swaps the
-- platform_ops_audit_action_check CHECK, so it must run as the owner of platform_ops_audit
-- (the migrator role), like 267/272 did. These are the table privileges the
-- 0003-platform-accounts patch uses at runtime, derived from the queries it adds in
-- apps/api/src/accounts/platform-ops-account-service.ts.
--
-- No CREATE ROLE. `neondb_owner` below is the name the other review-only files in this
-- repo use for the API serving identity; substitute the LOGIN role nuni-api really
-- connects as if it differs. If that role already owns a table, its line is a no-op,
-- and GRANT of a privilege the role already holds is also a no-op.
--
-- The tests behind this patch run on embedded PostgreSQL as a superuser, so they
-- prove the queries, not the privileges. Check before deploying (every value must be true):
--
--   SELECT has_table_privilege('neondb_owner', 'public.platform_operator_assignments', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_operator_assignments', 'INSERT'),
--          has_table_privilege('neondb_owner', 'public.platform_operator_assignments', 'UPDATE'),
--          has_table_privilege('neondb_owner', 'public.platform_accounts', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_accounts', 'UPDATE'),
--          has_table_privilege('neondb_owner', 'public.platform_account_sessions', 'DELETE'),
--          has_table_privilege('neondb_owner', 'public.platform_account_suspensions', 'INSERT'),
--          has_table_privilege('neondb_owner', 'public.platform_account_credentials', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_tenant_personas', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_school_people', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_role_admin_assignments', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.tenants', 'SELECT'),
--          has_table_privilege('neondb_owner', 'public.platform_ops_audit', 'INSERT');
--
-- pg_advisory_xact_lock(bigint) is also called (operator grant/revoke queue on one lock);
-- it is EXECUTE-able by PUBLIC by default. If PUBLIC EXECUTE was revoked on that function:
--   SELECT has_function_privilege('neondb_owner', 'pg_advisory_xact_lock(bigint)', 'EXECUTE');

-- ---------------------------------------------------------------------------
-- A. New kinds of access. Until now the API only READ this table (operator checks,
--    password login's SELECT ... FOR UPDATE); rows were written only by the
--    platform-password provisioning CLI.
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_operator_assignments TO neondb_owner;
-- Justification:
--   SELECT  GET ops/operators (active rows, oldest first); grant/revoke read the target row;
--           revoke reads every active row with SELECT ... FOR UPDATE before counting
--           (row locks need UPDATE, covered below); lookup and suspend read whether the
--           target is an operator.
--   INSERT  POST ops/operators for an account that never had an assignment row:
--           (platform_account_id, 'platform-operator', 'active').
--   UPDATE  POST ops/operators re-activates a revoked row
--           (state='active', revoked_at=NULL, granted_at=now(), updated_at=now());
--           POST ops/operators/:id/revoke sets (state='revoked', revoked_at=now(), updated_at=now()).
-- No DELETE: an assignment is never removed, only revoked. Text primary key, no sequence.

-- ---------------------------------------------------------------------------
-- B. Same statements the API already runs today through other routes. Listed so the
--    check query above covers every table the new code touches; each GRANT is a no-op
--    where the role already holds it.
-- ---------------------------------------------------------------------------

GRANT SELECT, UPDATE ON TABLE public.platform_accounts TO neondb_owner;
-- Justification: lookup reads (id, display_name, state, primary_email, created_at) by id or by
-- lower(btrim(primary_email)); suspend/reinstate lock the row FOR UPDATE and set
-- (state, suspended_at, updated_at); grant locks the target FOR UPDATE. Same as the school-side
-- setAccountSuspension and closeOwnAccount today.

GRANT DELETE ON TABLE public.platform_account_sessions TO neondb_owner;
-- Justification: suspending an account deletes all of its platform sessions, as
-- setAccountSuspension and closeOwnAccount already do. (SELECT/INSERT are used by sign-in.)

GRANT INSERT ON TABLE public.platform_account_suspensions TO neondb_owner;
-- Justification: one append-only ledger row per suspend/reinstate that changed state,
-- tenant_id = 'platform', decided_by = the operator's platform account id. The table has no
-- FK or CHECK on tenant_id/decided_by (206). Append-only trigger: no UPDATE/DELETE needed.

GRANT SELECT ON TABLE public.platform_account_credentials TO neondb_owner;
-- Justification: lookup matches lower(btrim(email_at_registration)) of any credential and
-- lists DISTINCT method of active credentials (a password credential is method 'password').
-- platform_password_credentials (password hashes) is NOT read by this patch.

GRANT SELECT ON TABLE public.platform_tenant_personas TO neondb_owner;
GRANT SELECT ON TABLE public.platform_school_people TO neondb_owner;
GRANT SELECT ON TABLE public.platform_role_admin_assignments TO neondb_owner;
GRANT SELECT ON TABLE public.tenants TO neondb_owner;
-- Justification: lookup's schoolRoles = persona -> platform_school_people (role_key, state),
-- plus legacy role-admin assignments without a school-people row (shown as active
-- school_admin, as the ops people list already does), with the school's display_name.

GRANT INSERT ON TABLE public.platform_ops_audit TO neondb_owner;
-- Justification: one audit row per lookup result (or one 'none' row), and one per
-- suspend/reinstate/grant/revoke that changed something. Actions 'account-lookup',
-- 'account-suspend', 'account-reinstate', 'operator-grant', 'operator-revoke' exist only
-- after migration 291; before 291 these INSERTs fail the CHECK. GET ops/audit already SELECTs.
