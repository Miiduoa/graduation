-- 現金到店付款限額與未取餐。在已套用 food_counter 既有 migration 與
-- 20261215120000_food_counter_cash_pickup.sql 的可丟棄 PostgreSQL 執行。
begin;

create or replace function pg_temp.expect_error(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected % but statement succeeded: %', p_code, p_sql;
exception when others then
  if sqlerrm <> p_code then raise exception 'expected %, got %', p_code, sqlerrm; end if;
end $$;

-- 帳號鎖：hashtext('food_counter_account:' || 帳號) 的 64-bit advisory lock（objsubid = 1）。
do $$
declare
  v_account constant text := 'pa_33333333-3333-3333-3333-333333333333';
  v_key bigint := hashtext('food_counter_account:' || v_account)::bigint;
begin
  perform public.food_counter_lock_account(v_account);
  if not exists (
    select 1 from pg_locks
     where pid = pg_backend_pid()
       and locktype = 'advisory'
       and granted
       and objsubid = 1
       and classid = (((v_key >> 32) & 4294967295)::bigint)::oid
       and objid = ((v_key & 4294967295)::bigint)::oid
  ) then
    raise exception 'account lock must be pg_advisory_xact_lock(hashtext(food_counter_account:account))';
  end if;
  if exists (
    select 1 from pg_locks
     where pid = pg_backend_pid() and locktype = 'advisory' and classid = 881001
  ) then
    raise exception 'must not use the two-int 881001 lock key';
  end if;
end $$;

select public.food_counter_invite_staff('pu', 'pu-cash', '現金便當', 'staff@example.com', 'op');
select public.food_counter_bind_email('pa_11111111-1111-1111-1111-111111111111', 'staff@example.com');
select public.food_counter_set_accepting('pu', 'pu-cash', 'pa_11111111-1111-1111-1111-111111111111', true);
select public.food_counter_save_menu_item('pu', 'pu-cash', 'pa_11111111-1111-1111-1111-111111111111', null, '', '飯', '', 80, true);

create temp table ids as
  select (select id from food_counter_menu_items where location_id = 'pu-cash' and name = '飯') as rice;

-- 同一店最多 1 張進行中訂單。
select public.food_counter_place_order('pu', 'pu-cash', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000101', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-cash','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000102','[{"id":"%s","quantity":1}]','')$$, (select rice from ids)), 'TOO_MANY_OPEN_ORDERS');

-- 部分唯一索引是並發下單的最後防線：略過 count(*) 直接插入第二張進行中也必須失敗。
do $$
declare
  v_src public.food_counter_orders;
begin
  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'food_counter_orders_one_active_per_store'
  ) then
    raise exception 'missing food_counter_orders_one_active_per_store';
  end if;
  select * into strict v_src from public.food_counter_orders
   where platform_account_id = 'pa_33333333-3333-3333-3333-333333333333'
     and location_id = 'pu-cash' and state = 'placed';
  begin
    insert into public.food_counter_orders (
      tenant_id, location_id, platform_account_id, idempotency_key, items, total, note, state, pickup_number, pickup_day
    ) values (
      v_src.tenant_id, v_src.location_id, v_src.platform_account_id, '00000000-0000-4000-8000-000000000199',
      v_src.items, v_src.total, '', 'placed', v_src.pickup_number + 50, v_src.pickup_day
    );
    raise exception 'unique index should reject a second active order at the same store';
  exception
    when unique_violation then null;
  end;
end $$;

-- 店家容量：把上限改成 1 後，第二位學生不能下單。
select public.food_counter_set_store_settings('pu', 'pu-cash', 'pa_11111111-1111-1111-1111-111111111111', 1, 12);
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-cash','pa_44444444-4444-4444-4444-444444444444','00000000-0000-4000-8000-000000000103','[{"id":"%s","quantity":1}]','')$$, (select rice from ids)), 'STORE_AT_CAPACITY');
do $$ begin
  if (select estimated_pickup_minutes from food_counter_stores where location_id = 'pu-cash') <> 12 then
    raise exception 'estimated pickup minutes not saved';
  end if;
end $$;
select public.food_counter_set_store_settings('pu', 'pu-cash', 'pa_11111111-1111-1111-1111-111111111111', 30, 12);

