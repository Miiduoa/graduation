-- 到店付款點餐：店家、店員（Google 信箱邀請）、菜單與訂單。
-- 只給 Web 伺服器的 service_role 使用；anon／authenticated 沒有任何權限。
-- 學生與店員身分一律是 nuni 平台帳號（pa_…），由 Web 伺服器驗證 session 後傳入。

begin;

create table public.food_counter_stores (
  tenant_id text not null check (tenant_id ~ '^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$'),
  location_id text not null check (location_id ~ '^[A-Za-z0-9_-]{1,120}$'),
  name text not null check (length(btrim(name)) between 1 and 200),
  accepting boolean not null default false,
  accepting_changed_by text,
  accepting_changed_at timestamptz,
  pickup_day date,
  last_pickup_number integer not null default 0 check (last_pickup_number >= 0),
  created_at timestamptz not null default now(),
  primary key (tenant_id, location_id)
);

create table public.food_counter_staff (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  location_id text not null,
  email text not null check (
    email = lower(btrim(email)) and length(email) between 3 and 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  platform_account_id text check (platform_account_id ~ '^pa_[0-9a-f-]{36}$'),
  invited_by text not null,
  created_at timestamptz not null default now(),
  bound_at timestamptz,
  removed_at timestamptz,
  removed_by text,
  foreign key (tenant_id, location_id) references public.food_counter_stores (tenant_id, location_id) on delete cascade,
  check ((platform_account_id is null) = (bound_at is null)),
  check ((removed_at is null) = (removed_by is null))
);
create unique index food_counter_staff_active_email
  on public.food_counter_staff (tenant_id, location_id, email) where removed_at is null;
create index food_counter_staff_account
  on public.food_counter_staff (platform_account_id) where removed_at is null;
create index food_counter_staff_unbound_email
  on public.food_counter_staff (email) where removed_at is null and platform_account_id is null;

-- 最近一次 Google 登入時、由 Google 驗證過的信箱。
create table public.food_counter_account_emails (
  platform_account_id text primary key check (platform_account_id ~ '^pa_[0-9a-f-]{36}$'),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  verified_at timestamptz not null default now()
);
create index food_counter_account_emails_email on public.food_counter_account_emails (email);

create table public.food_counter_menu_items (
  tenant_id text not null,
  location_id text not null,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,120}$'),
  category text not null default '' check (length(category) <= 60),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 300),
  price integer not null check (price between 0 and 100000),
  available boolean not null default true,
  position integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, location_id, id),
  foreign key (tenant_id, location_id) references public.food_counter_stores (tenant_id, location_id) on delete cascade
);

create table public.food_counter_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  location_id text not null,
  platform_account_id text not null check (platform_account_id ~ '^pa_[0-9a-f-]{36}$'),
  idempotency_key uuid not null,
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 30),
  total integer not null check (total >= 0),
  note text not null default '' check (length(note) <= 200),
  state text not null check (state in ('placed', 'accepted', 'ready', 'picked_up', 'rejected', 'cancelled')),
  pickup_number integer not null check (pickup_number > 0),
  pickup_day date not null,
  handled_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  ready_at timestamptz,
  finished_at timestamptz,
  foreign key (tenant_id, location_id) references public.food_counter_stores (tenant_id, location_id),
  unique (platform_account_id, idempotency_key),
  unique (tenant_id, location_id, pickup_day, pickup_number)
);
create index food_counter_orders_store on public.food_counter_orders (tenant_id, location_id, created_at desc);
create index food_counter_orders_account on public.food_counter_orders (platform_account_id, created_at desc);

alter table public.food_counter_stores enable row level security;
alter table public.food_counter_staff enable row level security;
alter table public.food_counter_account_emails enable row level security;
alter table public.food_counter_menu_items enable row level security;
alter table public.food_counter_orders enable row level security;

revoke all on table public.food_counter_stores, public.food_counter_staff, public.food_counter_account_emails,
  public.food_counter_menu_items, public.food_counter_orders from public, anon, authenticated;
grant select on table public.food_counter_stores, public.food_counter_staff, public.food_counter_account_emails,
  public.food_counter_menu_items, public.food_counter_orders to service_role;

