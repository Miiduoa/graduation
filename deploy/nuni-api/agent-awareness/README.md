# 平台帳號持續感知、明確記憶與通知接線

此目錄提供 additive PostgreSQL schema、既有通知 worker 的候選 extension，以及可重現測試。業務實作位於 `apps/web/src/lib/nuni/agentAwarenessStore.ts`、`agentAwarenessService.ts`；正式來源讀取由 `agentAwarenessSources.ts` 注入。設定、記憶、來源觀察及提醒由 `platform_account_id + school_id` 隔離，使用既有 nuni PostgreSQL 與平台 session admission，不建立 Firebase 身分、不把一般 persona 當學籍、不保存登入 session。

**候選原始碼及本機測試不代表 migration、背景 worker、正式通知 host 或推播已部署。** 此目錄沒有預設開啟任何 runtime flag、供應商或頻道。一般記憶是本人明確新增的 preference/goal/note，不會從模型回答自動推定敏感特徵。

## 資料與交易

`285_platform_agent_awareness.sql` 已依 284 的方式列入 nuni-api 建置：`prepare.py` 把它寫進授權生產 API checkout 的 `apps/api/src/migrations/`，並一併放入通知守衛、host 組裝、`notification-delivery-worker.patch`（class 延期）與 `notification-delivery-worker-entry.patch`（進入點真正呼叫 `createAgentAwarenessGuardedProviders()`）。SQL 位元組必須保持 SHA-256 `988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566`；本輪未改 DDL，也未做成冪等，以免 checksum 改變。授權來源必須已含位元組相符的 `284_tronclass_account_closure_outbox`（`915ada63acd28f1ddd78d81395d27dffed3ce193064a12b4718afc1a7af102d7`），不可用舊 283 候選 `2d7a325c`。`285_runtime_grants.review-only.sql` 與 `apply-285-grants.mjs` 只供審查／一次性工作程序，不會打進映像或 migration runner。

2026-12-05 透過 Neon 對 `nuni-prod-2` 的 production／`neondb` 做唯讀 metadata 核對，最新已登記 `284_tronclass_account_closure_outbox`，套用時間為 `2026-11-27T17:17:34.468075Z`（台灣時間 2026-11-28 01:17:34），checksum 為 `915ada63acd28f1ddd78d81395d27dffed3ce193064a12b4718afc1a7af102d7`；下列三張表的 `to_regclass()` 都是 null。因此該 production branch 的 284 已安裝、本輪 285 尚未安裝。尚未取得 serving 程序的實際連線綁定；這項資料庫證據不會證明現行映像的 source、完整 manifest 或 runtime grants。仍由既有 migration runner 在同一交易處理 DDL、checksum 與 schema_migrations，並需有包含相同 manifest 的相容回滾映像，不能直接將 SQL 貼入正式資料庫。

| 表 | 保存內容 |
| --- | --- |
| `platform_agent_awareness_scopes` | 設定 revision、policy generation、最近完整來源投影、核對排程與短期 sweep lease。 |
| `platform_agent_memories` | 本人明確新增/編輯的文字、類型、建立/更新時間、選填到期時間。 |
| `platform_agent_attention_outbox` | 來源版本綁定的提醒、穩定去重 hash、派送時機、有效期限、既有通知列的 link。 |

所有寫入先鎖 active platform account，再鎖 scope、outbox。每個成功使用者 command 固定推進一次 revision；背景掃描不推進使用者 revision，因此讀取新來源不會無故讓設定表單 CAS 失敗。刪除記憶後 scope revision 保留，較舊裝置的 upsert 不能把已刪內容復活。`clear()` 會清除記憶、觀察及提醒內容、停用追蹤並推進 generation，不以 DELETE scope 讓 revision 歸零。

變更設定、暫停或停權會清除 sweep token 並推進 generation；舊 worker 即使稍後取得來源也不能提交。關帳 trigger 在帳號交易中刪除 scoped 內容。帳號 FOR SHARE 與關帳 UPDATE 衝突，所以關帳完成之後不會由先前的寫入重建資料。

每帳號最多 20 個 school scope、每 scope 100 則有效/尚未清理記憶，觀察由共用契約限制 1000 筆，提醒上限 1000 筆。通知決策的 dedupeKey 以 SHA-256 保存索引鍵，避免長中文字串超過 PostgreSQL B-tree key 上限；完整契約仍保留原 dedupeKey。提醒 tombstone 只在業務有效期限已過 30 天後移除。掃描失敗清除當前成功觀察並回 unavailable，不能解讀成作業已完成或沒有事情。

