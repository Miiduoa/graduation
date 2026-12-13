-- food_counter_account_emails.email 改為 UNIQUE。
-- 此檔只進版本庫，不要對任何資料庫執行。
--
-- 重複處理（確定性、不刪店員／菜單／訂單）：
-- 同一 email 若已有多筆綁定，只移除較舊的綁定列。
-- 排序：verified_at 新的優先；同一時間則 platform_account_id 字典序較大者留下。
-- 留下的列是「目前這封信箱對應的帳號」；被拿掉的只是同一信箱的舊綁定。

begin;

delete from public.food_counter_account_emails as older
  using public.food_counter_account_emails as newer
 where older.email = newer.email
   and older.platform_account_id <> newer.platform_account_id
   and (
     newer.verified_at > older.verified_at
     or (
       newer.verified_at = older.verified_at
       and newer.platform_account_id > older.platform_account_id
     )
   );

drop index if exists public.food_counter_account_emails_email;
alter table public.food_counter_account_emails
  add constraint food_counter_account_emails_email_key unique (email);

-- bind_email 先 DELETE 再 INSERT，security invoker 需要表 DELETE。
-- 不授給 anon／authenticated，不加 SECURITY DEFINER，也不動其他表。
grant delete on table public.food_counter_account_emails to service_role;

-- 同一信箱只綁最新登入的帳號：先移走其他帳號對這封信箱的列，再寫入此帳號。
-- 已綁定店員（platform_account_id 非空）不因信箱改綁而換人；只綁尚未綁定的邀請。
-- 要換店員須管理員先移除再邀請。
create or replace function public.food_counter_bind_email(p_account text, p_email text)
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare
  v_email text := lower(btrim(p_email));
  v_count integer;
begin
  delete from public.food_counter_account_emails
   where email = v_email and platform_account_id is distinct from p_account;
  insert into public.food_counter_account_emails (platform_account_id, email, verified_at)
  values (p_account, v_email, now())
  on conflict (platform_account_id) do update set email = excluded.email, verified_at = excluded.verified_at;
  update public.food_counter_staff
     set platform_account_id = p_account, bound_at = now()
   where email = v_email and removed_at is null and platform_account_id is null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

commit;
