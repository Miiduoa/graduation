# nuni 功能缺口與競品驗收盤點

盤點日期：2026-12-11（台北時間）。

首次盤點以 `main` 的 `279cb1aa33d7257edc14b63bf6222a92153945e3` 為基底；接續開發已整合 `d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`，保留新主線的手機四分頁與模型調整，並補上既有安排核對、本機偏好保存及 TronClass 作業的共同排程入口。這份文件區分「已有程式」「完成整合」「真實帳號驗收」「正式發布」；建立頁面、通過合成資料測試或開出 PR，都不直接等於正式服務已可用。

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
| 2 | P0／TronClass 與 nuni 的統一課務來源 | **本輪已串入同一工作量排程；全產品整合仍有並行 PR。** 同一選單可混選 nuni 與 TronClass 作業，兩者共用行事曆與每日額度；校方來源保留獨立識別、binding revision 與讀取授權版本。`loadNuniStudyAgenda` 仍負責平台課程，沒有把校方 ID 偽裝成 workspace。[平台待辦](../packages/shared/src/nuniStudyAgenda.ts)、[校方來源](../apps/web/src/lib/server/tronClassIntegrationSource.ts)；[#1123](https://github.com/Miiduoa/graduation/pull/1123) 已實作首頁、課堂與行事曆整合，但尚未合併。 | 同一份校方作業在首頁、課堂、行事曆、代理與工作量排程使用相同識別及連線版本；變更期限、移除課程、切換帳號與部分來源故障都不產生重複或錯誤完成狀態。 |
| 3 | P1／已保存安排的任務關聯與重排 | **接續補排已實作，完整重排仍缺。** 重新預覽會核對原簽章、目前行程及來源，扣除既有未來安排涵蓋的分鐘；既有讀書時段也占用每日額度。改動、缺失或無法確認的行程會阻止相關補排，不把經過的時間當成已完成工時。[接續核對](../apps/web/src/lib/nuni/assistantV2/courseworkWorkloadTracking.ts)、[既有來源追蹤](../apps/web/src/lib/nuni/assistantV2/courseworkFollowup.ts)、[本機 proof 保存](../apps/web/src/lib/todayAgentFollowups.ts)。 | 跨裝置保存來源任務、已完成工時與剩餘工時；期限或課表改變時產生可比較的新舊安排，取得確認後替換，保留手動鎖定時段、歷程及中斷復原。 |
| 4 | P1／使用者可調工時與讀書時窗 | **本輪已實作並可在同一瀏覽器接續。** 可選作業與測驗、輸入剩餘分鐘、每天起訖時間、每日額度與每段長度；估時與時窗依帳號及校園保存，校方估時另外綁定來源與連線 revision；重新開啟不會自動勾選或送出。[課業安排介面](../apps/web/src/features/nuni/StudyWorkloadPlanner.tsx)、[偏好保存](../apps/web/src/features/nuni/studyWorkloadPreferences.ts)。 | 所有輸入有明確範圍；修改選取、工時或時窗立即使舊預覽失效。手機、鍵盤與深色模式可完成相同流程。偏好跨裝置保存、每週不同時窗仍屬後續。 |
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

入口在課業待辦的待處理清單。學生在同一清單勾選 nuni 作業／測驗與已讀取的 TronClass 作業，填剩餘分鐘及每日可用時間，再按「預覽安排」。後端從目前帳號重新取得課程資格、課務狀態與已同步課表／個人行程，計算準備時段；標題、期限與繳交狀態不由瀏覽器自行宣告。

本輪實作包含：

1. **依期限安排與精確拆段。** 優先處理較早截止的任務，最後一段按剩餘分鐘縮短。跨日重新計算每日額度，工作與休息共同受限。
2. **明確呈現放不下的工作量。** 每項保留預估、已安排、尚未安排分鐘；過期、已交、關閉、來源不可用或查詢預算不足均保留原因。
3. **將預覽與執行分開。** 初次讀取與產生預覽不寫行程；確認沿用簽章、來源 guard、ledger revision 及原有 confirm／reconcile／cancel 流程。
4. **逐項驗證後才繼續。** 寫入前先保存中斷復原資料；取得精確回執、完成本機資料核對與來源追蹤保存後，才處理下一張卡。結果不明時先查原操作。
5. **來源與操作壽命一致。** 換帳號／校園、更新課務或修改工時時窗會使舊預覽失效。已儲存部分行程時，仍可核對並取消剩餘提議；取消提議不刪除已保存行程。
6. **結構化排程不呼叫模型。** 新 action 接收任務識別及數值設定，使用確定性的排程引擎，沒有把課務內容傳入模型，也不消耗模型呼叫額度；既有請求頻率與權限仍適用。
7. **只補上未涵蓋的準備時間。** 同一瀏覽器保存的追蹤證明會交回後端，以目前登入帳號、校園及原對話核對簽章，再比對目前行程與課務。相同作業重疊時段取聯集；不重複計時，也不把兩份作業同一分鐘各算一次。結果分別顯示「既有安排涵蓋」「這次新增」「尚未安排」。
8. **偏好保存有明確隔離。** 每個帳號、校園各自保存工時及時窗，最多保留 100 項估時；選取項目、卡片與權杖不寫入偏好資料。其他分頁更新時使舊預覽失效，使用者可載入新設定；資料損壞或儲存不可用時保留原資料，仍可手動輸入並預覽。

9. **校方作業直接成為可安排的來源。** 沿用既有校方快照生命週期，沒有快照時由使用者按「讀取校方作業」。純校方帳號、nuni 清單為空或暫時失敗時，仍保留可用的校方安排入口；不同來源故障不假裝整份清單已完整。
10. **同課多作業共用一次校方讀取。** 後端按課程批次核對目前學校身分、完整課程清單與作業內容，避免每選一份作業都重讀一次；混合來源仍只使用同一份行事曆與每日額度。預覽、確認、追蹤與續排都核對原來源 revision 與當次授權。
11. **從安排回到精確校方作業。** 結果與追蹤連結包含原課程、作業與 binding revision。目的端先重新驗證連接及該課程內容，再開啟既有作業準備介面；重新綁定、來源不完整、帳號切換或晚回應不會自動開啟別人的作業。連結本身不授權提交。

### 已知範圍與限制

- 本輪直接接入 **nuni 平台課務與靜宜 TronClass 作業**；校方測驗、點名與其他活動不在這次工作量來源內。首頁、課堂與行事曆的全面統一仍須和 #1123 整合，不能以共同選單代表所有 TronClass 動作都已完成。
- 校方排程要求目前平台登入、同一個有效學校 binding 與 `readCourseData` 授權；安排寫入另核對 `createPersonalEvent`。綁定學校帳號不會自動代替這兩種代理授權。未知繳交狀態不當成待交，缺失或無效期限不產生寫入卡。
- 一次選擇 1–6 項、最多 4 門課，安排接下來 7 天，最多產生 12 個時段。每次仍有 12 個 adapter 查詢單位的預算，校方批次讀取會計入平台 session 重核與 Cookie 更新；這不是上游 HTTP 總數，每個校方讀取另有分頁與 timeout 上限。超出預算的課程明確標為未核對，並非保證四門課一定全部安排。
- 空檔只根據帳號中已同步的課表與個人行程，不代表其他日曆或未匯入活動也已被檢查。缺課表、無法定位時段或有多個學期而沒有可信當期選擇時，停止產生安排，不猜測目前學期。
- 無法核對截止時間的任務不產生正式寫入卡。已過期限的課務不自行假設老師允許補交。
- 寫入開關關閉時僅提供預覽；正式啟用狀態須以部署設定及實際回應確認。
- 已保存行程不會因來源更新而自動移動，既有提醒也不等於裝置推播已到達。動態重排、跨裝置工作量偏好與真正完成工時是後續工作。
- 既有安排的扣抵需要目前瀏覽器仍持有原追蹤證明。另一裝置或清除本機資料後，行程仍會占用空檔，但目前不能完整恢復其來源任務及涵蓋分鐘。偏好保存也限同一瀏覽器，不能稱為雲端或跨裝置同步。
- 每日額度會扣除可核對的既有未來讀書分鐘，新排程的工作與休息共同受限；舊追蹤證明未保存休息資料，因此不能宣稱已還原所有先前安排的休息額度。
- 每次最多核對 24 份既有證明，workload 請求上限為 64 KiB；超過時明確停止，不截斷證明後繼續排程。其他 action 保留既有 16 KiB 限制。

## 4. 合併與發布的整合點

本輪沒有重作並行開發的點名與 TronClass 登入整合。下列版本是在盤點時讀取的快照，合併前仍要重查精確 head、main 與 required checks。

| PR | 盤點時狀態／版本 | 與本輪的關係 |
| --- | --- | --- |
| [#1123](https://github.com/Miiduoa/graduation/pull/1123) | Open，head `d72b0dc5ff2ff693df5d8463e746f530934dd053` | 含共用課業待辦整合，與本輪 `StudyAgenda.tsx` 入口有交集；需保留兩種來源識別與權限，確認排程只接受目前已支援來源。 |
| [#1126](https://github.com/Miiduoa/graduation/pull/1126) | Open，head `c60ff7ff9194a09ffa893b83c8a66315fe304953` | 數字點名與自主簽到已有候選程式；正式課程驗收與其他點名模式仍缺。此次 API 顯示不可直接合併，需重新核對最新 main 與共用工作區的整合。 |
| [#1128](https://github.com/Miiduoa/graduation/pull/1128) | Open，head `bfbc77fee42aec0ee4c216aed7e0df2231cfd148` | 本輪精確移植其校方課務來源、讀書行程 guard、followup／recovery 身分與作業導向，另加入每課批次讀取、混合工作量及撤權競態修正；未整包移入首頁、食品取餐或草稿交接。正式部署仍待本 PR 的檢查與核准。 |
| [#1114](https://github.com/Miiduoa/graduation/pull/1114) | Merged，merge `279cb1aa33d7257edc14b63bf6222a92153945e3` | 已包含在本輪基底，課程認證與教師申訴後端屬既有進度。 |

本輪也觸及 `assistantV2/handler.ts` 與 `assistant/AssistantCards.tsx`。整合其他代理／回覆版面分支時，要保留 workload action 的結構化讀取邊界，以及「停用確認時仍可取消與核對」的行為。

## 5. 驗證紀錄與正式驗收

本輪在 main `d1feef5e1f93e0d52e6b2ba39ba754858c5f285b` 之上接續 PR #1129 的 `8f739ea16d868ec26ec47d30429ecffac6ef7ca4`，精確移植 #1128 的 `bfbc77fee42aec0ee4c216aed7e0df2231cfd148` 必要來源邊界。使用 Node 22.23.5、pnpm 10.28.2。最後一次集中執行 **31 個 Web 測試檔，992／992 通過，零略過**；下表是同一輪的分組，不重複加總。

| 驗證層 | 範圍 | 結果 |
| --- | --- | --- |
| 共用排程 | `studyPlanner.test.ts` | 72／72；期限、跨日、共用每日額度、重疊與毫秒精度。 |
| 嚴格來源契約 | workload 與 followup contract | 73／73；相同數字 ID 的來源隔離、revision、單一校方 binding、回應與卡片映射、拒絕混合偽造欄位。 |
| 後端完整課務生命週期 | study／recovery／followup／workload 的 13 個 source、adapter、handler 測試檔 | 288／288；包含校方身分、批次讀取、真 HMAC、原對話、授權撤回、Cookie 輪替、預算不足、重綁與既有安排。上游帳號與 HTTP 來源仍為受控 fixture。 |
| 混合排程介面與接續 | Planner、client、preferences、sources、StudyAgenda、WorkspaceList、execution | 211／211；TC-only、nuni 來源失敗、相同 ID、選取及估時隔離、來源只影響對應預覽、跨分頁與原 proof fence。 |
| 校方作業導向與原工作區 | landing parser、TronClassWorkspace、WorkspaceSession | 170／170；精確來源、重綁／過期／晚回應、原有登入與草稿保留、既有預覽確認及回執流程。 |
| 既有首頁與追蹤 | TodayAgent、TodayAgentPanel、AssistantCards、AssistantFollowthrough | 178／178；TC 追蹤不誤配 native 任務，兩種來源連結正確，保留確認、核對、取消與復原。 |
| 瀏覽器 | 實際 React、client、偏好、TronClass hook、BroadcastChannel 與共用樣式 | 18 項通過；同 ID 混合來源、純校方、真實第二分頁重綁、晚回應、偏好接續、320px 淺深色、390px 深色、1280px 淺色。帳號／API／簽章為合成情境。 |

原 Web strict 設定下，**61 個明列入口及其全部匯入依賴的 TypeScript 通過**，涵蓋所有 31 個測試檔與瀏覽器 fixture；shared TypeScript、37 個修改 Web 檔案 ESLint（零錯誤、4 個既有 warning）、UI design gate 與 diff check 通過。這不是完整 Web 專案型別檢查的成功證據：上一輪的完整本機檢查曾兩次以 137 結束，新 head 仍需自己的完整 CI、production build、CodeQL 與 Maestro。

獨立程式審查發現並修正三個撤權時序缺陷：最後 binding await 期間撤權仍可寫入、慢 ledger 期間撤權仍回傳校方 followup，以及 recovery 的唯讀／無空檔早退未重核來源。獨立 4 個探針通過，另有正式回歸測試；目前沒有已確認而未修的 P0／P1／P2。這不代替指定 App 或人員核准。

可重跑指令、來源 SHA-256、測試數與截圖見 [驗證紀錄](evidence/coursework-workload/README.md)。截圖情境為 nuni 90 分鐘＋TronClass 45 分鐘，共需 135 分鐘；既有核對安排涵蓋 30 分鐘，這次新增 105 分鐘。它驗證介面串接，不是正式帳號、學校提交或競品優勢證據。

### 舊提交的雲端結果已補核實

首次提交 `2ed9a650238e5eda6dc86440bf57ad40dca9f503` 的本機 production build 曾以 137 結束，但後續 [GitHub CI Build Web](https://github.com/Miiduoa/graduation/actions/runs/48602176391/job/149394489139) **已成功**，同輪 CI Summary、Web／Mobile 測試、型別與安全檢查也已成功。其測試合併版本為 `b24408a569550008d2731f1a4fe55b5ffc15f032`，搭配當時 main `279cb1a`，不是接續這次程式的建置證據。

同一舊提交的 Maestro iOS job 被取消時尚未分配 runner，沒有執行步驟；摘要回報 abandoned。沒有證據把它稱為測試斷言失敗、使用者取消或記憶體不足。接續提交需要自己的完整 CI、Maestro 與 source-pinned 審查結果。

### 合併與正式驗收仍各自核對

實際 main ruleset `26004626` 要求來源為 App `5504170` 的「審查通過」，以及指定來源的 CI／CodeQL 等檢查；本輪程式審查不能代替該 App 的核准。測試通過、改為可審查 PR、合併及正式部署是不同狀態，應以 [PR #1129](https://github.com/Miiduoa/graduation/pull/1129) 的新 head 逐項確認。

正式體驗驗收應使用同一組真實課務情境，保留操作錄影、請求結果與來源版本：三份不同期限任務、已有課堂與個人行程、只剩少量空檔、老師延後／提前期限、學生已繳交、提交途中斷線，以及第二裝置更新行程。紀錄完成時間、手動輸入次數、跳頁次數、安排衝突、錯誤完成訊息與重複寫入。比較數據尚未取得前，不發布「超越競品」或「全部功能完成」的結論。
