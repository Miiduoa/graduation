# TronClass 連接後的課程範圍與待辦整理

## 版本與問題

本輪從整合 PR #913 的 `970532a494c491bfc5e0a2c0ca3973e303a680b4` 延續，已包含當時 main `8cd8ff58e8321cc089d59bbaaa46cbc8fe3b3748`。沒有在 main 重做 #899 的按課讀取或 #917 的首頁校方來源。

查核後確認：來源目前讀取 ongoing 與 upcoming 課程，並非所有歷年課程。既有 server/client 已檢查課程與作業 ID 防重；這輪沒有證據指向重複匯入或跨帳號混用。主要問題是畫面沒有清楚表達資料範圍，且切換課程時沿用上一門的搜尋／狀態篩選。Web 課程選單只呈現名稱，未利用已有學期、課號與教師資料。過去未交作業依截止時間升冪排列，也會擠掉近期待辦。

另有可重現的失效權限問題：Web 重新讀取遇到一般 401／403 時可能保留先前內容。單獨清除當次回覆不足以處理並行的目錄與課務請求，晚到回覆仍可能重新顯示舊內容。

## 變更

- Web 先呈現可搜尋的課程目錄，明示課名、來源學期、課號與教師；來源有多個學期時可篩選。進入課程後收起目錄，提供返回與切課入口。返回會取消課務請求並接回標題焦點。
- 課程下拉選單也顯示學期／課號；不猜測目前學期，不依同名合併不同課程。跨課作業明示包含所有已讀取學期，公告與教材留在個別課程。
- Web 將 AI 權限放在課務下方可展開的設定區，課程與作業成為連接後的主要內容；保留目前校方身分和重新連接操作。
- Web 與 App 切課時清除前一門搜尋、作業狀態與分頁。App 同樣分開目錄與課程內容，並將作業、公告、教材改為分頁。
- 三個入口共用明確的作業分類：待繳交、狀態待確認、已過截止、已繳交。只有來源明確未繳且有效截止時間已到，才列為已過截止；不推定補交權限。確定待繳優先於未知狀態，之後才是已過截止與已繳交。
- 首頁把已過截止未交收在可展開清單，顯示數量與校方核對入口。全數逾期不再表示沒有待辦；開頁跨過截止時間會更新分類，不額外讀取校方。
- Web 與 App 在 401／403 課務權限失效時同時退休目錄與內容請求，清除舊目錄、內容及編輯器。晚到回覆不能恢復資料。既有本頁草稿仍需同身分與原作業重新核對才可恢復。
- 暫時性 Web 讀取失敗可保留上次資料，但明示擷取時間與本次未更新；權限拒絕不保留可操作內容。

## 本機驗證

固定 Node **22.23.5**、pnpm **10.28.2**。以 frozen lockfile 安裝，沒有修改相依套件、lockfile、API 契約、校方 writer 或合併閘門。

| 驗證 | 結果 |
| --- | --- |
| Web Workspace、真實 session provider、TodaySchoolCoursework、共用呈現邏輯 4 個 suites | 142／142 通過 |
| Mobile TronClassWorkspaceScreen | 90／90 通過 |
| 完整 Web、Mobile、shared TypeScript | 通過 |
| 變更 TS／TSX ESLint | 通過 |
| Next 正式建置 | 通過，15 個靜態頁完成 |
| Python browser script 語法、git diff whitespace | 通過 |

232 個測試是本輪指定的 Web 與 Mobile suites 合計，不是全專案的測試數。重跑和子集合結果不重複計數。回歸涵蓋同名不同學期、換課篩選殘留、期限分類與跨過期限、取消後晚到回覆、失效權限與編輯器、本頁草稿、綁定和帳號切換。

正式建置仍有 6 項 Edge instrumentation 載入 Node API 的警告，相關模組本輪未修改。建置成功不等同這些既有警告已解決。

## 實際瀏覽器驗收

`scripts/tronclass/check-browser.py` 保留既有 16 個情境和斷言，增加 320px 淺色與 390px 深色、200% 根字級的兩個 clarity 情境。固定合成日期，涵蓋課程辨識、目錄／內容切換、搜尋重設、逾期分類、401／403 與延後回覆，並檢查水平溢出、控制項裁切與頁面錯誤。

本機已產生正式 standalone；指定 Playwright 1.57.0 的 Chromium 下載來源回應 403／400，系統 Chromium 執行檔亦不可用，因此**本機沒有瀏覽器通過結果**。新增情境的實際結果須以本輪 PR 的 Build Web／TronClass browser artifact 為準，不能沿用其他 head 的證據。沒有宣稱本機畫面或真人校方資料已驗收。

可重跑命令：

```sh
pnpm --filter web exec vitest run \
  src/features/tronclass/TronClassWorkspace.test.tsx \
  src/features/tronclass/TronClassWorkspaceSession.test.tsx \
  src/components/today/TodaySchoolCoursework.test.tsx \
  src/lib/tronClassWorkspacePresentation.test.ts
pnpm --filter mobile exec jest src/__tests__/TronClassWorkspaceScreen.test.tsx --runInBand
pnpm typecheck:web
pnpm typecheck:mobile
pnpm typecheck:shared
pnpm --filter web build
python scripts/tronclass/check-browser.py
```

## 發布界線

查核時正式站 `/health/ready` 回報 `8cd8ff58e8321cc089d59bbaaa46cbc8fe3b3748`，尚不包含這輪修改。main 的 ruleset `26004626` 仍要求當前版本的 CI、CodeQL、政策檢查與指定 GitHub App `5504170` 的「審查通過」。本輪不改保護規則；`scripts/merge-gate/policy.json` 的 `publicationEnabled` 仍為 false。

所有本機案例使用合成資料，未登入真人校方帳號、未修改校方作業、未開啟正式繳交能力。原生實機、真人資料、精確 PR head 的遠端檢查及正式部署需分別驗收。
