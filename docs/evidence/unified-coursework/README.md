# 共同課務與跨頁接續驗證

日期：2026-12-11（台北時間）。本輪接續 PR #1129 的 `0d389a172093d065b23d0e6b013105a91c9ca37f`，整合 main `41ad333fd255d78350bcb2784ac6a5eed5e96707`。保留前一輪混合排程、既有安排扣抵、偏好、簽章、回執與復原流程，再串入首頁、課堂、日曆及一般助理。

## 同一版本的結果

| 檢查 | 結果與範圍 |
| --- | --- |
| 集中回歸 | **73 個 Web 測試檔、2,529／2,529 通過、零略過**；逐檔數量與 SHA-256 在 `validation.json`。不是分次執行相加。 |
| 型別 | **143 個明列入口及全部匯入依賴通過**；沿用原 Web strict 設定，只有縮小入口與停用 incremental。涵蓋所有本輪修改 Web／shared、前輪工作量模組、73 個測試檔與兩組 browser fixture。shared 全專案型別檢查也通過。 |
| Web ESLint | **108 個變更檔案、0 errors、11 warnings**。10 個為既有 `set-state-in-effect`，1 個為既有 `_status` 未使用參數；檔案與規則列在證據檔。 |
| 介面與差異 | UI design gate 以 main `41ad333` 為基準通過，`git diff --check` 通過。 |
| 跨頁瀏覽器 | **4 組完整旅程**，每組 7 個關卡；1280px 淺色、320px 淺色、320px 深色、390px 深色。 |
| 排程瀏覽器 | [原有 18 項接續驗收](../coursework-workload/browser-check.json) 在相同程式上重新通過。 |

完整原 Web typecheck 尚未完成：第一次完整程序收到 SIGKILL；較小 heap 重試明確以 V8 heap out-of-memory 結束。沒有放寬 strict、修改產品設定或把這兩次當成成功。**完整 typecheck、production build、CodeQL、適用 Maestro、指定 App 核准及部署，仍須用最終 head 的 CI 證據核對。**

## 瀏覽器實際檢查了什麼

跨頁 fixture 保留真正的 `HomePage`、`useTodaySnapshot`、`NuniSessionProvider`、課堂、工作量 picker、行事曆、`TronClassWorkspace`、HTTP decoder、快取與 UI 樣式。校園目錄、Firebase 登入狀態、Next 導覽、網站外框及 HTTP 回應為明示的本機合成邊界；不是正式網站、真實學校帳號或真實後端驗收。

每個旅程均檢查：

1. 開首頁不會自動讀取整份私人校方課務。
2. 明確按「讀取學校課程」後，首頁出現帶原 revision 的作業。
3. 用鍵盤 Enter 開啟精確課程／作業，目的端重新核對連線及來源。
4. 回課堂時，未改變的原全課快照仍可用，沒有第二次全課讀取。
5. 展開「安排讀書時間」直接使用父層來源，沒有第二個校方 reader。
6. 行事曆顯示同一項未繳狀態、截止時間及站內連結。
7. 從日曆再次回到原作業；沒有送出作業或新增行程。

每組旅程只有 **1 次全課 sync**。進入指定作業仍有必要的單課核對；不宣稱整段流程只發一個 HTTP 請求。既有首頁只讀預覽在 fixture 回傳權限不足及空卡，任何 confirm、校方 mutation、外部網路或未知 API 都會使驗收失敗。四組旅程均無頁面 JavaScript 錯誤，頁面沒有超出視窗的水平溢出。

代表截圖：

- [桌面首頁](1280-light-home.png)、[手機深色首頁](320-dark-home.png)
- [320px 課堂](320-dark-classroom.png)、[390px 課堂](390-dark-classroom.png)
- [手機日曆](320-dark-calendar.png)、[精確作業入口](320-light-homework.png)

