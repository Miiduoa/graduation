-- 到店付款點餐的資料庫回歸：在可丟棄的 PostgreSQL 執行
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/food_counter_ordering.test.sql
-- 需要已套用 20261212152358_food_counter_ordering.sql 與
-- 20261212204100_food_counter_account_email_unique.sql。任一檢查失敗即中止。

begin;

create or replace function pg_temp.expect_error(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected % but statement succeeded: %', p_code, p_sql;
exception when others then
  if sqlerrm <> p_code then raise exception 'expected %, got %', p_code, sqlerrm; end if;
end $$;

-- 店員邀請：未登入過的信箱先不綁定，登入後才綁定。
select public.food_counter_invite_staff('pu', 'pu-yami', 'YAMI快餐', ' Owner@Example.com ', 'pa_00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select public.food_counter_invite_staff('pu','pu-yami','YAMI快餐','owner@example.com','x')$$, 'STAFF_ALREADY_INVITED');
do $$ begin
  if (select platform_account_id from food_counter_staff where email = 'owner@example.com') is not null then
    raise exception 'invite must not bind before sign-in';
  end if;
end $$;

-- 沒有綁定的店員時不能接單、也不能下單。
select pg_temp.expect_error($$select public.food_counter_set_accepting('pu','pu-yami','pa_11111111-1111-1111-1111-111111111111',true)$$, 'STORE_NOT_FOUND');

select public.food_counter_bind_email('pa_11111111-1111-1111-1111-111111111111', 'OWNER@example.com');
do $$ begin
  if not public.food_counter_is_staff('pu', 'pu-yami', 'pa_11111111-1111-1111-1111-111111111111') then
    raise exception 'sign-in must bind the invite';
  end if;
end $$;

-- 同一信箱再綁到別的帳號時，只留下最新的帳號。
select public.food_counter_bind_email('pa_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'shared@example.com');
select public.food_counter_bind_email('pa_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'shared@example.com');
do $$ begin
  if (select count(*) from food_counter_account_emails where email = 'shared@example.com') <> 1 then
    raise exception 'email must be unique';
  end if;
  if (select platform_account_id from food_counter_account_emails where email = 'shared@example.com')
       <> 'pa_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' then
    raise exception 'newest binding must win';
  end if;
end $$;

-- 已登入過的信箱：邀請時直接綁定。
select public.food_counter_bind_email('pa_22222222-2222-2222-2222-222222222222', 'second@example.com');
select public.food_counter_invite_staff('pu', 'pu-yami', 'YAMI快餐', 'second@example.com', 'op');
do $$ begin
  if not public.food_counter_is_staff('pu', 'pu-yami', 'pa_22222222-2222-2222-2222-222222222222') then
    raise exception 'known email must bind on invite';
  end if;
end $$;

-- 菜單只有店員能改。
select pg_temp.expect_error($$select public.food_counter_save_menu_item('pu','pu-yami','pa_99999999-9999-9999-9999-999999999999',null,'','雞腿飯','',90,true)$$, 'STORE_NOT_FOUND');
select public.food_counter_save_menu_item('pu', 'pu-yami', 'pa_11111111-1111-1111-1111-111111111111', null, '飯類', '雞腿飯', '', 90, true);
select public.food_counter_save_menu_item('pu', 'pu-yami', 'pa_11111111-1111-1111-1111-111111111111', null, '飯類', '排骨飯', '', 85, false);

create temp table ids as
  select (select id from food_counter_menu_items where name = '雞腿飯') as chicken,
         (select id from food_counter_menu_items where name = '排骨飯') as pork;

-- 未開始接單時不能下單。
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-yami','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000001','[{"id":"%s","quantity":1}]','')$$, (select chicken from ids)), 'STORE_NOT_ACCEPTING');

select public.food_counter_set_accepting('pu', 'pu-yami', 'pa_11111111-1111-1111-1111-111111111111', true);

-- 售完、重複品項、數量不合法都拒絕；價格以伺服器端為準。
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-yami','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000002','[{"id":"%s","quantity":1}]','')$$, (select pork from ids)), 'ITEM_UNAVAILABLE');
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-yami','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000003','[{"id":"%1$s","quantity":1},{"id":"%1$s","quantity":2}]','')$$, (select chicken from ids)), 'INVALID_INPUT');
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-yami','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000004','[{"id":"%s","quantity":0}]','')$$, (select chicken from ids)), 'INVALID_INPUT');
select pg_temp.expect_error(format($$select public.food_counter_place_order('pu','pu-yami','pa_33333333-3333-3333-3333-333333333333','00000000-0000-4000-8000-000000000005','[{"id":"%s","quantity":1.5}]','')$$, (select chicken from ids)), 'INVALID_INPUT');

create temp table first_order as
  select * from public.food_counter_place_order('pu', 'pu-yami', 'pa_33333333-3333-3333-3333-333333333333',
    '00000000-0000-4000-8000-000000000010', format('[{"id":"%s","quantity":2}]', (select chicken from ids))::jsonb, ' 不要辣 ');
do $$ declare o food_counter_orders; begin
  select * into o from first_order;
  if o.total <> 180 or o.pickup_number <> 1 or o.state <> 'placed' or o.note <> '不要辣' then
    raise exception 'unexpected order %', row_to_json(o);
  end if;
end $$;

-- 同一個 key 重送回傳同一張單，不重新編號。
do $$ declare o food_counter_orders; begin
  select * into o from public.food_counter_place_order('pu', 'pu-yami', 'pa_33333333-3333-3333-3333-333333333333',
    '00000000-0000-4000-8000-000000000010', '[]'::jsonb, '');
  if o.id <> (select id from first_order) then raise exception 'replay must return the first order'; end if;
  if (select last_pickup_number from food_counter_stores where location_id = 'pu-yami') <> 1 then
    raise exception 'replay must not consume a pickup number';
  end if;
end $$;

-- 顧客只能取消自己還沒被接的單；別人看不到。
select pg_temp.expect_error(format($$select public.food_counter_customer_cancel('%s','pa_44444444-4444-4444-4444-444444444444')$$, (select id from first_order)), 'ORDER_NOT_FOUND');

-- 非店員不能處理訂單；狀態要照順序。
select pg_temp.expect_error(format($$select public.food_counter_staff_transition('%s','pa_99999999-9999-9999-9999-999999999999','accept')$$, (select id from first_order)), 'ORDER_NOT_FOUND');
select pg_temp.expect_error(format($$select public.food_counter_staff_transition('%s','pa_11111111-1111-1111-1111-111111111111','ready')$$, (select id from first_order)), 'ORDER_STATE_CHANGED');
select public.food_counter_staff_transition((select id from first_order), 'pa_11111111-1111-1111-1111-111111111111', 'accept');
select pg_temp.expect_error(format($$select public.food_counter_customer_cancel('%s','pa_33333333-3333-3333-3333-333333333333')$$, (select id from first_order)), 'ORDER_STATE_CHANGED');
select public.food_counter_staff_transition((select id from first_order), 'pa_22222222-2222-2222-2222-222222222222', 'ready');
select public.food_counter_staff_transition((select id from first_order), 'pa_22222222-2222-2222-2222-222222222222', 'picked-up');
do $$ begin
  if (select state from food_counter_orders where id = (select id from first_order)) <> 'picked_up' then
    raise exception 'order must be picked up';
  end if;
end $$;

-- 第二張單編號遞增，顧客可取消未接的單。
do $$ declare o food_counter_orders; begin
  select * into o from public.food_counter_place_order('pu', 'pu-yami', 'pa_33333333-3333-3333-3333-333333333333',
    '00000000-0000-4000-8000-000000000011', format('[{"id":"%s","quantity":1}]', (select chicken from ids))::jsonb, '');
  if o.pickup_number <> 2 then raise exception 'expected pickup number 2'; end if;
  select * into o from public.food_counter_customer_cancel(o.id, 'pa_33333333-3333-3333-3333-333333333333');
  if o.state <> 'cancelled' then raise exception 'customer cancel failed'; end if;
end $$;

-- 移除最後一位已綁定店員時自動停止接單。
select public.food_counter_remove_staff((select id from food_counter_staff where email = 'second@example.com'), 'op');
do $$ begin
  if not (select accepting from food_counter_stores where location_id = 'pu-yami') then
    raise exception 'one staff remains, store keeps accepting';
  end if;
end $$;
select public.food_counter_remove_staff((select id from food_counter_staff where email = 'owner@example.com'), 'op');
do $$ begin
  if (select accepting from food_counter_stores where location_id = 'pu-yami') then
    raise exception 'store without staff must stop accepting';
  end if;
  if public.food_counter_is_staff('pu', 'pu-yami', 'pa_11111111-1111-1111-1111-111111111111') then
    raise exception 'removed staff must lose access';
  end if;
end $$;
select pg_temp.expect_error($$select public.food_counter_remove_staff((select id from food_counter_staff where email = 'owner@example.com'), 'op')$$, 'STAFF_NOT_FOUND');

-- 移除後可重新邀請同一個信箱。
select public.food_counter_invite_staff('pu', 'pu-yami', 'YAMI快餐', 'owner@example.com', 'op');

-- 已綁定店員：之後同一信箱改綁到別的帳號時，店員列仍留在原帳號。
select public.food_counter_invite_staff('pu', 'pu-yami', 'YAMI快餐', 'keep@example.com', 'op');

do $$ begin
  if not has_table_privilege('service_role', 'public.food_counter_account_emails', 'DELETE') then
    raise exception 'service_role must delete food_counter_account_emails';
  end if;
end $$;

-- 正式路徑是 service_role RPC：初次綁定、同帳號重登、不同帳號同信箱。
set local role service_role;
select public.food_counter_bind_email('pa_55555555-5555-5555-5555-555555555555', 'role@example.com');
select public.food_counter_bind_email('pa_55555555-5555-5555-5555-555555555555', 'role@example.com');
select public.food_counter_bind_email('pa_66666666-6666-6666-6666-666666666666', 'role@example.com');
select public.food_counter_bind_email('pa_77777777-7777-7777-7777-777777777777', 'keep@example.com');
select public.food_counter_bind_email('pa_88888888-8888-8888-8888-888888888888', 'keep@example.com');
reset role;

do $$ begin
  if (select count(*) from food_counter_account_emails where email = 'role@example.com') <> 1 then
    raise exception 'service_role bind must keep email unique';
  end if;
  if (select platform_account_id from food_counter_account_emails where email = 'role@example.com')
       <> 'pa_66666666-6666-6666-6666-666666666666' then
    raise exception 'service_role newest binding must win';
  end if;
  if (select platform_account_id from food_counter_staff where email = 'keep@example.com' and removed_at is null)
       <> 'pa_77777777-7777-7777-7777-777777777777' then
    raise exception 'bound staff must stay on the original account';
  end if;
  if (select platform_account_id from food_counter_account_emails where email = 'keep@example.com')
       <> 'pa_88888888-8888-8888-8888-888888888888' then
    raise exception 'email rebinding must not require staff transfer';
  end if;
  if not exists (select 1 from food_counter_orders where id = (select id from first_order)) then
    raise exception 'bind_email must not delete orders';
  end if;
  if not exists (select 1 from food_counter_staff where email = 'keep@example.com' and removed_at is null) then
    raise exception 'bind_email must not remove staff';
  end if;
end $$;

-- 外部角色沒有任何權限。
do $$ begin
  if has_table_privilege('anon', 'public.food_counter_orders', 'select')
     or has_table_privilege('authenticated', 'public.food_counter_staff', 'select')
     or has_table_privilege('anon', 'public.food_counter_account_emails', 'delete')
     or has_table_privilege('authenticated', 'public.food_counter_account_emails', 'delete')
     or has_function_privilege('anon', 'public.food_counter_place_order(text,text,text,uuid,jsonb,text)', 'execute')
     or has_function_privilege('authenticated', 'public.food_counter_invite_staff(text,text,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.food_counter_bind_email(text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.food_counter_bind_email(text,text)', 'execute') then
    raise exception 'anon/authenticated must not reach food counter data';
  end if;
end $$;

rollback;
select 'food counter ordering: all checks passed' as result;
