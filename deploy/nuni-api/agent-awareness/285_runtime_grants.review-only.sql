-- Review only. Do not apply from the API image, migration runner, prepare.py, or this PR.
-- 285 SQL itself has REVOKE PUBLIC and no GRANT. These lines are the minimum privileges
-- implied by the actual Web queries, the invoker-rights closure trigger, and the
-- SECURITY INVOKER notification_on_insert() chain.
-- No CREATE ROLE. Substitute the existing LOGIN role that already UPDATE platform_accounts.state
-- if it is not neondb_owner.
--
-- Privilege REVIEW of this whole file stays before migration 285.
-- GRANT EXECUTION is split:
--   A. Pre-existing objects — targets already exist; may be executed before or after 285.
--   B. Objects created by 285 — three awareness tables and
--      dispose_unavailable_account_agent_awareness(); execute only after 285 succeeds,
--      and before enabling CAMPUS_AGENT_AWARENESS_WORKER_ENABLED.
-- Applying B before 285 fails because those objects do not exist yet.

-- ---------------------------------------------------------------------------
-- A. Pre-existing objects (exist before migration 285)
-- ---------------------------------------------------------------------------

-- nuni_web_files: lock the active account row without changing state.
GRANT SELECT (id, state), UPDATE (id) ON TABLE public.platform_accounts TO nuni_web_files;
-- Justification: store.active() SELECT id FROM platform_accounts ... FOR SHARE, and source
-- readers SELECT id,state. FOR SHARE requires UPDATE on at least one column; UPDATE (id)
-- matches the permission store. Does not UPDATE state.

-- nuni_web_files: existing persona mapping for the notification sink.
-- enqueueSqlAgentAwarenessNotification() uses
-- FOR SHARE OF p,a,person,tenant where p=platform_tenant_personas, a=platform_accounts,
-- person=people, tenant=tenants. PostgreSQL requires UPDATE privilege on at least one
-- column of every explicitly locked table, in addition to SELECT.
GRANT SELECT, UPDATE (platform_account_id) ON TABLE public.platform_tenant_personas TO nuni_web_files;
-- Justification: SELECT person_id. UPDATE (platform_account_id) is the primary-key column
-- for the FOR SHARE OF p lock, matching platform_accounts UPDATE(id). Does not INSERT
-- personas or UPDATE person_id / tenant_id.

GRANT SELECT, UPDATE (id) ON TABLE public.people TO nuni_web_files;
-- Justification: JOIN people person ... credential_status='active'. UPDATE (id) is the
-- primary-key column for FOR SHARE OF person. Does not UPDATE credential_status.

GRANT SELECT, UPDATE (id) ON TABLE public.tenants TO nuni_web_files;
-- Justification: JOIN tenants tenant ... state IN ('provisioned','open'); also coursework
-- SQL. UPDATE (id) is the primary-key column for FOR SHARE OF tenant. Does not UPDATE state.

GRANT INSERT ON TABLE public.notifications TO nuni_web_files;
-- Justification: sink INSERT template_key='platform-agent-awareness-v1'. That INSERT fires notification_on_insert() as SECURITY INVOKER, so the same role needs the chain below.

-- nuni_web_files: notification_on_insert() chain (SECURITY INVOKER).
-- Source: Miiduoa/nuni-prod@9de47b4 apps/api/src/migrations/192_notification_sms_channel_and_mobile.sql
-- (latest CREATE OR REPLACE of notification_on_insert and notification_enqueue_delivery_job).
-- Table DDL: 032_notification_runtime.sql and 052_notification_delivery_jobs.sql.
-- Both functions are LANGUAGE plpgsql with no SECURITY DEFINER, so they run as nuni_web_files.
-- 032/052 use text primary keys; the trigger supplies attempt ids as NEW.id || ':in-app' etc.
-- No sequences exist on these tables, so no SEQUENCE USAGE.

GRANT INSERT, SELECT, UPDATE (unread_count, version, updated_at) ON TABLE public.notification_inboxes TO nuni_web_files;
-- Justification: INSERT (tenant_id, person_id, unread_count, version, updated_at). ON CONFLICT DO UPDATE SET unread_count, version, updated_at and reads existing unread_count/version (needs SELECT). Does not UPDATE other columns.

