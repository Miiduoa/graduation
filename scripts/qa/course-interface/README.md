# 課程頁介面驗證

此 fixture 載入真正的 CoursePage、SiteShell、AppFrame 與產品 CSS；登入、學校及課程資料使用合成資料，提交作業的邊界只記錄並拒絕寫入。它不驗證正式後端權限或 API 回應。

## 執行

先安裝專案相依套件，以及 Python Playwright 和其 Chromium。從 repo 根目錄執行：

```sh
node scripts/qa/course-interface/build.mjs
python3 scripts/qa/course-interface/check.py
```

驗證環境使用 Node 22 與 Playwright 1.56。已有 Chromium 時可用 `PLAYWRIGHT_EXECUTABLE_PATH` 指定執行檔；未指定則使用 Playwright 安裝的 Chromium。Python 套件由執行環境提供，腳本沒有工作目錄或套件位置的絕對路徑。

## 範圍與輸出

涵蓋 320、390、1440px 的明亮／深色模式，以及 320px、大字、200% 文字的明亮／深色模式，共 8 組。檢查內容包括橫向溢出、名稱／數量／日期重疊、觸控列高度、可及名稱、鍵盤 hash 與焦點、草稿保留，以及已提交狀態。

Playwright context 在開啟頁面前攔截請求，只允許本次本機 HTTP 伺服器的 origin；非本機請求與所有 WebSocket 都會封鎖，service worker 也會停用。任何外部請求嘗試、寫入或頁面錯誤都會使檢查失敗，報告記錄瀏覽器請求與攔截結果。

輸出位於 `artifacts/ui-workflow-clarity/course-proof`：

- `visual-check.json`：8 組結果、幾何資料、互動與網路紀錄。
- `source-sha256.json`：產品及 fixture 原始碼、建置輸出的 SHA-256 與建置版本。檢查前後都會核對，變動時需重新建置。
- `course-mobile-light.png`、`course-desktop-dark.png`：代表畫面。
- `fixture.js`、`fixture.css`、`index.html`：可本機預覽的 bundle。

`check.py` 自行啟動及關閉臨時本機伺服器；毋須登入帳號，不會提交作業，也不會連到正式服務。
