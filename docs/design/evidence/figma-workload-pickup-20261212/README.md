# 七日課務規劃、下單前取餐空檔與校方課表 — 2026-12-12

## 本輪範圍

這份證據對應 `work/figma-complete-20261212` 工作樹。七日課務規劃以歷史 `0436c45a59d89e34fea9405214c6fa9fc23608cc` 的完整來源、剩餘工作量與確認契約恢復，再整合本輪 assignment 分支；取餐以 `bfbc77fee42aec0ee4c216aed7e0df2231cfd148` 的時段演算法恢復；校方課表參考 `d72b0dc5ff2ff693df5d8463e746f530934dd053` 的唯讀入口，重新適配目前課程索引與帳號生命週期。

沒有以歷史整棵樹覆蓋現行工作樹。所有下列測試都在本輪重新執行；先前暫存環境的測試結果沒有計入。

## Figma 來源

檔案：`0rOjDd7VMebeofIgRALBRJ`；沿用 session：`aea2da8a-add5-4578-be65-f51f8410820d`。使用 `figma-design-to-code` 技能，並遵循儲存庫 `DEVELOPMENT.md` 與介面規範。

| 設計 | 本輪證據 | 實作與導向 |
| --- | --- | --- |
| D42，`69:6192` | 完整 context、截圖、interaction | 七日規劃總覽、來源、單筆與批次確認、修改剩餘時間、核對未完成操作 |
| M161，`69:6798` | 完整 context、截圖、interaction（設計審核分工取得） | 日期、15／30／45 分鐘、真實可用時段、重讀、返回餐廳列表、回填餐點頁 |
| M162，`69:6832` | 完整 context、截圖、interaction（設計審核分工取得） | 只有原選時間與最新課表／行程衝突時顯示，重讀後回選擇頁 |
| M159，`69:6686` | 完整 context、截圖、5 條 prototype 互動 | 校方時間與來源、課程頁、資料狀態與重讀、個人行程、匯入、分享入口 |
| M166／M167／M168，`69:6907`／`69:6953`／`69:6990` | 本輪請求遭 Figma Starter MCP 額度限制；錯誤回應已保存並回報 feedback | 以既有程式契約、D42 與已恢復的設計 CSV 核對設定／預覽／復原流程。**尚未完成這三張手機設計的本輪 live 視覺比對。** |

`D42.json/png`、`M159.json/png`、`M159-interactions.json`、`M161.json/png`、`M162.json/png` 是來源證據；M166–168 的 JSON 是受限回應，不是成功取得設計的證明。

M159、D42 的 Figma SVG 重新下載後，SHA-256 與實際重用檔案相同：

- services：`df5d5c45db0a4768633c42ea3e5dec3c3ec7f8e8e38046e8dc8a357ef7b3be10`，重用 `apps/web/public/design/services/services.svg`。
- arrow：`8e2bc141b2f4659972eb1588d1dab92add31c2aee4b0a3fc457e3921eb2baa41`，新增 `apps/web/public/design/workload/arrow.svg`。

兩個 SVG 保留原始 24 × 24 根尺寸，沒有以畫面截圖代替素材。實際瀏覽器也驗證載入成功、24 × 24 與深色樣式。

## 行為與設計決策

### 七日課務規劃

課務可來自 nuni 與 TronClass。校方資料保留 `revision + courseId + homeworkId`，不把校方數字 ID 偽裝成站內 workspace/task ID。現有 StudyAgenda、WorkspaceList、今天頁與追蹤入口皆依來源導向原課務。

預覽會核對截止時間、每日可用時段、每天上限、單段長度、現有個人行程與已有安排涵蓋的工作量。剩餘分鐘與時段偏好依帳號及學校保存；重新載入不會恢復勾選、不會自動要求預覽或派送確認。

每張確認卡保留原簽章與 mutation identity，寫入前核對來源，先落 journal，再執行確認。單筆、批次共用來源與追蹤有效性 gate；批次依序執行。未知結果立即停止後續寫入，重新載入只核對原操作，已核對成功的行程不會取消或重送。未知結果未解決前，取消剩餘安排與載入另一份設定保持停用。

桌面採 D42 的主欄與調整欄，手機堆疊；錯誤、部分可安排、無可用時段、缺來源與讀取中的狀態都使用實際回應。更新校方來源的控制只在設定或來源需要處理時出現。復原卡第一次出現會展開，後續背景更新保留使用者手動收合。

### 下單前取餐空檔

選時頁在使用者開啟後才讀取課表與個人行程，以目前學期、例外調課與行程計算未來七天可用時段。演算法沿用既有契約：15／30／45 分鐘、前後 10 分鐘預留、至少提前 30 分鐘、5 分鐘步進與 08:00–22:00 範圍；這些數值不是由 Figma 示例反推。

選擇時段只回填 FoodMenu 的 pickup 欄位，保留購物內容並清掉舊 quote／確認勾選。正式計價、庫存核對與訂單確認仍由原訂餐流程處理。已下單後的 FoodPickupAgent 沒有被替換。

M162 的 prototype 指向衝突示例，產品則依最新真實資料判斷衝突。沒有完整課表、讀取錯誤或來源未確認時不會臆測空檔。原 M161 的常駐操作說明依儲存庫介面規範省略，日期、時長、空檔與重讀操作保留。