`resolveAgentAwarenessStore()` 使用 `PLATFORM_ASSISTANT_DATABASE_URL` → `ASSIGNMENT_FILE_DATABASE_URL` → `DATABASE_URL`。缺少 URL 或 schema 回 503，不接受記憶體替代保存。一般單次 query 沿用 `postgresQuery`；交易以同一 checked-out pg connection BEGIN/COMMIT，不能把 pool.query 的多次呼叫當成交易。

## API / worker 接口

```ts
const store = createSqlAgentAwarenessStore(database);
await store.read({ accountId, schoolId });
await store.command({ accountId, schoolId }, expectedRevision, command);

const service = createAgentAwarenessService({
  store,
  readSources: createAgentAwarenessSourceCollector({ database }),
  // 只有已安裝下方外部派送 guard 的 host 才加入這個 sink。
  enqueueNotification: enqueueSqlAgentAwarenessNotification,
});
await service.refresh({ accountId, schoolId }, { signal });
await service.runBatch({ limit: 20, signal });
```

傳入 accountId 之前，HTTP host 必須透過現有真正平台 session 解析；不可接受 request JSON 自報 owner。讀取與 worker 不需持有原登入 session，背景權限來自持久的 enabled/sources 設定及每次來源本身的 active account、membership、scope、grant 核對。

Web 正式組裝是 `apps/web/src/instrumentation.ts` 啟動既有 Next standalone 長駐程序內的 `server/agentAwarenessScheduler.ts`，由 `nuni/agentAwarenessRuntime.ts` 連接 store、真實來源與 service。`CAMPUS_AGENT_AWARENESS_WORKER_ENABLED=true` 才啟動週期；不是新增公開 cron endpoint，也不接受自製 cron 身分。多個 Web process 可同時有 scheduler，真正排他性由 PostgreSQL lease/token/generation 提供。

通知橋接另受 **`CAMPUS_AGENT_AWARENESS_NOTIFICATION_BRIDGE_ENABLED=true`** 控制。必須先完成下方現況正式通知 host 的 provider guard、deferral patch、權限與測試，才開此 flag。只開啟背景核對不會自動把新通知送進尚未保護的舊推播 worker；未啟用橋接時，提醒保留在 outbox 的 queued 狀態。使用者仍可查看有效的來源近況，但目前助理提醒清單不顯示 queued 項目，也不代表已建立站內通知或完成外部推播。

每五分鐘核對一輪，每次手動 refresh 至少間隔一分鐘；每個來源讀取有實際 AbortSignal 與總時限。worker 一次只領取能立刻開始的三個 scope，避免大量預領後在等待佇列中租約到期。多程序靠資料庫 token/generation CAS 排除重複提交。即使瀏覽器關閉，已啟用的伺服器 scheduler 仍可執行 `runBatch()`。

既有的 `ai-agent-run-coordinator-worker` 只協調 device-run/proposal 結果，不承擔這個來源掃描職責。不要把它的存活或瀏覽器 polling 當成此 worker 已啟用。Web runtime 若未啟動 scheduler 應明示 unavailable；記憶 CRUD 可獨立使用。

## 真正通知接線

`enqueueSqlAgentAwarenessNotification` 只接受已存在且 active 的 `platform_tenant_personas` → `people` 映射，並核對 active account 及 tenant。沒有映射就讓 outbox 保持 queued/可重試，**不建立另一個人、不猜 linked_subject_id、不宣稱已投遞**。

sink 在 scope 交易中插入既有 `notifications`，使用 `template_key='platform-agent-awareness-v1'`、版本 1；其原有 `notification_on_insert()` trigger 負責 inbox 與 delivery jobs。只有通知插入和 outbox link 一起 commit，狀態才是 delivered。此欄位指「站內通知列已建立」，不是 Web Push 送達證據。鎖定畫面僅用固定一般提醒文案；來源標題與內容需進入已登入助理畫面查看。

背景生成通知與真正外部投遞之間可能相隔一段 quiet-hours 或 retry。**正式 host 必須同時安裝下列兩個部分才開啟 sink：**

