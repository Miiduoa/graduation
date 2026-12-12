# Figma 接續：TronClass 點名、測驗與入口串接

本輪接續 PR [#1142](https://github.com/Miiduoa/graduation/pull/1142) 的
`725822acd6561af49524efbfcb7e24c0af0aada6`。核對時 main 為
`9e2d9c65afbdc3585c49f40a2eb097c937ae9ff9`，本輪沒有同步 main、開新分支、
更動工作流程或合併規則。沿用 [Figma](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ)
的四個主要入口與服務列樣式；這輪補齊入口到操作的接線，不宣稱整份原生 N13 已實作完成。

## 為什麼需要這輪修正

前一輪已加入原生點名畫面與上層 client，但 Platform 與 Firebase 的實際 HTTP transport
仍只允許舊的動作清單。`attendance`、`attendance-check-in`、`exams` 會在送出 HTTP 前
被分別擋成 `INVALID_REQUEST` 或 `TRONCLASS_INVALID_INPUT`。只 mock 中間 request 的
畫面測試無法發現這個缺口。

本輪新增「公開 client → 真正 transport → fetch 邊界」回歸；修正前四個實際讀取案例
均失敗，修正後同時驗證 URL、method、授權 header、request body 與回執解析。
外部 HTTP 與登入 token 使用合成替身，沒有對正式學校點名或測驗執行操作。

入口另有 scope 不一致：目的地已支援 `student-workspace`，課務、我的與部分學習入口
仍查舊 legacy 開關。新增的三種登入身分與公開入口回歸，在舊 head 有七個案例失敗。
Landing 的入口總數測試也把先前新增的外觀設定算成校園服務，舊 head 原樣即可重現；
現在精確保留 12 個校園服務，另驗證唯一外觀入口能開啟 DeviceSettings。

修前證據：[傳輸 4 fail](evidence/figma-tronclass-entry-closure-20261211/transport-before.txt)、
[入口 7 fail](evidence/figma-tronclass-entry-closure-20261211/entry-before.txt)、
[建置設定 6 fail](evidence/figma-tronclass-entry-closure-20261211/config-before.txt)、
[Landing 計數 1 fail](evidence/figma-tronclass-entry-closure-20261211/landing-before.txt)。
這些是為確認缺陷而執行的修前範圍，最終結果見後方表格。

## 完成的接線

### 真實傳輸與結果

- 兩種 transport 僅補入後端已有的三個動作；動作名稱必須是字串，不能藉陣列 coercion 擴大允許範圍。
- 點名清單與測驗讀取最多重試一次；簽到寫入不自動重送，涵蓋斷線、逾時與 500／502／503／504。
- 四位數點名碼保留開頭的 0；自主簽到不攜帶數字碼。原有 confirmed、課程權限、帳號與 binding revision 核對保留。
- 未取得一致校方回執時維持 unknown；不把回覆遺失當作成功，也不因讀取 pending 自動重送。
- 不加入後端尚未支援的動作，不改寫後端權限與官方測驗作答界線。

### 課務、我的與助理

導向原生工作區的入口統一使用 `student-workspace` scope。課務增加「TronClass 點名」列，
只傳入 `tab=attendance`；登入續接保留此目的地。新增明確的 `tronclass-attendance` 服務，
一般「點名」仍保留 nuni 課程出席入口，不把兩種資料來源混在一起。

工作區未開啟或原生 route 不可用時，保留固定 Web `/tronclass?tab=attendance`。
導覽入口不從使用者文字注入課程、學生或 revision。助理能力表將此服務列為 handoff，
開頁不能被當作已代查出席或完成簽到。整合驗證曾發現新增服務缺能力描述導致助理載入失敗，
已補齊對應並維持完整型別約束，沒有用預設空值掩蓋遺漏。

### App 建置開關

先前 runtime 已讀取 `extra.tronClassWorkspaceEnabled`，但 app.config 沒有產生它。
現在提供 `EXPO_PUBLIC_TRONCLASS_WORKSPACE_ENABLED=true` 的獨立 opt-in，
讓 nuni API 工作區可以在 legacy client 關閉時啟用。保留 repo 既有預設關閉與離線規格：

| DATA 環境值 | WORKSPACE 環境值 | Legacy client | 原生工作區 |
| --- | --- | --- | --- |
| 未設定 | 未設定／false | 關閉 | 關閉 |
| 未設定／空字串／純空白 | true | 關閉 | 開啟 |
| false／其他非空且非精確 true | true | 關閉 | 關閉 |
| true | 未設定／false／true | 開啟 | 開啟 |

`true` 需為原始字串的精確值；沒有放寬 `TRUE` 或前後空白。舊 DATA=true 保留既有 OR 相容性，
要整體離線仍使用 DATA=false。輸入 config.extra 的殘存 true 不能繞過明確停用。
測試直接呼叫 app.config，再將輸出的 extra 餵給真實 runtime helper，涵蓋 development、
preview、production；沒有只用手造旗標模擬建置成功。

本輪沒有改動遠端 EAS 環境、發布設定或正式啟用狀態。一般 release 仍遵守既有 opt-in 政策，
不能把程式接線完成描述成已對正式使用者開啟。

## 最後驗證

環境：Node 22.23.5、pnpm 10.28.2，沿用鎖定依賴，沒有變更 lockfile。
以下計數來自最後完整執行的各組結果，不把修前失敗、修後重跑或獨立審查重複相加。

| 範圍 | 結果 | 證據 |
| --- | --- | --- |
| Native：真實傳輸、點名、測驗、入口、登入續接、建置旗標 | 同一輪 18 個檔案，721 項通過 | [Native 輸出](evidence/figma-tronclass-entry-closure-20261211/mobile-regressions.txt) |
| Web：服務目錄、探索、助理載入、點名 route／權限／傳輸 | 同一輪 8 個檔案，234 項通過 | [Web 輸出](evidence/figma-tronclass-entry-closure-20261211/web-regressions.txt) |
| Shared：服務 catalogue、任務證據與能力表 | 2 個檔案，100 項通過 | [Shared 輸出](evidence/figma-tronclass-entry-closure-20261211/shared-regressions.txt) |
| Mobile／Web／Shared 全案 TypeScript | 三者 exit 0 | [工具結果](evidence/figma-tronclass-entry-closure-20261211/checks.json) |
| 相關 ESLint | 18 檔，0 errors、1 既有 app.config any warning | [輸出](evidence/figma-tronclass-entry-closure-20261211/eslint.txt) |
| UI design gate | 工作樹相對 main 的整合 diff，0 issues | [結果](evidence/figma-tronclass-entry-closure-20261211/ui-gate.json) |
| 格式與來源一致性 | diff whitespace 通過；41 個實作／設定／測試來源指紋 | [來源指紋](evidence/figma-tronclass-entry-closure-20261211/tested-sources.json) |

[逐檔測試結果](evidence/figma-tronclass-entry-closure-20261211/test-results.json)列出實際執行檔案。
Native 包含 66 項真實建置至 runtime 的旗標案例，這些已包含在 721 中；真實傳輸與
nuni client 的 78 項、入口相關 226 項也都是其中子集合，不再額外相加。

Web 型別檢查首輪精準指出能力表遺漏，修正後與其他大型檢查平行執行時曾遭資源終止
（exit 137）；等其餘工作完成後單獨重跑通過。這不是以終止或舊結果充當通過。
Native 與 Web 檢查使用真正的本機應用程式與服務邏輯，外部資料、token、HTTP 邊界使用
合成替身；沒有驗證正式學校資料、真正點名寫入或完整實機操作。

這輪沿用服務列元件與既有樣式，沒有修改共用版型；未重跑前一輪的全部視覺截圖。
獨立程式審查確認傳輸、導覽、旗標相容性與 backend 既有權限相符，該審查不取代 GitHub
指定 App 的核准。

重現方式：Native 輸出最後一行列出 18 個路徑，可在 `apps/mobile` 以
`pnpm exec jest --runInBand --runTestsByPath` 執行；Web 的 8 個路徑見逐檔結果，
在 `apps/web` 以 `pnpm exec vitest run` 執行。Shared 在 repo root 執行：

```sh
node --test packages/shared/tests/assistantServices.test.cjs packages/shared/tests/assistantTaskPlan.test.cjs
```

三個 TypeScript 檢查分別在對應 workspace 執行 `tsc --noEmit --pretty false`，
Web 使用 4 GB Node heap；UI gate 使用 `node scripts/ui-design-gate.mjs --base origin/main`。

## 合併與發佈狀態

本輪是在既有 PR 修正已重現的功能斷點與測試缺陷，實作和測試完成後整批提交一次。
新 head 的必要 CI、CodeQL、指定 App 審查仍需按精確 SHA 查核，舊版本的通過不能替代。
最終合併依使用者既有分工由「nuni 程式碼現代化」協調，不在本輪改動 main 或取消有效檢查。

[舊檢查佇列的查核快照](evidence/figma-tronclass-entry-closure-20261211/superseded-runs.json)
只記錄 2026-12-11 17:24:57（台灣時間）看到的狀態與判斷依據；未執行取消。
快照中的 currentHead 是當時的 `725822ac`，不是本輪後續提交的 head。
處理佇列前必須重新核對，不能依舊快照取消新版本、部署或審查撤回流程。

本輪驗收沒有使用正式學生帳號、實機簽到、外部校方寫入或商店發布；測驗只驗證資料讀取。
既有點名未知結果在 App 冷啟動後不保存，以及 Figma 藍圖尚未完成的其他原生畫面，仍是後續範圍。
