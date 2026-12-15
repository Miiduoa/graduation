# 靜宜校方學分試算接入紀錄（2026-12-15）

## 實際問題

本輪實際檢視 nuni 學分頁與已登入的校方 MYPU 學分試算頁。nuni 仍以手動規劃及 E 校園暫停訊息為主；校方目前使用 `https://mypu.pu.edu.tw/Framework/Academic/grade_review/`，不是舊 ALCAT 的 `grade_review/tab_1.php` 資料結構。

前一輪 #1292 已處理 TronClass 個人資料、班年級、登入課表交接及當期課程學分；本輪補上使用者明確要求的校方正式學分試算，不把當期在修學分當成累積畢業進度。

校方頁面的重要語意：

- 「已取得學分小計」與「畢業應修總學分」是兩個獨立欄位；前者不是畢業認列學分，不能相減宣稱只差多少即可畢業。
- 微學分包含於新制通識分類，不能再加一次。
- 「尚缺科目」表可能包含已通過的替代課程；以每列校方狀態為準。
- 多個入學年度的通識規則可同時出現；保留各表標題及欄位，不合併計算。
- 修習中通識獨立顯示，不加入已取得小計。
- 畢業條件的空白審核結果表示尚未確認，不自行判成未通過。
- 輔雙及學程的明確「尚無」與資料讀取失敗分開表示。

真實學號、姓名、課程、成績與個人學分數字不寫入此紀錄或測試。所有提交的測試資料均為合成資料。

## 來源與登入接線

新來源讀取校方頁面內的 JSON 設定，核對其學生身分與伺服器已驗證學號一致，再以校方提供的年度及 identity header 讀取四個唯讀分頁：

1. `grade/tab/1`：學分摘要、必修、通識與修習中通識。
2. `grade/tab/2`：輔系與雙主修。
3. `grade/tab/3`：畢業條件。
4. `grade/tab/4`：學程。

SSO 沿用專案既有的固定 ALCAT → MYPU 登入轉接。轉接僅建立 MYPU cookie，不跟隨歷年成績的 redirect。來源、兩個 relay 及共享政策均限制 method、host、path 與查詢欄位；審核送出、其他資料來源及任意 redirect 不在允許範圍。

TronClass 登入時，在既有 E 校園課表讀取的 15 秒總期限內嘗試保存同一學生的正式試算。學分來源慢或失敗時，已驗證課表仍交接成功。學分頁開啟與登入交接完成只讀保存資料；按「更新學分試算」才再讀校方。手動來源有獨立 35 秒總期限、回應大小上限與取消處理，不保存密碼、不背景輪詢。

公開登入 receipt 與 claim 回應只含原本課表交接欄位。MYPU cookie、原始 HTML 及來源 identity token 不進入公開回應；保存報告與 cookie 沿用既有私有 school-session 文件及其刪除／期限生命週期。

## 資料與畫面

- 新增嚴格、具版本的共享資料契約與 DOM 純解析器。
- 新增 `/api/fn/puOfficialCreditAudit` 的 `saved`／`refresh` 操作。
- 讀取前後驗證目前 owner、校園身分、signed grant、session revision 與 binding revision。
- 晚到的請求不能覆蓋新登入、已撤銷連線或較新的報告。
- 更新失敗保留同一身分／版本的可信舊報告；身分變更、登出及到期立即隱藏。
- 修正課表重新連線失敗時會遺失已保存試算的問題；成功換連線時仍切換至新範圍。
- `/credit-planner` 以校方正式試算為主要內容，當期在修學分獨立呈現，手動規劃移到後方展開區。
- 手機長表格可橫向捲動並以鍵盤操作；空值明確表示校方未提供。
- 兩份 Docker 設定與 context 白名單加入新解析器，避免本機有檔、正式映像缺檔。

## 審查後修正：正式保存格式

#1304 的審查指出，顯示契約中的 `string[][]` 表格列不能直接保存到 Firestore Standard。初版已於 2026-12-15 10:05:32（台灣時間）合入 main；後續修正另行提交，不把初版合併視為已完成驗收。

新增獨立的私有 storage envelope，把通識、畢業條件、輔雙及學程表格的每列編成 `{ cells: string[] }`。手動更新、登入 handoff、claim 與重連失敗保留路徑都使用此格式，讀回後還原公開顯示契約。各層未知欄位仍拒絕；storage 另限 UTF-8 750,000 bytes，預留文件其餘欄位空間。過大的選用試算不能丟掉已驗證課表，手動更新失敗則保留同一範圍的舊報告。

