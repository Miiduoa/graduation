# 功能入口與版面減字

## 問題與調整

功能名稱下方反覆出現用途解釋，搜尋區與分類又各自加一段導語，讓日常操作需要掃過過多文字。這次從 `59b1bc2ca3759f688dc82a66e6de08022db86e2b` 主線調整 Web 與 App 的常用入口。

- 生活、交流與服務選單：移除每項功能介紹、分類副文與重複搜尋引導，改用名稱、圖示與分隔線。
- 個人頁與身分入口：移除固定用途說明，縮減刪字後多餘的間距。
- 設定頁：分類只保留名稱；外觀、通知等自明的選項不再逐列加註解。
- 探索與助理推薦：保留問題或服務名稱，移除重複的功能摘要；搜尋仍使用原本的描述與關鍵字。
- 次要文字只保留實際狀態與必要範圍，例如登入來源、停用點餐、版本、儲存結果、錯誤與授權內容。規則已寫入 [介面規範](../design/CAMPUS_ONE_INTERFACE.md)。

## 驗證與修正

現有元件測試涵蓋搜尋、輸入法組字、校園範圍、歷史返回、焦點、帳號狀態與點餐停用。移除文案後，只更新依賴舊名稱或介紹的查詢；既有導覽與狀態斷言保留。

獨立檢視及瀏覽器巡檢中修正了三個具體問題：

1. 訪客學生證入口的必要狀態在 320px、大字下無法縮排。改為可換行，文件寬度維持 320px。
2. 服務目錄的狀態欄在大字下擠壓名稱。容器小於 `20em` 時，必要狀態改放在名稱下一列；一般尺寸仍可同行顯示。
3. 訂餐停用原本與功能介紹共用 `text`。Quick 與探索入口改讀獨立 `note`，一般功能介紹移除，停用狀態仍顯示。

### 本機結果

- Node 22.23.5；Web Vitest 4.1.12；Mobile Jest 29.7.0。
- Web 全專案 TypeScript 檢查通過（`tsc -p apps/web/tsconfig.json --noEmit --incremental false`；Node heap 4096 MB）。
- 變更檔案 ESLint：Web 0 錯誤、1 個原有 `set-state-in-effect` 警告；Mobile 0 錯誤、0 警告。
- 現有 UI design gate 的 8 項測試與基準差異檢查通過；`git diff --check` 通過。
- Mobile 的 ExploreScreen、SettingsAiFirstScreen、ProductionLandingScreens 共 55 項既有測試通過。
- Web 最終整合測試 14 個檔案、659 項通過，詳細結果見 [驗證摘要](evidence/interface-density-20261204/verification.json)。

### 瀏覽器範圍

使用真實產品元件與 CSS，帳號、校園與路由為合成資料，外部網路請求封鎖。Chromium 141.0.7390.37、Python Playwright 1.56.0。

- 320／390／1440px × 淺色／深色，共 6 組：生活、交流、服務選單與 Quick 入口通過。
- 320px、200% 文字、large 偏好 × 淺色／深色，共 2 組：生活與交流目錄通過。
- 檢查文件與列內溢出、標題和狀態的文字矩形交疊、至少 44px 的操作列、搜尋／鍵盤焦點及有效的 `aria-describedby`。

以下是上述真實元件 fixture 的截圖，並非正式環境帳號畫面：

![390px 淺色生活目錄](evidence/interface-density-20261204/mobile-life-light.png)

![1440px 深色交流目錄](evidence/interface-density-20261204/desktop-connect-dark.png)

本機檢查不代表原生實機、正式帳號整合或正式部署驗收。GitHub 必要檢查與指定 App 核准仍需以 PR 的精確 head 查核。