### 校方課表

只有目前校園登入的有效 revision 會讀課程索引；一般平台登入本身不授予校方讀取權。這個入口使用 `timetableOnly`，不另外讀取作業或教材。缺少校園登入時連到真正的校園登入頁；失效連線、來源錯誤與權限拒絕保持可見且可重新處理。

提供校方實際學期篩選，沒有學期或上課時間的資料分別保留未知狀態。Figma 的 12 月 11 日是示例；目前校方來源只有原始排課文字，畫面呈現原文與實際學期，不生成未經校方證實的日期。課程連結進入 `/classroom/school/:id?campus=pu`，仍由目的頁驗證權限。

帳號、context、校園或 revision 變更會卸載舊 reader，舊請求即使晚到也不會恢復前帳號資料。明確選擇其他校園或全部校園時不退回 PU。保留原 PersonalTimetable 的匯入、編輯、分享、匯出與行事曆功能；「分享課表」導向現有個人課表工作區，由既有分享控制及登入條件決定後續操作。返回導覽沿用 SiteShell 的服務導覽。

## 驗證

### 單元與整合測試

`unit-results.json` 保存每檔最後一次成功執行的名稱、結果與時間，跨批次去重後 **25 檔、802 項通過、0 失敗**。

| 本輪批次 | 通過 | 失敗 |
| --- | ---: | ---: |
| 純演算法、來源與偏好等 6 檔 | 206 | 0 |
| workload／校方課務 backend 等 6 檔 | 184 | 0 |
| Planner／execution／Food／StudyAgenda 等 6 檔 | 189 | 0 |
| Workspace／今天／追蹤整合等 6 檔 | 245 | 0 |
| 最後改動的 Planner、FoodPickupSchedule、校方課表、原個人課表首屏 4 檔 | 123 | 0 |

批次之間有重複測試，不能直接相加。最後一批包含校方課表 30 項，覆蓋學期篩選、空／部分來源、缺時間、讀取失敗與重試、缺登入、失效／替換 binding、過期資料及 A→B→A 晚到回應。

### 實際 Chromium

`browser-check.json` 是本輪執行結果；`source-manifest.json` 列出 fixture 實際 bundle 的產品來源、樣式與素材雜湊。

驗證使用真實 React 元件、CSS、client parsers、偏好、journal、執行 hook 與 FoodMenu quote 流程，只有 API、帳號／校園、課表資料為隔離的合成邊界。沒有接觸正式校方服務或建立正式訂單／行程。頁面外的合成情境控制不屬於產品 UI。課表案例的既有個人分享工作區以明確標示的占位區隔離；完整個人課表由原首屏測試驗證保留。

共 **15 條互動流程、19 張截圖、0 page errors**。範圍包括 320／390／1280px、深淺色、200% 文字、鍵盤確認與可見焦點；實際可點目標至少 44px。checkbox 使用包住它的 label 作為可點目標。瀏覽器 locale 為 `zh-TW`，時區為 `Asia/Taipei`。

包括混合課務來源與正確連結、預覽不寫入、已保存估時重載、跨分頁追蹤失效、晚到預覽拒絕、帳號切換、未知確認復原、停用寫入狀態、取餐日期／時長／重讀、正式 quote、衝突重選清除舊 quote、餐廳返回、校方課表學期與錯誤重讀。

### 靜態檢查

`ui-gate.json` 檢查 15 個本輪產品 UI 檔案相對 HEAD 的工作樹差異，包含尚未追蹤的新檔，結果 0 issues。`git diff --check` 通過。

`scripts/qa/workload-pickup-20261212/check-types.tsconfig.json` 是可重跑的 strict TypeScript 範圍，保留真實 Next index／global／image declarations，沒有降低 strict 或偽造 JSX 宣告。最初 11 個入口已通過；加上校方課表與課表頁的 13 個入口，首次執行只出現其他分工的 `puCampusClient.ts` 匯入尚未恢復的 `matchesTronClassCampusProfileLogin`，已交給整合分工處理。最終 TypeScript 結果另見根分工整合驗證，不能把這次有外部缺件的執行寫成通過。

## 重跑

需要 Node 22、儲存庫既有依賴、Python Playwright 與 Chromium。從儲存庫根目錄執行：

```sh
node scripts/qa/workload-pickup-20261212/build.mjs
CHROMIUM_PATH=/path/to/chromium python scripts/qa/workload-pickup-20261212/check.py
node node_modules/typescript/bin/tsc -p scripts/qa/workload-pickup-20261212/check-types.tsconfig.json --noEmit
```

本輪 Chromium 位於 `/tmp/nuni-chromium/chromium`，腳本可由 `CHROMIUM_PATH` 覆寫。bundle 產生於 `artifacts/workload-pickup-20261212`；每次 browser check 前後都核對實際產品來源 hash，來源若改變即失敗。

最後變動的 UI 測試由 `apps/web` 執行：

```sh
node ../../node_modules/vitest/vitest.mjs run \
  src/components/timetable/TronClassTimetable.test.tsx \
  src/components/timetable/PersonalTimetable.firstScreen.test.tsx \
  src/features/nuni/StudyWorkloadPlanner.test.tsx \
  src/features/food/FoodPickupSchedule.test.tsx \
  --maxWorkers=1
```
