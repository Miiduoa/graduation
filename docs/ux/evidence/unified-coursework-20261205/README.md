# 統一課務流程：版本與驗證證據

這份紀錄驗證程式整合與本機實際執行，不代表正式環境已更新，也不代表已在真人校方課程完成交作業或交卷。所有瀏覽器畫面均使用明確的合成資料；真實的登入與資料庫往返只發生在本機 Firebase 模擬器。

## 可核對版本

| 項目 | 版本 |
| --- | --- |
| 本機最終產品 commit | `c127900d1f7fc0b51daf3caad67df2fe4f3afa3b` |
| GitHub 相同產品 tree 的 commit | [`507389b3e9b393ac55dd5eb562ceec94d411e88f`](https://github.com/Miiduoa/graduation/commit/507389b3e9b393ac55dd5eb562ceec94d411e88f) |
| 最終產品 tree | `6848f47d803cadbf63efbf5efeb28b78d16be915` |
| 已合入的最新 main | `0a007c8dff1f25c4a5b56074a0b22b26035871a1` |
| Next standalone build ID | `pebhXXn-5VjOjTVhhTxTZ` |
| 正式建置與最終型別檢查 | Node `22.23.5`、Next `16.4.5` |
| 瀏覽器 | Chromium `141.0.7390.37` |

透過已連接的 GitHub 帳號發佈時，commit metadata 與本機不同；已核對 GitHub 回傳的整棵產品 tree 與本機完全相同，逐檔內容及 mode 均未改動，詳見 `publication.json`。後續證據文件提交與產品提交分開。`web-build-source.json` 包含建置前逐檔 SHA256，且建置前後相同；emulator 另比對 2,944 個追蹤檔。Mobile 最後的 Node 22 驗證在 `4b8f12e0909f77c95d669c83dc64b513bd619858` 執行，此後至產品 commit 的 `apps/mobile`、`packages/shared` 無任何差異。

## 已通過的檢查

| 範圍 | 結果 | 證據 |
| --- | --- | --- |
| Web 最新測試結果去重 | 133 個檔案，15,169 通過、42 跳過、0 失敗 | `web-tests-summary.json`、`runs/` |
| Mobile 最新測試結果去重 | 38 個檔案，1,341 通過、0 跳過、0 失敗 | `mobile-integration-validation.json`、`runs/` |
| TronClass scraper | 205 通過 | `tronclass-scraper-tests.log.gz` |
| Web 完整 TypeScript | 最終產品來源，Node 22，exit 0 | `web-typecheck-c127900.log.gz`、`verification.json` |
| Mobile 產品 TypeScript | 最終 Mobile 來源，Node 22，exit 0 | `mobile-integration-final-node22-typecheck-metadata.json` |
| Web ESLint | 相對最新 main 的 246 個 TypeScript 檔案，0 error；仍有既有 warning | `web-lint-c127900.json`、`web-lint-c127900.log.gz` |
| UI design gate | 最新 main 比對通過 | `design-gate-c127900.log.gz` |
| 正式建置 | 原 Next 設定完成，exit 0，來源未改變 | `web-production-build.log.gz`、`web-build-source.json` |
| 實際 standalone 瀏覽器 | 22 個情境全過，97 張截圖，0 JavaScript page error | `browser/report.json`、`browser/all-captures.zip` |
| 原版完整本機驗收 | Next dev + Auth emulator + Firestore emulator，原 verifier exit 0 | `emulator/acceptance.json`、`emulator/result.json` |

### 測試數量的計算方式

Web 先執行 130 個選定檔案，接著針對最後改動覆蓋同一檔案的最新結果；再加入兩個 instrumentation suite 與最新 main 的地圖 suite。地圖的 875 個案例與 instrumentation 的 8 個案例共 883 項，包含在 15,169 中。Mobile 以 33 個 broad、4 個 focused、1 個最後 Workspace 結果組成 38 個唯一檔案。重跑同一案例沒有重複加總；這不是所有檔案在最後每次修改後都重跑一次的宣稱。部分套件包含大量參數化案例，數量不取代實際流程驗收。

早期廣泛 Web／Mobile 批次使用環境既有 Node `24.22.3`。取得官方 Node `22.23.5` 並核對下載 SHA256 後，最終受影響的控制項回歸、型別檢查、正式建置、瀏覽器與完整 emulator 驗收使用專案指定版本。沒有修改 engines 或 lockfile。

## 主要瀏覽器證據

- [手機課程卡](browser/mobile-courses.png)：課程搜尋與卡片先於快速切換、跨課程讀取；連線設定收合。
- [桌面課程卡](browser/desktop-courses.png)：相同主次順序，保留雙欄課程與已連接帳號。
- [手機作業編輯](browser/mobile-assignment.png)：單一作業編輯器與返回流程。
- [320 px、200% 大字活動頁](browser/large-text-school-activities.png)：長文字與控制項正常換行。
- [全部 97 張畫面](browser/all-captures.zip)：包含上述檔案與完整原始報告。

390 × 844 一般字體、未捲動的 connected flow／blocked 情境，第一張課程卡頂部為 `601.71875 px`、底部為 `770.28125 px`，底部導覽列頂部為 `780 px`；兩種主題皆通過「整張首卡在導覽列上方」的斷言。這個幾何要求不套用在 200% 大字情境；大字情境另檢查換行、可達性與橫向溢位。

22 個情境涵蓋來賓、連接、單課讀取、跨課失敗、教材閱讀與下載、附件草稿、預覽與返回、未知結果查證、跨分頁解除連接／換帳號、測驗與成績原頁返回、200% 文字、首頁直達作業，以及 `/classroom` 的校方優先入口。模擬的成功回條僅驗證介面狀態機，不是校方真實收件證據。

`classroom-with-account-service-fallback.png` 中的帳號資料提示是刻意受限的 fixture：未配置的 `/api/nuni/account-demo` 由共用攔截器回傳本機 503，因此顯示重試提示。該情境證明校方課程入口與原生草稿在輔助帳號資料不可用時仍可操作；不能把這張圖描述為所有帳號服務皆正常。其他未配置的 API／外部請求同樣被攔截，不因方便截圖而接通正式服務。

## 完整登入與資料庫驗收

`scripts/test-env/tronclass.sh` 與 `scripts/test-env/verify-tronclass.cjs` 使用原樣流程、官方 Node 22、Java 21、校驗過的 Firestore emulator 1.22.0。驗收包含真正的本機 HTTP 登入、ID token 驗證、Firestore 寫入與 compare-and-set 競態：

- 錯誤密碼、偽造／缺少 token、停用帳號遭拒。
- 綁定持久化、帳號隔離、跨帳號 revision 與過期 revision 遭拒。
- 同時解除連接恰好一個成功者，重新登入可恢復本人權威狀態。
- 被拒絕的請求不改變資料庫綁定。
- 正式 worker 與資料儲存隔離；沒有登入學校或操作校方寫入。

成功後主動停止常駐 launcher。`result.json` 分別記錄 verifier 的 exit 0 與 Ctrl-C 清場的 launcher exit 1；六個連接埠皆已釋放。不能把常駐程序的清場退出碼誤判為 acceptance 失敗。

## 驗證中找到並修好的問題

1. 舊 Agent 測試 fixture 沒有學生角色，正確的保守產品流程不再建立作業準備；補上真實測試前提，保留新舊 client 的 history 斷言。
2. 舊表單關閉事件、角色切換與返回讀取的時序問題，補上逐次識別、掛載／卸載邊界與取消。
3. 第一次按鈕點擊早於 passive effect 時會被忽略；掛載狀態改於 layout effect 更新，原測試無新增等待。
4. 兩個加入課程測試錯用 Testing Library 的 `getByRole` 選項；移除不存在的 `exact` 選項，字串 name 仍維持精確匹配。
5. 真 emulator 前兩輪重現 Node SDK 被 Edge compiler 追蹤的啟動錯誤，並排除 symlink 原因。最小修復把 Node helper 放到 Node 條件匯入模組。第三輪 trace 證實 Firebase 與 scheduler 僅進入 server compiler；原 acceptance 全過。失敗結果與最終 compiler 證據均保留。
6. 初次視覺檢查發現手機課程卡在次要操作之後；重排後，再移除多餘的 directory header 間距，使未捲動的首卡完整可見。瀏覽器定位改為唯一匹配含學期／課號的完整可及名稱，沒有放寬幾何要求。

## 尚未驗證與發布相依

Web 批次中的 42 個跳過案例分屬三個獨立 Firestore unit suite 與一個 PostgreSQL suite，須其指定環境才能執行；本輪的 Auth／Firestore acceptance 不冒充這四個 suite。4 個 Maestro 原生裝置流程未執行。真人校方的正式提交、重交、小組、附件、交卷、點名、批改與評分也沒有實作層之外的真人收件證據。

新的 `courseContextVersion: 1` 契約應先部署 BFF，再部署 Web 與 App。完整能力和限制見 [課務整合說明](../../2026-12-05-unified-coursework.md)。

本機檢查不取代儲存庫的指定 GitHub App `審查通過`、必要 CI、未解決討論與敏感路徑的獨立人工審查。沒有將 AI 檢視當成人工批准，也沒有修改發布 hold、review gate 或 branch ruleset。
