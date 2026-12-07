# 玩課雲一次連接、各頁同步與單一入口

更新日期：2026-12-07。基準：main `bb7c4fdff9a0828d0e9fd2b4ab7691d1e4921765`。

## 使用者回報

連接玩課雲（TronClass）之後：

1. 要一直重新綁定。
2. 首頁、行事曆、課務頁、舊的課程頁顯示的資料彼此對不上。
3. 入口分散，看起來不像系統的一部分，而是另外掛上去的服務。

## 找到的原因

| 現象 | 原因 |
| --- | --- |
| 每天都要重新輸入校方密碼 | 綁定文件 `_tronClassBindings` 的 `expiresAt` 在連接時固定為 12 小時，之後從未延長。Web 首頁另有本地計時器，時間一到就直接顯示「重新連接」。 |
| 一頁說已連接、另一頁讀取失敗 | 校方 session 被拒絕時，只有發出請求的那個畫面知道；綁定文件仍標示 `connected`，其他頁面重新確認後仍顯示已連接。 |
| 首頁、行事曆沒有資料 | 兩處都要手動按「讀取」，各自保存結果；在課務頁讀過的資料，要等回到該頁並重新驗證才會出現，而且最多只保留 5 分鐘。 |
| 有兩套登入 | `/school-courses`、`/school-lms` 與舊作業頁使用學號登入的 `_puSessions` 系統；學生已無法建立這種 session，所以這些頁面永遠要求「重新連接」，但 `/tronclass` 的連線無法滿足它們。搜尋與助理的捷徑也導向這些舊頁。 |
| `/classroom` 入口用詞錯誤 | 無論是否已連接都顯示「連接 TronClass」。 |

## 變更

### 伺服器：連線在使用中自動延長

`apps/web/src/lib/server/tronClassBinding.ts`

- 連接時記錄 `connectedAt`，閒置期限預設 3 天（`TRONCLASS_BINDING_TTL_MS`），最長自首次登入起 14 天（`TRONCLASS_BINDING_MAX_TTL_MS`）。可用 `TRONCLASS_BINDING_IDLE_HOURS`（1–336）、`TRONCLASS_BINDING_MAX_DAYS`（1–30）調整，格式不符時使用預設值，閒置期限不超過最長期限。
- 新增 `renew(ownerKey, revision)`：在 transaction 內確認仍是同一 revision、仍為 `connected`、尚未到期，才把 `expiresAt`／`purgeAt` 延到 `min(現在 + 閒置期限, connectedAt + 最長期限)`。延長不足 1 小時不寫入，避免每次讀取都寫 Firestore。revision、加密 cookie、Agent 授權與 `updatedAt` 都不變，因此既有的 compare-and-set、同帳號重新連接與 Agent 授權檢查照常運作。
- 新增 `expire(ownerKey, revision)`：校方拒絕 session 時，只把同一 revision 的期限設為現在；已換綁的新連線不受晚到請求影響。
- 舊資料列沒有 `connectedAt` 時，以 `updatedAt` 作為首次登入時間。

`tronClassIntegrationSource.ts`：課程清單讀取成功後呼叫 `renew`（不等待、失敗不影響讀取結果）；課程清單、進行中課程或作業讀取時校方回應 session 失效，則呼叫 `expire`。HTTP 503 等暫時錯誤不會結束連線。Web 課務頁、首頁、行事曆與 Mobile 工作區都走同一條讀取路徑，所以都會延長同一個連線。

`tronClassControlledJournal.ts`：原本要求綁定的 `expiresAt` 與受控操作建立時完全相同；延長後這會誤判為衝突，改為只要求仍是同一 revision 且尚未到期。

到期清理 worker 原本就只刪除 `expiresAt <= now` 且 `updatedAt < expiresAt` 的連線，並在 transaction 內重讀，與延長相容，不需修改。

### Web：首頁與行事曆自動同步

`apps/web/src/lib/useTronClassCoursework.ts`、`tronClassSnapshotContinuity.ts`

