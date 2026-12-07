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

### 與 main 合併

main 在這輪期間加入 `sameBoundAccount`、`readCurrent` 與 Agent 授權的「同 revision 身分／期限」檢查。`tronClassAgentGrants.ts` 原本要求授權列記錄的 `expiresAt` 與綁定完全相同，延長後會誤判為 `TRONCLASS_BINDING_CHANGED`。改為：同一 revision、同帳號、同使用者，且期限相同或「有 `renewedAt` 而且更晚」才算同一個連線。測試新增「延長發生在初次檢查之後仍保留授權」與「沒有 `renewedAt` 的延後期限仍拒絕」。

### Mobile：一個連線、各頁共用

App 原本有兩套登入：課表與學習首頁用學號 SSO（E 校園，依政策暫停中），玩課雲工作區用 `/api/tronclass` 綁定。首頁用舊 session 判斷「尚未連上」，因此玩課雲已連接仍顯示未連接；行事曆與助理完全讀不到工作區的課務。

- `hooks/useNativeTronClassAccess.ts`：從工作區抽出「誰是擁有者、用哪個 client」的邏輯（`platform:<帳號>` 或 `firebase:<uid>`），工作區、首頁、行事曆與助理共用。
- `services/tronClassCourseworkStore.ts`：App 記憶體內的單一課務來源。只保存一個擁有者；連線 revision 改變、連線失效或超過 10 分鐘的資料不再顯示；多個畫面同時要資料時只送一個請求（`shareTronClassSync`），每個連線每 2 分鐘最多自動讀取一次（`claimTronClassAutoSync`）。不寫入任何儲存。
- `services/tronClassContinuity.ts`：包住原本的 client。查詢狀態、讀取課程或同步時，把結果發布到共用來源；校方拒絕 session（`TRONCLASS_RECONNECT_REQUIRED`）時在背景重新確認狀態。
- `hooks/useTronClassCoursework.ts`：畫面取得連線狀態與課務的 hook，聚焦與回到前景時確認，`autoRead` 時在連線有效且沒有新資料才讀取。
- 今天（`StudentTodayScreen`）：新增「玩課雲作業」區塊，顯示待交前 4 項、逾期與無截止數量、部分課程讀取失敗提示與擷取時間，點擊進入工作區；有玩課雲連線時不再顯示舊的「尚未連接 LMS」。
- 學習頁（`LearnAiFirstScreen`）：玩課雲入口顯示「已連接・N 份待交作業」「連接已到期」或「連接一次…」。
- 行事曆（`unifiedCalendar/tronClassDeadlines.ts`、`TronClassCalendarParts.tsx`）：把有截止時間的作業標在日期上，當日清單列出，點擊進入工作區。
- 助理（`tronClassAssistantAnswer.ts`、`useTronClassAssistantAccess.ts`、`features/campusAssistant.ts`）：「我有哪些作業要交」「這週有什麼要交」等問題在裝置上用玩課雲課務回答；開啟助理不會連網讀取，提問時才讀取一次。回答標記為 `tronclass-coursework` 工具，不放進送給模型的對話歷史。
- 工作區在其他畫面重新連接後自動重新載入；期限說明為「有效至 …（讀取課務時會自動延長）」。前景到期處理仍由 PR #1030 負責。
- 登出 App 或登出 nuni 時清除共用課務與記住的密碼。

### Mobile：選擇性記住密碼並自動重新連接

`services/tronClassRememberedLogin.ts`、`screens/tronclass/TronClassRememberLogin.tsx`

- 連接表單新增「在這台裝置記住密碼」開關，**預設關閉**。只有學生開啟時，連接成功後才把帳號與密碼存進 iOS Keychain／Android Keystore（`expo-secure-store`，`WHEN_UNLOCKED_THIS_DEVICE_ONLY`）。沒有 AsyncStorage、網頁或記憶體備援；無法使用系統鑰匙圈的平台不顯示開關。
- 一次只保存一個擁有者；與目前綁定的校方帳號不同、保存超過 120 天、校方回應密碼錯誤（`INVALID_CREDENTIALS`）、學生關閉開關、按「不再記住密碼」、解除連接或登出時刪除。
- 連線到期或被校方拒絕時，`tronClassContinuity` 用記住的密碼對**同一個帳號與 revision** 重新連接，每 10 分鐘最多嘗試一次、同時只有一個嘗試；成功後通知各畫面重新讀取。
- 已連接且有記住密碼時，工作區顯示「這台裝置已記住校方密碼（存在系統鑰匙圈）…」與「不再記住密碼」。

