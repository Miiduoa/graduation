# nuni 功能缺口與競品驗收盤點

盤點日期：2026-12-11（台北時間）。

本輪以 `main` 的 `279cb1aa33d7257edc14b63bf6222a92153945e3` 為基底，另檢視這次工作量安排的修改與仍開放的相關 PR。這份文件區分「已有程式」「完成整合」「真實帳號驗收」「正式發布」；建立頁面、通過合成資料測試或開出 PR，都不直接等於正式服務已可用。

**判斷：nuni 已有相當多課堂、教學、管理與代理執行能力，主要缺口集中在校方來源的完整整合、實際操作結果與持續追蹤。** 本輪先補上可直接解決學生工作量分配的功能：依選取的作業、測驗、剩餘工時、已同步課表與個人行程，安排接下來七天的準備時間。這能降低手動拆解與排程的成本；是否優於競品，仍須完成下面列出的共同情境驗收與實際使用比較。

## 1. 競品的公開基準

以下是官方公開功能說明，未登入各產品做同帳號實測，也不推定每所學校都已啟用相同功能。

| 對照產品 | 已核對的公開能力 | 對 nuni 的要求 |
| --- | --- | --- |
| [TronClass 平台與 AI](https://www.tronclass.com/platform.html) | 官方列有課程教材問答與參考來源、自我檢測、出題、批改回饋、點名與教學分析；學習預警另標示開發中。 | 聊天、摘要或列出作業不足以形成優勢。需要把校方資料轉成可完成的站內操作，並核對結果。 |
| [UniTable App Store 版本記錄](https://apps.apple.com/tw/app/unitable-ai-academic-partner/id6745899492) | 2.59 列出 Moodle 作業、測驗與事件同步，前景約每十分鐘、背景約每六小時檢查；2.58 有好友共同空檔；2.46 有行事曆自動同步。 | 匯入、行事曆與共同空檔已是成熟比較項目。來源更新、不同裝置與失效狀態必須可驗證，不能只展示一次成功匯入。 |
| [Motion 排程原理](https://www.usemotion.com/help/time-management/auto-scheduling/reference-auto-scheduling/how-auto-scheduling-works-behind-the-scenes) | 使用工時、期限、優先度、可用時段與已有行程排程；可拆段、安排休息、隨衝突調整；放不下時標示未排入。 | 本輪對齊期限、工時、拆段、容量不足等基本能力。已保存行程的動態重排尚未完成，不能宣稱已超越 Motion。 |

nuni 可爭取的差異是：同一個課務來源貫穿待辦、準備、確認與結果追蹤；學生不用重抄期限，來源變動時能知道哪些安排受影響。這是產品方向，尚不是已證實的競爭優勢。

## 2. 功能缺口清單

優先級定義：P0 直接影響核心課務完成與資料可信度；P1 是完整校園服務所需；P2 在核心操作穩定後擴充。表中的「本輪已實作」指本次程式變更，不代表已合併或部署。

| # | 優先級／功能 | 原始碼與目前狀態 | 可判定完成的驗收門檻 |
| --- | --- | --- | --- |
| 1 | P0／依真實工作量安排準備時間 | **本輪已實作。** 原共用 `planStudy` 以相對分鐘建議為主；本輪接上明確空檔、期限、跨日額度、未安排分鐘與站內確認。[排程引擎](../packages/shared/src/lms/studyPlanner.ts)、[後端準備](../apps/web/src/lib/nuni/assistantV2/courseworkWorkload.ts)。 | 真實課表與行程下，排入時段不重疊、不越截止、不超每日額度；超出容量時顯示精確剩餘量，已繳交與關閉項目不新增安排。 |
| 2 | P0／TronClass 與 nuni 的統一課務來源 | **部分完成，另有並行 PR。** `loadNuniStudyAgenda` 目前讀平台課程；TronClass 有獨立來源與 revision。[平台待辦](../packages/shared/src/nuniStudyAgenda.ts)、[校方來源](../apps/web/src/lib/server/tronClassIntegrationSource.ts)；[#1123](https://github.com/Miiduoa/graduation/pull/1123) 已實作首頁、課堂與行事曆整合，但尚未合併。 | 同一份校方作業在首頁、課堂、行事曆、代理與工作量排程使用相同識別及連線版本；變更期限、移除課程、切換帳號與部分來源故障都不產生重複或錯誤完成狀態。 |
| 3 | P1／已保存安排的任務關聯與重排 | **已有來源追蹤，完整重排仍缺。** 現有 signed follow-up 能重新核對已交、關閉、來源改變及行程衝突；一般個人行程結構沒有完整來源任務識別。[追蹤](../apps/web/src/lib/nuni/assistantV2/courseworkFollowup.ts)、[本機 proof 保存](../apps/web/src/lib/todayAgentFollowups.ts)、[行程資料結構](../packages/shared/src/imports/types.ts)。 | 跨裝置保存來源任務、已完成工時與剩餘工時；期限或課表改變時產生可比較的新舊安排，取得確認後替換，保留手動鎖定時段、歷程及中斷復原。 |
| 4 | P1／使用者可調工時與讀書時窗 | **本輪已實作。** 可選作業與測驗、輸入剩餘分鐘、每天起訖時間、每日額度與每段長度。[課業安排介面](../apps/web/src/features/nuni/StudyWorkloadPlanner.tsx)、[請求契約](../packages/shared/src/courseworkWorkload.ts)。 | 所有輸入有明確範圍；修改選取、工時或時窗立即使舊預覽失效。手機、鍵盤與深色模式可完成相同流程。偏好跨裝置保存、每週不同時窗仍屬後續。 |
| 5 | P0／TronClass 原生點名 | **main 尚有空回傳；並行 PR 已補部分模式。** `tcFetchAttendance()` 仍直接回傳空陣列。[既有 client](../apps/mobile/src/services/tronClassClient.ts)。[#1126](https://github.com/Miiduoa/graduation/pull/1126) 已有數字點名與自主簽到、官方固定路徑及本人讀回。 | 真實開放場次完成 Cookie／CSRF、本人課程資格與校方紀錄一致驗收；結果不明只查詢。QR、雷達、藍牙／裝置條件、老師開關場次與全學期歷史須分別列能力，不以數字簽到代表全部完成。 |
| 6 | P0／TronClass 原生測驗作答 | **讀取存在，完整作答生命週期尚缺。** client 已有考試清單、詳細內容、歷次作答與狀態讀取；不等於已有 begin／save／resume／submit。[TronClass client](../apps/mobile/src/services/tronClassClient.ts)。nuni 自有測驗另外已有介面。 | 校方測驗需驗證開始資格、次數、伺服器計時、逐題保存、斷線續答、一次提交及最終回執；鎖定或過期時不得產生假成功。 |
| 7 | P0／校方附件、重交、小組與逾期作業提交 | **已有受控寫入程式與介面，正式契約未完成。** 公開 submission adapter 的 production factory 尚無核實 CSRF、最終確認及 storage 契約，`contractVerified` 不會因開關自動變真。[提交服務](../apps/web/src/lib/server/tronClassPublicSubmissionService.ts)。[Agent 能力](../apps/web/src/lib/server/tronClassAgent.ts) 仍為 `submitHomework: false`。 | 逐校核實檔案規則、分組對象、重交次數、截止與逾期政策；附件先取得校方確定識別，最終送交後讀回本人同次提交。不得以 HTTP 2xx 或本機草稿當成已繳交。 |
| 8 | P1／教師端校方寫入 | **nuni 教學功能存在，校方寫回未完整打通。** 自有[教師課程頁](../apps/web/src/app/teacher/course/[courseId]/page.tsx)、[作業](../apps/web/src/features/nuni/CourseAssignments.tsx)、[測驗](../apps/web/src/features/nuni/CourseQuizzes.tsx)不能當成已寫入 TronClass。 | 以真實教師課程資格逐項完成發布、修改、成績回饋及點名管理；學生及非授課者不能寫入。批次作業必須逐項顯示校方讀回結果。 |
| 9 | P1／圖書館借閱、續借與座位 | **官方入口存在，站內個人服務整合未完成。** [圖書館頁](../apps/web/src/app/library/page.tsx)導向館藏與帳號網站；[代理館藏目錄](../apps/web/src/lib/nuni/assistantV2/libraryCatalog.ts)讀的是官方入口目錄，不是即時館藏或個人借閱。 | 實際讀取本人借閱與到期日、續借限制、預約／座位狀態；操作前預覽、送出後取得館方回執。館方未提供可用介接時，保留清楚的官方入口狀態。 |
| 10 | P1／真實店家下單與支付退款 | **有點餐、訂單及後端邏輯，正式啟用與交易驗收不足。** [Web 開關](../apps/web/src/lib/onlineOrdering.ts)未設定時不開放新下單；歷史訂單讀取另行處理。程式支援的付款類別不代表對應支付商已正式接妥。 | 逐店驗收菜單／價格／庫存、接單、取消、取餐與重複請求；每個啟用付款方式另完成付款、失敗、重複通知、退款與對帳。需有真實店家營運證據。 |
| 11 | P1／正式校方請假 | **nuni 請假流程存在，校務請假同步未完成。** [請假頁](../apps/web/src/app/leave/LeavePageClient.tsx)與[後端紀錄](../apps/web/src/lib/server/leaveRequestHandlers.ts)有申請／審核功能，校方請假說明仍走外部入口。 | 取得校方單號、附件收件、每節課／每位審核者狀態與駁回原因；能核對校務系統是否實際受理，且不把 nuni 自有審核當成校方核准。 |
| 12 | P1／宿舍正式報修回執與進度 | **有 nuni 流程與校方分流，正式外部進度尚未統一。** [宿舍分流規則](../packages/shared/src/dormRepairRoutes.ts)按學校、宿舍與設備導向官方報修或窗口。 | 在 nuni 取得可核對的官方案件識別、收件時間、處理進度與結案紀錄；沒有回執時保持待確認，不能把開啟校方頁面當成已報修。 |
| 13 | P1／iPhone NFC 學生證出示 | **讀取能力已做，iPhone 出示未實作。** [iOS 原生模組](../apps/mobile/modules/campus-student-card-nfc/ios/CampusStudentCardNfcModule.swift)明確回傳 `canPresent: false`，`beginPresentation` 拒絕。 | 取得可正式運作的裝置出示能力，完成憑證生命週期、撤銷、失效及真實讀卡端驗證。nuni 憑證與校方承認的學生證／門禁能力須分別驗收。 |
| 14 | P1／跨校功能涵蓋 | **有跨校目錄與來源抽象，私人整合涵蓋有限。** [整合課程來源](../packages/shared/src/courseCatalogCapability.ts)列 pu／ncnu／nthu 的不同 provider；[學校登入設定](../apps/web/src/lib/server/schoolLoginConfig.ts)目前提供 pu。學校出現在目錄不等於全部服務可操作。 | 以「學校 × 服務 × 讀寫能力」發布實際支援矩陣；每新增學校完成身分、期限、重連、帳號隔離、真實課務及失敗復原驗收。 |
| 15 | P2／社群跨歷史搜尋 | **動態、篩選與載入更多存在，搜尋仍侷限已載入項目。** [手機動態搜尋模型](../apps/mobile/src/screens/social/feedDiscoveryModel.ts)明確顯示搜尋範圍，並提供載入更多的復原路徑。 | 伺服器端可跨歷史分頁查詢，搜尋與排序穩定；刪除、私密看板、封鎖與匿名身分遵循相同權限，不以僅搜尋目前頁面宣稱全站搜尋。 |

### 已有功能，不應重新標成「尚未開發」

- **主動關注與背景排程已有實作。** [Scheduler](../apps/web/src/lib/server/agentAwarenessScheduler.ts)受 `CAMPUS_AGENT_AWARENESS_WORKER_ENABLED` 控制，具中斷、批次與持續檢查機制；[routes](../apps/web/src/lib/nuni/agentAwarenessRoutes.ts)也會區分隨選讀取成功與背景 worker 未啟用。仍需正式環境啟用、來源新鮮度、通知到達率及跨裝置證據，不能聲稱全天候服務已驗收。
- **課務來源變更追蹤已有實作。** 本輪沿用既有 signed follow-up，並非重新發明或把此前能力說成空白；真正缺的是持久任務關聯、完成工時與可控重排。
- **課程認證與教師申訴後端已進 main。** [#1114](https://github.com/Miiduoa/graduation/pull/1114)已合併至本文件基底，改用 Web hosted callable；不再列成未合併缺口。

## 3. 本輪工作量安排的具體行為

入口在課業待辦的待處理清單。學生自行勾選要準備的作業或測驗，填剩餘分鐘及每日可用時間，再按「預覽安排」。後端從目前帳號重新取得課程資格、課務狀態與已同步課表／個人行程，計算準備時段；標題、期限與繳交狀態不由瀏覽器自行宣告。

本輪實作包含：

1. **依期限安排與精確拆段。** 優先處理較早截止的任務，最後一段按剩餘分鐘縮短。跨日重新計算每日額度，工作與休息共同受限。
2. **明確呈現放不下的工作量。** 每項保留預估、已安排、尚未安排分鐘；過期、已交、關閉、來源不可用或查詢預算不足均保留原因。
3. **將預覽與執行分開。** 初次讀取與產生預覽不寫行程；確認沿用簽章、來源 guard、ledger revision 及原有 confirm／reconcile／cancel 流程。
4. **逐項驗證後才繼續。** 寫入前先保存中斷復原資料；取得精確回執、完成本機資料核對與來源追蹤保存後，才處理下一張卡。結果不明時先查原操作。
5. **來源與操作壽命一致。** 換帳號／校園、更新課務或修改工時時窗會使舊預覽失效。已儲存部分行程時，仍可核對並取消剩餘提議；取消提議不刪除已保存行程。
6. **結構化排程不呼叫模型。** 新 action 接收任務識別及數值設定，使用確定性的排程引擎，沒有把課務內容傳入模型，也不消耗模型呼叫額度；既有請求頻率與權限仍適用。

### 已知範圍與限制

- 本輪直接接入 **nuni 平台課務**，尚未完成所有 TronClass 任務與排程的共同來源；後續須與 #1123 整合，不能把同一個畫面當成來源已完全統一。
- 一次選擇 1–6 項、最多 4 門課，安排接下來 7 天，最多產生 12 個時段。每次後端查詢仍有預算，超出預算的課程明確標為未核對，並非保證四門課一定全部安排。
- 空檔只根據帳號中已同步的課表與個人行程，不代表其他日曆或未匯入活動也已被檢查。缺課表、無法定位時段或有多個學期而沒有可信當期選擇時，停止產生安排，不猜測目前學期。
- 無法核對截止時間的任務不產生正式寫入卡。已過期限的課務不自行假設老師允許補交。
- 寫入開關關閉時僅提供預覽；正式啟用狀態須以部署設定及實際回應確認。
- 已保存行程不會因來源更新而自動移動，既有提醒也不等於裝置推播已到達。動態重排、跨裝置工作量偏好與真正完成工時是後續工作。

## 4. 合併與發布的整合點

本輪沒有重作並行開發的點名與 TronClass 登入整合。下列版本是在盤點時讀取的快照，合併前仍要重查精確 head、main 與 required checks。

| PR | 盤點時狀態／版本 | 與本輪的關係 |
| --- | --- | --- |
| [#1123](https://github.com/Miiduoa/graduation/pull/1123) | Open，head `74355cc8956d5118d4837b72bf7c3f6408f7db92` | 含共用課業待辦整合，與本輪 `StudyAgenda.tsx` 入口有交集；需保留兩種來源識別與權限，確認排程只接受目前已支援來源。 |
| [#1126](https://github.com/Miiduoa/graduation/pull/1126) | Open，head `eef06990165ee2628c1a15b160d197deb377e8cb` | 數字點名與自主簽到已有候選程式；正式課程驗收與其他點名模式仍缺。此次 API 顯示不可直接合併，需重新核對最新 main 與共用工作區的整合。 |
| [#1114](https://github.com/Miiduoa/graduation/pull/1114) | Merged，merge `279cb1aa33d7257edc14b63bf6222a92153945e3` | 已包含在本輪基底，課程認證與教師申訴後端屬既有進度。 |

本輪也觸及 `assistantV2/handler.ts` 與 `assistant/AssistantCards.tsx`。整合其他代理／回覆版面分支時，要保留 workload action 的結構化讀取邊界，以及「停用確認時仍可取消與核對」的行為。

## 5. 驗證紀錄與正式驗收

以下紀錄對應本輪整合後的原始碼，使用 Node 22.23.5、pnpm 10.28.2。受影響的九個 Web 測試檔共 257 項已驗證通過；最後兩個介面檔修正後另重跑 64 項通過，沒有把第一次失敗的斷言算成通過。這些結果尚不能替代正式帳號與部署驗收。

| 驗證層 | 本輪驗證入口 | 最終結果 |
| --- | --- | --- |
| 共用排程 | `apps/web/src/lib/studyPlanner.test.ts`、既有 Mobile studyPlanner 測試 | 新測試 64／64；既有 Mobile 15／15。含午夜、重疊空檔、到期、每日上限與毫秒精度。 |
| 後端授權、空檔、來源與簽章 | `courseworkWorkload.test.ts`、`courseworkWorkloadAdapter.test.ts`、`courseworkWorkloadHandler.test.ts` | 50／50；另有 42 項既有課務／行事曆／plan handler 回歸通過。確認 API 使用既有真實處理程式，資料來源為受控 fixture。 |
| 請求及結果核對 | `studyWorkloadClient.test.ts` | 38／38。核對 bootstrap、校園、任務識別、分鐘總量、卡片對應、過期、取消請求及錯誤回應。 |
| 執行、中斷復原及防重複 | `useStudyWorkloadExecution.test.tsx` | 26／26。包含恢復完成後重新開始、未完成 journal 不可丟棄、跨頁狀態變動及送出途中禁止重置。 |
| 前端操作與失效邊界 | `StudyWorkloadPlanner.test.tsx`、既有 StudyAgenda／AssistantCards 回歸 | 新介面 42／42；StudyAgenda 15／15；AssistantCards 22／22。來源過期仍能取消或核對；不可重試的 absent 提議保留撤銷入口。 |
| 編譯、樣式與程式品質 | Web／shared TypeScript、修改檔 ESLint、UI design gate、`git diff --check` | Web 與 shared TypeScript 通過；Web 檢查使用 6 GiB Node heap，未改 repo 設定。修改檔 ESLint 無 error，StudyAgenda 保留原有 3 個 warning；已檢查暫存差異的 UI copy／helper copy／CSS 與 diff 空白。 |
| 瀏覽器 | 實際 React 元件、現有設計樣式，搭配合成課務及 API 回應 | 11 項檢查通過：鍵盤展開、未預選、不自動寫入、預覽、320px 淺色／深色、390px 深色、1280px 桌面無橫向溢出，以及工時／來源更新使舊卡失效。見 [瀏覽器紀錄](evidence/coursework-workload/browser-check.json)。 |
| 正式建置 | `pnpm --filter web build`（Next.js 16.4.5／Turbopack） | 程序在 production compilation 階段遭終止，exit 137；未得到成功建置結果。此項仍待 CI 或具足夠資源的建置環境完成，不能標成通過。 |
| 正式發布 | 最新 PR head、required checks、部署版本及真實帳號 | 本地功能、型別與介面檢查已完成；GitHub CI、必要審查、成功建置及正式部署另以 PR 的即時狀態為準。未進行正式校務帳號端到端操作。 |

可重跑核心驗證：`pnpm --filter web exec vitest run src/features/nuni/StudyWorkloadPlanner.test.tsx src/features/nuni/studyWorkloadClient.test.ts src/features/nuni/useStudyWorkloadExecution.test.tsx src/features/nuni/assistant/AssistantCards.test.tsx src/features/nuni/StudyAgenda.test.tsx src/lib/studyPlanner.test.ts src/lib/nuni/assistantV2/courseworkWorkload.test.ts src/lib/nuni/assistantV2/courseworkWorkloadAdapter.test.ts src/lib/nuni/assistantV2/courseworkWorkloadHandler.test.ts --maxWorkers=1 --no-file-parallelism --testTimeout=20000`。20 秒門檻用於共用執行環境；沒有放寬產品的請求期限。

正式體驗驗收應使用同一組真實課務情境，保留操作錄影、請求結果與來源版本：三份不同期限任務、已有課堂與個人行程、只剩少量空檔、老師延後／提前期限、學生已繳交、提交途中斷線，以及第二裝置更新行程。紀錄完成時間、手動輸入次數、跳頁次數、安排衝突、錯誤完成訊息與重複寫入。比較數據尚未取得前，不發布「超越競品」或「全部功能完成」的結論。
