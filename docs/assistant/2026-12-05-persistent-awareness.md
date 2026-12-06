# nuni：持久記憶、背景感知與提醒

這一輪接續 PR #1010 的全站已確認安排追蹤，補上同一平台帳號與校園的伺服器狀態。目標是讓助理持續取得已授權來源、記得本人明確保存的事項，並在合適的時間提出有來源的提醒。

## 使用者可以做什麼

在 Web「設定 → 助理」與 App 設定的 AI 助理區，可以開啟持續留意、選擇來源、設定立即／每小時／每日整理及勿擾時段，並新增、修改、刪除或清除記憶。預設保留 22:00–08:00 台灣時間的勿擾設定；持續留意需本人開啟。

對話支援下列完整要求，不需要同意雲端模型才能使用：

- `記住偏好：我喜歡早上讀書`
- `記住目標：本學期每週複習資料庫`
- `你記得我什麼`
- `忘記：我喜歡早上讀書`
- `把記憶「舊的完整內容」改成「新的完整內容」`
- `清除全部記憶`
- `你在留意什麼`

寫入成功回覆以伺服器回執及 revision 為準。另一裝置先更新時，這台裝置保留草稿，重新讀取後才能合併；舊 revision 不能覆蓋新內容或把已刪記憶寫回來。清除記憶不會清除個人行事曆。

記憶資料與近況回覆不會自動加入後續模型的對話歷史。使用者同意本次雲端回答時，Web 會在伺服器端重新讀取目前帳校的相關明確記憶，以限量、非指令的資料提供給模型；未儲存的草稿與其他帳號資料不會被帶入。模型輸出不會自行寫成記憶。

## 真實觀察範圍

| 來源 | 讀取依據 | 明確保留的限制 |
| --- | --- | --- |
| 正式課程 | active 帳號、核可課程目錄、同校同學年學期與版本、有效學生或負責教師核可 | 未核可邀請、個人課表或自行選擇角色不構成課程權限。學生看本人提交狀態；教師只取得待批閱數，不帶入學生作答內容。 |
| 課表與個人行程 | 同帳號、同校園的持久 personal import ledger | 比對未來七天、本學期課程及已同步行程；全天事項保留日期範圍，不當成午夜會議或時段衝突。 |
| 校園公告 | 原有公開 Firestore reader、校園可見性與來源健康資訊 | 使用實際發布時間；第一次讀到舊公告不冒充剛發布。來源不完整時標示 partial。 |
| TronClass | 平台 owner 的既有 binding 與明確 readCourseData grant，讀取前後重核 revision／grant | 不保存新 session，不跳過連線期限；未知繳交狀態仍是 unknown。綁定過期或撤權時顯示待重新連線。 |

每一來源最多保留 250 筆觀察，超過上限明確標為部分結果。來源失敗、缺列或截斷不能推論成已完成。來源的 semantic version 不含每次輪詢時間；相同內容不會因為重讀而產生新提醒。

這些能力沒有宣稱接通 Gmail、Google 私人行事曆、未串接的借閱系統，或使用者裝置上其他 App 的活動。

## 背景工作與提醒

Node instrumentation 啟動長時間存在的伺服器 scheduler。scheduler 每 30 秒處理到期工作，每個帳校 scope 預設五分鐘核對一次，最多同時處理三個 scope；實際延遲還受來源回應時間與佇列量影響。瀏覽器關閉不會撤銷已保存的觀察設定。多程序共用 PostgreSQL lease，來源讀取逾時、暫停、換 generation 或帳號關閉後，舊工作不能提交新結果。

提醒決策涵蓋作業接近截止、活動即將開始、來源變動、新公告及有實際起訖時間的行程衝突。每則提醒綁定來源 ID、來源版本、業務有效期限與持久去重鍵。完成、關閉、來源改動、到期或撤權會讓原提醒失效。勿擾時間會延後提醒，延後到已無意義的期限外則不投遞。

站內提醒由相同帳號 snapshot 供 Web／App 讀取。外部通知沿用既有通知管線，只有已存在的有效 persona 映射才建立原有 notification。正式 provider 外送之前必須安裝新的交易 guard，再次讀取當前來源；暫時無法核對時延期。`delivered` 只代表站內通知列與 outbox link 一起建立，不是推播送達回條。

