-- 撤回 supabase/migrations/20261215120000_food_counter_cash_pickup.sql。
-- 本目錄不由 migration CLI 自動套用。有 no_show 列時失敗，不會刪訂單。
-- food_counter_no_shows 有列時預設失敗，避免未取餐歷史被 DROP TABLE 默默丟掉。
-- 確認要刪除該歷史後，在同一交易內先設：
--   set local nuni.drop_food_counter_no_shows = 'on';
-- 還原後 food_counter_place_order／food_counter_staff_transition 回到
-- 20261212152358_food_counter_ordering.sql 的內容。
-- 同一交易結尾會刪除 supabase_migrations.schema_migrations 的 20261215120000。
begin;
set local lock_timeout = '5s';

do $$
begin
  if exists (select 1 from public.food_counter_orders where state = 'no_show') then
    raise exception 'FOOD_COUNTER_ROLLBACK: finish or convert no_show orders before dropping the state. Do not delete orders.';
  end if;
  if exists (select 1 from public.food_counter_no_shows)
     and coalesce(current_setting('nuni.drop_food_counter_no_shows', true), '') <> 'on' then
    raise exception 'FOOD_COUNTER_ROLLBACK: food_counter_no_shows has rows; set nuni.drop_food_counter_no_shows = ''on'' to drop that history.';
  end if;
end $$;

create or replace function public.food_counter_place_order(
  p_tenant text, p_location text, p_account text, p_key uuid, p_items jsonb, p_note text
) returns public.food_counter_orders language plpgsql set search_path = pg_catalog, public as $$
declare
  v_store public.food_counter_stores;
  v_order public.food_counter_orders;
  v_item public.food_counter_menu_items;
  v_line record;
  v_items jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_day date := (now() at time zone 'Asia/Taipei')::date;
  v_number integer;
begin
  select * into v_order from public.food_counter_orders
   where platform_account_id = p_account and idempotency_key = p_key;
  if found then
    if v_order.tenant_id <> p_tenant or v_order.location_id <> p_location then
      perform public.food_counter_fail('IDEMPOTENCY_CONFLICT');
    end if;
    return v_order;
  end if;
  select * into v_store from public.food_counter_stores
   where tenant_id = p_tenant and location_id = p_location for update;
  if not found then perform public.food_counter_fail('STORE_NOT_FOUND'); end if;
  if not v_store.accepting or not exists (
    select 1 from public.food_counter_staff
     where tenant_id = p_tenant and location_id = p_location
       and removed_at is null and platform_account_id is not null
  ) then
    perform public.food_counter_fail('STORE_NOT_ACCEPTING');
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    perform public.food_counter_fail('INVALID_INPUT');
  end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) then
    perform public.food_counter_fail('INVALID_INPUT');
  end if;
  if (select count(*) from public.food_counter_orders
       where platform_account_id = p_account and tenant_id = p_tenant and location_id = p_location
         and state in ('placed', 'accepted', 'ready')) >= 3 then
    perform public.food_counter_fail('TOO_MANY_OPEN_ORDERS');
  end if;
  for v_line in
    select x->>'id' as id, x->'quantity' as quantity from jsonb_array_elements(p_items) x
  loop
    if jsonb_typeof(v_line.quantity) <> 'number' or (v_line.quantity)::text !~ '^[0-9]{1,2}$'
       or (v_line.quantity)::text::integer not between 1 and 20 then
      perform public.food_counter_fail('INVALID_INPUT');
    end if;
    select * into v_item from public.food_counter_menu_items
     where tenant_id = p_tenant and location_id = p_location and id = v_line.id;
    if not found or not v_item.available then perform public.food_counter_fail('ITEM_UNAVAILABLE'); end if;
    v_items := v_items || jsonb_build_object(
      'id', v_item.id, 'name', v_item.name, 'price', v_item.price,
      'quantity', (v_line.quantity)::text::integer
    );
    v_total := v_total + v_item.price * (v_line.quantity)::text::integer;
  end loop;
  v_number := case when v_store.pickup_day = v_day then v_store.last_pickup_number + 1 else 1 end;
  update public.food_counter_stores set pickup_day = v_day, last_pickup_number = v_number
   where tenant_id = p_tenant and location_id = p_location;
  insert into public.food_counter_orders
    (tenant_id, location_id, platform_account_id, idempotency_key, items, total, note, state, pickup_number, pickup_day)
  values (p_tenant, p_location, p_account, p_key, v_items, v_total, btrim(coalesce(p_note, '')), 'placed', v_number, v_day)
  returning * into v_order;
  return v_order;
end $$;

create or replace function public.food_counter_staff_transition(p_order uuid, p_account text, p_action text)
returns public.food_counter_orders language plpgsql set search_path = pg_catalog, public as $$
declare
  v_order public.food_counter_orders;
  v_from text[];
  v_to text;
begin
  select * into v_order from public.food_counter_orders where id = p_order for update;
  if not found or not public.food_counter_is_staff(v_order.tenant_id, v_order.location_id, p_account) then
    perform public.food_counter_fail('ORDER_NOT_FOUND');
  end if;
  case p_action
    when 'accept' then v_from := array['placed']; v_to := 'accepted';
    when 'reject' then v_from := array['placed', 'accepted']; v_to := 'rejected';
    when 'ready' then v_from := array['accepted']; v_to := 'ready';
    when 'picked-up' then v_from := array['ready']; v_to := 'picked_up';
    else perform public.food_counter_fail('INVALID_INPUT');
  end case;
  if v_order.state = v_to then return v_order; end if;
  if not (v_order.state = any (v_from)) then perform public.food_counter_fail('ORDER_STATE_CHANGED'); end if;
  update public.food_counter_orders
     set state = v_to, handled_by = p_account, updated_at = now(),
         accepted_at = case when v_to = 'accepted' then now() else accepted_at end,
         ready_at = case when v_to = 'ready' then now() else ready_at end,
         finished_at = case when v_to in ('picked_up', 'rejected') then now() else finished_at end
   where id = p_order
  returning * into v_order;
  return v_order;
end $$;

drop function if exists public.food_counter_restore_order_account(uuid, text);
drop function if exists public.food_counter_restore_ordering(text, text, text, text);
drop function if exists public.food_counter_set_store_settings(text, text, text, integer, integer);
drop function if exists public.food_counter_lock_account(text);
drop function if exists public.food_counter_account_is_paused(text);
drop function if exists public.food_counter_write_audit(text, text, text, text, text, uuid, jsonb);

drop table if exists public.food_counter_audit;
drop table if exists public.food_counter_no_shows;
drop table if exists public.food_counter_account_limits;

drop index if exists public.food_counter_orders_one_active_per_store;

alter table public.food_counter_orders drop constraint if exists food_counter_orders_state_check;
alter table public.food_counter_orders
  add constraint food_counter_orders_state_check
  check (state in ('placed', 'accepted', 'ready', 'picked_up', 'rejected', 'cancelled'));

alter table public.food_counter_stores drop column if exists max_active_orders;
alter table public.food_counter_stores drop column if exists estimated_pickup_minutes;

delete from supabase_migrations.schema_migrations
where version = '20261215120000';

commit;
