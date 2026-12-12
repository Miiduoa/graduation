# 首頁課務安排與課表取餐：實作與驗收

日期：2026-12-11（台北）

初始基準 main：`4fb98d4118335535475d32ff64dcda983fdb3a0b`

發布前整合 main：`279cb1aa33d7257edc14b63bf6222a92153945e3`。保留其課程認證、老師申訴及 hosted callable 更新，沒有直接檔案衝突。

分支：`feat/agent-coursework-and-pickup-20261211`

## 解決的使用問題

首頁的時段安排原先只收到 nuni 自建課程作業；TronClass 作業留在另一份清單，作業入口還會開校方頁面。點餐的取餐欄位則預設為現在加 30 分鐘，沒有在選擇時間前核對課表。這使助理很難替使用者省去找資料、對課表與切換頁面的工作。

這輪將兩個具體任務接到現有確認及結果核對流程：

1. 讀取目前平台帳號已連接的校方作業，呈現在首頁的同一份待辦中，為明確未繳交、有未來期限的作業尋找準備時間。確認後建立個人行程，並追蹤原作業與行程。
2. 在點餐前按課表與個人行程尋找取餐空檔；使用者選擇候選後帶入原取餐欄位，接續庫存、報價與確認送單。

## 課務流程

- `useTodayCoursework` 共用原有校方資料連線、快取、帳號隔離與到期機制；首頁待辦與安排卡使用同一個 snapshot。成功讀取後可在資料到期時重新讀取，失敗不形成自動重試迴圈。
- `todayAgentTasks` 只採用本次連接版本且狀態明確為 `submitted: false` 的校方作業；不把未知狀態當成未繳交。
- TC 身分為 `{ source: 'tronclass', courseId, homeworkId, revision, kind: 'assignment' }`。不把 TC 數字 ID 當成 nuni workspace 或 task ID。
- server 重新驗證平台 principal、PU 綁定版本、本人學生 profile、`readCourseData` grant/version，以及指定課程和作業內容。確認時再次讀取；來源、期限、權限或連線有變時，舊計畫不能繼續寫入。
- 行程沿用既有簽章、明確確認、journal、讀回 receipt、reconcile 及單次 recovery，沒有新增作業提交或付款能力。
- 精確站內入口為 `/tronclass?campus=pu&courseId=…&homeworkId=…&revision=…`。進入時重查連接與作業，再開啟原有作業處理畫面；URL 本身不能送出作業。
- 首頁安排卡放在主要內容前，縮短重複的成功檢查文字與單項計數，保留實際確認內容、錯誤及未知結果恢復操作。剛完成的安排直接展開，顯示行程與作業入口。

## 取餐流程

- 預計取餐時間起初留白，可手動選擇，也可展開「依課表找取餐時間」。只有展開時才讀取個人排程。
- 只使用目前平台帳號及所選校園已確認的本學期課表與完整個人行程；來源不完整、錯帳號、錯校園時不產生候選。
- 排除課程及個人行程，含停課、調課、全天及跨日事項；前後各留 10 分鐘。可預留 15、30 或 45 分鐘，列出最多三個候選。
- 支援今天起七天內的日期，搜尋 08:00–22:00、最早現在 30 分鐘後的空檔；點選時再次檢查時間。
- 改選取餐時間立即撤回舊報價及確認勾選。必須重新報價、重新確認，才可建立訂單。
- 空檔只表示目前已確認的課表和行程沒有衝突；店家接受的取餐時間及庫存仍由原報價流程核對，沒有估算真實備餐或步行時間。

## 獨立檢查中修正的問題

| 問題 | 修正 |
| --- | --- |
| 超過 deadline 被當作老師已停止收件 | 不推論校方收件開關；用期限獨立阻擋新安排，保留原作業狀態追蹤。 |
| 同一作業在重新綁定後可能再次被安排 | 以舊連接的未解行程阻擋重複提議；不拿舊版本授權新來源，也不將新版本標為已安排。 |
| 另一頁晚到的 tracking proof 無法撤下預覽 | 使用目前選定作業對最新 followup 核對，確認進入時及取得本機 lock 後各再檢查一次。 |
| helper 與元件檔名僅大小寫不同，bundle 解析衝突 | 將取餐計算 helper 命名為 `foodPickupSlots.ts`。 |

## 本機驗證

環境：Node 22.23.5、pnpm 10.28.2。

針對性測試共 **25 檔、867 項通過**，同一測項的重跑不重複計數：

| 範圍 | 檔案數 | 通過項數 |
| --- | ---: | ---: |
| TC server/shared、既有 nuni 安排及恢復 | 10 | 196 |
| 精確作業入口、Workspace/session、Assistant TC | 4 | 220 |
| FoodWorkspace、取餐 helper 與 component | 3 | 83 |
| TodayAgent，包括晚到證據與跨版本防重複 | 1 | 92 |
| 首頁、StudentToday、Panel、來源映射/hook、共用卡片 | 7 | 276 |

測試採檔案串行以避免多個重型 suite 爭用資源；沒有放寬既有 timeout、跳過失敗測項或只用篩選測項取代完整檔案。新增完整點餐整合測試使用 15 秒上限。

