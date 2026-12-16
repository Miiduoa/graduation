# 教師成績簿驗收

此 fixture 使用實際產品的 `TeacherGradebookWorkspace`、篩選與排序函式、CSV 序列化器、共用欄位、按鈕與樣式。頁框和四筆學生成績為隔離測試資料，不連接正式帳號或後端。正式頁面的登入、授權、換帳號與換課程由既有 route／hook／讀取契約的 Vitest 測試覆蓋。

```sh
node scripts/qa/teacher-gradebook/build.mjs
CHROME_PATH=/path/to/chromium python scripts/qa/teacher-gradebook/check.py
```

成果寫入 `artifacts/teacher-gradebook/`：

- `build.json` 記錄打包當下的真實 HEAD、時間與 12 個產品／fixture 來源檔 SHA-256；工作樹變更包含在雜湊內。
- `report.json` 本輪測試設計涵蓋 7 個情境、每情境 10 項檢查；實際通過情況見執行輸出，報告另記錄，以及每列姓名欄的實際寬度與可用寬度。
- PNG 記錄 1280px 淺色、320px 淺色與深色、640px／200% 文字、820px／200% 文字，與 900px／901px 學生列版型切換的實際元件。
- `*-filtered.csv` 是瀏覽器實際下載的篩選結果；內容只包含測試姓名與識別碼。

檢查包含無橫向溢出、手機姓名欄使用整列可用寬度、44px 控制項、鍵盤欄位順序、未知分數不變成零、已知未發布與未知發布狀態分開、篩選後 CSV 範圍與公式注入保護、空結果停用匯出，以及零寫入和零外連。CSV 跨頁範圍另由元件測試驗證：每頁最多 50 列，匯出僅包含目前那一頁。

初次視覺檢視抓到桌面姓名欄 17% 寬度因 selector specificity 殘留於手機版；產品樣式已以明確的 row header selector 覆蓋，QA 也加入實際欄寬斷言。只測沒有橫向溢出不能發現這類過窄欄位。

這是本機元件與下載驗收，不能取代正式頁框、正式權限、正式資料及實機驗收，也不是 Figma 像素比對結果。