## 安全界線

- 校方密碼仍只用於當次登入，不寫入 Firestore、localStorage 或 sessionStorage。延長只延長伺服器端已加密的 session，不需要也不保存密碼。
- 唯一例外是 App 的「在這台裝置記住密碼」：預設關閉、需學生明確開啟，只存在該裝置的系統鑰匙圈，只在重新連接時經 nuni 自己的 BFF 代為登入學校。Web 不保存密碼，第三輪改為可交給瀏覽器自己的密碼管理員（見下文）。`docs/nuni/tronclass-integration.md` 的密碼政策已同步更新。
- App 共用的課務只在記憶體中，換帳號、登出或 revision 改變即丟棄；助理的玩課雲回答（第三輪起包含雲端模式與公告）不送進模型。
- 延長有最長期限；超過 14 天或閒置超過 3 天仍須重新輸入密碼。
- 解除連接、換綁、關帳或已到期的連線都不會被 `renew` 復活；晚到的 `expire` 不影響新 revision。

## 驗證

| 範圍 | 結果 |
| --- | --- |
| Web TypeScript（`tsc --noEmit`） | 通過 |
| Web TronClass 相關測試（伺服器、hook、首頁、行事曆、課務頁、舊課程頁、`/classroom`，207 個檔案） | 16,536 項通過、41 項環境相關略過 |
| Web 完整測試（1,047 個檔案） | 41,860 項通過、216 項環境相關略過、0 失敗 |
| Web Agent 授權測試（與 main 合併後） | 25 項通過 |
| Mobile TypeScript | 通過 |
| Mobile 玩課雲、今天、學習頁、行事曆、助理相關測試 | 全數通過（工作區 125、今天 86、行事曆 34、助理相關 34 個檔案 1,212 項等） |
| Mobile 完整測試（626 個檔案） | 13,694 項通過、1 項略過、0 失敗 |
| ESLint（變更檔案） | 0 錯誤；剩餘警告都是原有的（`NuniApp.tsx`、`tronClassIntegrationSource.ts`、`CampusAssistantScreen.tsx`） |

Mobile 新增測試涵蓋：各頁共用同一個連線與課務、只有開啟開關才記住密碼、「不再記住密碼」、到期後不需輸入即自動重新連接、密碼錯誤即刪除、換擁有者或帳號不使用舊密碼、首頁／學習頁／行事曆／助理各狀態，以及助理回答不進入模型歷史。

Web 新增測試涵蓋：使用中延長且只登入一次、每小時最多寫入一次與最長期限、舊資料列、不復活已換綁／解除／關帳／到期的連線、`expire` 不影響新 revision、設定解析、讀取成功才延長、校方拒絕才結束連線、自動讀取共用與節流、伺服器已延長時首頁繼續顯示、舊頁轉址。

## 第三輪：公告、直接開啟作業、助理雲端模式、Web 記住密碼

接續上一輪列出的未完成項目；E 校園依指示維持關閉。

### 全部課程的公告

- 伺服器新增 `announcements` action（`tronClassIntegrationSource.ts` 的 `createTronClassAnnouncementReader`）：只讀進行中課程（狀態不是 upcoming／completed／archived，未知狀態視為進行中），最多 20 門、同時 3 門、每課 10 則、共 60 則，新到舊，內容最多 1,000 字。超過 20 門時附說明。沿用同一個課程操作，所以讀取成功會延長連線、校方拒絕會結束連線，與 `sync` 相同。獨立 3 次／分鐘配額，不占作業同步的額度。
- 回應格式與解碼在 `packages/shared/src/tronClassAnnouncementDigest.ts`；Web client 與 App client 都嚴格驗證（版本、欄位、數量、連結必須是該課的玩課雲頁面）。
- Web：分頁記憶體保存公告，每個連線最多 10 分鐘自動讀取一次，並在作業讀完後才讀，避免同時向學校送兩個讀取。今天頁顯示最近 14 天的最新 3 則公告，讀取失敗可重試，不影響作業區塊。
- App：共用課務來源同時保存公告（30 分鐘內有效、每 10 分鐘最多自動讀取一次、同一時間只送一個請求），今天頁的玩課雲區塊顯示最近 14 天的最新 3 則，點擊開啟該課程。

### 直接開啟作業

