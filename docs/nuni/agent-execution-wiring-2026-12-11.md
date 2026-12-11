# 助理執行串接查核與修正（2026-12-11）

## 範圍與版本

使用者反映助理無法真正完成要求。本輪沿實際的問題入口、身分、資料讀取、工具呼叫與結果呈現追查，修正下列五個可由程式及回歸案例核對的問題。

目前共同基底：`d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`。
本文件記錄第一批讀取／入口修正的程式與合成資料驗證；後續真正寫入與 App 執行引擎串接見 [實際執行流程](./agent-real-execution-2026-12-11.md)。PR 的完整 head、CI、審查與部署結果須另外查核。

## 五個問題與修改後的行為

| 問題 | 實際原因 | 本輪修正與可核對行為 |
| --- | --- | --- |
| 網頁問個人行程，可能漏掉帳號已保存的行程 | `assistantPersonalReads.ts` 把帳號行事曆讀取綁在外部模型同意設定。沒有同意模型外送時，只查本機資料。 | 使用者明確問行程時，以現有 session 讀取帳號行事曆並與本機資料核對；不呼叫模型，也不改動模型同意。明確說「只查本機」則只讀本機。 |
| App 相同帳號從不同入口進助理，能力不同 | `CampusAssistantScreen.tsx` 以 `NuniTimetableAssistant` 路由名稱判斷平台帳號；一般 `AIChat`／全域入口可能漏接平台 session。公開課程讀取又排除平台帳號。 | 每個入口依目前有效 session 綁定；登入後及不同工作情境仍可直接查公開課程。換帳、切校、取消與晚到結果繼續受原生命週期檢查。 |
| App 問公告或活動，只到服務入口 | 原助理沒有把公開頁的公告／活動 reader 接到對話結果。 | 新增 `assistantPublicCampusRead.ts`，沿用公開頁資料來源，直接列出目前校園公告／近期活動與可用的詳情入口；不呼叫模型。 |
| 第四門以後課程無法查教材，或讀取前額度已耗盡 | v2 把批次作業預算限制套在課程目錄；縮短目錄又被當成可接受 ID 的全集。模型摘要也會再次移除後段課程，教材問題還可能先預讀無關作業。 | 分開目錄與批次課務預算，指定課程以既有同校學生資格核對；教材查詢跳過無關預讀，模型收到的摘要保留後段識別碼。已核對課程可接續開啟課程頁。 |
| 缺少課表仍產生「可用空檔」 | `freeTime()` 只檢查無法定位的課程，沒有檢查課表來源是否存在。空資料因此被當成無課。 | 沒有課表來源回 `SCHEDULE_INCOMPLETE`；日總覽保留已取得的事件／作業並標記空檔不完整，不產生推測的讀書安排。 |

### 個人行事曆

- 帳號行事曆使用既有 `personal-imports/read`、目前 session context 與校園範圍。
- 外部模型同意仍控制模型外送；這次直接讀取帳號資料不會取得或改寫該同意。
- 帳號來源讀取失敗時，保留「尚無法確認」的結果，不將失敗當成沒有行程。
- 切換帳號或校園後，舊請求結果不能加入新對話；本機限定查詢不發出帳號讀取。

### App 公開來源與詳情續接

- 公告與活動使用 `publicCampusContent` 的既有來源，重新核對每筆資料的校園、來源、識別碼、標題與時間。
- 活動最多讀三頁，各類顯示最多五筆；分頁未讀完、來源失敗與資料不足會保留不完整狀態。
- 可辨識的讀取子句先完成；同句其餘未處理要求明列，不將查詢成功當成已報名、通知或建立行程。
- 公開查詢結果不加入後續模型歷史；使用者取消、帳號／校園變更後不採用晚到結果。
- 詳情按鈕先檢查當前 navigator 確實支援目的頁；不支援的入口仍呈現資料，不顯示無法作用的按鈕。

### 課程發現與預算

