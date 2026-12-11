# 行程與提醒委派、執行結果續接（2026-12-11）

## 本輪修正的實際斷點

延續 [PR #1137](https://github.com/Miiduoa/graduation/pull/1137) 的原生執行引擎與首次文字作業提交。本輪以 `d894cdf5071473d9ecdad955e60dd4f30bba474c` 為起點，整合 main `41ad333fd255d78350bcb2784ac6a5eed5e96707` 的場地定位更新。

先前 App 的執行結果只留在卡片元件，下一句問「剛才完成了嗎」沒有可信的完成狀態。行程與裝置提醒已有各自的 writer，卻沒有接成一次委派；使用者必須自行切頁做第二步。此次接通兩步執行、部分完成、唯讀核對與續做。

本輪沒有增加新的模型、API、migration 或權限開關。首次文字作業提交沿用前輪候選，正式 API 的完整來源與部署條件仍待滿足。

## App 可操作的委派

範例：

> 幫我明天 19:00 到 20:00 安排英文讀書，提前 30 分鐘提醒我。

1. 共用 parser 保留完整單筆行程，將相對日期固定為台灣日期。提醒支援開始時、提前 10／30／60 分鐘，也接受「半小時」「一小時」。已過期或不支援的提醒時間會明確回覆，不把提醒丟掉後只建立行程。
2. App 只接受唯一且符合原日期、時間、名稱與校園的簽章行程卡。提醒 metadata 保留在本機委派紀錄，不修改簽章參數。
3. 「確認行程與提醒」呈現兩個步驟。此一次確認授權建立雲端行程及設定此裝置的提醒；系統原生通知權限仍由 OS 處理。
4. 先保存原卡與授權，再確認寫入，讀回並核對雲端行程、更新本機相同紀錄，才呼叫現有提醒服務。
5. 排程後讀回 OS 通知清單，核對 owner／school、行程 revision、提醒 lead、notification identity 與 trigger。只有相符的結果才顯示提醒已設定。

雲端行程與提醒有各自的結果。通知權限拒絕、排程容量不足、OS 讀回失敗或提醒時間已過時，雲端成功仍保留；「繼續」只處理已授權但未完成的提醒，先重新核對原行程，不重新送出建立行程。權限不足時可由任務卡直接開啟手機通知設定，回來後接續原任務。

這條路徑使用現有 nuni 帳號、雲端助理同意及新增行程權限。Web 沒有此裝置提醒 writer，因此沒有把瀏覽器的行程回執稱為提醒完成。

## 完成查詢與續接

- App 的 `onTaskChange` 將 typed task 寫回對話與 recovery。狹義「剛才有完成嗎／繼續」依原任務查核，原卡的 token、conversationId、mutationId 不被新請求取代。
- 新作業草稿、另一個讀取要求，以及失敗或取消的新要求，都會阻擋模糊「繼續」接回更早的提醒。若有多筆候選，保留原卡讓使用者選擇。
- 完成查詢不送模型；作業原文、私有行程內容與回執不會混入之後的模型歷史。完成摘要跟隨 typed 結果更新，避免舊回覆在重新核對失敗後仍宣稱成功。
- `status/reconcile` 只讀雲端回執與既有本機紀錄，不更新鏡像或 emit ledger。這可避免本機提醒 bridge 因 ledger 更新而間接排程。初次確認或明確續做才允許更新本機鏡像。
- Web 對最近一組原操作最多讀回 5 張卡；尚未確認的操作仍使用原確認卡。「繼續」不觸發 `confirm`。回覆列出核對時間，不把服務入口或未知結果稱為完成。

## 已完成與未完成的持久狀態

App journal 保留 cloud 已完成但提醒未完成的委派，64 筆容量限制不能淘汰這些剩餘步驟。OS 或 journal 後續保存出錯時，已驗證的雲端回執仍保留，提醒另列未核對。使用者手動關閉或更改提醒後，舊委派回報設定已變，不重新覆蓋。

Web calendar journal 新增相容的 verified 標記，收到有效回執後先保存，再處理本機鏡像與追蹤。後續工作未完成而重新載入時，仍保留「曾完成、只能查核」的限制。已建立的行程之後被刪除，即使來源回傳 absent，也不重新開放原卡再次建立。

提醒 worker 在讀取 OS inventory、建立 Android channel 的非同步等待後，重新檢查帳號及校園是否有效，避免舊 scope 的請求晚一步排入手機。

## 修復前輪 CI 漏接

前輪 head 的兩個實際失敗已定位並修正：

1. `contracts-and-postgres` 在 verify-only 因 `nuni.ts` checksum 不符而停止，尚未進入 PostgreSQL。首次提交方法已抽成獨立 `nuniAssignmentFirstSubmission.ts`；`nuni.ts` 恢復與原 base 逐位元相同，未更新 frozen manifests。新 helper 仍固定 `/submit-first`，核對 workspace、assignment 及回應後的目前帳號，不回退會覆寫的 `/submit`。
2. First Value 的設定頁 fixture 仍使用舊的雙權限端點。fixture 已改成 `/assistant-permissions/v2` 並明確保留 `submitAssignment: false`；原斷言與正式預設權限不放寬。

CI 的 shared 合約及 Mobile Agent Regression 清單已加入本輪新測試與原生執行／提醒回歸。沒有更改 required checks、指定 App 審查或發布政策。

以完整 PR 差異重新檢查 UI gate 時，也找到前輪作業回執的核對時間仍使用灰色註解樣式；已改用既有的正常時間文字樣式，保留核對資訊並通過檢查。

## 驗證紀錄

所有資料皆為合成帳號、課程與行程。App 測試使用真正的 reminder service、journal、ledger 及 mounted reminder bridge；BFF 與 OS 邊界使用受控回覆，未對真實帳號寫入。

| 範圍 | 結果 |
| --- | --- |
| Shared 指令、執行回執與首次提交 helper | 3 檔／30 項通過。 |
| Web 完成續接、journal、原有 Assistant／作業回歸 | 7 suites／227 項通過。 |
| CI 漏接修復：設定頁、正式 adapter、實際 file-service、原子 SQL | 4 suites／72 項通過；其中 6 項使用明確啟用的隔離 PGlite，未使用產品 DATABASE_URL。 |
| Mobile 委派、原生畫面、既有提醒回歸 | 7 suites／81 項通過；補上 submitted warning 的明確型別及 1 個保存失敗案例後，相關 2 suites／35 項重跑通過（與前述數字重疊）。 |
| 新 main 場地定位回歸 | 1 suite／205 項通過。 |
| 作業回執元件 | 1 suite／19 項通過；核對時間使用正常文字。 |
| 五條 frozen／source verifier | lost-found、assistant permissions、TronClass closure、awareness、first submission 全部 verify-only 通過。 |
| 完整型別與建置 | 整合後 Web／Mobile 完整 TypeScript 通過，shared runtime 與 Next.js production build 通過。保留原有 `todaySenseAgentRuntime` 動態依賴 warning。 |
| 靜態檢查 | 修改檔 ESLint 無 error；保留既有 hook warnings。完整 PR UI gate、workflow YAML 與 staged whitespace 檢查通過。 |
| First Value Browser | bundle 成功（181 source hashes、9 合成邊界）；9 項診斷測試通過。缺少 Chromium 執行檔，6 個瀏覽器場景均未啟動，不能宣稱 UI 驗收通過。 |

表格按驗證範圍列出，不與前輪測試數相加宣稱全 repository 測試總數。本機 Node 24.22.3；固定 CI 使用 Node 22.23.5，發布仍須核對最新 head 的 CI／CodeQL。

## 發布與能力邊界

程式與測試完成後仍須經最新 head 的 required checks、指定 App 審查、合併與正式 Web／App 發布。PR 或本機 OS mock 不能作為正式真機已可用的證據。

前輪首次文字作業候選仍需要完整 API source tree `6d4a898131e24530c7dac9eb70fb36243e825b14`，套 security patch 到 `ce60150ace32def36e1565952e4b63313fb05794` 後才可建置及發布。已找到 `api-src-a5f9512c` 的來源鏈，但現有 GitHub、工作區與可查封存沒有提供完整 checkout；未以其他版本替代或改動來源檢查。

本輪接通的是明確行程與此裝置提醒、可信完成查詢及剩餘步驟續做。TronClass 未驗證提交、點餐付款、請假與其他外部服務 writer 仍需各自的正式契約與授權，不把所有校務要求都標成可代理完成。