-- 第二間店：同一學生全平台最多 2 張進行中。
select public.food_counter_invite_staff('pu', 'pu-cash-2', '第二間', 'staff@example.com', 'op');
select public.food_counter_set_accepting('pu', 'pu-cash-2', 'pa_11111111-1111-1111-1111-111111111111', true);
select public.food_counter_save_menu_item('pu', 'pu-cash-2', 'pa_11111111-1111-1111-1111-111111111111', null, '', '麵', '', 70, true);
select public.food_counter_place_order('pu', 'pu-cash-2', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000104',
  format('[{"id":"%s","quantity":1}]', (select id from food_counter_menu_items where location_id = 'pu-cash-2'))::jsonb, '');

select public.food_counter_invite_staff('pu', 'pu-cash-3', '第三間', 'staff@example.com', 'op');
select public.food_counter_set_accepting('pu', 'pu-cash-3', 'pa_11111111-1111-1111-1111-111111111111', true);
select public.food_counter_save_menu_item('pu', 'pu-cash-3', 'pa_11111111-1111-1111-1111-111111111111', null, '', '湯', '', 40, true);
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-cash-3','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000105','[{"id":"%s","quantity":1}]','')$$,
  (select id from food_counter_menu_items where location_id = 'pu-cash-3')), 'TOO_MANY_ACCOUNT_ORDERS');

-- 未取餐：兩次後暫停 7 天。
create temp table first_open as
  select * from food_counter_orders where platform_account_id = 'pa_33333333-3333-3333-3333-333333333333' and location_id = 'pu-cash';
