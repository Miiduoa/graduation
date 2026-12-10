# 課業工作量安排：瀏覽器驗證

日期：2026-12-11（台北時間）。這份證據使用本輪實際的 `StudyWorkloadPlannerContent`、client、execution hook、共用 UI 元件及 `globals.css`，以 esbuild 建立隔離的元件頁，交由 Chromium／Playwright 操作。路由、課務及 HTTP 回應使用合成 fixture；沒有讀取或操作任何正式校務帳號。

- `browser-check.json`：11 項檢查的結果與請求種類。
- `320-dark.png`：320px 深色模式，已選兩份課務並產生預覽。
- `1280-light.png`：1280px 桌面淺色模式，同一個流程。

驗證範圍是鍵盤操作、未預選／未自動寫入、請求與結果契約、行動裝置排版、預覽失效與瀏覽器錯誤。截圖中的時段是 fixture 回應，排程正確性另由 `studyPlanner.test.ts` 與後端 workload 測試驗證。此處沒有宣稱正式校方串接、裝置推播或線上部署已驗收。

前端可重現行為測試：

```sh
pnpm --filter web exec vitest run \
  src/features/nuni/StudyWorkloadPlanner.test.tsx \
  src/features/nuni/studyWorkloadClient.test.ts \
  src/features/nuni/useStudyWorkloadExecution.test.tsx \
  src/features/nuni/assistant/AssistantCards.test.tsx \
  --maxWorkers=1 --no-file-parallelism --testTimeout=20000
```