通知橋接未啟用時，提醒仍在 outbox 排隊，尚不顯示在助理提醒清單；使用者可以查閱已成功核對且仍有效的來源近況。

## 持久化與部署

候選 migration 285 新增：

- `platform_agent_awareness_scopes`：偏好、revision、generation、觀察與工作 lease。
- `platform_agent_memories`：明確記憶、種類與到期時間。
- `platform_agent_attention_outbox`：提醒狀態、去重與通知連結。

API 使用真正的 `sessions/current` 解析平台帳號，Web 保留 cookie／session context／same-origin 核對，App 使用原生 Platform bearer 與 session generation。客戶端不能自行指定 owner，也不能把一般 persona 當正式學籍。

執行設定：

| 設定 | 用途 |
| --- | --- |
| `PLATFORM_ASSISTANT_DATABASE_URL` | 既有平台資料庫連線；保留原有替代來源規則。沒有正式 schema 時回 unavailable。 |
| `CAMPUS_AGENT_AWARENESS_WORKER_ENABLED=true` | 在 Node instrumentation 啟動背景來源核對。 |
| `CAMPUS_AGENT_AWARENESS_NOTIFICATION_BRIDGE_ENABLED=true` | 正式通知 host 安裝 fresh-source guard 後，才接到既有外部通知管線。 |

nuni-api 建置已可把 285 與通知守衛打進候選／相容回滾映像，見 `deploy/nuni-api/agent-awareness/`。2026-12-05 已唯讀核對 Neon production branch metadata：284 已於台灣時間 2026-11-28 安裝，本輪 285 的三張表仍不存在；尚未核對 serving 程序的實際連線綁定。正式部署仍要在授權 checkout 上建映像、審查 runtime grants，並確認 NotificationDeliveryWorker 已包上 fresh-source guard。既有 `nuni_web_files` 對部分來源及通知沒有表層權限，逐欄 query 授權與 serving Web 實際選用角色仍待核對，不能假定現有 fallback 連線可直接啟用。審查用 GRANT 清單不得從映像執行。

不能用已封存的 nuni-prod main 當作現況正式映像；文件先前保存的正式 tree prefix `2e7cc189…` 是歷史證據，尚未重新核對現行 serving digest。需取得現況授權 checkout 及部署管道，才能完成 host 套用驗收。詳細交易、migration、唯讀核對結果和外送接線見 `deploy/nuni-api/agent-awareness/README.md`。

PR 仍遵循既有必須檢查與真正 GitHub App 的 `審查通過`。這次 CI 只在既有 Security Gates 步驟加跑 285 封裝測試；workflow blob 已對應更新。publication hold、pilot allowlist 與既有檢查沒有調整。

## 驗證範圍

新增測試覆蓋跨帳校隔離、設定 CAS、記憶清除防復活、來源權限與未知狀態、真 SQL 課程範圍、背景 lease／暫停／關帳競態、去重、勿擾跨午夜與 DST、延後提醒重查、外送 guard、自然語言明確命令、Web／App 會話失效，以及實際產品元件的瀏覽器操作。

資料庫測試可用明確指定的隔離 PostgreSQL；PGlite 是本機 embedded PostgreSQL 驗證方式，不能替代兩個獨立連線的鎖競態測試。CI 的 PostgreSQL job 會實際執行該兩項。瀏覽器測試使用真實產品元件與合成身分、來源回覆，驗證互動與路由；它不構成真 OAuth、正式校園資料或真推播送達證據。

```sh
node --test packages/shared/tests/agentAwareness.test.cjs
pnpm --filter web exec vitest run src/lib/nuni/agentAwarenessSources.test.ts src/lib/nuni/agentAwarenessRoutes.test.ts src/lib/nuni/agentAwarenessService.test.ts src/lib/server/agentAwarenessScheduler.test.ts
NUNI_TEST_POSTGRES_PORT=5432 pnpm --filter web exec vitest run src/lib/nuni/agentAwarenessStore.database.test.ts
node scripts/qa/ai-workspace/build.mjs
python3 scripts/qa/ai-workspace/check.py
```