1. 對既有已配置的 provider map 呼叫 `createAgentAwarenessGuardedProviders()`，再交給原有 NotificationDeliveryWorker。這個 wrapper 的實際 `provider.send()` call site 會呼叫 store 的交易 guard；其他既有通知原樣走原 provider。nuni-api 由進入點 `apps/api/src/notification-delivery-worker.ts` 經 `createNuniApiAgentAwarenessGuardHost()` 完成這一步；只套 class 的 `AGENT_AWARENESS_RECHECK` 不夠。
2. 套用 `notification-delivery-worker.patch`，讓 `AgentAwarenessDeliveryDeferred` 使用原 worker 的 defer/lease settlement，不耗用外部供應商 failure budget。暫時讀不到來源不能因重查八次變成無意義的 dead-letter。撤回/完成/期限過則走既有 suppressed 路徑。

`NOTIFICATION_DELIVERY_ENABLED` 開啟時進入點一定 wrap；awareness 旗標（`CAMPUS_AGENT_AWARENESS_WORKER_ENABLED`／`CAMPUS_AGENT_AWARENESS_NOTIFICATION_BRIDGE_ENABLED`）關閉時，非 `platform-agent-awareness-v1` 的 template 仍呼叫原 `provider.send()`，投遞行為不變。

```ts
const providers = buildNotificationDeliveryProviderMap(workerConfig, configuredProviders);
const awarenessHost = createNuniApiAgentAwarenessGuardHost(database);
const guardedProviders = createAgentAwarenessGuardedProviders({
  providers,
  store: awarenessHost.store,
  createSourceReader: awarenessHost.createSourceReader,
});
const worker = new NotificationDeliveryWorker(database, guardedProviders, { batchSize });
```

nuni-api overlay 把 `production-host.ts`、`nuni-api-host.ts`、`delivery-store.ts`、`delivery-policy.ts`、`nuni-api-sources.ts`、`nuni-api-calendar.ts` 一併複製進 API tree。Web 的 store/collector 不在 API 行程內；課務、本學期課表會議與個人行程在投遞時重讀（課表觀察 ID 與 Web 收集器相同：`calendar` + `class` + 課程列 id + 當日日期），公告／TronClass 在此行程標為 unavailable 並延期，不會在來源不完整時外送。這不是只設定一個布林開關就能宣稱有正式 host 整合。

### 確認守衛已在 nuni-api 接上

「class 有 `AGENT_AWARENESS_RECHECK`」不能當成守衛已活。必須同時滿足進入點有呼叫 wrapper。檢查方式：

1. 套件測試失敗即停止（CI 已跑；進入點若沒引用 `createAgentAwarenessGuardedProviders()`，`prepare.py` 會使建置失敗）：

```sh
python3 deploy/nuni-api/agent-awareness/prepare_test.py
python3 deploy/nuni-api/agent-awareness/prepare.py --verify-only
```

2. 對授權生產 checkout 做 `--prepare-only` 後，直接讀輸出樹的**進入點**（不是 class 檔）：

```sh
python3 deploy/nuni-api/build.py --platform-awareness-candidate \
  --platform-awareness-source /absolute/path/to/authorized-production-api-with-284 \
  --prepare-only --output-dir /tmp/new-platform-awareness-context
python3 - <<'PY'
from pathlib import Path
entry = Path('/tmp/new-platform-awareness-context/apps/api/src/notification-delivery-worker.ts').read_text()
needed = (
    'createAgentAwarenessGuardedProviders',
    'createNuniApiAgentAwarenessGuardHost',
    'guardedProviders',
)
missing = [name for name in needed if name not in entry]
if missing or 'new NotificationDeliveryWorker(\n    database,\n    providers,' in entry:
    raise SystemExit('guard is not wired in the nuni-api delivery worker entry')
print('guard wrapper is referenced by the nuni-api delivery worker entry')
PY
```

通過條件：進入點含 `createNuniApiAgentAwarenessGuardHost(database)`、`createAgentAwarenessGuardedProviders({...})`，且 `NotificationDeliveryWorker` 的第二個參數是 `guardedProviders`，不是未包裝的 `providers`。只在 `apps/api/src/notifications/notification-delivery-worker.ts` 看到延期 patch 仍算未接上。

派送 guard 在鎖定 active account/scope/outbox 後，使用該交易的 query connection 重讀授權來源，檢查目前版本、已完成/撤回狀態、policy、安靜時段與業務有效期限，再呼叫 bounded provider。來源讀取失敗只延期，無 fresh-reader 則不外送。整段總時限 30 秒且 signal 傳入來源與 provider；原 provider 仍須保留本身的請求期限。來源與派送期間保留 account/scope locks，使 pause/關帳 commit 與新派送有明確先後；使用 `guardNotification()` 單次預覽後放鎖再外送不能提供此保證。

