# 真實 Next 路由驗證

2026-12-05，使用已完成的正式 production build 啟動 `next start`，在 Chromium 141 檢查正式 `AppHeader`、`ServiceDirectory`、Next `Link` 與 `useLinkStatus`。受測頁面為訪客可開啟的 `/life`、`/connect`、`/support`、`/library`、`/career`。沒有新增測試頁、替換路由、偽造 pending 狀態或改寫 RSC 回應內容。

## 已驗證結果

| 情境 | 通過檢查 | 原始證據 |
| --- | ---: | --- |
| Header：生活 → 交流，等待後完成 | 3 | `checks.json` |
| Header：先選交流，再改選支援 | 6 | `checks.json` |
| ServiceDirectory：先選圖書館，再改選職涯 | 6 | `checks.json` |
| 390px 實頁原生觸控選單與搜尋焦點 | 2 | `first-attempt-checks.json` 的 `mobile-touch-menu` |

三個導頁情境在安全縮限後的重跑全部通過，程序 exit 0；手機情境首輪已通過，沒有重測。合計 **17 個具名檢查**。

測試攔截指定目的頁的真實 RSC 請求，暫緩放行。此時讀取正式 DOM 的 `data-navigation-pending`、live region 與每個 animation frame 的 computed opacity：指示先隱藏，CSS 延遲為 140ms，持續等待至 350ms 後可見。來源頁仍可操作服務選單、輸入搜尋與按 Escape，也能選另一個目的地。改選時，舊連結的 pending 與公告清除，新連結持續等待；先放行舊 RSC 不會搶走頁面。放行新回應後，網址與目的頁標題完成切換，所有 pending 清除。原始 RSC 回應為 HTTP 200、`text/x-component`。

390px 情境使用真正的瀏覽器 touch 事件：點選選單不會自動聚焦搜尋欄，主動點搜尋欄才聚焦；輸入可篩選，Escape 關閉並把焦點還給觸發鈕，沒有水平溢位。這不代表實體手機的作業系統鍵盤驗收。

## 安全範圍與保留失敗

初次啟動腳本把 Next 執行檔定位在 `apps/web/node_modules`，但本工作區依賴位於根目錄，因此未啟動成功、未測任何頁面；startup failure JSON 與 server log 留在完整本機 artifact。修正執行檔路徑後的首輪實測，兩個 Header locator 因 pending 的 live text 改變連結 accessible name 而失去匹配；Directory 最後的 URL predicate 把字串當成 URL 物件而拋出錯誤。首輪原始失敗和已成功的手機情境完整保留，沒有改成通過。

首輪程序的 session 輪詢另被自動核准審查拒絕，理由是同來源 `/api/schools` 可能透過 server 轉送到 `api.nuni.tw`，無法從原命令確認 payload。當時瀏覽器已阻擋外部與非 GET/HEAD 請求，但這不能證明 server 沒有上游請求。[approval-rejection.json](approval-rejection.json) 保留工具回應的逐字理由及後續處理。

重跑進一步縮限為純本機導頁：瀏覽器只放行上述五個公開頁面、其原始 RSC、`/_next/static/`、`/icons/` 與 `/manifest.json`。**全部 `/api/` 請求在到達 Next 前直接 abort**，其他頁面的自動 prefetch、外部請求、非 GET/HEAD、WebSocket 與 service worker 也阻擋。僅測試 server 的 `NUNI_API_BASE_URL` 設為合法 HTTPS loopback `https://127.0.0.1:1`；已讀取正式 `apiOrigin()`，確認使用指定值，無格式失敗後悄悄回退正式 host 的分支。

沒有提供假的 API 資料：provider 會呈現實際無資料或錯誤狀態。測試使用 demo Firebase 設定、無正式帳號，沒有登入、傳送訊息、後端寫入或部署。手機首輪的證據只用於其觸控與焦點觀察，不能拿來證明重跑才加入的 server/API 隔離。

通過情境沒有 `pageerror` 事件；**console 並非零錯誤**。刻意阻擋的 API／prefetch 與禁止 service worker 所產生的離線功能警告均原樣保留，沒有過濾成乾淨 console 的結論。

## 版本綁定與限制

- Next：`16.4.5`。
- Production build ID：`Dp6rvo8gwv9duS_AMnX34`。
- 當時整合 Git head：`0a463ee7cf71d4050b0b926de44a5ec9d03dcb42`，不是後續最終提交的保證。
- Python Playwright package：`1.56.0`；同套 runtime 內附 Node driver：`1.56.1`。原始 `playwrightVersion` 記錄的是 Python package，沒有改寫。
- Chromium：`141.0.7390.37`，執行檔為 `/home/agent/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell`。
- 匹配 runtime：`PYTHONPATH=/workspace/scratch/d2453c78d0d3/qa-runtime`。
- `checks.json` 記錄 15 個相關正式來源檔的 SHA256，驗證收尾時全部相符，另含實際執行腳本的 SHA256；本次測試未修改產品檔。

此報告只補足真 Next 的 loading／完成／改選取消風險。**仍未執行需要 headed 瀏覽器的跨分頁原生焦點階段，因此完整 interface gate 仍不能宣稱通過。** 也不代表正式帳號、後端資料、遠端 API、原生 iOS／Android 或部署驗收。所有本次啟動的本機 server 已關閉。

## 保存檔案

- [checks.json](checks.json)：安全縮限後三個真路由情境的原始成功報告。
- [first-attempt-checks.json](first-attempt-checks.json)：首輪原始失敗及成功的手機觸控情境。
- [approval-rejection.json](approval-rejection.json)：由自動核准審查工具回應整理的拒絕理由與安全縮限紀錄。

原始 reports 直接複製，未改寫結果。它們引用的診斷截圖留在本機 artifact，未全部提交；本資料夾不另複製大量影像或 production bundle。
