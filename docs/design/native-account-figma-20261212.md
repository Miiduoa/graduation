# 原生我的、助理權限與留意設定

本輪從 `17cadee324e5b288bba28740c326f42021f07255` 接續，實作 React Native 頁群。
改動保留原有帳號、角色、導覽與後端安全契約；沒有新增平台權限或合成儲存成功回執。

## Figma 依據

以下節點均已讀取高精度 design context 與截圖。

| 節點 | 實際實作 |
| --- | --- |
| [N13 我的，51:3756](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ?node-id=51-3756) | 身分卡、學生證、NFC／掃描、學校帳號、連結與設定群組 |
| [N04 助理權限，50:3599](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ?node-id=50-3599) | 學校與平台帳號分開的權限表單 |
| [M206 平台助理寫入權限，79:6313](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ?node-id=79-6313) | 平台權限載入、編輯、儲存與讀回流程 |
| [N02 持續留意，50:3435](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ?node-id=50-3435) | 帳號來源、提醒安排、時區與資料近況 |
| [N23 留意與通知設定，69:7161](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ?node-id=69-7161) | 手機本機持續留意、提前提醒、安靜時段、內容與學習設定 |

N04、M206、N02、N23 另讀取 prototype interactions。N13 互動查詢遇到 Figma 方案額度限制，
沒有重試繞過；路由依目前專案已註冊目的地實作並測試。M208／M209 未取得高精度內容，
保留現有衝突、未知結果與重新讀取行為。M206 圖上的第三項「提交作業」不在目前平台權限契約內，
因此保留真實支援的兩項平台權限，不建立無效開關。

## 完成內容

「我的」以真實登入資料呈現，加入社群與訊息、好友與邀約、宿舍、助理權限、持續留意、記憶、
手機留意及外觀與語言入口。原有個人資料、Google 連線、課表助理、收藏活動、社群頁、通知、
無障礙、幫助與登出仍可到達。NFC 與掃描開啟既有學生證或帶掃描模式的 QR 頁；沒有學生檔案時
不提供學生證選項。既有登出確認、帳號範圍與晚到結果保護不變。

七個 24 × 24 SVG 取自 Figma 原始檔，與既有 Web 資產逐位元相同，原樣存入原生資產目錄。
`expo-asset` 先解析本機資產，再由 `SvgUri` 呈現；沒有執行時 Figma 請求、手繪替代路徑或 SVG 改色。
深色主題為固定深綠圖示提供淺色底，保留原始資產並維持可辨識度。

權限表單保留全部 **13 項學校權限與 2 項平台權限**。開關整列可操作且高 48 px，原生 Switch 保持原尺寸；
輔助技術可讀取開關、停用與選取狀態。權限說明移到 accessibility hint，避免常駐小字。
學校權限補上讀取重試；載入失敗或儲存結果未確認時，必須先重新讀取才能再編輯。
讀回相同設定不當作寫入回執，還原成載入值也不重複送出。平台既有 revision、回執與帳號驗證全部保留。

帳號留意設定分為來源、提醒安排與資料近況，時區欄位使用現有 IANA 時區驗證與偏好更新契約；
記憶仍使用原有範圍及 revision，新增單筆刪除的取消操作。手機本機頁保留全部通知、記憶、留意、
提醒與資料清除功能，整理提前時間選擇及安靜時段欄位；原有注意清單置於設定後方。
資料與隱私改為按需開啟，清除仍有明確範圍與確認。

## 最終驗證

使用 Node 22.23.5、pnpm 10.28.2 與鎖定依賴。下列數字取最後一輪，沒有累加重跑。

| 檢查 | 結果 |
| --- | --- |
| 原生針對性 Jest | 6 suites，136 tests 通過 |
| Mobile 全案 TypeScript | `tsc -p tsconfig.json --noEmit --pretty false`，exit 0 |
| 14 個變更 TS／TSX 與 2 個 QA 程式 ESLint | 0 errors、0 warnings |
| RN-web 瀏覽器 | 9 情境通過：四頁 × 390 px 淺色／320 px 深色，另加學校錯誤復原 |
| 版面與圖示 | 無水平溢出；可操作目標至少 44 × 44 px；帳號 SVG 均為 24 × 24 px |
| 執行時來源 | 與產生預覽時的 SHA-256 一致；七個 SVG 與既有 Web 原檔相同 |
| 格式 | 本輪原生與 QA `git diff --check` 通過 |

Jest 涵蓋權限預設與真實儲存、平台回執不符、revision 衝突、登入切換、登出與晚到結果、
學校不可用讀取、未知儲存鎖定、重讀不假裝成功、時區驗證、記憶刪除取消、原有功能入口、
本機通知拒絕、安靜時段與清除範圍。

