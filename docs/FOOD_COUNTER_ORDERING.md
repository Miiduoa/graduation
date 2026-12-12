# 到店付款點餐（food counter）

學生在店家頁點餐、到店付款取餐。資料在 Supabase 專案 `graduation`，只由 Web 伺服器以 service role 存取。

## 需要的設定

nuni-web（Fly）要有：

- `FOOD_COUNTER_ENABLED=true`（必須是字面 `true`，沒設就是關）
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

`FOOD_COUNTER_ENABLED` 是功能開關，與 `SUPABASE_URL`／`SUPABASE_SERVICE_ROLE_KEY` 是否存在無關，也不動 `ONLINE_ORDERING_ENABLED`。伺服器在 layout 把開關傳給畫面，不要用 `NEXT_PUBLIC_`。

旗標關閉時：`/api/nuni/food-counter/*` 與 `/api/platform-admin/store-staff*` 回 404；Google 登入不呼叫 bindStaff／bindEmail；店家頁不掛載點餐面板；餐廳列表不標接單中的店；`/merchant/counter` 與訂單頁的到店取餐號都不出現。

資料表與函式：`supabase/migrations/20261212152358_food_counter_ordering.sql`。
信箱唯一：`supabase/migrations/20261212204100_food_counter_account_email_unique.sql`（尚未套用至任何資料庫）。同一信箱只留最新登入的帳號；已綁定店員不因信箱改綁而換人，要換店員須管理員先移除再邀請。`service_role` 對 `food_counter_account_emails` 有 DELETE（`bind_email` 先刪再寫）。
SQL 測試：`supabase/tests/food_counter_ordering.test.sql`（結尾 rollback）。

## 流程

1. 平台管理員在 `/admin/ops` →「店員」選學校與店家，輸入店員的 Google 信箱。
2. 店員用該 Google 帳號登入 nuni 時，Google 驗證過的信箱會綁定成這家店的店員。已登入過的信箱在邀請時就直接綁定。
3. 店員在 `/merchant/counter` 管理菜單、按「開始接單」。
4. 店家有已綁定的店員且正在接單時，學生才看得到點餐；其餘時間只顯示菜單。
5. 訂單狀態：等店家接單 → 製作中 → 可以取餐 → 已取餐；店家可婉拒，學生在接單前可取消。
6. 「可以取餐」時，學生頁面會顯示提示並發出瀏覽器通知（頁面開著時）。

## 限制

- 只支援到店付款，沒有線上付款。
- 價格以伺服器端菜單為準；每個帳號在同一家店最多 3 張未完成訂單；每分鐘最多送出 6 次。
- 通知不是推播；手機 App 尚未接上，可用手機瀏覽器。
- 移除店家最後一位已綁定的店員時，會自動停止接單。
