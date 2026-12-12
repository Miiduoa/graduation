# 店家菜單與餐點庫存候選

這是可供上游審查、整合的 API 候選，**尚未部署**。來源固定為 [Miiduoa/nuni-prod `9de47b4b3492325e430562c37bcad552867162db`](https://github.com/Miiduoa/nuni-prod/tree/9de47b4b3492325e430562c37bcad552867162db)。此資料夾不修改 graduation 的產品 app 或 shared，也不開啟發布旗標。

## 契約

所有路由都在 `/v1/auth/platform/merchant-workspaces/:tenantId/:locationId` 下，使用既有平台 session、approved 申請者與有效 manager assignment，並重新檢查營運狀態。

| 方法／路徑 | 輸入 | 成功回應 |
| --- | --- | --- |
| `GET /menu` | 路徑 scope | `{ tenantId, locationId, menuVersionId, currency: 'TWD', items }` |
| `POST /menu/items` | `idempotencyKey, expectedMenuVersionId` 加上完整可編輯欄位 | HTTP 201，完整 receipt |
| `PUT /menu/items/:itemId` | `idempotencyKey, expectedRevision` 加上完整可編輯欄位 | HTTP 200，完整 receipt |

可編輯欄位為 `name`（去頭尾空白後 1–200 字）、`description`（0–1,000 字）、`priceMinor`（整數 1–10,000,000）、`allergens`（最多 30 個，每個 1–80 字，去頭尾空白後不可重複）、`available`（boolean）、`remainingStock`（整數 0–100,000）。不接受其他欄位，也不自動提供缺漏欄位。

`priceMinor` 沿既有餐飲契約，數值 **85 表示 NT$85**，不是 0.85 元。`idempotencyKey` 為小寫裸 UUID；不能加 `food-` 前綴。菜單與品項 ID 接受長度最多 120 的安全路徑片段，因為真實 seed 已有 `food-menu-main-v1`／`food-item-chicken` 等非 UUID ID。新建品項使用 `food-item_<UUID>`，新建庫存使用 `food-stock_<UUID>`。

每個 item 回傳全部可編輯欄位，以及 `id, reservedStock, revision`。`revision` 為 64 位小寫 SHA-256，輸入包含 tenant、location、menu、item、stock IDs、品項欄位、餐點 on-hand/reserved 和 stock version。預留後再釋出、即使數量回到原值，stock version 仍使舊編輯衝突。

receipt 為 `{ tenantId, locationId, menuVersionId, idempotencyKey, item }`；測試直接以 graduation 的 `parseMerchantMenuReceipt` 檢查 scope、操作 key、品項 ID 與所有送出欄位一致。

### 庫存的實際意義

`remainingStock` 是 `food_stock_items.on_hand - reserved` 的**餐點庫存原始可用數**。它不是完整的可製作容量：上游採購系統另有配方、原料批次與到期限制，顧客點餐仍由原流程檢查原料是否足夠。本候選不編輯原料、配方、營養標示、加料、廚房站或舊訂單快照。

更新將 `on_hand` 設為 **交易中鎖定的 reserved + 新 remainingStock**，不從用戶端收取或改寫 reserved。即使店家把可用數改為 0，既有訂單／報價的預留單位仍被保留。每次成功更新遞增 stock version，品項與庫存一同提交。

## 交易與授權

1. 在同一個交易中鎖定並檢查 active 平台帳號；呼叫原 `FoodMerchantWorkspaceService.resolveMerchantActor(tx, actor, tenantId, locationId, true)`。這保留 approved application、persona、active person、manager assignment 與 valid-until 的原界線。
2. 鎖定 persona，從同一來源匯入 `operationalMerchantLocationPredicate`，以 `FOR SHARE OF readiness,location,merchant` 重查營運狀態。已啟用後暫停接單（closed + 非公開）可管理菜單；停權、不一致旗標或尚未啟用均拒絕。
3. 鎖定最新 published menu，寫入用 `FOR UPDATE`，讀取用 `FOR SHARE`。使用既有 `idempotency_records` 按 tenant + person + operation + key claim/replay，hash 包含 location、item、expected value 與所有輸入。撤權或停權者不能藉 replay 讀回舊資料。
4. create 核對 expected menu 並在菜單鎖內計數；update 鎖定同 tenant、同據點、目前菜單的 item + stock，再核對 revision。
5. 寫 item／stock、原有 append-only `food_inventory_ledger`（adjust，reserved delta 為 0）與 `audit_events`，最後儲存完整 idempotency receipt。任一步失敗都回滾，沒有孤兒 stock 或「成功但未記錄」的結果。

同一請求重送回傳第一次成功的原 receipt，不重新建立品項、不追加 audit 或 ledger。不同輸入重用 key 回 409。即使後續菜單換版，仍可回放已成功 receipt；若目前連 published menu 都不存在，最新菜單檢查會先回 404，客戶端不得自行換 key 當作未成功重送。

### 菜單發布與並行界線

實際 migration `010_food_ordering.sql` 有 partial unique index `food_one_published_menu_per_location`，每個據點只能有一份 published menu。替換版本需要先改掉現有 published row，而本服務的 row lock 會阻擋這個更新。既有 `createInitialMenu` 同時取得 location/readiness/merchant/application 的更新鎖，因此也會與本服務的 location share lock 互斥。已讀取的 `food-service.ts` 沒有一般菜單發布 writer；初始建置與離線 seed 才有版本新增，`pu-food-wave1-seed.ts` 另有 published upsert。

這些是來源與資料庫約束證據，**不是 PostgreSQL 多連線競爭測試的通過證明**。離線 seed 不應在營運寫入期間當作正常菜單編輯器使用。正式整合仍須以完整上游確認所有 publisher／recipe writer 的鎖順序，測試更新、報價預留、發布、營養／配方作業間的競爭與 deadlock/retry；本候選不改全域 transaction retry 行為。

## 明確錯誤

| 狀況 | code／status |
| --- | --- |
| 欄位不合法、重複過敏原、未知欄位、路徑注入 | `INVALID_INPUT`／422 |
| 已讀菜單換版，或品項／預留庫存 revision 變動 | `FOOD_MERCHANT_MENU_CONFLICT`／409 |
| 菜單超過 500 項或新增將超限 | `FOOD_MERCHANT_MENU_TOO_LARGE`／409 |
| 不相容歷史資料、餐點庫存超出契約、據點關聯錯誤 | `FOOD_MERCHANT_MENU_DATA_INVALID`／409 |
| 沒有 published menu／目前菜單無此品項 | `FOOD_MERCHANT_MENU_NOT_FOUND`／404、`FOOD_MENU_ITEM_NOT_FOUND`／404 |
| 重用 key 改了輸入／同一操作仍未完成 | `IDEMPOTENCY_CONFLICT`／409、`IDEMPOTENCY_IN_PROGRESS`／409 |

GET 讀取最多 501 列以辨認超限，超限整個請求失敗，**不悄悄截成 500 項**。資料若超出契約也不改成 0、不截斷庫存。這需要場域管理者處理資料或正式擴充契約。

## 可重現 prepare

`source.json` 記錄精確 commit、17 個上游來源的 SHA-256／git blob、3 個 overlay 檔案 hash 與整合後 app hash。prepare 只接受乾淨的**明確傳入、固定 commit** checkout；拒絕 staged／unstaged／untracked 變更、hash drift、重複套用、已存在目的檔與 symlink。app 只增加 import 和既有 merchant route 旁的註冊呼叫，不改全域 auth gate、角色、發布旗標或原 rate-limit 設定。

```bash
python deploy/nuni-api/merchant-menu/prepare.py --checkout /absolute/path/to/pinned-nuni-checkout
python deploy/nuni-api/merchant-menu/prepare.py --checkout /absolute/path/to/pinned-nuni-checkout --apply
```

第一個命令只顯示計畫。第二個只寫 `apps/api/src/merchant-menu/{contracts,service,routes}.ts` 與 `apps/api/src/app.ts`，不 stage、不 commit、不 build、不 migration、不部署。沒有 `--force`、pin override 或跳過 gate 的選項。

本輪僅透過 GitHub 取得 pinned 檔案與 tree，沒有完整上游 checkout；因此**尚未在完整 pinned upstream 執行 prepare、API typecheck／build、全 migration graph 或 runtime grant inventory 檢查**。prepare 的正向測試使用明確標示的 synthetic git fixture，正式 CLI 仍只接受真實 pinned commit。

上游 runtime SQL grant inventory 有自己的來源檢查。這份候選不刪除、不忽略或降級該 gate；正式整合必須用上游正常工具產生／審查新增服務的 inventory，再完成完整 build 與既有回歸。`source.json.remainingGates` 和 prepare 輸出保留這些未完成項目。

## 本輪驗證

在 graduation 根目錄、既有依賴已安裝後：

```bash
node deploy/nuni-api/merchant-menu/tests/run.mjs
python deploy/nuni-api/merchant-menu/tests/prepare_test.py
node scripts/check-figma-coverage.mjs
```

SQL 測試用 graduation 已安裝的 **PGlite 0.3.15、Node.js 22.23.5、pnpm 10.28.2** 執行來自 pinned schema/migrations 的**相關 DDL 原文摘錄**，並執行原始 approved-manager resolver。上游套件宣告 PGlite 0.5.4，仍須在其固定依賴組合重跑。fixture 的精確來源與 SHA-256／git blob 在 `tests/fixtures/provenance.json`；runner 先檢查 fixture hash。只有不會被這條 auth path 呼叫的 workspace display helpers 以會直接 throw 的 stub 隔離。平台 HTTP session 解析則在 route adapter 測試以 fake provider 驗證呼叫；並未對真正登入 session 或 Fastify HTTP server 做線上驗收。

16 個 SQL／adapter 測試涵蓋 seed ID、whole TWD、shared parser、全部編輯欄位、保留 reserved、revision 衝突與預留往返、成功後重送、換版、真實角色／撤權判定、營運開關、嚴格輸入與 path injection、500 上限、歷史不相容資料、audit/completion failure 回滾、append-only ledger，以及 route session／scope／cache／rate-limit。另有 8 個 prepare 安全測試。這些測試不涵蓋完整 PostgreSQL 多連線、正式 runtime grants 或 production deployment。