瀏覽器直接匯入正式元件，使用合成資料，僅允許預覽目錄 GET 請求。寫入固定回傳未確認，
用來驗證復原流程；不連線真實帳號，也不製造成功畫面。
這是 **React Native Web 元件驗證**，未宣稱 iOS／Android 實機、VoiceOver／TalkBack、
原生 SVG 打包、系統通知許可或完整目的地端到端驗收。

- [瀏覽器結果](figma-continuation-evidence-20261212/native-checks.json)
- [實際來源指紋與替身邊界](figma-continuation-evidence-20261212/native-tested-sources.json)
- [我的：390 px 淺色](figma-continuation-evidence-20261212/native-me-390-light.png)
- [我的：320 px 深色](figma-continuation-evidence-20261212/native-me-320-dark.png)
- [助理權限](figma-continuation-evidence-20261212/native-permissions-390-light.png)
- [帳號持續留意](figma-continuation-evidence-20261212/native-awareness-320-dark.png)
- [手機留意與通知](figma-continuation-evidence-20261212/native-device-390-light.png)

## 重現

```sh
pnpm --filter mobile exec jest src/__tests__/AssistantPermissionsScreen.test.tsx src/__tests__/PlatformAssistantPermissionsScreen.test.tsx src/__tests__/AgentAwarenessSettings.test.tsx src/__tests__/ProductionLandingScreens.test.tsx src/__tests__/GuestLoginScreens.test.tsx src/__tests__/AgentPerceptionSettings.test.tsx --runInBand --silent
node scripts/qa/native-account-design/build.mjs
CHROME_PATH=/path/to/chromium python scripts/qa/native-account-design/check.py
```

預覽實作及裝置替身的範圍見 [QA 說明](../../scripts/qa/native-account-design/README.md)。

## 同日續作：登入同意與裝置記憶確認

另查核 PR #1142 的 `3b20cdfd296ce678e4bc9d8da00b767da44ba3f4`，定位
[Timetable Browser 失敗 job](https://github.com/Miiduoa/graduation/actions/runs/48940683367/job/150524631615)：
前面的 9 項課表檢查已通過，後續 `check_unsigned_login_entry` 發現未勾同意時 Google 按鈕仍可操作。
這是按鈕狀態與原有驗收契約的漂移；既有必填 checkbox 與 submit guard 仍有阻擋，沒有據此判定同意可被繞過。

`NuniSignIn` 恢復未完成兩項同意前停用按鈕，保留送出防重與原生表單資料。
同一個瀏覽器案例原先先勾完兩項、後半卻要求兩項未勾；改為只走一次原有鍵盤同意流程，
完整驗證 0／1 項時停用、2 項時開放。沒有重跑遠端 CI 或放寬驗收條件。

原生「記得的事 → 全部忘記」接上標準 `Alert`，明示只清除此裝置記憶、保留提醒與留意項目，
提供「保留記憶／全部忘記」。確認前不呼叫既有 `forget('all')`；確認鎖定當時帳號與校園範圍。
取消、關閉對話框、離開頁面、登出、換帳號／校園，以及切走後切回的舊對話框都不能清除資料。
同一確認只執行一次，沒有更改儲存層或其他提醒操作。

以下是這次小範圍續作的獨立結果，不與前一輪 136 項累加：

| 範圍 | 結果 |
| --- | --- |
| NuniSignIn＋login Vitest | 2 suites，199 tests 通過 |
| 原失敗登入瀏覽器案例 | 真實 Next 開發頁、合成訪客 API；390／1440 px 共 2 情境通過 |
| 原生 AgentPerceptionSettings Jest | 1 suite，32 tests 通過，包含新增的 8 項確認／取消／範圍保護案例 |
| Mobile 全案 TypeScript | `pnpm --filter mobile typecheck` 通過 |
| 本次 4 個 TS／TSX ESLint | 0 errors、0 warnings |

登入驗證伺服器明確停用 Next 遙測；未送出 OAuth，也未宣稱整個正式 CI 已通過。
原生流程依 N37 `79:5819` 的已取得 metadata 補齊，沒有重試已達額度的 Figma 呼叫；
缺少該節點高精度設計內容，因此不宣稱 N37 像素還原。原生確認由 Jest 驗證，仍需實機檢查。

[本次檢查結果與相關來源 SHA-256](figma-followup-evidence-20261212/consent-memory-followup.json)
包含登入頁、同意元件、測試／runner 與原生設定來源，記錄當時 HEAD；不是完整 Next 或原生 runtime 相依圖。
僅重現該登入案例可執行：

```sh
NEXT_TELEMETRY_DISABLED=1 CHROME_PATH=/path/to/chromium python scripts/qa/login-consent/check.py
```
