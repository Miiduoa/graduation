# 教師批閱工作台驗收

此 fixture 使用正式產品的 `TeacherReviewWorkspace`、`CourseAssignments`、`AssignmentCard`、`CourseQuizzes`、共用樣式、`createNuniClasses` 解析器。登入、API 與頁框使用隔離測試邊界，資料均為測試資料，沒有連線正式服務。

```sh
node scripts/qa/teacher-review/build.mjs
CHROME_PATH=/path/to/chromium python scripts/qa/teacher-review/check.py
```

成果寫入 `artifacts/teacher-review/`：

- `build.json` 記錄打包時使用的實際來源檔 SHA-256。
- `report.json` 記錄 4 個情境、24 個瀏覽器行為檢查。
- PNG 記錄 1280px 淺色、320px 淺色與深色、640px／200% 文字的實際元件。

檢查無橫向溢出、控制項至少 44px、鍵盤開啟指定作業與學生、瀏覽器返回工作台、已回饋測驗精準落點，以及沒有寫入或外部網路請求。正式頁框、正式帳號與正式後端仍需獨立驗收。
