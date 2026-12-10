# TronClass 站內點名實作與驗證（2026-12-11）

## 解決的問題

既有 nuni QR 點名屬於 nuni 自建服務。舊版 `tcFetchAttendance()` 直接回傳空陣列，沒有實際向學校讀取點名；兩者都不能替代 TronClass 課堂簽到。本次在 Web 與 App 的 TronClass 單一課程工作區新增「點名」分頁，直接使用校方點名來源及本人身分。

首輪開發基底為 main `4fb98d4118335535475d32ff64dcda983fdb3a0b`。官方公開程式的版本、URL、SHA-256 與端點證據見 [點名契約](./tronclass-attendance-contract-2026-12-11.md)。

## 實作範圍

| 能力 | 本次結果 |
| --- | --- |
| 讀取目前課程點名與本人狀態 | 已實作；以目前綁定、本人身分及學生課程歸屬驗證 |
| 四位數點名碼 | 已實作；保留前導零，僅提交使用者輸入的碼 |
| 自主簽到 | 已實作；本人主動按下簽到後送出 |
| 確認簽到結果 | 送出後重新讀取同課程、同場次、同綁定的本人紀錄；HTTP 2xx 不單獨構成成功 |
| 作業同步失敗時操作點名 | 點名讀取獨立於課務快照，仍可開啟點名頁 |
| QR、雷達、藍牙／裝置驗證 | 未實作提交；辨識到尚未支援的方式時停用簽到並顯示對應原因 |
| 教師在 TronClass 建立、啟動、停止或修正場次 | 未實作；公開來源契約已另行記錄 |
| 全學期歷史及校內 E 校園同步 | 未實作；這次不把當日讀回宣稱為全學期或 E 校園驗收 |

兩種已實作的簽到都留在 nuni 內操作，不導向外部頁面。新增分頁不會改寫 nuni 自建點名紀錄。

## 一致性與請求邊界

- BFF 只接受課程、場次、綁定 revision、已實作模式及必要點名碼。學生 ID、Cookie、CSRF、來源 URL 都由伺服器掌握。
- 每次操作重新確認應用程式帳號、學校本人身分、目前綁定及學生課程歸屬；Cookie 輪替後仍固定同一個校方 user ID。
- 固定學校來源與 GET／PUT 路徑、拒絕重新導向、限制時間及回應大小。寫入不會因網路錯誤或 Native 喚醒流程自動重送。
- 官方 client 預設使用 UTC 日期。服務同時涵蓋 UTC 與台灣當日（日期相同只讀一次），並在整次操作固定查詢日期。跨日期的重複場次若不一致，顯示待確認，不放行簽到或成功回條。
- 對外僅回傳本人狀態，不回傳全班名單或來源 `number_code`。未知狀態、缺少本人列、無法確認的期限或模式，不推定可簽到。
- 同一程序以 owner／revision／course／rollcall 鎖定正在送出的操作；這是程序內防重，沒有宣稱跨程序 exactly-once。送出前先讀取已完成紀錄，送出後重新確認。
- 結果不明時提供重新查詢；切換課程或 revision 時取消舊請求、清除點名碼並忽略過期回應。點名碼不寫入持久儲存。

## 首輪本機驗證

使用 repository 指定的 Node 22.23.5、pnpm 10.28.2，`pnpm install --frozen-lockfile` 完成，沒有修改依賴或 lockfile。測試 fixture 依官方公開程式建立，**全部為合成資料**。

| 驗證 | 實際結果 |
| --- | --- |
| Web service、transport、route、decoder、client 及既有整合回歸 | 7 suites／328 tests 通過；最後補入一項錯誤 method 型別案例後，route 18 tests 另行重跑通過 |
| Web 點名 panel 與既有 workspace | 2 suites／134 tests 通過；最後 hook 修正後 panel 7 tests 再跑通過 |
| Native 點名 panel、client、既有 workspace | 3 suites／136 tests 通過；最後 hook 修正後重跑通過 |
| Native 底層 transport 與 nuniClient | 2 suites／64 tests 通過，包括允許的新操作與寫入不重播 |
| 修改的 Web／Native 檔案 ESLint | 通過 |
| Native 完整 TypeScript | 通過 |
| Shared 完整 TypeScript 與新增 schema ESLint | 通過 |
| Shared runtime 產生 | `node scripts/build-functions-shared.cjs` 通過 |
| Web 完整 TypeScript | 未完成：一次 heap OOM、提高記憶體的嘗試被環境終止（exit 137）；不可列為通過 |
| 完整 Next.js production build | 本機未執行，須由 PR CI 驗證 |
| 原生 App 實機／模擬器 | 未驗收 |

Web 回歸命令（在 `apps/web`）：

```sh
node ../../node_modules/vitest/vitest.mjs run \
  src/lib/server/tronClassAttendance.test.ts \
  src/lib/server/tronClassAttendanceTransport.test.ts \
  src/lib/server/tronClassAttendanceRoute.test.ts \
  src/lib/tronClassAttendance.test.ts \
  src/lib/tronClassAttendanceClient.test.ts \
  src/lib/server/tronClassIntegrationRoute.test.ts \
  src/lib/tronClassIntegrationClient.test.ts --maxWorkers=2

node ../../node_modules/vitest/vitest.mjs run \
  src/features/tronclass/TronClassAttendancePanel.test.tsx \
  src/features/tronclass/TronClassWorkspace.test.tsx --maxWorkers=2
```