-- 有綁定帳號、未被移除的店員。
create function public.food_counter_is_staff(p_tenant text, p_location text, p_account text)
returns boolean language sql stable set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.food_counter_staff
     where tenant_id = p_tenant and location_id = p_location
       and platform_account_id = p_account and removed_at is null
  );
$$;

create function public.food_counter_fail(p_code text) returns void
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception using errcode = 'P0001', message = p_code;
end $$;

-- 登入後呼叫：記下驗證過的信箱，並把邀請給這個信箱、尚未綁定的店員身分交給此帳號。
create function public.food_counter_bind_email(p_account text, p_email text)
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare
  v_email text := lower(btrim(p_email));
  v_count integer;
begin
  insert into public.food_counter_account_emails (platform_account_id, email, verified_at)
  values (p_account, v_email, now())
  on conflict (platform_account_id) do update set email = excluded.email, verified_at = excluded.verified_at;
  update public.food_counter_staff
     set platform_account_id = p_account, bound_at = now()
   where email = v_email and removed_at is null and platform_account_id is null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create function public.food_counter_invite_staff(
  p_tenant text, p_location text, p_store_name text, p_email text, p_by text
) returns public.food_counter_staff language plpgsql set search_path = pg_catalog, public as $$
declare
  v_email text := lower(btrim(p_email));
  v_account text;
  v_row public.food_counter_staff;
begin
  insert into public.food_counter_stores (tenant_id, location_id, name)
  values (p_tenant, p_location, btrim(p_store_name))
  on conflict (tenant_id, location_id) do update set name = excluded.name;
  if exists (
    select 1 from public.food_counter_staff
     where tenant_id = p_tenant and location_id = p_location and email = v_email and removed_at is null
  ) then
    perform public.food_counter_fail('STAFF_ALREADY_INVITED');
  end if;
  -- 這個信箱已經用 Google 登入過，就直接綁定該帳號。
  select platform_account_id into v_account from public.food_counter_account_emails
   where email = v_email order by verified_at desc limit 1;
  insert into public.food_counter_staff (tenant_id, location_id, email, platform_account_id, bound_at, invited_by)
  values (p_tenant, p_location, v_email, v_account, case when v_account is null then null else now() end, p_by)
  returning * into v_row;
  return v_row;
end $$;

create function public.food_counter_remove_staff(p_staff uuid, p_by text)
returns public.food_counter_staff language plpgsql set search_path = pg_catalog, public as $$
declare
  v_row public.food_counter_staff;
begin
  update public.food_counter_staff set removed_at = now(), removed_by = p_by
   where id = p_staff and removed_at is null
  returning * into v_row;
  if not found then perform public.food_counter_fail('STAFF_NOT_FOUND'); end if;
  -- 沒有店員就不能接單。
  update public.food_counter_stores s set accepting = false, accepting_changed_by = p_by, accepting_changed_at = now()
   where s.tenant_id = v_row.tenant_id and s.location_id = v_row.location_id and s.accepting
     and not exists (
       select 1 from public.food_counter_staff
        where tenant_id = s.tenant_id and location_id = s.location_id
          and removed_at is null and platform_account_id is not null
     );
  return v_row;
end $$;

create function public.food_counter_set_accepting(
  p_tenant text, p_location text, p_account text, p_accepting boolean
) returns public.food_counter_stores language plpgsql set search_path = pg_catalog, public as $$
declare
  v_row public.food_counter_stores;
begin
  if not public.food_counter_is_staff(p_tenant, p_location, p_account) then
    perform public.food_counter_fail('STORE_NOT_FOUND');
  end if;
  update public.food_counter_stores
     set accepting = p_accepting, accepting_changed_by = p_account, accepting_changed_at = now()
   where tenant_id = p_tenant and location_id = p_location
  returning * into v_row;
  return v_row;
end $$;

create function public.food_counter_save_menu_item(
  p_tenant text, p_location text, p_account text, p_id text, p_category text, p_name text,
  p_description text, p_price integer, p_available boolean
) returns public.food_counter_menu_items language plpgsql set search_path = pg_catalog, public as $$
declare
  v_row public.food_counter_menu_items;
  v_position integer;