原 delivery worker 仍擁有 lease heartbeat、channel preferences、Web Push/VAPID、重試、receipt 與 dead-letter。外部 transport 仍是 at-least-once，網路/commit 回應不明不能宣稱 exactly-once；內部 inbox/link 交易與穩定 dedupe 不代表外部推播絕不重複。

### 候選 worker patch 的來源

patch 以 `Miiduoa/nuni-prod@9de47b4b3492325e430562c37bcad552867162db/apps/api/src/notifications/notification-delivery-worker.ts` 為核對來源，只新增 deferral recognition 與參數化 defer reason，不修改 provider、授權或既有 quiet-hours 行為。

graduation 的 TronClass closure manifest 先前記錄正式 tree prefix `2e7cc189`；這是歷史來源證據，尚未核對成 2026-12-05 的 serving image digest。已封存的 `nuni-prod` main `9de47b4…`、舊 security source `b0a10ac`、舊 283 candidate 不能當成完整現況。`prepare.py` 會在授權 checkout 上執行 `git apply --check`，失敗即停止。套用前仍須審查差異並重跑該 host 的真實 NotificationDeliveryWorker/PostgreSQL suite。此封裝不自行重建舊 API、不套正式 migration、不套 GRANT、不部署。

## 建置候選與相容回滾

```sh
python3 deploy/nuni-api/agent-awareness/prepare.py --verify-only
python3 deploy/nuni-api/build.py --platform-awareness-candidate \
  --platform-awareness-source /absolute/path/to/authorized-production-api-with-284 \
  --prepare-only --output-dir /tmp/new-platform-awareness-context
```

授權來源必須已有 checksum 相符的 284 SQL。省略來源、或缺 284、或來源是 283 候選 tree，都會失敗。`testdata/notification-delivery-worker.9de47b4.ts` 與 `testdata/notification-delivery-worker-entry.9de47b4.ts` 只供 `git apply --check` 回歸，不是現況 serving 原始碼證明。

相容回滾映像**不要**用 `deploy/nuni-api/composed/Dockerfile.rollback`（那是過期 digest `be815455`＋278／279／281）。改用本目錄 `Dockerfile.rollback`：以現況正式 `nuni-api` digest 為 `FROM`，只 COPY 285 SQL。建置時提供 64 位 hex digest（不要 `sha256:` 前綴）：

```sh
export NUNI_API_PRODUCTION_DIGEST=<現況正式映像 64 hex>
python3 deploy/nuni-api/build.py --platform-awareness-compatible-rollback \
  --prepare-only --output-dir /tmp/new-platform-awareness-rollback
```

現況正式映像應已含 284。相容包是「現況 digest ＋同一份 285 SQL」，資料庫不倒退。操作模式與 [composed/RUNBOOK.md](../composed/RUNBOOK.md) 的「先 migration、再切 API；失敗用相容包」相同，但基底與 COPY 檔改為本目錄。

## 啟用順序（尚未執行）

本目錄建立映像與文件，不連正式庫、不跑 migration、不部署、不開 worker、不套 GRANT。維運若啟用，順序如下，缺一步就停：

1. 核對正式 `schema_migrations` 最新為 284，checksum 與上節相同；三張新表仍不存在。
2. 審查 `285_runtime_grants.review-only.sql` 全文（A 節既有物件、B 節 285 新物件）。此步只做權限審查，**不執行 B 節 GRANT**（目標表與 `dispose_unavailable_account_agent_awareness()` 由 285 建立，此時尚不存在）。A 節針對已存在的表／函式，可在此步或 285 成功後套用。實際 Web 角色必須是 `nuni_web_files`；關帳 writer 若不是 `neondb_owner`，只替換既有 LOGIN 角色名稱，不建新角色。本檔不會被映像執行。
3. 對正式庫建立 Neon branch 當還原點。本包裝不建立該 branch。
4. 用已核驗候選映像跑既有一次性 migration 工作程序（`node apps/api/dist/migrate.js`）。成功必須 latest=`285_platform_agent_awareness` 且 checksum=`988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566`。
5. 立刻把 nuni-api serving 切到含 285 的候選 digest。285 一登記，缺 285 的舊映像重啟會失敗。
6. **285 成功後**，用下方 `apply-285-grants.mjs` 一次性工作程序套 GRANT：若 A 節尚未套用則先 `--section=A`，再 `--section=B`（三張 awareness 表與 `dispose_unavailable_account_agent_awareness()`）。285 物件由 `nuni_migrator` 擁有，B 節必須以該 owner 身分執行。必須在開啟 worker 旗標之前完成。**正式套用路徑不是 psql。**
7. 依「確認守衛已在 nuni-api 接上」核對進入點已用 `createAgentAwarenessGuardedProviders()` 包住既有 NotificationDeliveryWorker，並重跑該 host 的 worker／PostgreSQL suite。
8. 才設 `CAMPUS_AGENT_AWARENESS_WORKER_ENABLED=true` 啟動背景來源核對。
9. 最後才設 `CAMPUS_AGENT_AWARENESS_NOTIFICATION_BRIDGE_ENABLED=true`。只開 worker 不會把提醒送進未保護的舊推播路徑。

