# 助理實際執行流程（2026-12-11）

後續已接通 App 行程與提醒的單次委派、可信完成查詢與剩餘步驟續做，並修正本輪之後 CI 揭露的兩處漏接及 UI 回執樣式。最新驗證與發布限制見 [行程與提醒委派、執行結果續接](./agent-delegated-followthrough-2026-12-11.md)。

## 問題與交付範圍

第一批 PR #1137 修正帳號行事曆、App 入口及課程讀取，但讀得到資料並不等於能完成代辦。本次接續處理兩條有實際寫入與可驗證結果的流程：App 共用 Web v2 執行引擎，以及 nuni 原生課程的首次文字作業繳交。

基底 main：`d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`。工作沿用 [PR #1137](https://github.com/Miiduoa/graduation/pull/1137)，保留第一批修正與其他功能。

本文件記錄程式、合成資料整合測試及發布條件。正式使用者帳號、真機與正式作業提交尚未驗收；測試通過不等於正式站已可操作。

## App 接到同一個執行引擎

- 新增 `/api/nuni/assistant-native/:action`。原生請求使用既有 Platform bearer；不把原生 session 當成 Web cookie，也不放寬 Web 的同源／CSRF 檢查。
- 原生入口拒絕錯誤 bearer、cookie／session header 混用。帶有瀏覽器 origin 訊號時仍要求同源；每次由 `sessions/current` 確認身分，核心再次查 principal 並產生自己的 session HMAC。
- App 走 bootstrap → 簽章確認卡 → 明確確認 → 寫入 → 讀回回執。一般雲端問句維持模型外送同意，明確要求本機操作仍使用原本的本機流程。
- 帳號、校園、session 改變或畫面卸載後，舊請求不能把結果寫進新對話。已送出的操作先保存原卡片；未知結果只 reconcile，不重送 confirm。
- 個人行程完成後核對雲端 receipt，才更新 App 本機鏡像。準備頁面與點餐交接持續顯示各自狀態，不稱為交易完成。
- App 保留成功及待核對操作；重新進入時可查原結果。重新登入產生不同 session 時，舊簽章不會變成新 session 的寫入權限，原功能紀錄仍可供查看。

## 首次文字作業繳交

Web 與 App 都提供以下流程：

1. 使用者提出「幫我繳交作業」，或提供精確名稱與原文，例如「幫我繳交『正規化作業』，內容：……」。
2. 讀取目前帳號、校園內已核對的學生課程及尚未繳交作業；同名、部分來源或缺少原文時在對話內補選／輸入。
3. 預覽重新查核課程版本、作業、期限、本人既有提交與附件索引。確認卡呈現課程、作業、截止時間與完整原文。
4. 使用者按「確認繳交」。伺服器重新檢查獨立權限、session、學校、學生資格與來源 fingerprint，沿用既有 `assignmentFileService` 的持久操作記錄提交。
5. 提交後另讀作業，再核對本人、原文與 SHA-256、作業 ID、操作 ID、提交時間與驗證時間。只有相符的回執會顯示「已繳交」。

文字最多 8,000 字；保留段落與內部縮排，只正規化前後空白。文字不是模型生成工作，不會送往模型，也不進入後續模型歷史。查詢「未交作業」、詢問「在哪裡繳交」及玩課雲／TronClass 問句繼續使用原有讀取與續問路徑。

這次支援 **nuni 原生課程中尚未交過的文字作業**。不替使用者撰寫解答、不替換已交內容、不自動上傳檔案，也沒有把 TronClass 的未驗證提交契約改成可用。作業選擇有來源與 API 呼叫上限；部分來源會標記未查完整，不能自動替使用者選定目標。

### 首交 API 與競爭條件

舊 `/submit` 允許手動更新。僅在前端檢查「尚未交」會有競爭窗口，因此本次新增 `/submit-first`：

- GET 提供登入後可查的首交能力契約。
- POST 沿用既有 transaction／assignment row lock，在鎖內檢查提交歷史與附件，使用 `INSERT … ON CONFLICT DO NOTHING`。另一頁或裝置已提交時回 409，保留原內容。
- 原有手動更新路徑維持。舊部署沒有首交能力時，預覽回報服務未接通，不能改走會覆寫內容的舊方法。
- 回應遺失時，讀回持久操作證據與正式提交；沒有讀到結果時保持未知，不能推斷失敗後重送。

候選的路由、SQL helper、精確來源檢查及 migration 包裝在 [`deploy/nuni-api/assignment-first-submission`](../../deploy/nuni-api/assignment-first-submission/README.md)。

## 權限與版本相容

新增 `submitAssignment` 權限，預設 false，Web／App 設定頁都提供獨立開關。預覽、確認與實際 dispatch 前各自重查，不能因為前次開啟就持續沿用。

- 舊 `assistant-permissions` 端點仍維持兩個欄位的契約；舊版本寫入不覆蓋新權限。
- 新 `assistant-permissions/v2` 使用三欄位契約。
- 新增 migration 287，未更改已發布的 283。
- 舊 schema 可讀出新權限 false；若尚未部署新欄位，不能假裝成功開啟新寫入能力。

## 回執、重載與錯誤

Web 在提交前把原確認卡保存在目前帳號／校園／session 的 `sessionStorage`；同分頁 reload 後只查原操作。保存失敗就不 dispatch。最多 16 筆／64 KiB，pending 證據不自動淘汰，容量不足時只移除最舊已驗證紀錄。

已成功的歷史卡仍須重新讀取，不能只相信本機 verified 標記。若該來源後來不可讀，顯示「先前曾核對成功，目前無法讀取」，允許處理其他作業；真正尚未核對的提交則保留不明狀態，不能重送。

App 沿用帳號／校園分區的持久原卡片紀錄；未知操作與相同目標的新寫入分開管控，查詢仍可繼續。已確認完成、只備妥入口、已取消與結果不明有各自呈現，不以模型文字推斷成功。

## 驗證範圍

測試只使用合成帳號、課程、作業與原文。外部 HTTP 使用受控回覆，主要執行元件使用真正的 BFF、adapter、shared client、附件服務、持久 SQL index 與 receipt parser。

| 範圍 | 可重現的驗證 |
| --- | --- |
| Web 使用者流程及入口回歸 | 17 suites／442 項通過；對話內選作業／輸入原文、bootstrap、預覽不寫入、確認後回執、原文保持、錯帳號拒絕、quota 失敗不提交、撤銷、斷線及 reload 唯讀回復、歷史來源不可讀不鎖新任務。 |
| 真 BFF 路由 | `handler.assignmentSubmission.test.ts` 10 項通過；不 mock `createAdapter`，覆蓋整條 request→write→readback、長原文不進模型與錯誤身分／來源／權限。 |
| 提交服務 | `assignmentSubmission.integration.test.ts` 16 項通過；使用真附件服務與持久 index adapter，含另一端搶先提交、回應遺失、已交內容與附件不變。 |
| 上游 API 預算 | `assignmentSubmissionAdapter.test.ts` 1 項通過；走真正 `createAdapter` 並維持每題 12 次 API 上限。 |
| 原子 SQL | `assignmentSubmission.atomic.test.ts` 6 項通過；對 pinned 上游方法實際套 patch，以獨立 PGlite 驗證 transaction／row lock／首交競爭及舊手動更新。 |
| 舊權限 fixture 與 v2 回歸 | 19 suites／565 項通過；補明確的新權限 false，未放寬 production 型別或授權。 |
| 設定、權限與相容 DB | 5 suites／92 項通過；另 3 項需一次性多連線 PostgreSQL 的測試未執行。 |
| Web 操作紀錄 | 57 項通過，包含損壞／scope／靜默儲存失敗、pending 不淘汰、容量滿時保留原證據及 verified 標記所需空間。 |
| App | 19 suites／631 個不同案例通過；包含 native client、真畫面串接、BFF transport、登入／校園／session 失效及既有助理行程／權限。初輪 629 項通過；另兩個舊測試補入精確帳號／校園的 journal 唯讀 recovery allowlist 後，所屬 2 suites／36 項重跑通過，production source 未變。 |
| Web production build | Next.js production build 通過，包含建置 TypeScript、15 個靜態頁面與 traces；保留既有 todaySenseAgentRuntime 動態依賴警告。 |
| 靜態檢查 | Web／Mobile 完整 TypeScript 通過；Web 54 個修改檔、shared 5 個檔案 ESLint 無 error，Web 保留 2 個既有 warning。UI design gate 與 diff whitespace 檢查通過。 |

各表列測試有與較大回歸重疊的檔案，不將它們相加宣稱完整 repository 測試總數。SQL 測試須明確提供隔離 PGlite runtime；一般 CI 未設定時會 skip，不連接產品 DATABASE_URL。

本機 Node 為 24.22.3；依固定 pnpm 10.28.2 與 lockfile 安裝，沒有更新依賴。repository 要求 Node 22 系列，發布仍須核對精確 PR head 的 CI、CodeQL、審查與產品部署。

## 發布條件與剩餘缺口

1. **Web／App**：需要本次完整 commit 經正常 review、合併及正式 Web／App 發布，不能把 PR 或本機測試當成已上線。
2. **作業後端**：需要現行 API 完整來源 tree `6d4a898131e24530c7dac9eb70fb36243e825b14`，經既有 security patch 物化到 `ce60150ace32def36e1565952e4b63313fb05794`，再套首交候選與 migration 287。本輪可讀 checkout 與 GitHub 均沒有這兩個完整來源 tree，故只完成候選 overlay、驗證器與隔離 SQL 測試；沒有捏造完整候選 tree 或正式映像。
3. **正式首交驗收**：新 API 部署、migration、服務開關及本人權限可用後，才可用授權測試作業完成真機／正式站驗收。
4. **其他服務**：TronClass 提交契約、點餐下單／付款、請假、圖書館及宿舍等不同 writer 與身分仍須各自整合。本輪沒有宣稱 Agent 已能完成任意校務要求。

GitHub 的指定 App 核准、required checks 及其他既有發布規則維持原樣。