- `adapter.courses({ purpose })` 區分目錄與批次作業。目錄只為後續選定課程保留讀取額度；批次作業仍為每門課預留作業與測驗讀取。
- `adapter.course()` 保留目前 active student 身分及同校課程 receipt 檢查。模型提供的 ID 不會直接授予資格。
- 只有核對通過的課名可以回傳。尚未完成核對的候選只回數量，不回未核對課名或宣稱屬於目前校園。
- `list_courses`、`get_materials`、指定 `get_course_work` 與課程頁續接使用同一輪已核對的課程範圍。
- 每題 12 次 API 上限保持不變。較大目錄仍可能只完成部分來源；沒有新增無界讀取或宣稱已查完全部課程。
- 教材 runner 回歸實際走「幫我找第五門課程的教材」→課程目錄→該課教材，共八次 API，沒有預讀無關課表、作業或測驗。
- `list_courses` 與未指定課程的 `get_materials` 回覆共用目錄摘要；真正教材內容維持原摘要界線。目錄保留識別碼，標題依 JSON 序列化後大小限制，縮短時標記 `titleTruncated`，總上限為 1800 位元組。
- 兩種目錄工具各以八門中文長標題、雙引號及反斜線案例核對後段識別碼。兩條 runner 測試都從實際收到的目錄選取第五門，不能事先寫死目標識別碼來掩蓋摘要遺漏。

### 空檔與明確行程

`find_free_time`、`get_day_overview` 與 `propose_study_plan` 共用課表來源檢查。已有課表、當天確實沒有課時，仍可正常查空檔。
使用者已指定日期與起訖時間的單筆行程仍可產生確認卡；這不是由未知課表推測空檔。原有衝突、確認、revision 與回執流程保留。

## 驗證證據

測試使用合成帳號、課程、公告、活動及服務回覆。這些結果驗證實際程式路徑，未使用正式學生帳號完成校務寫入。

| 範圍 | 本輪結果 | 證據所能支持的結論 |
| --- | --- | --- |
| Web：空檔、核心工具、工作時段、明確行程 | 4 檔、98 項通過 | 缺少課表不推測空檔；日總覽保留其他來源；明確行程仍可準備確認卡。 |
| Web：課程發現與相關後端回歸 | 5 檔、133 項通過，其中 `courseDiscovery.test.ts` 20 項 | 後段課程可核對與讀取；scope、API 預算、兩種目錄入口、跳脫字元摘要及續接行為維持。 |
| Web：個人行事曆與相關前端回歸 | 6 檔、147 項通過 | 不需模型即可讀帳號行程；本機限定、來源失敗、換帳／切校處理正確。 |
| Web 聚焦測試合計 | 最後工作樹 15 個不同檔案、378 項通過 | 上述三組不重複相加；不是整個 repository 的完整測試數。 |
| Mobile 聚焦回歸 | 最後合併重跑 12 套、502 項通過 | 包含入口、session 範圍、公開來源、工作情境與既有行程寫入／讀回；不與初輪 124 項重複相加。 |
| Web 完整 TypeScript | 最後工作樹獨立執行通過，exit 0，無型別錯誤 | V8 old-space 上限 3072 MiB；成功結果來自最後修改後單獨重跑。 |
| Mobile 完整 TypeScript | 最後導頁調整後通過，exit 0；V8 old-space 上限 2 GiB | 使用調整後重跑的結果。 |
| Shared runtime build | 通過 | 共用程式可完成本輪建置。 |
| UI design gate | 通過 | 符合既有靜態文案／設計檢查；不替代實際裝置視覺驗收。 |
| Web 修改檔 ESLint | 12 檔，0 errors、0 warnings | 本輪修改檔靜態檢查通過。 |
| Mobile 修改檔 ESLint | 11 檔，0 errors；主畫面兩個既有 hooks warnings | 新增正規式警告已修正，新服務／元件與相關測試重跑無 error 或 warning。 |
| Next production build | 最後工作樹通過，exit 0；完成編譯、建置內 TypeScript、15 個靜態頁面與 traces | 保留兩個既有 `todaySenseAgentRuntime` 動態依賴警告；建置不代表部署完成。 |

本機 Node 為 `24.22.3`，套件依專案固定的 pnpm／lockfile 安裝；目前 repository 的 Node engine 為 22 系列，仍需目前 PR 的指定 CI 環境結果。

