# 首頁、玩課雲與行事曆資料一致性 — 2026-12-03

## 本輪修正的問題

首頁與玩課雲工作區已可沿用同一瀏覽工作階段的已讀課務，個人行事曆卻只讀 nuni 課程及舊 LMS／匯入資料。使用者因此可能在首頁看到待交作業，在行事曆看見「沒有期限」。此外，最新 main 與 #939 的首頁、探索頁、行事曆入口有九處合併衝突，造成既有整理無法繼續整合。

本輪由 #939 `20174ea4c37252ada1581066805698f5ab64a59d` 出發，整合 main `5d3f3c726d8c81b6d00ba80bb0fe0d799e89f0ac`，保留兩邊的 Git 歷史。沒有取代整個分支、重新建立相同功能 PR、修改套件版本或降低合併檢查。

## 使用者可見的改變

- 首頁的校方課務讀取生命週期移至 `useTronClassCoursework`，行事曆共用相同的帳號、session context、校園、綁定 revision、取消請求及錯誤判斷。
- 以 nuni 平台帳號連接靜宜玩課雲後，首頁或工作區讀過的全部課程快照，會在行事曆重新核對綁定後接續顯示。進入頁面與取得焦點只核對連接，不隱含向校方同步；讀取和更新仍有明確按鈕。
- 行事曆在既有「作業與測驗截止」區域顯示玩課雲來源、連接帳號、資料擷取時間、涵蓋課程數、部分讀取與無法確認日期的作業數。
- 作業列保留「尚未繳交／已繳交／繳交狀態待確認」。已繳交作業可保留截止日期供查看，不能把全部日期列當成待辦數。
- 不同來源的同名、同課名、同期限作業不互相覆蓋；校方項目使用帶來源的 ID。校方原作業網址由已核對的課程與活動 ID 產生。
- 尚未讀取、部分回應、資料失效，以及全部作業日期不明時，都不顯示「沒有作業或測驗截止」的絕對判斷。單日與整月檢視均受相同規則約束。
- 320px／200% 字級下的月曆日期不再拆成上下兩行；保留至少 2.75rem 欄寬、原字級與月曆內的水平捲動，整頁不橫向溢出。
- 衝突整合保留新版服務搜尋、選校後接回任務、返回焦點、助理草稿，以及 #939 較精簡的首頁／探索頁呈現。

## 資料界線

快照仍只存於瀏覽器記憶體，沿用最多五分鐘的可重用期限，不新增 localStorage、sessionStorage、伺服器共用快取或第三方儲存。顯示快照不授予作業提交或 Agent 權限。

同一 hook instance 在帳號、context、校園或啟用狀態變更時，第一個 render 即隱藏舊資料；layout cleanup 取消請求，舊的 `load` callback 與晚到回覆不能跨回新的範圍。確認拒絕存取、綁定變更、連接到期時清除對應顯示快照。暫時同步失敗可保留已核對且附讀取時間的資料。

本輪行事曆玩課雲來源支援 **靜宜校園的 nuni 平台帳號**。Firebase 身分維持原 LMS／匯入來源，畫面說明該限制，不會把兩種身分當成同一個帳號。沒有新增跨分頁、跨裝置或背景持續同步，也沒有把 AI Agent 的完整資料一致性視為完成。

## 驗證

工具版本：Node 22.23.5、現有鎖定套件、Playwright 1.62.0、Chromium 158.0.8127.0。瀏覽器透過隔離的測試工具取得，沒有修改專案相依套件。

| 檢查 | 結果與實際範圍 |
| --- | --- |
| 12 個首頁／課務／身分相關 Web suites | 424／424 通過，包含抽出的 hook、既有首頁課務、工作區、選校與 App Router 頁面測試 |
| 5 個行事曆 Web suites | 195／195 通過，包含真實 hook 與快取的首頁→行事曆接續、部分資料、帳號切換、無日期與既有個人行程流程 |
| Web 總計 | **17 suites、619／619 通過**；上述集合不重複加總 |
| App ExploreScreen | **9／9 通過**，含原生搜尋、目錄、跨校與訪客入口 |
| 完整 Web TypeScript | 通過，包含測試檔；使用 6GB heap 完成，沒有縮小檢查範圍 |
| Next 正式建置 | 通過，15／15 靜態頁產生；既有 Edge instrumentation 的 Node API 警告仍存在 |
| 變更 Web TS／TSX ESLint | 通過 |
| 首頁真實元件／CSS browser | **6 配置、96 流程檢查、102 幾何狀態、36 張畫面**；166 個來源雜湊一致 |
| 行事曆真實元件／CSS browser | **5 配置、63 流程檢查、24 畫面／布局狀態**；135 個來源雜湊一致；744 次日期數字量測保持單行且位於按鈕內，按鈕寬度至少 44px |
| 實際 Next standalone TronClass browser | **18 情境、76 張畫面通過**，沒有未捕捉頁面錯誤 |
| 衝突標記、diff whitespace、Python 語法 | 通過 |

直接 hook 回歸以同一 instance 的 rerender 驗證切帳號與切校，不只依賴父元件重新掛載。行事曆資料測試保留真實 hook、快取與資料轉換；既有不相關的個人行程測試則明確隔離校方來源。

瀏覽器包含 320px／390px／1280px 或 1440px、深淺色、200% 根字級與減少動態偏好。行事曆新情境保留實際 HTTP client 解碼、hook 與快取，只有登入、校園、網路與 router 邊界使用明示合成資料。沒有登入真人校方帳號，沒有讀取或送出真實作業；不代表 Safari、原生手機實機或正式校方同步已驗收。

第一次型別檢查因本機預設 2GB heap 不足中止；增加本機 heap 後完整檢查通過。初始套件目錄的跨工作區連結不符合 Turbopack 的 workspace root 限制；將相同套件放入目前工作區後，標準建置通過。沒有因此修改產品設定或忽略型別錯誤。

## 重現

在既有鎖定環境執行 Web TypeScript、Web 建置及上述相關 suites。畫面流程為：

```sh
node scripts/qa/first-value/build.mjs
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python scripts/qa/first-value/check.py
node scripts/qa/calendar-workspace/build.mjs
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python scripts/qa/calendar-workspace/check.py
TRONCLASS_BROWSER_CHROMIUM=/path/to/chromium python scripts/tronclass/check-browser.py
```

驗證產物分別在 `artifacts/first-value`、`artifacts/calendar-workspace` 與 `artifacts/tronclass-browser`。來源雜湊與候選 tree 應核對一致；本機驗證與 GitHub 精確 head 的 CI 是不同證據，不沿用較舊提交的綠燈。

## 合併與發布

本輪以更新既有 #939 為交付方式。main 規則 26004626 仍要求與目前 base 一致的必要 CI、CodeQL、policy-and-postgres、EAS Preview，以及指定 App 5504170 發出的「審查通過」。沒有偽造核准、繞過規則、直接推 main 或自行把未部署內容稱為正式站完成。

後續須核對本輪精確 head 的遠端檢查與指定 App 核准，合併後再比對部署 commit。真人校方同步、Firebase／平台身分統一、跨分頁／跨裝置、AI Agent 全面一致性與手機實機仍各自需要驗收。
