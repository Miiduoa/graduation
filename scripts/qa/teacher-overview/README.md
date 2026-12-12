# 教師授課總覽驗收

對應 Figma：D03 `8:341` 教學總覽、D05 `8:615` 批改工作區入口。D05 的實際批改使用現有教師作業元件，以精確的 `assignmentId` 深連開啟；沒有另建第二套評分寫入流程。

```sh
node scripts/qa/teacher-overview/build.mjs
node scripts/qa/teacher-overview/check.mjs
```

使用 Node 22。`NUNI_CHROMIUM` 可指定 Chromium，`NUNI_PLAYWRIGHT_MODULE` 可指定 Playwright 套件位置。結果放在 `artifacts/teacher-overview/`。`source-sha256.json` 包含這次建置使用的實際檔案雜湊與替換的環境邊界。

瀏覽器使用真正的總覽頁、讀取器、權限監看與 scope hooks；只替換 Firebase transport/auth、Next link、共用外框與校園選擇 provider。資料明示為 synthetic，不是正式學校或學生資料。

覆蓋 1440px 淺色、320px 深色、390px/200% 文字、鍵盤到精確作業的連結、精確 `sessionId` 點名入口、允許角色間降級後立刻清除畫面、學校及帳號切換、載入/失敗/空資料/截斷狀態，以及 `cw_` 平台身分完全不發出 Firebase 讀取。記錄中共有 16 項檢查，其中 13 個頁面截圖。

讀取有固定上限：100 份 membership discovery、24 門課、每課 20 份作業、每作業 200 筆繳交、每課 10 次進行中的點名。各集合多讀 1 筆判斷是否截斷，截斷資料不顯示成完整統計。membership 摘要只尋找課程，受保護資料前後重新確認學校、課程與角色。已公布成績含 0 分不列待批；只有有效提交時間且 userId 等於 document ID 的提交列入計算。

`/teacher/appeals` 保留原申訴處理；`/teacher` 改為新授課總覽。沒有可靠的下一堂課時段、批改安排或重繳次數來源時，不填入 Figma 的示例數字；頁面呈現實際待批繳交與進行中的點名。只有 owner/instructor 有開始點名入口，admin/moderator 保留查看入口。

申訴頁的導覽採標準操作按鈕，處理回饋維持可朗讀的實際狀態。最後 17 項申訴頁保留功能回歸另記錄於 `appeals-vitest-results.json`；來源雜湊在 `regressionOnlyFiles`，明確區別這些檔案沒有由總覽瀏覽器 fixture 呈現。
