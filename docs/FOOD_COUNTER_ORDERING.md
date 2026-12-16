# 到店付款點餐（food counter）

學生在店家頁選餐、送出訂單，到櫃檯取餐時現金付款。資料在 Supabase 專案 `graduation`，只由 Web 伺服器以 service role 存取。沒有 QR、沒有「我已付款」，也不呼叫任何金流服務。

## 需要的設定

nuni-web（Fly app `nuni-web`，`deploy/web/fly.nuni.toml`）要有：

- `FOOD_COUNTER_ENABLED=true`（必須是字面 `true`，沒設就是關；目前 toml 與程式預設都關）
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

`FOOD_COUNTER_ENABLED` 是功能開關，與 `SUPABASE_URL`／`SUPABASE_SERVICE_ROLE_KEY` 是否存在無關，也不動 `ONLINE_ORDERING_ENABLED`。伺服器在 layout 把開關傳給畫面，不要用 `NEXT_PUBLIC_`。

第一版現金取餐不要開 `ONLINE_ORDERING_ENABLED`（nuni-functions Fly、`deploy/functions-server/fly.toml` 目前刻意未設）。Web 建置也不要設 `NEXT_PUBLIC_ONLINE_ORDERING`。`NEXT_PUBLIC_FUNCTIONS_BASE_URL` 是 Web 映像建置時寫入的 Functions 位址（GitHub `vars.NEXT_PUBLIC_FUNCTIONS_BASE_URL`、`.github/workflows/web-release.yml`），與這條現金櫃檯路徑無關。

旗標關閉時：`/api/nuni/food-counter/*` 與 `/api/platform-admin/store-staff*` 回 404；Google 登入不呼叫 bindStaff／bindEmail；店家頁不掛載點餐面板；餐廳列表不標接單中的店；`/merchant/counter` 與訂單頁的到店取餐號都不出現。

資料表與函式：`supabase/migrations/20261212152358_food_counter_ordering.sql`。
信箱唯一：prod 已套用 `20261213035627`（與 repo 裡尚未套用的 `20261212204100_food_counter_account_email_unique.sql` 同內容，不要再套後者）。同一信箱只留最新登入的帳號；已綁定店員不因信箱改綁而換人，要換店員須管理員先移除再邀請。`service_role` 對 `food_counter_account_emails` 有 DELETE（`bind_email` 先刪再寫）。
現金限額與未取餐：`supabase/migrations/20261215120000_food_counter_cash_pickup.sql`（尚未套用至 prod）。
SQL 測試：`supabase/tests/food_counter_ordering.test.sql`、`supabase/tests/food_counter_cash_pickup.test.sql`（結尾 rollback）。

## 流程

1. 平台管理員在 `/admin/ops` →「店員」選學校與店家，輸入店員的 Google 信箱。
2. 店員用該 Google 帳號登入 nuni 時，Google 驗證過的信箱會綁定成這家店的店員。已登入過的信箱在邀請時就直接綁定。
3. 店員在 `/merchant/counter` 管理菜單、按「開始接單」。可一鍵暫停接單、設定進行中訂單上限與預估取餐分鐘。
4. 店家有已綁定的店員且正在接單時，已登入且該校身分為 verified 的學生才點得了餐。畫面按鈕寫「送出訂單・取餐時現金付款」。
5. 訂單狀態：等店家接單 → 製作中 → 可以取餐 → 已取餐；店家可婉拒或標「未取餐」，學生在接單前可取消。
6. 「可以取餐」時，學生頁面會顯示提示並發出瀏覽器通知（頁面開著時）。學生到櫃檯付現金取餐。
7. 同一學生 30 天內兩次未取餐，線上點餐暫停 7 天。視窗自 `now()-30 天`、上次 `restored_at`、已到期的 `paused_until` 三者最晚者起算，因此恢復或暫停到期後再未取餐一次不會立刻再暫停。店員只能從該張狀態為未取餐的訂單恢復；平台管理員可在店員頁輸入平台帳號恢復。暫停與恢復寫入 `food_counter_audit`。

## 限制

- 只支援取餐時現金付款，沒有線上付款、QR 或付款服務呼叫。
- 價格以伺服器端菜單為準。每個帳號在同一家店最多 1 張進行中訂單（`food_counter_orders_one_active_per_store` 部分唯一索引），全平台最多 2 張（下單與未取餐計數前對帳號取 `pg_advisory_xact_lock(hashtext('food_counter_account:' || 帳號))`）；每分鐘每帳號最多送出 6 次、每 IP 最多 20 次。店家另有進行中訂單上限（預設 30）。
- 已登入但該校身分尚未 verified 的學生，畫面顯示「請先確認這所學校的校園身分再點餐。」，不出現會 403 的送出按鈕。
- 通知不是推播；手機 App 尚未接上，可用手機瀏覽器。
- 移除店家最後一位已綁定的店員時，會自動停止接單。

## 正式開放前核對

一般 Web 發布不能開啟舊的線上付款點餐，也不能自動套資料庫變更。到店現金先在隔離環境通過資料庫測試（包含未取餐與限額）及一組學生／店員端到端驗收，再由營運人員分開執行：

1. 核對目標環境的 migration 歷程、可回復性及服務權限；由維運依正式變更程序套用缺少的現金取餐 migration，不重套同內容歷史版本。確認新 RPC 存在且未授予 `anon`／`authenticated` 直接呼叫權限。
2. 僅對已同意試營運的店家開放接單。保留原本停單狀態；確認店員帳號與店家綁定，並以測試環境的已驗證學生完成送出、店家接單、可取餐與結單。正式環境不對真實店家送測試訂單。
3. 啟用 Web 伺服器的 `FOOD_COUNTER_ENABLED`，保持舊版線上付款旗標關閉。核對未登入／未驗證者不能送單、店家可一鍵停止接單、畫面只標示到店付現。
4. 出現問題先讓店家停止接新單並處理已接訂單；無進行中訂單後關閉 Web 功能開關。若緊急關閉，另外聯絡已接單店家處理尚未完成的訂單，不刪除資料。
