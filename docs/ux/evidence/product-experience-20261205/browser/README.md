# 產品介面瀏覽器驗證

2026-12-05，在本機使用 Chromium 141.0.7390.37 檢查正式 Web 元件、樣式、原生觸控事件、鍵盤、焦點、網址與瀏覽器歷史。帳號、課務資料及路由邊界使用專案既有合成 fixture。

## 結果

既有 `scripts/qa/interface-design/check.py` 的 `scenario()` 未修改斷言，八種 headless 配置合計 306 個具名檢查取得通過結果。涵蓋 1440px 桌面、390px／320px 手機、深淺色、學生／訪客／操作員、大字偏好、200% 字級，以及系統與站內減少動態設定。

第一輪桌面在搜尋返回流程完成 27 項檢查後出現 `Target crashed`，該次結果保留為失敗。第一輪使用 Playwright 1.62.0，搭配已有的 Chromium 141。改用與此瀏覽器版本匹配的 Playwright 1.56 系列後，只重跑完整桌面情境，42 項全數通過；其餘七種配置第一輪即通過。此 runtime 的 Python package 為 **1.56.0**，內附 Node driver 為 **1.56.1**；兩者版本不同，原始紀錄未改寫。沒有刪除失敗、延長斷言時限或減少必要條件。

另以四種配置進行 15 個新增互動檢查，全部通過：觸控開啟服務選單不強制聚焦輸入框、鍵盤快捷鍵、三種篩選條件分別移除、焦點交接、網址與校園參數保留、44px 目標、窄螢幕排版，以及即時停止骨架動畫。所有通過配置均未記錄頁面例外或外部請求。

| 配置 | 通過檢查 | 採用證據 |
| --- | ---: | --- |
| 桌面淺色 1440px | 42 | 桌面重跑 |
| 手機深色 390px | 38 | 第一輪 |
| 操作員 320px | 37 | 第一輪 |
| 390px、200% 字級、系統減少動態 | 37 | 第一輪 |
| 320px、200% 字級、站內減少動態 | 41 | 第一輪 |
| 訪客 390px | 37 | 第一輪 |
| 大字偏好 390px | 37 | 第一輪 |
| 320px、大字偏好加 200% 字級 | 37 | 第一輪 |

## 版本與範圍

`source-sha256.json` 保留建置時 424 個來源檔的雜湊與替換邊界。該檔的 `gitHead` 是建置時的整合基底 `4818edee01eae56701472ff6aa8fa02349fe2d14`；當時尚有本輪未提交改動，因此以逐檔 SHA256 綁定實際受測內容，不能單靠該 Git head 代表所有改動。驗證結束時，424 個來源檔皆與建置快照一致。後續程式修改仍須重新判斷受影響範圍。

- 來源清單 SHA256：`2eb34a2df3823f0ded1c1031168a8c93c1b98f111af0c3b8faefd00dfc94d3e3`
- 介面 bundle SHA256：`4f8d330fb3fd8d1ed46182484bc4b82078b99312b8e11588abaff3bf9915798d`
- 實際瀏覽器：`/home/agent/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell`
- 匹配 driver：`PYTHONPATH=/workspace/scratch/d2453c78d0d3/qa-runtime`

**這份證據不代表完整 interface gate 已通過。** 原 gate 額外要求 headed 瀏覽器的跨分頁通知閱讀時間與原生視窗焦點檢查。本機沒有 DISPLAY、Xvfb 或完整 Chromium，因此該階段未執行；沒有以 headless 模擬結果取代，也沒有修改正式 gate。

Fixture 的導頁同步完成，`useLinkStatus` 邊界明確為 idle。這份 fixture 報告不驗證真正 Next 路由的 pending／完成／取消行為；另外完成的真實 Next production 驗證保存在 [next-router/README.md](../next-router/README.md)，兩份證據的範圍分開列明。原生觸控事件與焦點已測，但沒有宣稱實體手機作業系統鍵盤、iOS／Android、正式帳號、後端授權、雲端寫入或部署驗收。

## 保存的檔案

- [summary.json](summary.json)：彙整結果與各配置的證據指向。
- [headless-first-attempt.json.gz](headless-first-attempt.json.gz)：第一輪原始報告，完整保留桌面 renderer crash。
- [headless-desktop-retry.json.gz](headless-desktop-retry.json.gz)：匹配 driver 的桌面成功重跑原始報告。
- [focused-interactions.json](focused-interactions.json)：四種新增互動情境原始報告。
- [source-sha256.json](source-sha256.json)：424 個來源檔的受測快照。
- [desktop-services.png](desktop-services.png)、[mobile-services.png](mobile-services.png)：實際 viewport 截圖，使用合成資料。

兩份較大的 headless 原始 JSON 以 gzip 無損保存，解壓後逐 byte 與原始輸出相同；focused interactions JSON 直接複製，未改寫結果。壓縮前後雜湊見 `archives.json`。它們列出的其餘截圖屬於完整本機 artifact，未全部納入本資料夾；bundle 與大量中間影像也未提交。兩張預覽沒有透過隱藏產品內容或影像修圖製作。
