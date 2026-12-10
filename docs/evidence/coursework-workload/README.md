# 課業工作量安排：接續開發驗證

日期：2026-12-11（台北時間），整合基底 `d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`。瀏覽器使用實際 `StudyWorkloadPlannerContent`、client、偏好儲存、execution hook、共用 UI 及 `globals.css`；帳號、課務及 HTTP 回應使用明確標示的合成 fixture，沒有讀取或操作正式校務帳號。

## 證據

- `browser-check.json`：13 項檢查、完整 API 請求類型、瀏覽器版本與固定測試時間。
- `source-manifest.json`：本次 bundle 的實際產品輸入檔與 SHA-256，並包含驗證腳本及 lockfile；不是完整正式部署的 tree 證據。
- `validation.json`：12 個 Web 測試檔共 358 項、Mobile 排程 15 項及各測試來源 hash，另明列未完成的全域檢查。
- 四張截圖：`320-light.png`、`320-dark.png`、`390-dark.png`、`1280-light.png`。同一情境有 90 分鐘預估、30 分鐘既有安排、60 分鐘新安排。

## 可重跑瀏覽器檢查

先依 repo 的 Node／pnpm 版本安裝依賴，並在驗證環境安裝 Python Playwright 與相容 Chromium。從 repository root 執行：

```sh
node scripts/qa/coursework-workload/build.mjs
python scripts/qa/coursework-workload/check.py
```

若 Chromium 已另外安裝，可透過 `CHROMIUM_EXECUTABLE` 指定實際執行檔。這次使用隔離安裝的 `@sparticuz/chromium@158.0.1`，沒有新增產品依賴或變更 lockfile。產生的暫存 bundle 與截圖位於 `artifacts/coursework-workload/`；這些產物不納入版本控制。

檢查包含鍵盤展開、無預選、刷新估時／時窗、原追蹤證明隨請求送出、既有／新增分鐘分開顯示、真實第二分頁更新、期限變更與估時變更失效、帳號／校園隔離、四種尺寸與主題無橫向溢出，以及無瀏覽器 JavaScript 錯誤。所有操作都沒有送出確認或寫入要求。

## 可重跑受影響功能測試

```sh
pnpm --filter web exec vitest run \
  src/features/nuni/StudyWorkloadPlanner.test.tsx \
  src/features/nuni/studyWorkloadClient.test.ts \
  src/features/nuni/studyWorkloadPreferences.test.ts \
  src/features/nuni/useStudyWorkloadExecution.test.tsx \
  src/features/nuni/StudyAgenda.test.tsx \
  src/features/nuni/assistant/AssistantCards.test.tsx \
  src/lib/studyPlanner.test.ts \
  src/lib/nuni/assistantV2/courseworkWorkload.test.ts \
  src/lib/nuni/assistantV2/courseworkWorkloadTracking.test.ts \
  src/lib/nuni/assistantV2/courseworkWorkloadHandler.test.ts \
  src/lib/nuni/assistantV2/courseworkWorkloadAdapter.test.ts \
  src/lib/nuni/assistantV2/courseworkFollowup.test.ts \
  --maxWorkers=1 --no-file-parallelism --testTimeout=20000
pnpm --filter mobile exec jest src/__tests__/studyPlanner.test.ts --runInBand
```

截圖中的時段由 fixture 提供。真正的期限、來源、HMAC、ledger 比對、扣抵與排程正確性由後端及共用引擎測試驗證；fixture 並未驗證正式簽章、校方帳號、裝置推播或線上部署。完整 CI、App 審查、合併與部署仍須綁定 PR 的新 head，不能沿用舊提交的成功結果。