- 新增 `autoRead` 選項。首頁待辦與行事曆開啟時，確認連線有效且沒有 10 分鐘內的資料，就自動讀取一次；不必再手動按「讀取」。
- 同一分頁內多個畫面同時需要資料時，`shareTronClassSync` 只送一個請求，大家共用結果；所有畫面都離開才取消。
- `claimTronClassAutoSync`：每個連線每 2 分鐘最多自動讀取一次，失敗也計入，切回頁面不會反覆重試；手動「重新讀取」不受限。
- 換帳號、連線 revision 不同時，仍先請使用者確認，不自動讀取。
- 本地期限到時，先向伺服器重新確認狀態；若連線已因使用而延長就繼續顯示，不再直接要求重新連接。
- 顯示快照保存期限由 5 分鐘改為 10 分鐘。資料仍只存在分頁記憶體，不寫入 localStorage 或 sessionStorage。

### Web：單一入口

- 新增 `TronClassWorkspaceRedirect`。整合啟用（`TRONCLASS_INTEGRATION_ENABLED=true`）時，靜宜的 `/school-courses`、`/school-lms` 與舊作業頁直接轉到 `/tronclass`，畫面說明課務已整合到同一頁。其他學校的頁面不變。搜尋與助理捷徑指向這些舊頁，因此也一併轉到同一處。
- `/school-courses` 改為伺服器元件讀取整合開關，再交給原本的用戶端元件。
- `/classroom` 的入口依狀態顯示「查看玩課雲課務」「重新連接 TronClass」或「連接 TronClass」；整合停用時隱藏。
- 移除 `SchoolLearningLinks` 中重複的玩課雲連接入口，改由轉址統一導向 `/tronclass`。

### Mobile

App 工作區使用同一個 `/api/tronclass` 連線，伺服器延長後自動受益。本輪只把期限說明改為「有效至 …（讀取課務時會自動延長）」。前景回到 App 時的到期處理在 PR #1030 範圍內，這輪不修改，避免衝突。

## 安全界線

- 校方密碼仍只用於當次登入，不寫入 Firestore、localStorage、sessionStorage 或裝置儲存。延長只延長伺服器端已加密的 session，不需要也不保存密碼。
- 延長有最長期限；超過 14 天或閒置超過 3 天仍須重新輸入密碼。
- 解除連接、換綁、關帳或已到期的連線都不會被 `renew` 復活；晚到的 `expire` 不影響新 revision。

## 驗證

| 範圍 | 結果 |
| --- | --- |
| Web TypeScript（`tsc --noEmit`） | 通過 |
| Web TronClass 相關測試（伺服器、hook、首頁、行事曆、課務頁、舊課程頁、`/classroom`，207 個檔案） | 16,536 項通過、41 項環境相關略過 |
| Web 完整測試（1,047 個檔案） | 41,860 項通過、216 項環境相關略過、0 失敗 |
| Mobile TypeScript | 通過 |
| Mobile `TronClassWorkspaceScreen`、`tronClassIntegration` 測試 | 162 項通過 |
| ESLint（變更檔案） | 0 錯誤；剩餘警告都是 `NuniApp.tsx` 與 `tronClassIntegrationSource.ts` 原有的 |

新增測試涵蓋：使用中延長且只登入一次、每小時最多寫入一次與最長期限、舊資料列、不復活已換綁／解除／關帳／到期的連線、`expire` 不影響新 revision、設定解析、讀取成功才延長、校方拒絕才結束連線、自動讀取共用與節流、伺服器已延長時首頁繼續顯示、舊頁轉址。

沒有完成真人校方登入與多日延長的實際驗收；本輪以注入時鐘的單元測試驗證期限行為。

## 尚未處理

1. **Mobile 仍有兩套登入。** App 的課表與學習首頁使用學號 SSO（舊系統），玩課雲工作區使用新綁定。要合併需調整 Mobile 首頁、行事曆與 AI 助理的資料來源，範圍較大，建議另開 PR。
2. **Mobile 首頁、行事曆、AI 助理尚未讀取工作區綁定的課務。** Web 已整合，Mobile 待跟進。
3. **不輸入密碼的長期自動重新登入**（例如存在裝置 Keychain）與目前「校方密碼不保存」的政策衝突，需要產品決定；本輪未實作。
4. 與 PR #1040（版面、導覽、考試分頁、`TronClassWorkspace.tsx`）及 PR #1030（Mobile 前景到期）有部分相關，合併時需留意。