## 一步關閉

兩個 runtime 旗標同時不要設成 `true`（Web 程序重載即可）。不倒退 schema、不刪 `schema_migrations`、不 DROP 新表。若映像本身必須撤下，切到「現況正式 digest＋同一份 285 SQL」的相容回滾映像，仍先關掉上述旗標。

## 權限與驗證

schema 本身 REVOKE PUBLIC，沒有 GRANT。最小表權清單見 [285_runtime_grants.review-only.sql](285_runtime_grants.review-only.sql)，不得從 API 映像或 migration runner 執行；權限審查在 285 之前，GRANT 執行在 285 成功之後、開啟 worker 之前（A 節既有物件可提前，B 節新物件必須在 285 之後）。

285 建立的三張表與 `dispose_unavailable_account_agent_awareness()` **owner 是 `nuni_migrator`**。B 節 GRANT 必須由能夠對這些物件做 GRANT 的角色執行，實務上就是 owner：`nuni_migrator`。若工作程序的登入角色不是 owner，先 `SET ROLE nuni_migrator`，不要改用其他角色硬套。A 節針對既有物件，由那些表／函式的 owner 或已有 GRANT OPTION 的角色執行。

正式套用路徑是 `apply-285-grants.mjs`（與 [composed/RUNBOOK.md](../composed/RUNBOOK.md) 的 Fly 一次性 machine／`--file-local` 相同模式），**不是 psql**。腳本一次只跑 A 或 B（須顯式 `--section=`），單一交易，套用前後用 `has_table_privilege`／`has_column_privilege`／`has_function_privilege` 核對，冪等，B 節在 `schema_migrations` 未登記 285（id=`285_platform_agent_awareness`、checksum=`988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566`）時拒絕執行，且現角色必須已是 285 物件 owner。連線只用 `MIGRATION_DATABASE_URL`，不回退 `DATABASE_URL`，日誌不含 secret 或連線字串。

```sh
export EXPO_NO_DOTENV=1
# init.cmd: ["node", "/opt/release/apply-285-grants.mjs", "--section=A", "--confirm=apply-285-grants"]
# 注入本目錄 apply-285-grants.mjs 與 285_runtime_grants.review-only.sql
# env: 沿用既有安全注入的 MIGRATION_DATABASE_URL；DATABASE_POOL_MAX=1
# 成功後另開一次 machine 跑 --section=B（同一 confirm token）
fly machine wait "$GRANTS_ID" -a nuni-api --state stopped --wait-timeout 300s
```

工作程序成功必須有 `grants.completed`，且 after snapshot 全部 `allowed: true`。缺事件、非零退出或 `grants.failed`：不開 worker 旗標，只停本次 machine。

### Neon branch 演練（非正式）

不要對 production 跑此腳本做演練。步驟：

1. 在 Neon 從現況 production 建立獨立 branch（名稱例如 `rehearse-285-grants`）當演練庫。本包裝不建立該 branch。
2. 若該 branch 尚無 285，先用既有一次性 migration 工作程序對**這個 branch** 的 migrator URL 跑候選映像 runner，核對 latest=`285_platform_agent_awareness` 且 checksum 相符。不要對 production 做這一步來「順便練」。
3. 把演練用的 `MIGRATION_DATABASE_URL` 指到該 branch 的直連 host（不要印出 URL）。角色須能 GRANT：A 節用既有物件 owner；B 節用 `nuni_migrator`。
4. 以同一套 Fly one-off／`--file-local` 注入跑 `apply-285-grants.mjs --section=A --confirm=apply-285-grants`，成功後再跑 `--section=B`。本機可對演練 URL 跑同一支 node 腳本，仍不是 psql。
5. 核對兩次 `grants.privilege_snapshot` 的 after 皆為 true；B 節在未登記 285、checksum 不符、或現角色不是 owner 時必須失敗並 ROLLBACK。
6. 演練結束後丟棄該 Neon branch。不得把演練結果當成 production 已授權的證據。