最後重跑曾有確認卡尚在初始非同步更新時就開始角色查詢的偶發失敗。測試 fixture 改為先透過 React `act` 完成立即 mock 回應的更新，再沿用原本的確認按鈕查詢；完整 TodayAgent 92 項再次通過。這項調整沒有修改 production 行為、延長等待時間或弱化 UI／隔離／防重複斷言。

整合 `279cb1aa33d7257edc14b63bf6222a92153945e3` 後，再完整執行首頁、取餐 helper、取餐 component 與 `timetable/store` 四檔回歸，**174 項通過**（67.22 秒）。其中已包含上表的重跑測項，不與 867 項直接相加。

全部針對性測項可從 repository 根目錄重跑：

```sh
pnpm --filter web exec vitest run --maxWorkers=2 --no-file-parallelism \
  src/lib/nuni/assistantV2/tronClassCoursework.test.ts \
  src/lib/nuni/assistantV2/tronClassCourseworkHandler.test.ts \
  src/lib/nuni/assistantV2/courseworkStudy.test.ts \
  src/lib/nuni/assistantV2/courseworkFollowup.test.ts \
  src/lib/nuni/assistantV2/courseworkStudyAdapter.test.ts \
  src/lib/nuni/assistantV2/courseworkStudyHandler.test.ts \
  src/lib/assistantCourseworkFollowupContract.test.ts \
  src/lib/nuni/assistantV2/courseworkRecoveryAdapter.test.ts \
  src/lib/nuni/assistantV2/courseworkRecoveryHandler.test.ts \
  src/lib/nuni/assistantV2/courseworkFollowupHandler.test.ts \
  src/lib/tronClassWorkLanding.test.ts \
  src/features/tronclass/TronClassWorkspace.test.tsx \
  src/features/tronclass/TronClassWorkspaceSession.test.tsx \
  src/features/nuni/Assistant.tronclass.test.tsx \
  src/features/food/FoodWorkspace.test.tsx \
  src/features/food/foodPickupSlots.test.ts \
  src/features/food/FoodPickupSchedule.test.tsx \
  src/features/nuni/TodayAgent.test.tsx \
  src/lib/todayAgentTasks.test.ts \
  src/lib/useTodayCoursework.test.tsx \
  src/components/today/TodaySchoolCoursework.test.tsx \
  src/components/today/TodayAgentPanel.test.tsx \
  src/app/page.test.tsx \
  src/components/today/StudentToday.test.tsx \
  src/features/nuni/assistant/AssistantCards.test.tsx
```

本輪修改的 41 個 Web TypeScript 檔案 ESLint 與 UI design gate 的文案、helper copy、CSS 檢查通過。完整 `tsconfig.json` 檢查先遇 Node 預設 heap 不足，擴大 heap 的嘗試又以 exit 137 結束；既有 `tsconfig.build.json` 的 4 GB heap 嘗試也以 exit 137 結束，均沒有取得完整型別診斷。型別檢查仍須 GitHub CI 的原有完整檢查，不能將程序終止當作通過。

補以 **16 個本輪修改的 test roots、Vitest setup 與所有轉入 source dependencies** 執行 focused strict typecheck，使用原 `tsconfig.json` 的 compiler options，heap 3072 MB，結果 **exit 0、無診斷**。先由官方 `next typegen` 產生正常的 Next ambient declarations；沒有修改原 tsconfig、降低 strict 或改 CI。這個結果只代表本輪相關來源及測試的型別檢查通過，不取代全案檢查。

### 瀏覽器重現

```sh
node scripts/qa/today-agent/build.mjs
python scripts/qa/today-agent/check-tronclass.py
node scripts/qa/food-pickup-schedule/build.mjs
python scripts/qa/food-pickup-schedule/check.py
```

可用 `QA_CHROMIUM_EXECUTABLE` 指定本機 Chromium 路徑。

**9 個合成情境通過**：課務 4 個、取餐 5 個，涵蓋 320px/1280px、明暗主題、原生 Tab/Enter、44px 按鈕與無水平溢出。課務檢查確認前零寫入、確認後一筆行程、回應遺失後只核對、重新載入不重複新增、換帳號不保留舊紀錄。取餐檢查改時間撤回報價、第二份報價重新確認、送出期間不雙送，以及資料缺漏與行程衝突。

兩個 harness 使用實際產品 component、樣式、狀態控制、parser 及儲存流程，替換資料來源與 API。產物寫入各自忽略的 `artifacts` 目錄。這些結果不代表真實校方帳號、店家接單或付款已驗收。

## 發布與後續驗收

程式可確認跨來源流程已接通，但使用意願尚無使用者實測數據。後續以「首頁看到待辦後是否直接處理」「安排後是否回到作業」「選餐至完成訂單是否減少操作」驗收；目前沒有新增收集個人內容的分析資料。

校方安排目前限既有 PU 整合，依既有課間空堂政策尋找 30 分鐘，不宣稱完整全天規劃或多校已驗證。原有 TC Agent 讀取權限與新增個人行程權限仍須有效。

合併與正式部署沿用 repository 必要檢查、指定 App「審查通過」及既有 web release 流程。此紀錄只描述本輪程式和本機驗證，不能作為已合併、已部署或使用率提升的證據。
