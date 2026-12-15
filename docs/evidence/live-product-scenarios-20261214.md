# 正式站課務與對話流程修復 — 2026-12-14

## 查核範圍與版本

- 正式產品網址為 `https://nuni.tw/`，依 README 與 Web release 的 origin 核對。
- 本輪修復基底：`fefe000a438f47af10456973fc4d0f219e2e00d7`。
- 開始查核時，最近成功的正式 Web release 為 [49249005596](https://github.com/Miiduoa/graduation/actions/runs/49249005596)，發布 `38948923fdaac4279fbfe65673e06e0a67ab9c39`。同名 workflow 的 push guard 不等於正式發布。
- 實際操作正式站的首頁、助理課表查詢、課務入口、登入入口、行事曆、作業總覽及助理的近期作業查詢。使用既有瀏覽器狀態；未提交作業、送出私人訊息或建立新的學校帳號。
- 下列正式站觀察、程式修復及本機回歸是不同證據。此紀錄不表示本輪修復已正式部署。

## 一、行事曆有校方作業，作業頁卻要求加入課程

### 正式站重現

1. 同一個既有登入狀態開啟 `/calendar?schoolId=pu&campus=pu&school=PU`。
2. 行事曆的「作業與測驗截止」列出校方課程作業。
3. 開啟 `/assignments?schoolId=pu&campus=pu&school=PU`。
4. 頁面顯示「還沒有加入課程」，校方作業被拆到另一個入口。

原作業頁只呼叫 `loadNuniStudyAgenda`，沒有讀取 TronClass，因此「尚未加入平台自建課程」被當成整個作業清單沒有資料。

### 修復

- 將平台與校方作業合併到同一份清單，保留待完成、已繳交、搜尋與篩選。
- 重用既有 `useTronClassCoursework` 與有效 snapshot 檢查；依目前帳號、校園及綁定 revision 讀取。
- 學生修課角色需有既有授權證據；授課課程與角色未確認的課程不會被當成學生待繳作業。
- 作業連結從已驗證的課程、作業 ID 與 revision 建立，不直接採用上游任意 href。
- 兩個來源獨立呈現失敗與重試；不因其中一邊失敗就抹掉另一邊可用的作業。
- 讀取中、未連接、部分結果、過期與校園目錄失敗不能產生「目前沒有待完成的作業」結論。
- 帳號、校園、session context 或 revision 改變時，立即卸下舊清單與明細；晚到回應不會覆蓋新帳號。
- 未確認期限顯示「截止時間待確認」；未交而已關閉的作業不再誤標成「查看已繳內容」。

### 驗證

`AssignmentsPage.test.tsx` 的元件回歸使用實際 `useTronClassCoursework`，替換外部 API client，涵蓋跨來源清單、精確連結、單邊失敗、重試、角色、過期、切帳號、切校、登出與明細切換。沒有用測試資料冒充正式作業成果。

## 二、校園身分同步 502 與壓縮傳輸缺口

### 正式站觀察

- 頁面出現「暫時無法確認校園身分，請重新確認。」
- 瀏覽器錯誤證據記錄 `/api/tronclass/school-session` 回傳 HTTP 502。
- 手動重新確認後仍出現錯誤；部分 LMS 課務仍可讀取。
- 尚未取得該次 response error code 或上游 profile headers，因此不能斷言這次 502 的唯一原因。

### 已重現並修復的程式缺口

`defaultFetch` 的 relay 分支使用 Node 原生 `fetch`。原生 fetch 會解壓 gzip、deflate 或 br 的正文，但保留原壓縮標記與長度；原 verifier 將有效的已解壓 JSON 拒絕為 `CAMPUS_IDENTITY_UNVERIFIED`。

修復僅在已配置 relay、HTTP 200 且已知單層編碼的路徑正規化這些 metadata。先驗證壓縮前長度，再交由原 verifier 計算解壓後的串流大小。直連 `https.request` 的原始 bytes、未知／多層編碼、redirect、JSON 型別、身分 subject、帳號歸屬、學號、cookie scope、revision、取消及 timeout 驗證保留。

401／403 仍被分類為連線失效，不會因壓縮 metadata 改成一般 502。正規化前拒絕回應時會取消串流。

### 驗證

- 新增 `tronClassSchoolIdentity.relayDecoding.test.ts`。
- 真正的本地 HTTP server 回傳 gzip／deflate／br bytes，經 Node 22 原生 fetch 進入正式 verifier。修復前這三種有效身分回應皆失敗，修復後通過。
- 涵蓋未知／多層編碼、另一人的 subject、解壓後超限、原長度異常、取消、redirect 與失效連線。
- 既有 school identity、identity evidence、school session 與 platform owner 測試保留。

參考傳輸契約：[Node.js Undici](https://undici.nodejs.org/)；[Cloudflare Accept-Encoding](https://developers.cloudflare.com/fundamentals/reference/http-headers/#accept-encoding)。正式站 502 是否由此觸發仍需發布後的實際身分同步驗證。

### 與同時進行的修復整合

[PR #1259](https://github.com/Miiduoa/graduation/pull/1259) 另外修正 relay URL 正規化造成的身分交換誤拒，沒有涵蓋壓縮回應解碼。本輪的測試檔使用獨立名稱，避免和該 PR 的 URL 回歸測試衝突。整合時需保留 URL 正規化及解碼後 metadata 正規化兩項，不能互相替換。

## 三、助理通知開到別段對話

### 程式與元件情境重現

通知卡原本只呼叫 `openWorkspace()`，沒有指定通知自己的 conversation key。A 對話完成後切到 B，再點 A 的通知，會打開 B。

### 修復

- 目前帳號與校園範圍內的助理 engine 註冊精確對話選擇 callback。
- 點通知後先確認能回到該段對話，成功才開啟工作區及標示已讀。
- 保留其他對話的未送出草稿；執行中、尚未確認的操作與等待草稿取代的需求不得被通知強行切走。
- 重新載入後若原對話已不在記憶體，留在通知卡顯示明確錯誤，保留已存的回覆摘要，不假造恢復成功。
- 未新增私人對話或操作 token 的持久儲存。本輪沒有承諾系統推播可跨分頁或重新載入後恢復完整對話。
- 首頁正在等待自動送出時，任何新操作（包含點通知）都先取消等待，再切換對話；另一段對話的未送出草稿不會被先前的送出請求自動送出。

## 驗收與發布界線

- 執行環境使用 Node 22.24.0、Vitest 4.1.12 及現有專案依賴。
- 分批執行的相關回歸共 **12 個測試檔、547 個測試通過**：作業 15、身分／session／owner 277、助理／通知／首頁互動 255。測試檔改名不變更測試內容。
- 變更檔案使用 Web 專案 ESLint 設定檢查：0 errors；`Messaging.tsx` 保留既有的 1 個 `set-state-in-effect` warning。UI foundation、focus、文案、helper copy、CSS 檢查及 `git diff --check` 通過。
- shared runtime 從本輪 source 重建成功。完整 Web `tsc --noEmit` 在 4 GB heap 下被系統終止（exit 137），沒有 TypeScript 診斷輸出，**未完成，不能視為通過**。需由此 head 的 CI 完成全專案型別與建置驗證。
- 聚焦元件與傳輸回歸不等於所有角色、實際手機、全部課程或正式站已驗收。
- 後續發布必須透過既有單一合併協調鏈，依當前 head 的 CI、指定 App 審查與 main revision 判定。
- 正式發布後需重新測試同一登入狀態下的行事曆／作業一致性、school-session 回應，以及站內通知回原對話。

### 可重現的回歸範圍

從專案根目錄執行 `pnpm --filter web exec vitest run`，依下列組合分批傳入相對於 `apps/web` 的檔案路徑：

1. `src/features/nuni/StudyAgenda.test.tsx`、`src/features/nuni/StudyAgenda.school.test.tsx`。
2. `src/lib/server/tronClassSchoolIdentity.relayDecoding.test.ts`、`src/lib/server/tronClassSchoolIdentity.test.ts`、`src/lib/server/tronClassIdentityEvidence.test.ts`、`src/lib/server/tronClassSchoolSession.test.ts`、`src/lib/server/tronClassPlatformOwner.test.ts`。
3. `src/features/nuni/Assistant.conversationNavigation.test.tsx`、`src/components/AssistantWorkspaceProvider.test.tsx`。
4. `src/components/messaging/Messaging.test.tsx`、`src/features/nuni/assistant/useAssistantReplyNotice.test.tsx`、`src/features/nuni/assistant/conversationNavigation.test.ts`。
5. `src/components/TodayCampusEntry.test.tsx`。