### 瀏覽器操作驗證

使用實際 production panel、client 與全域樣式，由本機 Chromium 在 1440px／320px、淺色／深色組合下驗證：無橫向溢出、主要控制項至少 44px、鍵盤焦點與 Enter 送出、一次使用者動作只有一次寫入、結果不明時重新查詢不重送，以及空清單與來源失敗可區別。另人工檢視 320px 深色與 1440px 淺色截圖。

此驗證使用合成 API 回應、沒有外部請求；不是完整 Next.js 部署的端對端驗收，也沒有執行任何真人簽到。

## 發布及真人驗收條件

本文件記錄程式與本機驗證，不能證明已合併或已部署。PR 必須通過 repository 當下的 required checks 及 review 規則，並確認實際部署所含 SHA；不得拿其他分支或舊 head 的成功檢查當成本次證據。

部署後仍需由實際課程中的本人帳號，於教師開放點名期間驗證兩種已實作流程；核對 nuni 顯示與 TronClass 本人紀錄一致。Cookie／CSRF 的登入後行為、服務端日期篩選語意，以及教師端與 E 校園的後續同步仍須線上驗收。本次不替使用者自動簽到，也不把合成 fixture 的成功當成校方驗收。

## 後續修正：來源更新與 CI（同日）

已正常合併 main `279cb1aa33d7257edc14b63bf6222a92153945e3`，沒有衝突。首輪 PR head `eef06990165ee2628c1a15b160d197deb377e8cb` 的遠端檢查找到三類 TypeScript 問題，以及校方路徑被站內連結掃描誤判的問題；本輪修正下列項目：

- transport 的回應使用明確的 `Response` 泛型，測試的 headers 與 `toString` fixture 補上型別。
- 校方 transport／service 的請求欄位使用既有專案慣例 `schoolPath`，區別校方來源與站內導航。固定主機、路徑 allowlist 與拒絕額外欄位均保留；新增案例確認舊 `path` 別名及混用欄位不能通過。沒有修改連結掃描器、門檻或規則。
- 點名頁在前景定時讀取校方狀態，切回前景立即讀取；背景與卸載停止讀取，寫入中不插入競爭查詢。正常更新保留同場次正在輸入的碼。
- 截止判斷使用校方 `fetchedAt` 加上 monotonic elapsed time，不依賴裝置的日期設定。期限到達就移除送出控制，重新查詢不會用舊時間把已過期控制打開。
- 區分校方明確拒絕、場次已關閉與結果不明；課程權限撤銷時清除舊資料並交回工作區處理。
- 結果不明時，自動讀取不授予重送資格。只有使用者主動查詢後，同課程、同場次的本人仍為可簽到的 pending，才提供明確的「再次送出簽到」。數字點名需重新輸入四位碼，自主簽到需再次點擊；送出仍通過 service 當下的來源重讀，前次已成功時不再 PUT。

已完成的修正驗證：transport／service／decoder 三檔 166 tests 通過；原樣站內連結掃描單獨執行 8 tests 通過（全庫掃描 21.50 秒，原期限 60 秒）；修改的五個服務與測試檔案 ESLint 通過。第一次並行掃描因本機負載超過原期限，單獨重跑才通過，沒有調高門檻。針對修改 Web 檔案及其相依程式的型別檢查通過；此檢查使用暫存設定及官方 Next ambient declarations，不取代完整 Web CI。

後續介面回歸：Web panel 17 tests 與 workspace 127 tests 通過；Native panel 15 tests 與 workspace 125 tests 通過，兩端修改的 panel／test ESLint 無警告。Native 完整 TypeScript 與最終修改範圍的 Web 型別檢查均通過。另以實際 Web panel、client 與合成校方 API 在 Chromium 320px 深色畫面操作，確認老師開始／停止後更新、正常刷新保留輸入、裝置時鐘偏差不影響截止、未知結果只讀回，以及手動查詢後重新輸入點名碼才允許再次送出；無外部請求與瀏覽器錯誤。

`pnpm --filter web build` 本機已完成（exit 0），包含既有前置 shared runtime／匯入資產準備、Turbopack 編譯、正式範圍 TypeScript 與靜態頁產生；使用與 CI 相同的三個公開 Firebase mock 設定，不是正式服務驗收。建置期間 production panel 沒有再修改。正式 build 的 `tsconfig.build.json` 是專案既有範圍設定，未修改，也不能代替包含全部測試的完整 Web typecheck。

瀏覽器 bundle 的 Admin SDK／私鑰標記掃描沒有命中。建置仍記錄 16 則來自本輪未修改之 Agent 監測、檔案來源模組的 Edge Runtime／動態檔案追蹤警告；exit 0 不表示整個專案已無建置警告。

再查官方公開部署後，版本與點名 bundle 未變；仍未取得 QR／雷達的完整學生提交格式。本人歷史模組只明確消費 `rollcalls`，未取得該端點專用的總筆數、頁數與第二頁證據，因此沒有新增虛構的完整學期紀錄或出席率。
