-- Restore the reviewed course-view contract without replaying historical migrations.
-- Keep the public catalogue's deliberate restricted projection; private search uses caller RLS.
-- Existing view definitions, table grants and policies are unchanged.
begin;

revoke all privileges on table public.course_search_index from public, anon, authenticated, service_role;
grant select on table public.course_search_index to authenticated;
alter view public.course_search_index set (security_invoker = true);
revoke all privileges on table public.public_course_catalog from public, anon, authenticated, service_role;
grant select on table public.public_course_catalog to anon;
grant select on table public.public_course_catalog to authenticated;
alter view public.public_course_catalog
  set (security_barrier = true, security_invoker = false);

-- Transactional regression assertions: exact effective role grants and view options.
do $$
declare
  view_name text;
  role_name text;
  privilege_name text;
  should_select boolean;
begin
  foreach view_name in array array['course_search_index', 'public_course_catalog'] loop
    foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
      should_select := role_name = 'authenticated' or
        (role_name = 'anon' and view_name = 'public_course_catalog');
      foreach privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege(role_name, format('public.%I', view_name), privilege_name)
           is distinct from (should_select and privilege_name = 'SELECT') then
          raise exception 'Course view privilege contract mismatch: % % %', view_name, role_name, privilege_name;
        end if;
      end loop;
      if current_setting('server_version_num')::integer >= 170000 then
        if has_table_privilege(role_name, format('public.%I', view_name), 'MAINTAIN') then
          raise exception 'Unexpected course view MAINTAIN privilege: % %', view_name, role_name;
        end if;
      end if;
      if not should_select and has_any_column_privilege(role_name, format('public.%I', view_name), 'SELECT') then
        raise exception 'Unexpected course view column read privilege: % %', view_name, role_name;
      end if;
    end loop;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.course_search_index'::regclass
      and 'security_invoker=true' = any(reloptions)
  ) or not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.public_course_catalog'::regclass
      and 'security_invoker=false' = any(reloptions)
      and 'security_barrier=true' = any(reloptions)
  ) then
    raise exception 'Course view security options contract mismatch';
  end if;
end $$;

commit;