這些是合成情境截圖，首頁刻意未開啟新增行程權限，作業提交也刻意不可用；不把預覽或操作入口稱為已實際送交校方。

## 審查發現與修正

獨立程式審查本輪補出四個邊界，均已加入正式回歸並包含在上述 2,529 項：

- 末端平台 session 驗證期間若校方重新綁定，`sync`／`courses` 回傳前必須再核對實際來源 revision。
- 新課程索引顯示角色變更時，撤下舊快照、繳交預覽與在途讀取；完整索引的增刪或 metadata 變更也使快取失效。舊索引不能撤掉較新課務，資料未變時不延長 TTL。
- 明確 `TRONCLASS_DISABLED` 必須讓首頁來源正常結束；一般暫時失敗仍可重試。
- 一般助理的校方衍生候選、選取後請求與晚回預覽都屬於原來源壽命；撤權或重綁後不能復活。已送出但結果不明的卡保留查核／取消，不能再次確認舊來源寫入。

前一輪的三個後端撤權時序回歸、混合工作量、原 proof 扣抵及跨分頁保存也持續包含在本次集中檢查。沒有留下已確認的 P0／P1／P2；程式審查不代替 required App 核准。

## 證據如何對應程式

`validation.json` 保存 640 個來源／測試輸入的 SHA-256、73 個測試檔結果、型別入口、lint 規則、驗證範圍與未驗證事項。瀏覽器另各有 `source-manifest.json`：共同課務 545 個 bundle inputs，工作量 156 個。測試前後均逐檔核對，避免程式已改而沿用舊截圖。

共同課務 manifest 的 `sourceHead` 是建置時前置提交，**不是本次尚未提交工作樹的版本聲明**。本次內容以逐檔 SHA-256 識別；最終不可變 GitHub 提交連結由 PR #1129 記錄，發布時另外核對完整 git tree 相同。

## 可重跑指令

使用 repository 指定 Node／pnpm 及依賴，先依正常建置流程準備 shared runtime 與 Next 型別。這輪使用 Node 22.23.5、pnpm 10.28.2、Chromium 158.0.8127.0；未新增產品依賴或修改 lockfile。

從 repository root 執行集中回歸：

```sh
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const report = JSON.parse(readFileSync('docs/evidence/unified-coursework/validation.json', 'utf8'));
const files = report.webTests.suites.map(row => row.file.replace(/^apps\/web\//, ''));
const result = spawnSync('pnpm', ['--filter', 'web', 'exec', 'vitest', 'run', ...files,
  '--maxWorkers=1', '--no-file-parallelism', '--testTimeout=20000'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
NODE
pnpm --filter @campus/shared typecheck
node scripts/ui-design-gate.mjs --base 41ad333fd255d78350bcb2784ac6a5eed5e96707
```

完整 Web 與 focused 必須分別記錄。完整檢查仍使用 `pnpm --filter web typecheck`。重跑 focused 時，用原 `apps/web/tsconfig.json` 作 extends，只把 `files` 設為 `validation.json` 的 `typeScript.focused.entryFiles`（轉成 repository 絕對路徑），`include: []`、`exclude: []`、`incremental: false`；不得放寬原 strict 設定。

安裝 Python Playwright 與可用 Chromium 後，執行兩組瀏覽器檢查：

```sh
python scripts/qa/unified-coursework/check.py
node scripts/qa/coursework-workload/build.mjs
python scripts/qa/coursework-workload/check.py
```

共同課務可透過 `NUNI_BROWSER_NODE`、`NUNI_BROWSER_CHROMIUM` 指定 runtime；工作量可透過 `CHROMIUM_EXECUTABLE` 指定瀏覽器。暫存輸出位於已忽略的 `artifacts/` 子目錄，提交的證據只在本目錄及工作量目錄。

尚未驗證真實校方讀寫、跨裝置 proof／偏好、動態重排、正式通知到達或競品使用成效；這些沒有因本機測試通過而改成已完成。
