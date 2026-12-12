# 原生校方課表與精確課程入口

本輪核對日期：2026-12-12（Asia/Taipei）。本目錄涵蓋 M159 校方課表、N12 原生課務到課表入口，以及所需的帳號／課程核對；不代表全部課務畫板、正式校方服務或 iOS／Android 實機已驗收。

## 設計與互動來源

Figma file `0rOjDd7VMebeofIgRALBRJ`，read-only session `aea2da8a-add5-4578-be65-f51f8410820d`。本輪同時讀取 live design context（含 screenshot）及 detail interaction context，原始 JSON、PNG 留在本目錄。

| 畫板 | 精確來源 | 對應行為 |
| --- | --- | --- |
| M159 | [69:6686](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6686) | 顯示課程、校方提供的時間、來源；未提供排課時間時明示未確認；可重新讀取、開啟校方課程。 |
| N12 | [51:3606](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-3606) | 原生課務的課表動作沿用既有 PersonalTimetable 路由；校方卡片加入現有頁面。 |

M159 的「開啟校方課程」prototype 指向 M55（7:1093）；原生實作使用現有 TronClassWorkspace，核對後開精確課程的測驗分頁。M159 的個人行程、新增、手動匯入、分享仍使用原有入口；沒有把校方資料混入個人課表的編輯／匯入／分享資料模型。

N17（69:6285）在 Google 綁定盤點期間亦取得 live 設計，證據位於相鄰 `figma-native-google-link-20261212/N17.json` 與 `.png`。此處校方帳號變更的重新核對只處理唯讀課表；完整校方原頁核對是另一個實作範圍。

## 實作與資料邊界

- `TronClassTimetableCourses` 加入現有 `PersonalTimetableScreen`，個人資料失敗時仍可捲動使用校方課表區塊。個人匯入、學期、編輯與分享保持既有行為。
- 只有靜宜大學、工作區開關開啟、有效 nuni session 且 controller 核對為目前帳號時讀取。沒有加入 Firebase 或不存在的 `campusLogin`／`courseworkRevision` session hint。
- 每輪先讀 status，取真實 school binding revision 與到期時間，再讀該 revision 的 course index。排課時間保留校方原文，不推測節次，也不將缺漏時間當成空堂。
- 完整空結果與 partial 空結果分開顯示。多學期可篩選；超過 12 列可繼續顯示。缺少時間的課程仍顯示並標示「部分排課時間尚未確認」。
- 相同校方帳號的 revision 更新可重新讀取。若已驗證的 school account 改變，立即清除舊列，只顯示帳號末三碼及明確核對動作；確認後再次讀 status，再取課表。
- render 同步檢查 account/context/expiry；切換帳號、背景、失焦、到期均隱藏舊資料並取消舊讀取。回前景從 status 開始。重複按鈕事件與晚回呼不能重啟或解鎖較新的讀取。
- 課程開啟使用記憶體內不透明 token，綁定 platform account、context、school revision、course ID 與到期時間；最多保留 20 筆、最長 5 分鐘。不能由 URL 的任意 courseId 直接指定課程。
- TronClassWorkspace 收到 token 後，須核對目前平台 scope、新 status、新 course index 成員資格、revision 與 expiry，才一次消耗 token。不存在、過期、跨帳號、partial 中未查得課程都不進入其他課程。原有作業／點名寫入鎖與草稿保留不受此入口中斷。

## 測試與限制

執行環境為 Node 22.23.5，Jest 均 runInBand。

| 證據 | 結果 |
| --- | --- |
| `timetable-verified.json` / `.log` / `-command.json` | 3 suites、72/72 passed：校方課表、一次性入口與既有 PersonalTimetable 回歸。 |
| `workspace-full-final.json` / `.log` / `-command.json` | TronClassWorkspace 全檔 152/152 passed、0 skipped；包含新入口及既有草稿、點名與連線回歸。 |
| `mobile-typecheck-final-result.json` / `.log` | 09:06:33–09:07:02 +08:00，完整原生 `tsc -p tsconfig.json --noEmit` exit 0；沿用 `strict: false`。 |

前期 `timetable-tests`、`timetable-final`、`workspace-timetable-tests` 保留了測試調整過程：捕捉按鈕時改讀實際 ActionPressable callback；fake timer 測試在 RNTL cleanup 前回復真實 timer；workspace fixture 必須提供完整的校方 connection expiry。`workspace-timetable-final` 為 7 項目標測試、145 skipped，最終已另外完整重跑 152 項，不將這些重複執行相加。

新增 Google 綁定與校方原頁 Modal 後，完整原生整合 typecheck 於 09:28:11–09:28:39 +08:00 再次 exit 0，證據位於相鄰 `figma-native-google-link-20261212/mobile-typecheck-final-result.json` 及 `.log`。上述 09:07 結果只證明當時的課表版本。尚未做 iOS／Android 裝置視覺比對，也沒有讀取或修改正式使用者的課程資料。
