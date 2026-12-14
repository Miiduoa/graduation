# 課務工作區本機瀏覽器驗收

這個 fixture 直接 bundle 專案的 `WorkspaceList`、`AcademicWorkspace`、
`StudyAgenda`、`CourseMaterialSearch`、`CourseUI`、共用控制項及實際 CSS。
課程、作業、測驗、教材和帳號都是合成資料。Next navigation、登入 provider、
個人紀錄與網路 transport 在明確的邊界替換；課程 parser、表單、搜尋、展開、
焦點與待辦載入邏輯仍執行正式元件程式。

不連線正式 API、不使用真人帳號、不寫入正式資料。瀏覽器只允許本機 origin；
任何未列出的資料請求都會讓驗收失敗。跨頁時顯示明確的合成目的地，再透過
browser history 返回，驗證教材查詢與展開狀態的復原。

## 執行

需要專案既有 `esbuild`／React dependencies、Python Playwright，以及可用的
Chromium。使用專案 Node 22 工具鏈，無須改動 package 或 lockfile。

```sh
node scripts/qa/academic-workspace/build.mjs
python scripts/qa/academic-workspace/check.py
```

若系統瀏覽器另有位置，以 `CHROME_PATH` 指定。這次工作環境的系統 Chromium
路徑失效，標準 Playwright CDN 也無法下載，因此使用公開 npm 套件中的獨立
headless binary 作為本機測試依賴；安裝位置只有 `/tmp`：

```sh
npm install --prefix /tmp/nuni-browser-qa --ignore-scripts --no-audit --no-fund @sparticuz/chromium@143.0.4
node -e 'require("/tmp/nuni-browser-qa/node_modules/@sparticuz/chromium").executablePath().then(console.log)'
/tmp/chromium --version
CHROME_PATH=/tmp/chromium python scripts/qa/academic-workspace/check.py
```

套件版本固定為 `143.0.4`，本次 binary 回報 `Chromium 143.0.7499.0`。
報告另外記錄實際瀏覽器與 Playwright 版本。使用 Playwright 預設 headless
設定，加上本機容器所需的 no-sandbox／disable-dev-shm-usage；未採用該套件
提供的 disable-web-security 等額外參數。

## 修改前對照

`--baseline` 預設以固定 `BASE_REF=fefe000a438f47af10456973fc4d0f219e2e00d7`
讀取被 bundle 的產品 TS／TSX／CSS，不會隨目前 HEAD 或工作目錄變更。
也可用 `--baseline-ref` 指定完整 commit SHA：

```sh
node scripts/qa/academic-workspace/build.mjs --baseline
CHROME_PATH=/tmp/chromium python scripts/qa/academic-workspace/check.py --baseline
```

baseline 與新版分別輸出到 `artifacts/academic-workspace/baseline`、`after`。
建置建立該目錄專用的 `.gitignore`，生成的 bundle 不加入提交；代表截圖與
完成時的報告／manifest 另保存於 `docs/ux/evidence/academic-workspace-20261214/`。
`source-manifest.json` 保存來源版本、明確替換的 import boundaries、
實際 bundle 輸入檔的 SHA-256 與總 digest；新版驗收前後會核對來源沒有變更。

## 驗收範圍

- 1280、390、320px，各自淺色與深色：課程、待辦、表單、教材及工具操作。
- 首屏的找教材／加入課程位置、44px 點擊高度與橫向溢出。
- 邀請碼／課程名稱的開啟焦點、未送出草稿保留。
- 教材查詢使用實際 source parser，打開結果後返回可恢復面板與關鍵字。
- 常用入口與更多課務展開後的鍵盤焦點不被容器裁切。
- 第一次進待辦才讀取作業／測驗，回切保留子元件狀態與已讀資料。
- 空資料加入、邀請碼被拒後重試、課程建立、初次讀取失敗與背景更新失敗。
- 直接開待辦 URL；nuni 與校方作業列的左右邊緣都可觸發連結。
  baseline 的 nuni 右側文字由 `taskTitle::after` 延伸連結覆蓋，原本已能點擊；
  新版以整列連結提供相同操作。驗收使用座標點擊，不假設特定標記結構。

等待依據是具體 DOM、`aria-busy` 與資料結果；不使用 `networkidle`。
時間固定在台灣 2026-12-14 18:00，讓期限排序與截圖可比較。
`report.json` 保存各情境結果、版面量測、請求記錄與截圖名稱。可用
`--width 390` 只執行該尺寸的淺／深色，僅供處理已找到的問題時使用。

這是隔離的真實元件驗收，未包含 SiteShell、`sidebarFooter`、Next server、
正式帳號／登入、TronClass 連線或正式部署驗收；不能把合成資料結果當成
線上使用者資料已修復的證據。