新增測試確認原始報告含直接巢狀陣列、編碼後完全沒有，並用真實 Firestore SDK 分別驗證 handoff 與 session 的離線 `batch().set()` 序列化，沒有送出 commit 或網路請求。目前 SDK 的普通 set 不會同步拒絕原始巢狀陣列，因此不將離線測試誇稱為真實資料庫寫入驗收。限制依據為 [Firestore 官方資料型別文件](https://firebase.google.com/docs/firestore/manage-data/data-types)。

同一輪 Security Gates 也抓到來源指紋說明過期：`tronClassCampusSignIn.ts` 新增兩行私有交接後，blob 從 `dae036adfc8d49bfdf9b6ee3bc6af624da85185e` 變為 `29e893fe2e3eb0541430e49298695624ddacc86b`。文件與兩份測試改用實際已核對的來源 blob，保留原本精確雜湊及環境、TLS、角色、回復流程檢查；沒有更換正式映像或放寬檢查。

## 審查後修正：完整文件容量

#1308 的後續審查發現，750,000 bytes 只限制選用試算，不能保證與課表、cookie、身分及期限欄位合併後仍能保存。各自合法的 500 門長中文課名課表與 60 列試算表，合計仍可能超過 Firestore 的 1 MiB 文件上限。

新增完整文件估算器，依 [Firestore 儲存計算](https://firebase.google.com/docs/firestore/storage-size) 與 [限制](https://firebase.google.com/docs/firestore/quotas) 計入文件路徑、欄位名稱、UTF-8 字串、map、array 與 Date／實際 SDK Timestamp；不以 JSON 字元數替代。保留 16 KiB 餘裕，登入 writer 另預留 `claimedUid` 最長值與欄位的 396 bytes，避免初次存入後才因 claim 增加欄位而失敗。未支援的資料型別、循環、存取器與直接巢狀陣列拒絕保存。

- 登入交接先檢查完整文件；過大時只移除選用試算與 MYPU cookie，保留全部課程、學分及 E 校園連線。課表本身仍放不下時，保存既有的 `result: null` 失敗交接，讓前端保留原課表，不截短課程、不重複向學校讀取。
- claim 再檢查 canonical session 與加上帳號標記的 receipt，兼容先前版本留下的交接；舊文件仍過大時保留原有連線，不回報一份無法持續保存的成功結果。
- 手動更新試算把原 session 的 cookie 與其他欄位一起計算，超限回報暫時無法更新，原報告與版本完全保留。
- 課表重新連線也檢查 pending marker 及新 cookie 文件，失敗沿用原有還原流程。

以上容量驗證使用合成資料與交易測試替身，不是正式資料庫寫入或學校登入的端到端驗收；執行結果與最終版本另於本次修正 PR 記錄。

本次補修的本機回歸為 11 suites、391 tests 全通過，兩種 relay 另 2 suites、77 tests 全通過，合計 468 tests；修改範圍 ESLint 與 diff 檢查通過，獨立程式審查未發現 P1／P2。完整 Web TypeScript 在此執行環境遇到 heap／程序記憶體上限，未把中止視為通過；完整型別檢查、正式建置、遠端 CI 與實際發布須依最後 PR head 另行確認。

## 前一版 storage 修正的本機驗證

環境為 Node 22.23.5、pnpm 10.28.2，依 lockfile 安裝。

| 驗證 | 結果 |
| --- | --- |
| Web、登入交接、來源、storage codec、UI、兩種 relay、最新 TronClass 同步及既有回歸測試 | 19 suites，832 tests 通過 |
| 正式試算純解析器及共享 decoder | 46 tests 通過 |
| 正式映像打包／發布安全檢查 | 16 tests 通過 |
| 上述測試合計 | 894 tests 通過 |
| account-linking 包裝與來源指紋測試 | 另 22 tests 通過，含 one-off 288 巢狀 suite |
| Web 全範圍 TypeScript、修改範圍 ESLint | 通過 |
| Next.js 16.4.5 Webpack 正式建置 | 通過，含 production TypeScript、16 個靜態頁與路由輸出 |
| 新 UI 檔案設計 gate、`git diff --check` | 通過 |

交接測試實際串接 handoff writer 與 claim handler，驗證 canonical session 保存、正確 scope hash、不同學生資料被忽略而課表仍成功，以及公開回應不含 cookie。來源測試涵蓋 cookie host 隔離、失效重連、固定 SSO、分頁部分失敗、身分錯誤、截止／取消與回應限制。

本輪也修正既有成功下載測試殘留的 1 秒 timer，避免下一個測試的 mock 被前一個下載回呼污染；不更動下載產品行為。

## 發布與實測界線

此紀錄提交時，新功能尚未完成正式站登入端到端驗收。已完成實際校方頁面與 nuni 畫面檢視、合成來源及整合測試；不要把這些結果描述為正式站已讀入新報告。

東京 Supabase `pu-edge-relay` 查核為 version 3，其舊政策尚不接受新學分試算路徑。Web 與 relay 必須一併納入發布核對，保留原本 HMAC、Vault、host 範圍與 JWT 設定。不能只部署 Web 後宣稱功能可用。

本輪瀏覽器對舊 ALCAT 選單的選取遭安全規則阻擋，因此未透過替代方式開啟該頁。新來源的登入橋接依專案既有實作及合成協定測試接入；實際新登入 → MYPU 試算 → nuni 保存的完整流程仍須在正式版發布後驗收。

主線合併與 Web 發布沿用既有單一協調流程，不另外建立排程。必要 CI、CodeQL、合併 gate、實際 release SHA 與登入後畫面須各自有證據才可宣告完成。
