# 教師成績簿功能補齊 · 2026-12-12

## 選定範圍與設計依據

本次補齊既有 `/teacher/course/[courseId]/gradebook`，沒有新增路由。教師課程工作台原本的成績簿入口直接使用新元件，保留 `SiteShell`、回課程工作台、登入確認、學校脈絡、讀取失敗及重試流程。

Figma 檔案為 `0rOjDd7VMebeofIgRALBRJ`。沿用前輪已取得的 D03（`8:341`）與 D36（`50:6107`）內容、截圖，以及 D05（`8:615`）的既有 metadata。D36 的「查看唯讀成績簿」及「匯出 CSV」對應本次實際能力；暖白／深綠、圓角面板、共用表單與控制項沿用專案介面規範。Figma Starter 讀取額度已達上限，本輪沒有重新取得畫面或嘗試繞過限制，因此本成果是既有功能補齊，並未宣稱新的 Figma 像素驗收通過。

核對現有契約後，題庫與 rubric 仍只有未開通頁面或型別／計算工具，沒有可直接接入的完整教師 CRUD；既有單份作業評分已有真實流程。本次集中改善具備授權讀取與 CSV 契約的成績簿，沒有新增後端候選、寫入操作、成績發布或假資料能力。

## 真實資料來源與授權

資料仍由 `apps/web/src/lib/useTeacherCourse.ts` 與 `teacherCourse.ts` 提供。`loadTeacherGradebook` 使用 `getDocsFromServer` 讀取 `groups/{courseId}/gradebook`，讀取前後驗證 Firebase 使用者、有效學校會員、有效課程會員、課程教師角色及相同學校。該來源是專案自身的課程成績紀錄，沒有改用或混同 TronClass 成績。

現有 hook 以帳號、學校、課程和 view 建立 scope，阻擋舊請求及失效授權結果。新元件另以 `state.scope` 作為 React key：帳號或課程切換後，搜尋、篩選及頁碼會重置，不能沿用上位 scope 的個人資料視圖。讀取中、登出、登入確認中或來源課程不符時，成績與匯出按鈕仍不呈現。

本輪沒有修改讀取契約、授權 hook、共用 API 或 Firestore 規則。資料更新仍為既有手動重新讀取；成績簿內容不是新建的即時訂閱。

## 完成的操作

- 姓名／使用者編號搜尋支援 Unicode 正規化及不分大小寫；Escape 清除搜尋，篩選變更回到第一頁。
- 分數篩選提供全部、已登錄、未登錄；0 是已登錄的有效分數。
- 發布篩選提供全部、已發布、未發布、未提供。`false` 與 `null` 分開，不將未知推定為未發布。
- 排序提供姓名、總分由高到低／由低到高、最近發布。分數或發布時間未知時排在已知資料之後，不修改原始資料陣列。
- 平均只計算目前符合條件且已登錄的分數；未知值不算 0，完全沒有有效分數時顯示「—」。通過與否沿用來源結果，沒有用前端門檻重算。
- 每頁最多 50 列，提供上一頁／下一頁。桌面保留六欄表格，窄螢幕轉為具有欄位名稱的逐筆紀錄，保留 table、row、row header 和 cell 語意。
- 來源確定為空與篩選無結果使用不同狀態；只有搜尋啟用時顯示符合筆數。

## CSV 範圍與失敗處理

「匯出可見列 CSV」只將篩選、排序後**目前頁面**的最多 50 列傳入既有 `teacherGradebookCsv`。第二頁不含第一頁資料，也不會悄悄匯出所有符合篩選但目前未顯示的列。沒有可見列時停用按鈕。

CSV 保留原有 UTF-8 BOM、引用與雙引號跳脫、公式注入處理、安全檔名，以及未知分數／發布狀態的文字表示。以 `=`、`+`、`-`、`@` 或控制字元等開頭的試算表風險值沿用既有字元保護。瀏覽器測試實際下載檔案並核對公式字串與資料範圍。

Blob 或下載連結建立失敗時顯示錯誤並可重試；下載不會顯示無法證實的完成提示。臨時連結會移除，object URL 在瀏覽器啟動下載後回收。沒有新增匯出到外部服務或儲存成績資料的流程。

## 驗證與可追溯證據

針對本次變更及原授權／匯出邊界，7 個 Vitest 檔案、60 個測試全部通過：

- `teacherGradebookView.test.ts`、`TeacherGradebookWorkspace.test.tsx`
- `teacherGradebookExport.test.ts`、`teacherGradebookExport.page.test.tsx`
- `teacherCoursePages.test.tsx`、`useTeacherCourse.test.tsx`、`teacherCourse.test.ts`

涵蓋 null 與 0、發布 false 與 unknown、複合篩選、排序、平均、不可變來源、50 列分頁、當頁 CSV、公式注入、下載失敗重試、登出／載入／錯誤時禁止匯出，以及換帳號與換課程隔離。完整 Web typecheck 曾指出新增測試的 Testing Library 查詢選項不接受 `exact`；已移除，該 4 測試 suite 再次通過，完整型別 gate 由主工作統一執行。

本次產品檔案 ESLint 為 0 error／0 warning。針對已追蹤及新建的介面檔執行 UI gate，文案、輔助文字與 CSS 檢查通過。

`scripts/qa/teacher-gradebook` 使用實際產品元件、CSV 序列化器、共用欄位與樣式，配合隔離測試資料。4 個瀏覽器情境、36 個檢查通過：1280px 淺色、320px 淺色、320px 深色、640px／200% 文字。檢查無橫向溢出、44px 控制項、鍵盤欄位順序、手機姓名欄寬度、未知／零分語意、真實 CSV 下載範圍及公式保護、空結果禁止匯出，以及零寫入、零外連。桌面、320px 深色與 200% 文字 PNG 另經目視檢查。

初次手機畫面發現桌面 17% 姓名欄寬因 specificity 而殘留，已以 `.table tbody th[scope='row']` 的 100% 寬度修正，並加入實際欄寬回歸斷言。最終 320px 姓名欄為 246／246px，640px 放大文字為 566／566px。

最終 fixture 生成時間：`2026-12-12T06:43:55.469Z`（台北 14:43:55）。打包時真實 HEAD：`ae65e47997106f3d5731c740dbba513a1bb8770d`。`artifacts/teacher-gradebook/build.json` 記錄包含工作樹變更的 12 個來源 SHA-256；`report.json` 記錄上述 4 情境、36 檢查及欄寬。該 HEAD 是當時基底，不將尚未提交的元件變更冒認為已包含在 commit 裡。

正式帳號、正式 Firestore 資料、正式頁框及實機仍不在隔離 fixture 的驗收範圍。本輪未執行部署、正式資料寫入或外部訊息；版本整合與推送由主工作處理。