scope 寫入及 guard 需要 `platform_accounts SELECT(id,state), UPDATE(id)` 供 row lock，不需寫 account.state。`enqueueSqlAgentAwarenessNotification()` 使用 `FOR SHARE OF p,a,person,tenant`，因此 `platform_tenant_personas`、`people`、`tenants` 除 SELECT 外還需要主鍵欄的最小 UPDATE（與 `platform_accounts UPDATE(id)` 相同），否則列鎖會 permission denied。BFF/worker 需要三張新表的相應 SELECT/INSERT/UPDATE/DELETE；closure 的既有 account writer 要有執行 trigger 所需的新表清理權。notification sink 另需 `notifications` INSERT，以及 `notification_on_insert()` 為 SECURITY INVOKER 時同一角色在 inbox／preferences／history／attempts／jobs 與相關 SELECT／EXECUTE 上的權限。`web_push_subscriptions` 與 `identity_subjects` 的 SELECT 已依 nuni-prod `9de47b4` 的 192 `notification_on_insert()` 實際讀取欄位縮小。新 SQL 不會自行擴張這些權限。

同次 production metadata 核對顯示，`nuni_web_files` 有 `platform_accounts` SELECT 與 `id` UPDATE，但未取得 `class_workspace_members`、`course_access_directory`、`course_access_requests`、`personal_import_ledgers`、`platform_tenant_personas` 的表層 SELECT，以及 `notifications` 的表層 INSERT。表層結果不排除既有欄位授權，尚須逐一核對實際 query 所需欄位；此結果也只描述已核對角色，未讀取正式連線密鑰或確認 serving Web 實際使用哪個角色。不能假定現有 `ASSIGNMENT_FILE_DATABASE_URL` fallback 已具備背景來源或通知權限；部署時須對實際選用的角色逐項核對。

一般 orchestration/adapter 測試：

```sh
pnpm --filter web exec vitest run src/lib/nuni/agentAwarenessService.test.ts
```

實際 SQL / schema / 跨 instance / 競態測試，使用 CI 專用 loopback PostgreSQL：

```sh
NUNI_TEST_POSTGRES_PORT=5432 pnpm --filter web exec vitest run \
  src/lib/nuni/agentAwarenessStore.database.test.ts
```

測試只連 `127.0.0.1`、合成 box/attachment_test_only 帳號與獨立隨機 schema；不讀產品 DATABASE_URL。未提供明確 test port 時，可顯式設定 `NUNI_AWARENESS_TEST_PGLITE=/absolute/path/to/@electric-sql/pglite` 執行 embedded PostgreSQL。兩者都未提供則資料庫 suite 明確 skip；PGlite 不冒充多連線 PostgreSQL 的鎖競態證據。CI 已加入真 PostgreSQL job。

測試覆蓋：跨帳校隔離、設定 CAS、明確記憶 CRUD/到期/清除防復活、lease重領/ABA pause、來源失敗不保留成功、穩定提醒去重、missing persona 不假送、inbox/link 原子rollback、真正 host provider wrapper 的 fresh-source guard、provider metadata、關帳與 pause、背景無瀏覽器的持久更新、AbortSignal deadline，以及獨立 PostgreSQL connections 的 pause/關帳與外送排序。

同一資料庫 suite 也直接執行 `AGENT_REVIEWED_COURSES_SQL`，不是 mock SQL 回傳：核可學生、未核可/移除/版本不符、跨校 affiliation、撤銷 directory/教師 proof、停權教師、精確撤回 submission 版本與重交、教師待批閱佇列及真正 PostgreSQL JSON timestamp 正規化皆有案例。

通知 fixture 只建立既有通知欄位來驗證 bridge 原子性；它不是完整正式通知 trigger、完整 migration manifest、runtime grants、真 OAuth、真 Web Push 或最新部署映像的驗收。
