# 全站持續追蹤已安排的課務

## 問題與範圍

正式 Web 已保存助理確認過的課務安排，但只有首頁的 `TodayAgent` 會重新核對。換到其他頁面或再次詢問助理時，對話沒有讀回這些持久憑證，使用者必須重新敘述原任務。

本次將同一個已驗證的任務追蹤讀取器放進 `AssistantWorkspaceProvider`，在助理尚未開啟、已收合或使用者換頁時仍保有作用。這是既有課務任務的持續追蹤，不是全部使用者活動的感知，也沒有啟用手機的 demo Brain。

起始 main：`282207b12f0b99caddc0ccbfa64c9b4b931f4c44`。查核中的 #1004 處理公告／借閱／行程背景提醒，#1007 處理通知匣與作業截止排程；本次沒有複製這些排程。

## 使用者可以做什麼

- 先前經過確認的作業準備安排，在其他頁面也會重新核對。期限或來源變更、行程衝突／消失、準備時段已過但尚未交，都列為待留意。
- 已確認繳交會退出待留意計數。讀取失敗、找不到行程、沒有紀錄，均不等於作業完成。
- 助理入口可在第一段對話之前顯示待留意數量。工作區只增加預設收合的一列「持續留意」，展開最多三個需處理項目。
- 可直接問「之前安排的進度」「查看追蹤進度」。這個整句唯讀入口不依賴模型可用性，不要求模型外送同意；後續模型歷史也排除這次私人資料結果。
- 點原作業／測驗或行事曆連結，回到已核對的校園和原任務。一般點擊收合助理，Ctrl／Meta 點擊保留原工作區。沒有自動提交或重新建立第二份行程。
- 可以暫停與恢復；暫停設定按平台帳號及校園保存在這部裝置。

## 讀取與生命週期

既有 `todayAgentFollowups` 保存最多 24 筆已驗證行事曆憑證，key 包含平台帳號及校園。本次重用原 `issuedContext`、conversation、token、args，呼叫 `/api/nuni/assistant/followup`。每個回應重新核對 school、mutation、原行程與查核時間；憑證只選擇讀取，不能授權寫入。

`useAssistantFollowthrough` 是一個全站實例，首頁消費同一個讀取結果。最多三筆並行，每筆有實際 15 秒取消期限；前景且連線時每五分鐘掃描，focus、pageshow、重新連線與追蹤憑證變更也可觸發核對。自動讀取至少間隔 60 秒；明確重試失敗或變更資料至少間隔 5 秒。相同進行中請求與完整成功結果會共用，空追蹤清單也採相同快取規則。

切帳號、session、校園、登出、隱藏、離線或暫停時取消請求。UI 先按目前 scope 隱藏舊結果；舊 callback 及 Alice → Bob → Alice 的回應不能恢復前一個生命週期。過期計時器在五分鐘後清掉有效查核時間，保留內容只作上次觀察。任何部分失敗都沒有「完整核對」時間。

## 驗證

本機使用 Node 24.22.3、Vitest 4.1.12。專案要求 Node 22.23.5 至 23 之前；本機結果不能代替指定 Node 的 GitHub CI。

以下八組實際回歸共 297 項通過：

```sh
cd apps/web
node ../../node_modules/vitest/vitest.mjs run \
  src/lib/useAssistantFollowthrough.test.tsx \
  src/lib/assistantFollowthrough.test.ts \
  src/features/nuni/assistant/AssistantFollowthrough.test.tsx \
  src/features/nuni/Assistant.followthrough.test.tsx \
  src/features/nuni/TodayAgent.test.tsx \
  src/components/AssistantWorkspaceProvider.test.tsx \
  src/features/nuni/Assistant.test.tsx \
  src/features/nuni/assistant/AssistantThread.test.tsx --maxWorkers=2
```

涵蓋真實憑證保存契約、資料改變、重複讀取共用、空清單迴圈、取消與帳號 ABA、過期／離線／暫停、來源校園連結、第一段對話前的提醒、導航收合、無模型回答與後續歷史排除。測試使用合成資料及模擬端點，不代表正式帳號驗收。修改的 TypeScript 檔案已通過 ESLint。

獨立程式審查找出並修復空清單反覆更新、來源連結未收合工作區、過期結果仍計入提醒三項問題。暫停提示及測試型別收尾修正後，受影響的 62 項測試與對應 ESLint 重新通過。

完整 Web 型別檢查已通過（退出碼 0、零診斷）。預設 2 GiB heap 曾耗盡；提高至 4 GiB 並補齊這份 checkout 本機缺少的 `@campus/shared` workspace 連結後完成。這個連結沒有加入版本控制，沒有變更專案型別規則、套件或 lockfile。

```sh
node --max-old-space-size=4096 node_modules/typescript/bin/tsc \
  -p apps/web/tsconfig.json --noEmit --incremental false
```

## 尚未涵蓋

本次沒有跨裝置同步一般長期記憶、讀取未連結來源、觀察作業系統／其他 App、手機正式感知或關閉網頁後執行。背景提醒依賴伺服器排程，與目前前景觀察分別驗收。來源憑證仍是這部裝置保存的安排，沒有因此取得其他課程／校園／帳號權限。

後續擴充應先建立真實課務、課表、個人行程等來源的完整結構化投影與事件版本，再將變化接進同一任務生命週期。一般記憶需要明確來源、有效期限、修正／刪除控制與跨裝置同步，不能拿前三筆 prompt 摘要或 demo 資料當成完整狀態。

合併仍須核對目前 head／base 的必要 CI、CodeQL 及既有 App 審查；部署與真實帳號驗收分開記錄。