GRANT INSERT, SELECT ON TABLE public.notification_preferences TO nuni_web_files;
-- Justification: INSERT (tenant_id, person_id) ON CONFLICT DO NOTHING, then SELECT default_push, default_email, default_sms, time_zone, quiet_hours_enabled, quiet_hours_starts_at_local, quiet_hours_ends_at_local, topic_overrides.

GRANT INSERT ON TABLE public.notification_preference_history TO nuni_web_files;
-- Justification: INSERT (tenant_id, person_id, version, snapshot, changed_by) ON CONFLICT DO NOTHING. Append-only; 032 forbids UPDATE/DELETE.

GRANT INSERT ON TABLE public.notification_delivery_attempts TO nuni_web_files;
-- Justification: INSERT four channel rows with caller-supplied text ids. Append-only; 032 forbids UPDATE/DELETE.

GRANT INSERT ON TABLE public.notification_delivery_jobs TO nuni_web_files;
-- Justification: AFTER INSERT ON notification_delivery_attempts, notification_enqueue_delivery_job() INSERT (tenant_id, notification_id, channel, next_attempt_number, next_run_at, last_reason_code) ON CONFLICT DO NOTHING.

GRANT SELECT (tenant_id, person_id, revoked_at) ON TABLE public.web_push_subscriptions TO nuni_web_files;
-- Justification: 192 notification_on_insert() EXISTS
--   SELECT 1 FROM web_push_subscriptions
--    WHERE tenant_id = NEW.tenant_id AND person_id = NEW.person_id AND revoked_at IS NULL
-- to decide push queued vs PUSH_NO_SUBSCRIBED_DEVICE. Column list confirmed from
-- Miiduoa/nuni-prod@9de47b4 192_notification_sms_channel_and_mobile.sql (same predicate as 144).
-- Does not SELECT endpoint, keys or other subscription material.

GRANT SELECT (tenant_id, id, state, primary_email, primary_mobile, valid_from, valid_until) ON TABLE public.identity_subjects TO nuni_web_files;
-- Justification: 192 notification_on_insert() EXISTS for EMAIL_NO_VERIFIED_ADDRESS and
-- SMS_NO_MOBILE_NUMBER reads tenant_id, id, state, primary_email, primary_mobile,
-- valid_from, valid_until. Column list confirmed from
-- Miiduoa/nuni-prod@9de47b4 192_notification_sms_channel_and_mobile.sql.
-- Does not SELECT display_name or other directory fields.

GRANT SELECT ON TABLE public.notification_channel_availability TO nuni_web_files;
-- Justification: notification_channel_available(text) is LANGUAGE sql STABLE, SECURITY INVOKER, and SELECTs this table.

GRANT EXECUTE ON FUNCTION public.notification_on_insert() TO nuni_web_files;
-- Justification: AFTER INSERT ON notifications trigger. Skip if PUBLIC already EXECUTE or the role owns the function.

GRANT EXECUTE ON FUNCTION public.notification_enqueue_delivery_job() TO nuni_web_files;
-- Justification: AFTER INSERT ON notification_delivery_attempts trigger. Skip if PUBLIC already EXECUTE or the role owns the function.

GRANT EXECUTE ON FUNCTION public.notification_channel_available(text) TO nuni_web_files;
-- Justification: 192 calls it for email and sms availability. Skip if PUBLIC already EXECUTE.

GRANT EXECUTE ON FUNCTION public.notification_quiet_hours_active(text, text, text, text, timestamptz) TO nuni_web_files;
-- Justification: 070 helper called from 192 when quiet hours are enabled. Skip if PUBLIC already EXECUTE.

GRANT EXECUTE ON FUNCTION public.notification_quiet_hours_resume_at(text, text, text, timestamptz) TO nuni_web_files;
-- Justification: 070 helper for quiet-hours resume_at. Skip if PUBLIC already EXECUTE.

-- nuni_web_files: reviewed-course source SQL (AGENT_REVIEWED_COURSES_SQL).
-- That query and the other source readers have no FOR SHARE / FOR UPDATE, so they need
-- SELECT only. Row locks in agentAwarenessStore.ts are: platform_accounts FOR SHARE
-- (section A UPDATE(id)), platform_agent_awareness_scopes FOR UPDATE and
-- platform_agent_attention_outbox FOR UPDATE (section B table UPDATE), and
-- FOR SHARE OF p,a,person,tenant (section A UPDATE on each locked table).
GRANT SELECT ON TABLE public.class_workspace_members TO nuni_web_files;
-- Justification: membership gate. Production metadata showed no table-level SELECT.

