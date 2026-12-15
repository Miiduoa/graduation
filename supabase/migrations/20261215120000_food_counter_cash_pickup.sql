-- 到店付款（現金）限額、未取餐與暫停點餐。
-- 不新增金流、QR 或線上付款欄位。
--
-- 每帳號每店最多一張進行中訂單，以部分唯一索引保證；若既有資料已有重複，
-- 建立索引前會 RAISE 並整份 migration 回滾，不會刪除任何訂單。請先把多餘的
-- placed／accepted／ready 結案或取消後再套用。
-- 全平台最多兩張進行中、以及 30 天內兩次未取餐暫停，都在計數前對帳號
-- 取 pg_advisory_xact_lock(hashtext('food_counter_account:' || 帳號))。
begin;

alter table public.food_counter_stores
  add column if not exists max_active_orders integer not null default 30
    check (max_active_orders between 1 and 200),
  add column if not exists estimated_pickup_minutes integer
    check (estimated_pickup_minutes is null or estimated_pickup_minutes between 1 and 180);

alter table public.food_counter_orders drop constraint if exists food_counter_orders_state_check;
alter table public.food_counter_orders
  add constraint food_counter_orders_state_check
  check (state in ('placed', 'accepted', 'ready', 'picked_up', 'rejected', 'cancelled', 'no_show'));

do $$
begin
  if exists (
    select 1
      from public.food_counter_orders
     where state in ('placed', 'accepted', 'ready')
     group by platform_account_id, tenant_id, location_id
    having count(*) > 1
  ) then
    raise exception 'FOOD_COUNTER_ACTIVE_DUPLICATES: an account already has more than one active order at a store. Inspect food_counter_orders where state in (placed, accepted, ready), finish or cancel extras, then re-run this migration. Do not delete orders.';
  end if;
end $$;

create unique index if not exists food_counter_orders_one_active_per_store
  on public.food_counter_orders (platform_account_id, tenant_id, location_id)
  where state in ('placed', 'accepted', 'ready');

create table if not exists public.food_counter_account_limits (
  platform_account_id text primary key check (platform_account_id ~ '^pa_[0-9a-f-]{36}$'),
  paused_until timestamptz,
  paused_at timestamptz,
  paused_by text,
  restored_at timestamptz,
  restored_by text
);

create table if not exists public.food_counter_no_shows (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.food_counter_orders (id),
  tenant_id text not null,
  location_id text not null,
  platform_account_id text not null check (platform_account_id ~ '^pa_[0-9a-f-]{36}$'),
  marked_by text not null,
  marked_at timestamptz not null default clock_timestamp()
);
create unique index if not exists food_counter_no_shows_order
  on public.food_counter_no_shows (order_id);
create index if not exists food_counter_no_shows_account
  on public.food_counter_no_shows (platform_account_id, marked_at desc);

create table if not exists public.food_counter_audit (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor text not null,
  action text not null check (length(action) between 1 and 80),
  tenant_id text,
  location_id text,
  platform_account_id text,
  order_id uuid,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists food_counter_audit_account
  on public.food_counter_audit (platform_account_id, at desc);

alter table public.food_counter_account_limits enable row level security;
alter table public.food_counter_no_shows enable row level security;
alter table public.food_counter_audit enable row level security;

-- 平台預設會把新表的所有權限給 service_role（含 TRUNCATE）；先收回再只給實際需要的。
revoke all on table public.food_counter_account_limits, public.food_counter_no_shows, public.food_counter_audit
  from public, anon, authenticated, service_role;
grant select, insert, update on table public.food_counter_account_limits to service_role;
grant select, insert on table public.food_counter_no_shows to service_role;
grant select, insert on table public.food_counter_audit to service_role;

create or replace function public.food_counter_write_audit(
  p_actor text, p_action text, p_tenant text, p_location text, p_account text, p_order uuid, p_detail jsonb
) returns void language plpgsql set search_path = pg_catalog, public as $$
begin
  insert into public.food_counter_audit (actor, action, tenant_id, location_id, platform_account_id, order_id, detail)
  values (p_actor, p_action, p_tenant, p_location, p_account, p_order, coalesce(p_detail, '{}'::jsonb));
end $$;

create or replace function public.food_counter_account_is_paused(p_account text)
returns boolean language sql volatile set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.food_counter_account_limits
     where platform_account_id = p_account and paused_until is not null and paused_until > clock_timestamp()
  );
$$;

