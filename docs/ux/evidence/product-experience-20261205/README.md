# 跨端介面更新：本輪驗證

此目錄記錄 2026-12-05 這一輪實際執行的驗證，不累加 #999／#1002 原本的測試數字。本分支保留兩個既有 PR 的提交歷史，並整合 main `f0d33432e38dc690ca9d100892ca9dbe7c66273d`。

## 已完成的檢查

| 範圍 | 結果 | 證據 |
| --- | --- | --- |
| Web 受影響畫面與共用元件 | 84 檔、2,549 個案例皆取得通過結果；初次 9 個逾時完整保留並重跑 | [Web 摘要](web-tests-summary.json)、[檔案清單](selected-web-tests.json) |
| 最新 main 的助理修正 | 2 檔、54 個案例通過 | [原始結果](latest-main-tests.json) |
| App 共用元件與實際畫面 | 13 檔、198 個案例通過；0 失敗、0 跳過 | [App 紀錄](mobile/verification.json)、[共用元件](mobile/shared-ui.log)、[實際畫面](mobile/real-screens.log) |
| 完整型別檢查 | Web 全部 tsconfig 輸入與 App 產品程式皆 exit 0；Web 在同步最新 main 後再確認 | [整合驗證](verification.json) |
| 改動檔案 ESLint | Web、App 皆 0 錯誤 | [Web](web-lint.log)、[App](mobile/lint.log) |
| UI 設計規則 | 8 個測試通過；差異掃描通過 | [規則測試](design-gate.log)、[差異掃描](design-gate-current.log) |
| Web 正式版建置 | Next 16.4.5 / Turbopack 編譯、產品 TypeScript 與頁面產生完成，exit 0 | [完整建置紀錄](production-build.log) |
| Chromium 介面驗證 | 8 個 headless 配置、306 個具名檢查；新增 4 配置、15 個互動檢查取得通過結果 | [瀏覽器範圍與原始報告](browser/README.md) |
| 真實 Next 路由 | 慢速導頁、完成及中途改選 15 項通過；390px 觸控選單另 2 項通過 | [真正路由驗證](next-router/README.md) |

Web 初次以 4 workers 執行，2,540 個案例通過、9 個因預設 5 秒時限逾時。將發生逾時的 6 個檔案與 ServiceDirectory 全檔以 1 worker 重跑，沒有變更斷言或時限，462 個案例全部通過。這是初次執行加上聚焦重跑的結果，不記為一次連續全綠，也不將 462 個重複案例再次相加。

桌面瀏覽器初次的 renderer crash 同樣保留；使用匹配 Chromium 141 的 Playwright 1.56 系列重跑完整桌面情境後取得通過。其餘七個配置初次即通過。

真實 Next 驗證使用已完成的 production build、正式頁面與 `Link`／`useLinkStatus`，只延後並釋放原始 RSC 回應。確認等待提示在延遲前隱藏、稍後可見，原畫面仍可操作；改選後前一個提示與公告清除，舊回應先返回也不搶走新目的地。測試在本機阻擋全部 `/api/` 請求，並把測試伺服器 upstream 指向 loopback，不接觸正式帳號或業務後端。此項不替換路由回應或 hook 狀態。

## 執行方式

使用專案指定的 Node 22.23.5 與既有鎖定依賴。直接呼叫套件執行檔，沒有變更套件版本或鎖定檔。

```sh
# 在 apps/web 執行；Web 檔案清單見 selected-web-tests.json。
node ../../node_modules/vitest/vitest.mjs run <test-files> --maxWorkers=4
# 聚焦重跑保留原預設 5 秒時限。
node ../../node_modules/vitest/vitest.mjs run <retry-files> --maxWorkers=1

# 在儲存庫根目錄執行。
node --max-old-space-size=6144 node_modules/typescript/bin/tsc -p apps/web/tsconfig.json --noEmit --incremental false
node node_modules/typescript/bin/tsc -p apps/mobile/tsconfig.json --noEmit --incremental false
node scripts/build-functions-shared.cjs
node scripts/import-ai/prepare-assets.mjs
node --test scripts/ui-design-gate.test.mjs
node scripts/ui-design-gate.mjs --base 282207b12f0b99caddc0ccbfa64c9b4b931f4c44

# 在 apps/web 執行；本機使用公開的 mock Firebase 設定。
node ../../node_modules/next/dist/bin/next build
```

首次 Next 建置在編譯前因外部依賴目錄的 symlink 超出 Turbopack 工作區根目錄而停止。將同版本依賴放回工作區後，原有設定的正式建置成功。沒有以跳過型別檢查或修改正式建置設定處理這個環境問題。

## 驗證界線

- 這是受影響功能的測試集合，不是儲存庫所有 Web／App 測試。
- 產品建置保留 8 項既有程式來源的警告：6 項涉及 Edge 分析與 Node 模組、2 項涉及動態檔案追蹤。相關來源、後端路由與執行環境設定相對 main 沒有本輪差異；沒有宣稱零警告或已完整驗證 Edge 相容性。
- 介面 fixture 使用正式產品元件與合成資料；同步路由的 fixture 不作為真實 Next 換頁等待的證據。真正路由使用 production build，結果獨立保存。
- 本機沒有可執行 headed 瀏覽器跨分頁視窗焦點驗證的顯示環境，因此不能宣稱完整 interface gate 已完成。
- App TypeScript 按既有 tsconfig 檢查產品程式；該設定不包含測試檔案。
- 未做 iOS／Android 真機、作業系統鍵盤、正式帳號、後端雲端寫入或商店版本驗收。沒有幀率、電量或正式部署完成的聲稱。
- 遠端 CI、指定 App 的 `審查通過`、合併與部署各需目前提交的獨立證據。

## 預覽

以下是實際渲染的產品元件，資料使用合成 fixture，沒有影像修圖。

![桌面服務入口](browser/desktop-services.png)

![手機深色服務入口](browser/mobile-services.png)