GRANT SELECT ON TABLE public.class_workspaces TO nuni_web_files;
-- Justification: JOIN active workspaces in the same reviewed-course query.

GRANT SELECT ON TABLE public.course_access_directory TO nuni_web_files;
-- Justification: active directory, school, term, version and metadata. Production metadata showed no table-level SELECT.

GRANT SELECT ON TABLE public.course_access_requests TO nuni_web_files;
-- Justification: teacher proof and applicant approval rows. Production metadata showed no table-level SELECT.

GRANT SELECT ON TABLE public.class_workspace_affiliations TO nuni_web_files;
-- Justification: same-school section affiliation in the reviewed-course gate.

GRANT SELECT ON TABLE public.class_workspace_assignments TO nuni_web_files;
-- Justification: assignment title/state/due_at projection.

GRANT SELECT ON TABLE public.class_workspace_assignment_submissions TO nuni_web_files;
-- Justification: student submitted flag and teacher pending-review count.

GRANT SELECT ON TABLE public.class_assignment_submission_withdrawals TO nuni_web_files;
-- Justification: exact withdrawn submission versions must not count as submitted.

GRANT SELECT ON TABLE public.class_workspace_quizzes TO nuni_web_files;
-- Justification: quiz title/state/due_at projection.

GRANT SELECT ON TABLE public.class_workspace_quiz_responses TO nuni_web_files;
-- Justification: quiz submitted flag and teacher pending-review count.

-- nuni_web_files: calendar/import source.
GRANT SELECT ON TABLE public.personal_import_ledgers TO nuni_web_files;
-- Justification: SELECT revision,records,updated_at for the same account and school. Production metadata showed no table-level SELECT.

-- Account-closure writer: existing LOGIN role that already UPDATE public.platform_accounts.state.
-- Default name below matches the current API serving/owner identity. Do not CREATE ROLE.
GRANT SELECT (id, state), UPDATE (state) ON TABLE public.platform_accounts TO neondb_owner;
-- Justification: already required to close or suspend the account; listed so the trigger privilege set is complete.

-- ---------------------------------------------------------------------------
-- B. Objects created by migration 285 (execute only after 285 succeeds)
-- ---------------------------------------------------------------------------

-- nuni_web_files: read and mutate awareness settings, observations and leases.
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_agent_awareness_scopes TO nuni_web_files;
-- Justification: SELECT *; INSERT new school scopes; UPDATE revision/generation/preferences/sources/observations/sweep lease. FOR UPDATE of the scope row is covered by table UPDATE. Web never DELETE the scope row.

-- nuni_web_files: explicit memory CRUD.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_agent_memories TO nuni_web_files;
-- Justification: list/insert/upsert-on-conflict/delete/clear memories, including expired-row cleanup.

-- nuni_web_files: reminder outbox, inbox link and tombstone cleanup.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_agent_attention_outbox TO nuni_web_files;
-- Justification: queue/deliver/read/dismiss/revoke/expire reminders; DELETE only after the 30-day validity horizon. FOR UPDATE of the outbox row is covered by table UPDATE.

GRANT SELECT, UPDATE, DELETE ON TABLE public.platform_agent_awareness_scopes TO neondb_owner;
-- Justification: dispose_unavailable_account_agent_awareness() is invoker-rights. Closed/deleted DELETE the scope; other non-active states UPDATE generation and clear the sweep lease.

GRANT SELECT, DELETE ON TABLE public.platform_agent_memories TO neondb_owner;
-- Justification: ON DELETE CASCADE from scopes, matching the 283 closer GRANT on the child table.

GRANT SELECT, UPDATE, DELETE ON TABLE public.platform_agent_attention_outbox TO neondb_owner;
-- Justification: non-active states UPDATE queued rows to revoked; CASCADE DELETE on closure; SELECT for the WHERE clause.

GRANT EXECUTE ON FUNCTION public.dispose_unavailable_account_agent_awareness() TO neondb_owner;
-- Justification: firing the platform_accounts trigger requires EXECUTE on this function for a non-owner LOGIN role. Skip if the writer is already the function owner.