select public.food_counter_staff_transition((select id from first_open), 'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if (select state from food_counter_orders where id = (select id from first_open)) <> 'no_show' then
    raise exception 'expected no_show';
  end if;
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'one no-show must not pause';
  end if;
end $$;

select public.food_counter_staff_transition(
  (select id from food_counter_orders where location_id = 'pu-cash-2' and platform_account_id = 'pa_33333333-3333-3333-3333-333333333333'),
  'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if not public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'two no-shows must pause ordering';
  end if;
end $$;
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-cash','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000106','[{"id":"%s","quantity":1}]','')$$, (select rice from ids)), 'ORDERING_PAUSED');

-- 店員只能從這間店的未取餐訂單恢復；進行中訂單不行。
select public.food_counter_place_order('pu', 'pu-cash', 'pa_44444444-4444-4444-4444-444444444444',
  '00000000-0000-4000-8000-000000000201', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select pg_temp.expect_error(
  format($$select public.food_counter_restore_order_account('%s','pa_11111111-1111-1111-1111-111111111111')$$,
    (select id from food_counter_orders where idempotency_key = '00000000-0000-4000-8000-000000000201')),
  'ORDER_STATE_CHANGED');

-- 店員可恢復；稽核列要留下暫停與恢復。
select public.food_counter_restore_order_account((select id from first_open), 'pa_11111111-1111-1111-1111-111111111111');
do $$ begin
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'restore must clear pause';
  end if;
  if (select count(*) from food_counter_audit where action = 'pause_ordering' and platform_account_id = 'pa_33333333-3333-3333-3333-333333333333') < 1 then
    raise exception 'pause must be audit-logged';
  end if;
  if (select count(*) from food_counter_audit where action = 'restore_ordering' and platform_account_id = 'pa_33333333-3333-3333-3333-333333333333') < 1 then
    raise exception 'restore must be audit-logged';
  end if;
end $$;

-- 恢復後 30 天視窗從 restored_at 重算：再未取餐一次不得立刻暫停。
select public.food_counter_place_order('pu', 'pu-cash', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000107', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select public.food_counter_staff_transition(
  (select id from food_counter_orders where idempotency_key = '00000000-0000-4000-8000-000000000107'),
  'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'one no-show after restore must not pause';
  end if;
end $$;

-- 暫停到期後視窗從 paused_until 重算。
select public.food_counter_place_order('pu', 'pu-cash', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000108', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select public.food_counter_staff_transition(
  (select id from food_counter_orders where idempotency_key = '00000000-0000-4000-8000-000000000108'),
  'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if not public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'two no-shows after restore must pause';
  end if;
end $$;
update public.food_counter_no_shows
   set marked_at = now() - interval '2 days'
 where platform_account_id = 'pa_33333333-3333-3333-3333-333333333333';
update public.food_counter_account_limits
   set paused_until = now() - interval '1 second',
       paused_at = now() - interval '7 days 1 second'
 where platform_account_id = 'pa_33333333-3333-3333-3333-333333333333';
do $$ begin
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'expired pause must not block ordering';
  end if;
end $$;
select public.food_counter_place_order('pu', 'pu-cash', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000109', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select public.food_counter_staff_transition(
  (select id from food_counter_orders where idempotency_key = '00000000-0000-4000-8000-000000000109'),
  'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'one no-show after pause expiry must not pause';
  end if;
end $$;

-- 平台管理員（非店員）用 tenant 為空的 restore。先湊滿兩次未取餐再恢復。
select public.food_counter_place_order('pu', 'pu-cash', 'pa_33333333-3333-3333-3333-333333333333',
  '00000000-0000-4000-8000-000000000110', format('[{"id":"%s","quantity":1}]', (select rice from ids))::jsonb, '');
select public.food_counter_staff_transition(
  (select id from food_counter_orders where idempotency_key = '00000000-0000-4000-8000-000000000110'),
  'pa_11111111-1111-1111-1111-111111111111', 'no-show');
do $$ begin
  if not public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'two no-shows after expiry must pause';
  end if;
end $$;
select public.food_counter_restore_ordering('pa_33333333-3333-3333-3333-333333333333', 'op-admin', null, null);
do $$ begin
  if public.food_counter_account_is_paused('pa_33333333-3333-3333-3333-333333333333') then
    raise exception 'admin restore must clear pause';
  end if;
end $$;

-- service_role 權限：limits SIU、no_shows／audit SI；無 DELETE／TRUNCATE／REFERENCES／TRIGGER。
do $$ begin
  if not has_table_privilege('service_role', 'public.food_counter_account_limits', 'SELECT')
     or not has_table_privilege('service_role', 'public.food_counter_account_limits', 'INSERT')
     or not has_table_privilege('service_role', 'public.food_counter_account_limits', 'UPDATE')
     or has_table_privilege('service_role', 'public.food_counter_account_limits', 'DELETE')
     or has_table_privilege('service_role', 'public.food_counter_account_limits', 'TRUNCATE')
     or has_table_privilege('service_role', 'public.food_counter_account_limits', 'REFERENCES')
     or has_table_privilege('service_role', 'public.food_counter_account_limits', 'TRIGGER')
     or not has_table_privilege('service_role', 'public.food_counter_no_shows', 'SELECT')
     or not has_table_privilege('service_role', 'public.food_counter_no_shows', 'INSERT')
     or has_table_privilege('service_role', 'public.food_counter_no_shows', 'UPDATE')
     or has_table_privilege('service_role', 'public.food_counter_no_shows', 'DELETE')
     or has_table_privilege('service_role', 'public.food_counter_no_shows', 'TRUNCATE')
     or has_table_privilege('service_role', 'public.food_counter_no_shows', 'REFERENCES')
     or has_table_privilege('service_role', 'public.food_counter_no_shows', 'TRIGGER')
     or not has_table_privilege('service_role', 'public.food_counter_audit', 'SELECT')
     or not has_table_privilege('service_role', 'public.food_counter_audit', 'INSERT')
     or has_table_privilege('service_role', 'public.food_counter_audit', 'UPDATE')
     or has_table_privilege('service_role', 'public.food_counter_audit', 'DELETE')
     or has_table_privilege('service_role', 'public.food_counter_audit', 'TRUNCATE')
     or has_table_privilege('service_role', 'public.food_counter_audit', 'REFERENCES')
     or has_table_privilege('service_role', 'public.food_counter_audit', 'TRIGGER')
     or has_table_privilege('anon', 'public.food_counter_account_limits', 'SELECT')
     or has_table_privilege('authenticated', 'public.food_counter_no_shows', 'SELECT')
     or has_table_privilege('anon', 'public.food_counter_audit', 'INSERT')
     or has_function_privilege('anon', 'public.food_counter_write_audit(text,text,text,text,text,uuid,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.food_counter_account_is_paused(text)', 'execute')
     or has_function_privilege('anon', 'public.food_counter_lock_account(text)', 'execute')
     or has_function_privilege('authenticated', 'public.food_counter_set_store_settings(text,text,text,integer,integer)', 'execute')
     or has_function_privilege('anon', 'public.food_counter_restore_ordering(text,text,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.food_counter_restore_order_account(uuid,text)', 'execute')
     or not has_function_privilege('service_role', 'public.food_counter_write_audit(text,text,text,text,text,uuid,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.food_counter_lock_account(text)', 'execute')
     or not has_function_privilege('service_role', 'public.food_counter_restore_order_account(uuid,text)', 'execute') then
    raise exception 'cash pickup tables and functions must stay service_role only';
  end if;
end $$;

do $$ begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'food_counter_orders'
       and column_name in ('payment_method', 'payment_status', 'qr_path', 'proof_path')
  ) then
    raise exception 'cash pickup must not add payment-provider columns';
  end if;
end $$;

rollback;
select 'food counter cash pickup: all checks passed' as result;
