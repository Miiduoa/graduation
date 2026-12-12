-- 平台預設會把新表的所有權限給 service_role；收斂成點餐功能實際需要的權限。
begin;
revoke all on table public.food_counter_stores, public.food_counter_staff, public.food_counter_account_emails,
  public.food_counter_menu_items, public.food_counter_orders from service_role;
grant select, insert, update on table public.food_counter_stores to service_role;
grant select, insert, update on table public.food_counter_staff to service_role;
grant select, insert, update on table public.food_counter_account_emails to service_role;
grant select, insert, update, delete on table public.food_counter_menu_items to service_role;
grant select, insert, update on table public.food_counter_orders to service_role;
commit;