-- 同一帳號的下單與未取餐計數不能並行讀到過期的進行中張數。
create or replace function public.food_counter_lock_account(p_account text)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  if p_account is null or p_account !~ '^pa_[0-9a-f-]{36}$' then
    raise exception using errcode = 'P0001', message = 'INVALID_INPUT';
  end if;
  perform pg_advisory_xact_lock(hashtext('food_counter_account:' || p_account));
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
  v_store_open integer;
  v_account_open integer;
  v_constraint text;
begin
  select * into v_order from public.food_counter_orders
   where platform_account_id = p_account and idempotency_key = p_key;
  if found then
    if v_order.tenant_id <> p_tenant or v_order.location_id <> p_location then
      perform public.food_counter_fail('IDEMPOTENCY_CONFLICT');
    end if;
    return v_order;
  end if;
  perform public.food_counter_lock_account(p_account);
  if public.food_counter_account_is_paused(p_account) then
    perform public.food_counter_fail('ORDERING_PAUSED');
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
  select count(*) into v_store_open from public.food_counter_orders
   where platform_account_id = p_account and tenant_id = p_tenant and location_id = p_location
     and state in ('placed', 'accepted', 'ready');
  if v_store_open >= 1 then perform public.food_counter_fail('TOO_MANY_OPEN_ORDERS'); end if;
  select count(*) into v_account_open from public.food_counter_orders
   where platform_account_id = p_account and state in ('placed', 'accepted', 'ready');
  if v_account_open >= 2 then perform public.food_counter_fail('TOO_MANY_ACCOUNT_ORDERS'); end if;
  if (select count(*) from public.food_counter_orders
       where tenant_id = p_tenant and location_id = p_location
         and state in ('placed', 'accepted', 'ready')) >= v_store.max_active_orders then
    perform public.food_counter_fail('STORE_AT_CAPACITY');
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
  begin
    insert into public.food_counter_orders
      (tenant_id, location_id, platform_account_id, idempotency_key, items, total, note, state, pickup_number, pickup_day)
    values (p_tenant, p_location, p_account, p_key, v_items, v_total, btrim(coalesce(p_note, '')), 'placed', v_number, v_day)
    returning * into v_order;
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'food_counter_orders_one_active_per_store' then
        perform public.food_counter_fail('TOO_MANY_OPEN_ORDERS');
      end if;
      raise;
  end;
  return v_order;
end $$;

create or replace function public.food_counter_staff_transition(p_order uuid, p_account text, p_action text)
returns public.food_counter_orders language plpgsql set search_path = pg_catalog, public as $$
declare
  v_order public.food_counter_orders;
  v_from text[];
  v_to text;
  v_recent integer;
  v_since timestamptz;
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
    when 'no-show' then v_from := array['placed', 'accepted', 'ready']; v_to := 'no_show';
    else perform public.food_counter_fail('INVALID_INPUT');
  end case;
  if v_order.state = v_to then return v_order; end if;
  if not (v_order.state = any (v_from)) then perform public.food_counter_fail('ORDER_STATE_CHANGED'); end if;
  if v_to = 'no_show' then
    perform public.food_counter_lock_account(v_order.platform_account_id);
  end if;
  update public.food_counter_orders
     set state = v_to, handled_by = p_account, updated_at = now(),
         accepted_at = case when v_to = 'accepted' then now() else accepted_at end,
         ready_at = case when v_to = 'ready' then now() else ready_at end,
         finished_at = case when v_to in ('picked_up', 'rejected', 'no_show') then now() else finished_at end
   where id = p_order
  returning * into v_order;
  if v_to = 'no_show' then
    insert into public.food_counter_no_shows (order_id, tenant_id, location_id, platform_account_id, marked_by)
    values (v_order.id, v_order.tenant_id, v_order.location_id, v_order.platform_account_id, p_account);
    perform public.food_counter_write_audit(
      p_account, 'no_show', v_order.tenant_id, v_order.location_id, v_order.platform_account_id, v_order.id, '{}'::jsonb
    );
    select greatest(
             clock_timestamp() - interval '30 days',
             coalesce(restored_at, '-infinity'::timestamptz),
             case
               when paused_until is not null and paused_until <= clock_timestamp() then paused_until
               else '-infinity'::timestamptz
             end
           )
      into v_since
      from public.food_counter_account_limits
     where platform_account_id = v_order.platform_account_id;
    if v_since is null then
      v_since := clock_timestamp() - interval '30 days';
    end if;
    select count(*) into v_recent from public.food_counter_no_shows
     where platform_account_id = v_order.platform_account_id
       and marked_at > v_since;
    if v_recent >= 2 then
      insert into public.food_counter_account_limits (
        platform_account_id, paused_until, paused_at, paused_by, restored_at, restored_by
      ) values (
        v_order.platform_account_id, clock_timestamp() + interval '7 days', clock_timestamp(), p_account, null, null
      )
      on conflict (platform_account_id) do update
        set paused_until = excluded.paused_until, paused_at = excluded.paused_at,
            paused_by = excluded.paused_by, restored_at = null, restored_by = null;
      perform public.food_counter_write_audit(
        p_account, 'pause_ordering', v_order.tenant_id, v_order.location_id, v_order.platform_account_id, v_order.id,
        jsonb_build_object('days', 7, 'no_shows', v_recent)
      );
    end if;
  end if;
  return v_order;
