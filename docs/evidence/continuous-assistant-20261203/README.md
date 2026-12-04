# 持續助理工作區：整合驗收證據

日期：2026-12-03（台灣時間）。本輪沿用 [PR #939](https://github.com/Miiduoa/graduation/pull/939)，沒有重寫遠端歷史。

- 原 PR head：`4fa28a530dd88dd7f0eccf8eac6a25f6d0879c97`。
- 已整合的 main：`5d3f3c726d8c81b6d00ba80bb0fe0d799e89f0ac`。
- 本機程式驗收候選：`99266f3f1e194c001d5d6904ca9ed5832c39f55d`。
- 對應的 GitHub 程式版本：[`2608afb8dc34cbff6ebe4ab8a17d253873a35c48`](https://github.com/Miiduoa/graduation/commit/2608afb8dc34cbff6ebe4ab8a17d253873a35c48)。
- 上述兩個 commit 的 tree 同為 `5d6ff3494521b991baa25b24ce76840fe484e1ae`；透過已連線 GitHub 介面建立提交，檔案內容與本機驗收候選完全相同。
- 本資料夾及設計文件於驗收後另存為文件 commit；沒有再修改產品或 QA 來源。

[產品決策與實作界線](../../nuni/continuous-assistant-2026-12-03.md) 說明整體方向、這輪完成範圍與後續整合順序。

## 實際結果

| 項目 | 結果 | 證據 |
| --- | --- | --- |
| Web 相關回歸 | 19 個測試檔，528／528 通過 | [unit-results.json](unit-results.json) |
| 完整 Web TypeScript | exit 0，含測試檔 | [validation-summary.json](validation-summary.json) |
| Next 正式建置 | exit 0，15／15 靜態頁 | [next-build.log](next-build.log) |
| 變更 TS／TSX 的 ESLint | 0 錯誤，1 個原有警告 | [eslint.log](eslint.log) |
| 真實元件／CSS 瀏覽器 | 20 個情境，161 個流程檢查通過 | [browser-results.json](browser-results.json) |
| 版本綁定 | 381 個來源檔雜湊在瀏覽器執行前後一致 | [source-sha256.json](source-sha256.json) |

瀏覽器從乾淨的本機程式驗收候選建置，manifest 的 `gitStatus` 為空，原始證據中的本機 commit 沒有被改寫。
單元測試、TypeScript 與正式建置使用相同的產品檔案內容；最後的文件與證據提交沒有改變這些來源。
Vitest JSON 另有巢狀 suite 計數，本表使用實際的 19 個測試檔數，不把 suite 計數當作檔案數。

## 涵蓋的使用旅程

- 首頁輸入草稿，開啟服務頁伴隨助理，明確同意後提問。
- 同一對話展開到實際 `/ai-assistant` 頁面，再返回原服務；panel、textarea DOM、草稿與同意保留，沒有第二次提問。
- 主工作區只有一個對話捲動容器，閱讀舊回覆與編輯安排時保留焦點。
- 原本的課務安排確認、回條核對與恢復流程仍能回到 Today；追蹤讀取失敗後重試不重複寫入。
- 桌面及 320px／200% 字體中，待確認卡展開後仍可實際點擊；一次合成寫入完成並保存追蹤證據，回首頁顯示已安排，再開啟助理不重做寫入。
- 手機、短視窗、深色、200% 字體、系統及 App 減少動態設定，以及帳號／校園切換、訪客服務查找與返回。

情境涵蓋 1440px 桌面（含 480px 高度）、390px 與 320px 手機寬度。大字輸入欄寬度與短草稿完整可見有幾何斷言，確認按鈕使用 Playwright 真實 hit-test 與點擊。
共產生 118 張畫面，本資料夾保留 5 張代表畫面；其餘畫面可由同一指令重建。
報告中的自動化耗時是 fixture 執行時間，不能當作真人操作效率。

## 代表畫面

所有畫面均使用合成身分、校園紀錄、日期及回覆，沒有真人私人資料。

| 畫面 | 檔案 |
| --- | --- |
| 首頁與單一任務輸入 | [desktop-light-home.png](desktop-light-home.png) |
| 桌面完整工作區 | [desktop-light-full-workspace.png](desktop-light-full-workspace.png) |
| 390px 工作區 | [phone-light-full-workspace.png](phone-light-full-workspace.png) |
| 320px／200% 字體與草稿 | [small-large-text-full-workspace.png](small-large-text-full-workspace.png) |
| 320px／200% 字體的待確認安排 | [workspace-confirm-large-text-workspace-pending-confirmation.png](workspace-confirm-large-text-workspace-pending-confirmation.png) |

## 重跑方式

在已安裝專案鎖定依賴的 checkout，先執行共用套件及既有資產準備：

```bash
node scripts/build-functions-shared.cjs
node scripts/import-ai/prepare-assets.mjs
```

在 `apps/web` 執行本輪回歸：

```bash
node ../../node_modules/vitest/vitest.mjs run \
  src/components/AssistantWorkspaceProvider.test.tsx \
  src/components/AssistantWorkspace.integration.test.tsx \
  src/components/TodayCampusEntry.test.tsx \
  src/components/today/StudentToday.test.tsx \
  src/components/today/StudentToday.schoolNavigation.test.tsx \
  src/components/today/StudentToday.deadlineReminder.test.tsx \
  src/components/today/TodaySchoolCoursework.test.tsx \
  src/components/today/TodayWelcome.test.tsx \
  src/features/nuni/assistant/AssistantThread.test.tsx \
  src/features/nuni/assistant/AssistantThread.scroll.test.tsx \
  src/features/nuni/assistant/AssistantThread.workspaceScroll.test.tsx \
  src/features/nuni/assistant/AssistantThread.inlineWorkspace.test.tsx \
  src/features/nuni/assistant/AssistantThread.draftSafety.test.tsx \
  src/app/ai-assistant/LegacyAssistant.workspaceDraft.test.tsx \
  src/app/ai-assistant/AssistantEntry.test.tsx \
  src/app/page.test.tsx \
  src/lib/useTronClassCoursework.test.tsx \
  src/lib/tronClassSnapshotContinuity.test.ts \
  src/components/calendar/PersonalCalendar.tronclass.test.tsx \
  --maxWorkers=2

node --max-old-space-size=6144 ../../node_modules/typescript/bin/tsc \
  -p tsconfig.json --noEmit --incremental false

NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=6144 \
  node ../../node_modules/next/dist/bin/next build
```

在根目錄重跑瀏覽器驗證：

```bash
node scripts/qa/ai-workspace/build.mjs
python scripts/qa/ai-workspace/check.py
```

本輪以 `PLAYWRIGHT_EXECUTABLE_PATH=/tmp/chromium` 指定已安裝的 Chromium。其他環境應使用自己的 Playwright Chromium 或設定已安裝路徑；詳細邊界見 [QA README](../../../scripts/qa/ai-workspace/README.md)。

## 環境與未涵蓋範圍

本機 Node 24.22.3，React／React DOM 19.1.0，Next 16.4.5；沒有修改依賴或鎖檔。
專案指定 Node 22.23.5，該版本的 CI 結果須另以最終 PR head 查核。
建置保留 6 個既有 Edge instrumentation 引用 Node API 的警告；lint 保留 `AssistantWorkspacePage` 原有的 effect 設定狀態警告。它們沒有被隱藏或改成成功狀態。

fixture 使用真實產品元件、CSS、工作區生命週期、瀏覽器儲存與 Web Locks，但驗證身分、校園紀錄、模型回覆及網路傳輸使用隔離合成資料。
沒有連線到正式後端、借用正式登入、執行遠端私人寫入或設定部署。
這些結果不代表 Google／校方真實登入、TronClass 私人同步、模型品質、Safari、原生實體裝置、跨裝置接續或正式站已驗收。

GitHub CI、指定 App 審查、合併與部署是不同狀態；最新狀態以 [PR #939](https://github.com/Miiduoa/graduation/pull/939) 的確切 head 為準。本輪未變更規則，未合併或部署。