重跑主要新增案例可使用：

```sh
cd apps/web
node ../../node_modules/vitest/vitest.mjs run \
  src/lib/nuni/assistantV2/availabilitySource.test.ts \
  src/lib/nuni/assistantV2/courseDiscovery.test.ts \
  src/features/nuni/Assistant.calendarRead.test.tsx --maxWorkers=1
```

## 能力、操作與完成證據

| 階段 | 本輪核對方式 |
| --- | --- |
| 能力存在 | 函式、服務卡或工具名稱只證明存在入口；還須查目前帳號、角色與頁面是否能走到它。 |
| 讀取完成 | 確認實際 reader 已被呼叫，結果綁正確帳號／校園與來源；空清單、部分結果及失敗分開呈現。 |
| 操作準備 | 確認卡只表示操作內容已備妥；導航與付款交接也保留各自狀態。 |
| 寫入完成 | 既有確認後寫入流程須取得並核對回執，才能回報完成；查到資料、產卡或開頁都不能冒充。 |

這是本輪產品行為的驗證方法，沒有新增或取代 repository 的授權、審查與發布規則。

## 尚未全面接通的部分

- 專案仍有 nuni v2、nuni legacy BFF 與 Firebase Agent 三條執行路徑。Firebase 裡的請假、圖書館、維修、洗衣等工具，不能因為函式存在就宣稱 nuni v2 已能呼叫。
- 第一批修正尚未共用 Web v2 傳輸。後續已補原生 Platform bearer 專用 admission 及 App 執行／回執流程，詳見 [實際執行流程](./agent-real-execution-2026-12-11.md)；正式發布狀態仍須另查。
- v2 主線一般課務 adapter 仍以 nuni `class-workspaces` 為來源。TronClass 一般課務同源與草稿續接須接續既有 [#1128](https://github.com/Miiduoa/graduation/pull/1128)／[#1123](https://github.com/Miiduoa/graduation/pull/1123) 的整合工作。
- Legacy BFF 的 `execute`／`enqueue` 仍回 `ASSISTANT_WRITE_UNAVAILABLE`；本輪沒有開放該舊路徑寫入。
- v2 正式點餐 adapter 仍依既有付款契約交接到點餐頁，`submit` 不會在這個助理路徑建立需付款的訂單。備好品項不等於訂單已成立。
- 行程寫入仍依正式 capability、環境開關與本人助理權限；本輪未改動正式環境設定。
- 尚未完成正式帳號、真機、全部角色或所有服務的端到端驗收；本輪沒有部署完成或所有功能已接通的結論。

## 並行變更與發布前核對

| 並行 PR | 本輪已知交集 |
| --- | --- |
| [#1106](https://github.com/Miiduoa/graduation/pull/1106)，head `2d662d7ee1bae54a1006dd68b7dcffb47234c0b9` | App `campusAssistant.ts`／`CampusAssistantScreen.tsx` 的持續留意與提醒；合併須同時保留讀取、通知與生命週期行為。 |
| [#1128](https://github.com/Miiduoa/graduation/pull/1128)，head `d0face06a3d3cc9cb1113f95f28124d6a03b79ca` | v2 `adapter.ts`／`contracts.ts` 的 TronClass 課務來源；整合須保留本輪目錄預算、指定課程核對與其來源契約。 |
| [#1123](https://github.com/Miiduoa/graduation/pull/1123)，head `d72b0dc5ff2ff693df5d8463e746f530934dd053` | `assistantPersonalReads.ts` 的統一課務；保留本輪模型同意與帳號行事曆讀取的區分。 |
| [#1122](https://github.com/Miiduoa/graduation/pull/1122)，head `8eb2d169b10159c6379f09876cfe99ab655a80a6` | App 助理回覆排版；新公開來源回覆與既有內容排列都須保留。 |

以上是本輪讀到的並行狀態，不是未來合併許可。發布前重新查核本 PR 的完整 head、最新 main、實際 diff、CI／CodeQL、適用的 App／瀏覽器測試、審查與未解決討論；使用目前 repository 的既有正常合併程序。
