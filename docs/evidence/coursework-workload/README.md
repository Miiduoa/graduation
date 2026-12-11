# 課業工作量安排：TronClass 與 nuni 接續驗證

日期：2026-12-11（台北時間）。整合 main `d1feef5e1f93e0d52e6b2ba39ba754858c5f285b`，接續 PR #1129 的 `8f739ea16d868ec26ec47d30429ecffac6ef7ca4`。校方來源的基礎移植自 #1128 `bfbc77fee42aec0ee4c216aed7e0df2231cfd148`，再補每課批次、混合工作量與撤權時序修正。

瀏覽器使用實際 `ScopedStudyWorkloadPlanner`、TronClass hook、client、偏好儲存、execution hook、BroadcastChannel、共用 UI 與 `globals.css`。帳號、校方 HTTP、工作量回應與簽章是明示的合成 fixture，沒有讀取或操作正式校務帳號。

## 證據

- `validation.json`：同一輪 **31 個 Web 檔案、992／992 通過、零略過**；逐檔數量與 SHA-256、61 個 strict TypeScript 入口、修改範圍及未驗證事項。
- `browser-check.json`：**18 項通過**、實際 workload 請求類型、瀏覽器版本與固定測試時間。
- `source-manifest.json`：bundle 的 **155 個輸入**與 SHA-256，包含驗證腳本及 lockfile；不是整個正式部署的 tree 證據。
- 四張截圖：`320-light.png`、`320-dark.png`、`390-dark.png`、`1280-light.png`。同一情境混合 nuni 90 分鐘與校方 45 分鐘，135 分鐘中既有涵蓋 30、新增 105。CSS 轉場在截圖時完成，避免抓到主題切換中間色。

## 可重跑瀏覽器檢查

依 repo 的 Node／pnpm 版本安裝依賴，再於驗證環境安裝 Python Playwright 與相容 Chromium。從 repository root 執行：

```sh
node scripts/qa/coursework-workload/build.mjs
python scripts/qa/coursework-workload/check.py
```

可透過 `CHROMIUM_EXECUTABLE` 指定 Chromium。這次使用隔離安裝的 `@sparticuz/chromium@158.0.1`，沒有新增產品依賴或變更 lockfile。暫存 bundle 與截圖產生在 `artifacts/coursework-workload/`，不納入版本控制。

瀏覽器檢查涵蓋：鍵盤展開、無預選、刷新估時／時窗、原 proof 隨請求傳送、既有／新增分鐘、真實第二分頁更新設定、來源／輸入變更、帳號／校園隔離，以及四種尺寸與主題無橫向溢出。新增情境讓兩來源故意使用同一組 12／51 ID，驗證獨立估時與正確來源；第二分頁把 binding A 更新為 B，再於請求中更新成 C，舊卡與晚回應都不能復活。最後在 nuni 來源失敗時完成純校方預覽。

## 可重跑同一組受影響功能測試

下列指令從證據檔取得完整清單，避免手動漏掉測試。從 repository root 執行：

```sh
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const report = JSON.parse(readFileSync('docs/evidence/coursework-workload/validation.json', 'utf8'));
const tests = report.webTests.suites.map(item => item.file.replace(/^apps\/web\//, ''));
const result = spawnSync('pnpm', ['--filter', 'web', 'exec', 'vitest', 'run', ...tests,
  '--maxWorkers=1', '--no-file-parallelism', '--testTimeout=20000'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
NODE
pnpm --filter @campus/shared typecheck
node scripts/ui-design-gate.mjs --base d1feef5e1f93e0d52e6b2ba39ba754858c5f285b
```

Focused TypeScript 使用原 `apps/web/tsconfig.json`，僅將檢查入口限制為 `validation.json` 的 61 個 `entryFiles`，加上全部匯入依賴；`incremental:false`，沒有放寬 strict 或跳過新增錯誤。37 個修改 Web 檔案 ESLint 零錯誤，`StudyAgenda` 與 `WorkspaceList` 合計保留 4 個既有 warning。

## 獨立檢查與範圍

獨立審查修正三項時序問題，均有正式回歸與另行探針：

1. 最後 binding await 期間撤回校方讀取授權，確認不得新增個人行程。
2. 校方 source 比 ledger 先完成時，在慢讀取期間撤權，followup 回 `unavailable`／`source:null`，仍保留可核對的行事曆結果。
3. Recovery 的無空檔與寫入未開放分支，也須在回應前核對來源授權。

另驗證舊 revision 的安排不能抵扣新 binding 作業，但仍占用行事曆及每日額度。獨立 4 個探針通過，沒有留下已確認而未修的 P0／P1／P2；此為程式檢查，不能代替指定 App 或人員核准。

本地驗證沒有證明正式學校 Cookie／提交契約、跨裝置偏好或 proof、動態重排、真實作業提交、裝置推播或競品優勢。完整 Web 型別檢查在上一輪本機環境兩次以 137 結束；本輪沒有把 focused 通過改稱全域通過。**最終 head 仍需自己的完整 CI、production build、CodeQL、適用 Maestro、App 審查及部署版本核對。**