begin
  if not public.food_counter_is_staff(p_tenant, p_location, p_account) then
    perform public.food_counter_fail('STORE_NOT_FOUND');
  end if;
  if p_id is null then
    if (select count(*) from public.food_counter_menu_items where tenant_id = p_tenant and location_id = p_location) >= 300 then
      perform public.food_counter_fail('MENU_TOO_LARGE');
    end if;
    select coalesce(max(position), 0) + 1 into v_position from public.food_counter_menu_items
     where tenant_id = p_tenant and location_id = p_location;
    insert into public.food_counter_menu_items
      (tenant_id, location_id, id, category, name, description, price, available, position)
    values (p_tenant, p_location, 'item-' || gen_random_uuid(), btrim(p_category), btrim(p_name),
      btrim(p_description), p_price, p_available, v_position)
    returning * into v_row;
  else
    update public.food_counter_menu_items
       set category = btrim(p_category), name = btrim(p_name), description = btrim(p_description),
           price = p_price, available = p_available, updated_at = now()
     where tenant_id = p_tenant and location_id = p_location and id = p_id
    returning * into v_row;
    if not found then perform public.food_counter_fail('MENU_ITEM_NOT_FOUND'); end if;
  end if;
  return v_row;
end $$;

create function public.food_counter_delete_menu_item(
  p_tenant text, p_location text, p_account text, p_id text
) returns void language plpgsql set search_path = pg_catalog, public as $$
begin
  if not public.food_counter_is_staff(p_tenant, p_location, p_account) then
    perform public.food_counter_fail('STORE_NOT_FOUND');
  end if;
  delete from public.food_counter_menu_items
   where tenant_id = p_tenant and location_id = p_location and id = p_id;
  if not found then perform public.food_counter_fail('MENU_ITEM_NOT_FOUND'); end if;
end $$;

-- 價格與品名以伺服器端菜單為準；同一帳號用同一個 key 重送，回傳第一次建立的訂單。
create function public.food_counter_place_order(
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

create function public.food_counter_customer_cancel(p_order uuid, p_account text)
returns public.food_counter_orders language plpgsql set search_path = pg_catalog, public as $$
declare
  v_order public.food_counter_orders;
begin
  select * into v_order from public.food_counter_orders
   where id = p_order and platform_account_id = p_account for update;
  if not found then perform public.food_counter_fail('ORDER_NOT_FOUND'); end if;
  if v_order.state = 'cancelled' then return v_order; end if;
  if v_order.state <> 'placed' then perform public.food_counter_fail('ORDER_STATE_CHANGED'); end if;
  update public.food_counter_orders
     set state = 'cancelled', finished_at = now(), updated_at = now()
   where id = p_order
  returning * into v_order;
  return v_order;
end $$;

create function public.food_counter_staff_transition(p_order uuid, p_account text, p_action text)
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

revoke all on function
  public.food_counter_is_staff(text, text, text),
  public.food_counter_fail(text),
  public.food_counter_bind_email(text, text),
  public.food_counter_invite_staff(text, text, text, text, text),
  public.food_counter_remove_staff(uuid, text),
  public.food_counter_set_accepting(text, text, text, boolean),
  public.food_counter_save_menu_item(text, text, text, text, text, text, text, integer, boolean),
  public.food_counter_delete_menu_item(text, text, text, text),
  public.food_counter_place_order(text, text, text, uuid, jsonb, text),
  public.food_counter_customer_cancel(uuid, text),
  public.food_counter_staff_transition(uuid, text, text)
from public, anon, authenticated;
grant execute on function
  public.food_counter_is_staff(text, text, text),
  public.food_counter_fail(text),
  public.food_counter_bind_email(text, text),
  public.food_counter_invite_staff(text, text, text, text, text),
  public.food_counter_remove_staff(uuid, text),
  public.food_counter_set_accepting(text, text, text, boolean),
  public.food_counter_save_menu_item(text, text, text, text, text, text, text, integer, boolean),
  public.food_counter_delete_menu_item(text, text, text, text),
  public.food_counter_place_order(text, text, text, uuid, jsonb, text),
  public.food_counter_customer_cancel(uuid, text),
  public.food_counter_staff_transition(uuid, text, text)
to service_role;

-- 函式以 service_role 身分執行（security invoker），寫入需要的表權限。
grant insert, update on table public.food_counter_stores to service_role;
grant insert, update on table public.food_counter_staff to service_role;
grant insert, update on table public.food_counter_account_emails to service_role;
grant insert, update, delete on table public.food_counter_menu_items to service_role;
grant insert, update on table public.food_counter_orders to service_role;

commit;
