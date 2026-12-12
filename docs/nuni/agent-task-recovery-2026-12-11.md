# 助理任務接續與寫入結果恢復

本輪接續 [PR #1137](https://github.com/Miiduoa/graduation/pull/1137)，在既有執行引擎上修復三個可重現的完成流程問題。

- 工作基底：`8f90dd0c2dc61b840b6db55ce17407777dd1ad28`。
- 已保留 main `69c2c80c788c28abcfb119c60ca8a23db6aef9b2` 的地圖鍵盤焦點更新。
- 附件分支稽核的凍結基底為 `d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`，不能代替目前程式與發布狀態。本輪未刪除或覆蓋其他分支，也未將全部開放 PR 視為已合併。
- 逐檔 SHA-256 與驗證範圍記於 [驗證紀錄](./agent-task-recovery-2026-12-11.validation.json)。

## 新要求不能接回另一件舊任務

原本 Web 對「繼續／剛才有完成嗎」會往前尋找任何帶確認卡的回覆。使用者之後的新要求若被拒絕、失敗、停止或只得到空清單，就可能被略過，最後把前一件事的成功當成這件事的結果。

現在會記住最新要求的邊界。一般文字要求、直接作業提交，以及從舊訊息發起的重查、地點查詢、活動預覽、作業預覽與計畫修改，都在新的工作開始時建立邊界。即使失敗而沒有新增對話，也不再模糊續接更早任務。

同一個複合要求的 TronClass 補充回覆，與連續追問同一件事的結果，仍可沿用原操作。舊卡片上的「重新核對結果」保持可用，使用原 conversation、token 和 args；未確認結果不會觸發第二次 confirm。

## 歷史提醒不再永久占滿操作紀錄

App 操作紀錄上限為 64 筆。原本雲端行程已完成、但提醒未標為 completed 的紀錄不能淘汰；已過期或由使用者手動關閉的提醒，因此可能永久擋住之後的新任務。

新增獨立的 settled 結果，只有原提醒時間已過，或實際讀回確認提醒偏好已停用／改變時，才可在容量不足時回收該歷史紀錄。這不會把未設定提醒說成已排程。未核對的雲端寫入、通知權限不足、排程失敗與未知結果仍保留。

OS 讀取期間的 journal 變動也可能產生 changed，因此不能直接據此回收；必須有明確的偏好變更。重新查核前會先移除舊 completed／settled 證據，避免後續網路或 OS 核對失敗時繼續沿用舊淘汰資格。使用者重新啟用提醒後，未完成的步驟也會恢復保留。

## 記憶寫入斷線後只讀回，不重送

帳號記憶、追蹤偏好與通知狀態原本收到有效寫入回應才會成功；伺服器已保存但回應遺失時，只能顯示無法確認。

現在一次 POST 遇到不確定結果時，最多追加一次 GET。每次請求沿用既有 20 秒期限，不呼叫來源 refresh、模型或第二次 POST。只有同一帳號／校園／登入 context、版本恰為 expectedRevision + 1，且命令的完整效果相符，才接受結果。

讀到舊版、更新版本、不同內容或讀取失敗，都保留 `AGENT_AWARENESS_RESULT_UNKNOWN`；尚未變更的資料也不能證明原寫入已失敗。外部中止、登入範圍改變與明確的 400／401／403／409／422 拒絕不發起恢復讀取。拒絕回應的本文即使損壞，也保留原 HTTP 狀態。

## 驗證

使用專案指定的 Node **22.23.5**，沿用已安裝的鎖定依賴，未更動 lockfile 或合併政策。

| 範圍 | 結果 |
| --- | --- |
| Web 核心：execution、續接、活動預覽、記憶 client／conversation／settings | 6 個檔案、123 項通過 |
| Web 相鄰流程：地圖、重查、作業提交、計畫修改 | 4 個檔案、73 項通過；不與前列重複 |
| Native V2、行程提醒委派、mounted Assistant | 60 項通過 |
| Shared execution 與 merge-policy | 93 項通過、0 略過 |
| 首頁瀏覽器 | 6 組通過；320／390／1280px、明暗、200% 文字、減少動態；201 份來源指紋在最終版本仍一致 |
| 瀏覽器診斷回歸 | 9 項通過 |
| Web 與 Mobile 完整 TypeScript | 通過，Web 包含測試；Web 使用 4 GiB heap |
| Next.js 16.4.5 Turbopack production build | exit 0；編譯、TypeScript、15 個靜態頁面與頁面最佳化完成 |
| 瀏覽器包 Admin SDK／金鑰標記掃描 | 通過 |
| 修改檔 ESLint、完整 PR 介面規範、diff check | 通過 |

最初 Web 全型別檢查在預設 2 GiB heap 耗盡記憶體；調整為 4 GiB 後完整檢查通過。第一次建置因暫借的外部依賴符號連結超出 Turbopack 專案根目錄而停止；將相同依賴物化於隔離工作目錄後正常建置，未改動產品設定或跳過型別檢查。

建置仍有 16 則 Node 模組進入 Edge instrumentation 與動態檔案追蹤警告，來源路徑未由本輪修改；沒有宣稱零警告。單元／元件測試的 BFF、OS 與帳號資料為合成邊界，瀏覽器測試也使用合成資料，不能當作正式帳號或真機驗收。

可重現的核心命令：

```sh
# Node 22.23.5；apps/web 工作目錄
node ../../node_modules/vitest/vitest.mjs run \
  src/features/nuni/assistant/execution.test.ts \
  src/features/nuni/Assistant.executionFollowup.test.tsx \
  src/features/nuni/AssistantCampusEventFlow.test.tsx \
  src/lib/agentAwarenessClient.test.ts \
  src/lib/agentAwarenessConversation.test.ts \
  src/app/settings/AgentMemorySettings.test.tsx --maxWorkers=1
node --max-old-space-size=4096 ../../node_modules/typescript/bin/tsc \
  -p tsconfig.json --noEmit --incremental false
```

## 發布與剩餘阻擋

本輪提交到既有 PR 後仍須核對該 head 的 required CI、CodeQL、`policy-and-postgres`、EAS 檢查與指定 App 5504170 的「審查通過」。本機通過不能取代這些檢查。未更改必要檢查、來源指紋或審查規則。

首次文字作業繳交仍需完整正式 API source tree `6d4a898131e24530c7dac9eb70fb36243e825b14`，或能經既有 preparation 重現該 tree 的 `api-src-a5f9512c` 完整授權 checkout。可讀 Git checkout、兩個 GitHub 儲存庫的目標 tree、指定名稱封存與已保存檔案搜尋仍未取得這份完整來源。編譯產物、舊 nuni-prod 或 overlay 不能替代它。

因此本輪未執行正式 migration 287、未啟用首次作業提交、未宣稱已合併／部署，亦未把行程建立當成作業完成、校方繳交或訂餐完成。