end $$;

create or replace function public.food_counter_set_store_settings(
  p_tenant text, p_location text, p_account text, p_max_active integer, p_pickup_minutes integer
) returns public.food_counter_stores language plpgsql set search_path = pg_catalog, public as $$
declare
  v_row public.food_counter_stores;
begin
  if not public.food_counter_is_staff(p_tenant, p_location, p_account) then
    perform public.food_counter_fail('STORE_NOT_FOUND');
  end if;
  if p_max_active is null or p_max_active < 1 or p_max_active > 200 then
    perform public.food_counter_fail('INVALID_INPUT');
  end if;
  if p_pickup_minutes is not null and (p_pickup_minutes < 1 or p_pickup_minutes > 180) then
    perform public.food_counter_fail('INVALID_INPUT');
  end if;
  update public.food_counter_stores
     set max_active_orders = p_max_active, estimated_pickup_minutes = p_pickup_minutes
   where tenant_id = p_tenant and location_id = p_location
  returning * into v_row;
  if not found then perform public.food_counter_fail('STORE_NOT_FOUND'); end if;
  perform public.food_counter_write_audit(
    p_account, 'store_settings', p_tenant, p_location, p_account, null,
    jsonb_build_object('max_active_orders', p_max_active, 'estimated_pickup_minutes', p_pickup_minutes)
  );
  return v_row;
end $$;

create or replace function public.food_counter_restore_ordering(
  p_account text, p_by text, p_tenant text, p_location text
) returns boolean language plpgsql set search_path = pg_catalog, public as $$
begin
  perform public.food_counter_lock_account(p_account);
  if p_tenant is not null then
    if p_location is null or not public.food_counter_is_staff(p_tenant, p_location, p_by) then
      perform public.food_counter_fail('STORE_NOT_FOUND');
    end if;
  end if;
  update public.food_counter_account_limits
     set paused_until = null, restored_at = clock_timestamp(), restored_by = p_by
   where platform_account_id = p_account and paused_until is not null and paused_until > clock_timestamp();
  if not found then return false; end if;
  perform public.food_counter_write_audit(
    p_by, 'restore_ordering', p_tenant, p_location, p_account, null, '{}'::jsonb
  );
  return true;
end $$;

create or replace function public.food_counter_restore_order_account(p_order uuid, p_by text)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
declare
  v_order public.food_counter_orders;
begin
  select * into v_order from public.food_counter_orders where id = p_order;
  if not found then perform public.food_counter_fail('ORDER_NOT_FOUND'); end if;
  if v_order.state <> 'no_show' then perform public.food_counter_fail('ORDER_STATE_CHANGED'); end if;
  return public.food_counter_restore_ordering(
    v_order.platform_account_id, p_by, v_order.tenant_id, v_order.location_id
  );
end $$;

revoke all on function
  public.food_counter_write_audit(text, text, text, text, text, uuid, jsonb),
  public.food_counter_account_is_paused(text),
  public.food_counter_lock_account(text),
  public.food_counter_set_store_settings(text, text, text, integer, integer),
  public.food_counter_restore_ordering(text, text, text, text),
  public.food_counter_restore_order_account(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.food_counter_write_audit(text, text, text, text, text, uuid, jsonb),
  public.food_counter_account_is_paused(text),
  public.food_counter_lock_account(text),
  public.food_counter_place_order(text, text, text, uuid, jsonb, text),
  public.food_counter_staff_transition(uuid, text, text),
  public.food_counter_set_store_settings(text, text, text, integer, integer),
  public.food_counter_restore_ordering(text, text, text, text),
  public.food_counter_restore_order_account(uuid, text)
to service_role;

commit;
