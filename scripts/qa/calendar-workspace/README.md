# 行事曆操作流程驗收

這個 fixture 打包真實 `PersonalCalendar`、`MonthCalendar`、`usePersonalImports`、
`personalImports` 與產品 CSS。新增、編輯、驗證、儲存、Web Locks、草稿與焦點行為均沿用產品程式。

只有登入身分、選校、LMS 待辦資料與 Next 連結／網址 hook 被明確替換；外框為隔離驗收頁，
不代表完整 Next router、首頁、OAuth、雲端同步、校方 API 或正式帳號流程。
所有事件皆標示為合成資料，寫入僅發生於本機瀏覽器的隔離 localStorage。
一次性儲存錯誤由 Storage 邊界注入，不替換產品的儲存實作或錯誤處理。

## 執行與證據

在既有 GitHub Actions runner 安裝依賴後執行：

```sh
node scripts/qa/calendar-workspace/build.mjs
python scripts/qa/calendar-workspace/check.py
```

`artifacts/calendar-workspace` 包含真實 bundle、來源 SHA256、每個情境的檢查結果、
畫面截圖、主控台／頁面錯誤和寫入紀錄。`source-sha256.json` 記錄打包提交，
PR workflow 會 checkout 對應來源，結果應與該提交一起判讀。
PR 事件固定檢查 `pull_request.head.sha`；手動執行則檢查所選 ref 的 `github.sha`。

涵蓋桌面淺色、390px 深色手機、320px／200% 字級／減少動態，檢查選日與列表、
新增／保存、取消與焦點、儲存失敗草稿、跨月鍵盤、切校及切帳號隔離。
手機情境另外從每個原生月份／日期／時間欄位的 `aria-describedby` 找到完整值，
核對 `time[datetime]` 與可見文字一致，並量測文字各行的範圍，防止外框未溢出但內容仍被裁切。
改期時也檢查完整日期立即更新。列表切回月格後，在點擊或聚焦日期之前，檢查選中日期
在保留週日欄的前提下盡可能出現在月格的水平可視範圍內，焦點仍留在檢視控制，整頁捲動位置保持不變。
另固定今天為週六，從其他月份按「回今天」，檢查週日欄保持完整可見，並在寬度足夠時完整顯示週六欄。
月份切換另量測三顆按鈕的文字範圍，要求短標籤各自保持單行、內容與按鈕留在容器內；
可將整顆按鈕換到下一列，不要求三顆永遠共用一列。
這些 Chromium 介面情境不等同 Safari、VoiceOver 或 iPhone／Android 原生真機驗收。

## 玩課雲期限來源

`?tronclass=1` 使用合成 nuni 平台身分與明示的 `status`／`sync` transport 回覆。
`useTronClassCoursework`、正式回覆驗證器、記憶體快照與行事曆轉換均維持產品實作。
390px 深色與 320px／200% 字級情境驗證已連接工作區自動讀取期限、來源時間／繳交狀態、部分資料警示、
切校及切帳號隔離，以及未連接時的重新連接文案；一般 nuni 課程在此模式回傳空目錄，不代表已驗證兩種來源的所有組合。
此情境沒有使用真人學校帳號或校方 API；所有 transport 呼叫另列入結果紀錄。
可用 `CHROMIUM_EXECUTABLE_PATH` 指定已安裝的 Chromium，結果會記錄實際瀏覽器版本。