- Web：`/tronclass?course=<課程>&homework=<作業>` 會在連線就緒後選取該課程並開啟該作業；尚未連接時，連接完成後再開啟；找不到時顯示「找不到這份作業，可能已移除或不在目前的課程中。」。每個連結只套用一次，關閉後不會再跳出。今天頁與行事曆的作業改為開啟工作區中的作業，「查看原作業 ↗」仍保留在旁邊。
- App：新增 `navigation/tronClassLinks.ts` 的 `openTronClassWorkspace(navigation, { courseId, homeworkId })`。工作區接到參數後用與點選作業相同的路徑開啟（含草稿還原），等待連接或重新連接，找不到時顯示同一句提示；連結不會帶到其他擁有者。行事曆與今天頁的作業直接開啟該作業，公告開啟該課程。

### 助理

- App 助理可回答玩課雲公告（列出最近 14 天、課程、日期與 50 字摘要；可依問題中的課名篩選）。只有提到玩課雲／TronClass、接在玩課雲回答之後，或在允許一般問題時問「課程公告」，才由玩課雲回答；單純「最近有什麼公告」仍交給原本的校園公告。
- 雲端模式遇到玩課雲問題也改在裝置上回答（同樣的判斷規則），課務與公告不會送到雲端；這些問答與之前一樣不放進之後送出的對話歷史。其他問題的雲端請求不變。

### Web：交給瀏覽器的密碼管理員

- 支援 Credential Management API 的瀏覽器（Chrome、Edge 等 Chromium 系）在連接表單顯示「讓瀏覽器記住這組校方帳號密碼」，預設不勾。勾選且連接成功後，交給瀏覽器的密碼管理員保存；nuni 不寫入任何儲存。
- 連線到期時顯示「用瀏覽器儲存的密碼重新連接」，取回的帳號必須與綁定帳號相同才送出。若學生在瀏覽器開啟自動登入，每個連線最多自動嘗試一次、每 10 分鐘最多一次。
- 校方拒絕密碼或解除連接時呼叫 `preventSilentAccess()`，之後不會再自動登入。Safari、Firefox 沒有這個 API，不顯示這些選項，仍可用一般的自動填入。

### 第三輪驗證

| 範圍 | 結果 |
| --- | --- |
| Web、App、共用套件 TypeScript | 通過 |
| Web 玩課雲工作區（深層連結、瀏覽器密碼） | 13 個檔案 272 項通過 |
| Web 伺服器公告、client、首頁、行事曆相關 | 35 個檔案 1,239 項通過 |
| App 工作區、行事曆、連結 | 161 項通過 |
| App 公告、助理、今天 | 全數通過（今天 89、助理畫面 131、玩課雲助理 44 等） |
| Web 完整測試（1,050 個檔案） | 41,975 項通過、216 項環境相關略過、0 失敗 |
| App 完整測試（628 個檔案） | 13,793 項通過、1 項略過、0 失敗 |
| ESLint（變更檔案） | 0 錯誤；剩餘警告都是原有的 |

## 尚未處理

1. **E 校園（學號 SSO）資料仍關閉。** 依專案擁有者指示維持關閉；玩課雲的連接、作業與公告都不依賴它。
2. **Web 的記住密碼只在 Chromium 系瀏覽器有效。** Safari、Firefox 仍需在連線超過最長期限（14 天）後重新輸入，或使用瀏覽器的自動填入。
3. App 的公告解碼器仍是 App 內的一份，比共用解碼器寬鬆（內容上限 5,000 字、未檢查每課 10 則）；之後可改用 `packages/shared` 的版本。
4. 連結到同一份作業、而且已經在 Web 工作區頁面時再點一次，不會重新開啟（每個連結只套用一次）；從其他頁面進來則會。
5. **與開放中 PR 的關係：** PR #1030 可直接合併。PR #1040 本來就與 main 有衝突；它新增 `exams` action，本分支新增 `announcements` action，兩者在路由、client 與測試的相同位置各加了一段，另有 `TronClassWorkspace.tsx`／`TronClassWorkspaceScreen.tsx` 的 import 與相鄰程式碼，共 8 個檔案、約 16 處衝突，都是雙方各自新增，合併時保留兩邊即可。

沒有完成真人校方登入、多日延長、實機鑰匙圈與實際瀏覽器密碼管理員的驗收；以單元測試、模擬 `expo-secure-store` 與 jsdom 中模擬的 Credential Management API 驗證。
