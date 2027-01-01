-- Forward-only repair of the six service worker RPC boundaries from
-- 20261021055702_explicit_data_api_privileges.sql.
-- Do not replay that earlier migration on a database with later grading,
-- material visibility or submission-receipt protections already applied.
-- This file intentionally does not modify any submission function, view,
-- trigger, table privilege, default privilege or migration history.
-- Existing permissions/api.test.mjs and assertions.sql cover worker role
-- denial and service worker success; run both against isolated databases.
begin;

create or replace function public.course_export_jobs_claim_next()
returns public.course_export_packages
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_job public.course_export_packages;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_job
  from public.course_export_packages
  where status = 'queued'
  order by created_at asc
  for update skip locked
  limit 1;

  if v_job.id is null then return null; end if;

  update public.course_export_packages
  set status = 'running', updated_at = now()
  where id = v_job.id
  returning * into v_job;
  return v_job;
end;
$$;

create or replace function public.course_export_jobs_complete(
  p_id uuid,
  p_status text,
  p_storage_path text,
  p_manifest jsonb,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status not in ('ready', 'failed') then raise exception 'invalid status'; end if;

  update public.course_export_packages
  set status = p_status,
      storage_path = p_storage_path,
      manifest_summary = p_manifest,
      error_detail = p_error,
      updated_at = now()
  where id = p_id;
end;
$$;

create or replace function public.report_export_jobs_claim_next()
returns public.report_export_jobs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_job public.report_export_jobs;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_job
  from public.report_export_jobs
  where status = 'queued'
  order by created_at asc
  for update skip locked
  limit 1;

  if v_job.id is null then
    return null;
  end if;

  update public.report_export_jobs
  set status = 'running', updated_at = now()
  where id = v_job.id
  returning * into v_job;

  return v_job;
end;
$$;

create or replace function public.report_export_jobs_complete(
  p_id uuid,
  p_status text,
  p_storage_path text,
  p_row_count integer,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_status not in ('ready', 'failed') then
    raise exception 'invalid status (expect ready|failed)';
  end if;

  update public.report_export_jobs
  set status = p_status,
      storage_path = p_storage_path,
      row_count = p_row_count,
      error_detail = p_error,
      updated_at = now()
  where id = p_id;
end;
$$;

create or replace function public.webhook_deliveries_claim_next()
returns public.webhook_deliveries
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_row public.webhook_deliveries;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row
  from public.webhook_deliveries
  where delivered_at is null and abandoned_at is null
  order by created_at asc
  for update skip locked
  limit 1;

  return v_row;
end;
$$;

create or replace function public.webhook_deliveries_mark(
  p_id uuid,
  p_status integer,
  p_error text,
  p_delivered boolean,
  p_abandon boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.webhook_deliveries
  set attempt_count = attempt_count + 1,
      last_status = p_status,
      last_error = p_error,
      last_attempted_at = now(),
      delivered_at = case when p_delivered then now() else delivered_at end,
      abandoned_at = case when p_abandon then now() else abandoned_at end
  where id = p_id;
end;
$$;

revoke all privileges on function public.course_export_jobs_claim_next() from public, anon, authenticated, service_role;
grant execute on function public.course_export_jobs_claim_next() to service_role;

revoke all privileges on function public.course_export_jobs_complete(uuid,text,text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.course_export_jobs_complete(uuid,text,text,jsonb,text) to service_role;

revoke all privileges on function public.report_export_jobs_claim_next() from public, anon, authenticated, service_role;
grant execute on function public.report_export_jobs_claim_next() to service_role;

revoke all privileges on function public.report_export_jobs_complete(uuid,text,text,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.report_export_jobs_complete(uuid,text,text,integer,text) to service_role;

revoke all privileges on function public.webhook_deliveries_claim_next() from public, anon, authenticated, service_role;
grant execute on function public.webhook_deliveries_claim_next() to service_role;

revoke all privileges on function public.webhook_deliveries_mark(uuid,integer,text,boolean,boolean) from public, anon, authenticated, service_role;
grant execute on function public.webhook_deliveries_mark(uuid,integer,text,boolean,boolean) to service_role;

-- Fail the transaction if a grant is inherited or the routine's trusted
-- search path is not installed. No worker is executed by this assertion.
do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.course_export_jobs_claim_next()',
    'public.course_export_jobs_complete(uuid,text,text,jsonb,text)',
    'public.report_export_jobs_claim_next()',
    'public.report_export_jobs_complete(uuid,text,text,integer,text)',
    'public.webhook_deliveries_claim_next()',
    'public.webhook_deliveries_mark(uuid,integer,text,boolean,boolean)'
  ] loop
    if has_function_privilege('anon', signature, 'EXECUTE')
       or has_function_privilege('authenticated', signature, 'EXECUTE')
       or not has_function_privilege('service_role', signature, 'EXECUTE')
       or not exists (
         select 1 from pg_catalog.pg_proc p
         where p.oid = signature::regprocedure and p.prosecdef
           and p.proconfig @> array['search_path=pg_catalog, public']
       ) then
      raise exception 'Worker RPC boundary assertion failed: %', signature;
    end if;
  end loop;
end $$;

commit;
