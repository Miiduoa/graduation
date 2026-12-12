# nuni：Figma 全頁對照與本輪實作紀錄

2026-12-12，Asia/Taipei。工作分支：`work/figma-complete-20261212`。

本輪已把實作接回現有 Web、原生 App 與共用服務，並保存可重跑的測試、瀏覽器畫面與設計對照。**這份紀錄不代表 298 張 Figma 畫板均已完成驗收，也不代表正式環境已部署。**

## 範圍與版本

- Figma：[nuni](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni)。完整索引共 **298 張畫板、263 組功能保留需求**。
- 本輪直接修改或補上實作驗證的範圍為 **39 張畫板**；其中有些只涵蓋該畫板的一個區塊。其餘 **259 張**保留原始對照，尚未在本輪逐畫面重驗。39 張不等於 39 張完整完成，所有畫板仍須依各自 acceptance 欄位驗收。
- 最終產品程式的本機驗證 commit：`618902474889f69fbe73f30e442cbfa0cb61dbcf`。後續只有證據文件整理。GitHub 透過已授權連接器保存時會產生不同 commit 編號，完整 tree 必須與本機交付版本一致；詳見 [保存方式](persistence.md)。
- 已整合查核時的 main：`8996b4f750ba0cf1ee4b1851696161823dd327a8`，以及 #1142：`33d9269201ae3c8aeeca58831df7fcd47c354ed0`。沒有改動其他候選 PR 的 head。
- [source-hashes.json](source-hashes.json) 記錄相對於上述 main 的產品、測試、部署審閱資產與 QA script 雜湊；證據文件不納入自身雜湊。

## 本輪接上的使用流程

| 範圍 | 實作行為 | 證據與仍有的界線 |
| --- | --- | --- |
| Web 校園帳號登入 | 帳號同意與版本核對、實際登入能力判斷、短效交接、衝突處理、未知結果只查回；Google 與校園登入共用跨分頁協調，避免晚到回應覆蓋目前帳號。 | [校園帳號](../figma-campus-account-20261212/README.md)、[Google 交接](../../../../artifacts/google-login-delivery/README.md)。正式能力開關仍依發布條件開啟。 |
| 校方課表與個人行程 | 使用目前校園帳號與連線版本讀取課表、保留校方原始上課時間、學期篩選、明示未知時間與部分資料；接入現有個人課表，不移除新增、匯入或分享。停留頁面遇到來源到期、登入到期或系統時間校正會隱藏舊資料。 | [Web 課表與工作量](../figma-workload-pickup-20261212/README.md)、[原生課表](../figma-native-timetable-20261212/README.md)。N12 僅課務首頁的課表入口區塊。 |
| 讀書工作量與行事曆 | 統一真實平台與校方作業來源，預覽工作量與排程；衝突、未知來源、已執行回條和本機副本分開處理。 | [工作量與取餐](../figma-workload-pickup-20261212/README.md)。雲端行事曆結果與本機行事曆副本不混稱成功。 |
| 取餐時段 | 依實際可用時段與既有訂單呈現可選範圍、衝突與不可用狀態，保留原訂餐流程。 | 同上；瀏覽器使用合成訂單與時段，沒有送出正式訂單。 |
| AI 首次文字作業提交 | 原文編輯、預覽、指定課程與作業、明確送出；保留空白與換行；校方或平台回條確定後才顯示成功。權限預設關閉，拒絕覆蓋既有本文或附件。 | [作業提交](../figma-assignment-20261212/README.md)。受首次文字提交能力、正式審查與目前權限限制。 |
| 一般作業頁的未知結果復原 | AI 送出後若結果未知，一般作業卡也能找到原始操作；同帳號、校區、工作區、作業和原 token 才可查回。未確認前鎖住再次送出、撤回與檔案操作；讀回真實作業狀態後才解除。 | [作業復原](../figma-assignment-recovery-20261212/README.md)。不把「查不到回條」視為可以重送。 |
| TronClass 草稿接續 | 課務入口、AI 預覽與原作業頁共用明確草稿交接，核對擁有者、校區、連線版本、課程、作業及期限；碰到原稿有差異時提供選擇。 | [交接驗證](../../../../artifacts/tronclass-draft-handoff/browser-results.json)。預覽與切換頁面不會自動上傳或提交。 |
| 教師總覽 | 接上真實課程統計與待辦，先核對身分與角色，讀取完成後再核對；完整保留原申訴功能於 `/teacher/appeals`。 | [教師總覽](../../../../artifacts/teacher-overview/browser-results.json)。部分資料、無資料、失權、切換帳號與校區均有獨立狀態。 |
| 原生 AI 助理與 Google 綁定 | 原生助理接入目前平台 session、校區、雲端同意與真實回條；Account 內 Google 綁定具備開始、完成、取消、未知結果核對與前背景切換保護。 | [原生助理](../figma-native-assistant-20261212/README.md)、[原生 Google 綁定](../figma-native-google-link-20261212/README.md)。原生校園密碼登入尚未接完新的同意契約。 |
| 原生校方測驗 | N16／N17／N18／N36 提供帳號核對、精確校方原頁、離開確認與唯讀查回；校方負責作答與交卷，nuni 僅依正式回條呈現結果。 | [原生測驗](../figma-native-school-exam-20261212/README.md)。尚未通過實際 iOS／Android 與有權限校方測驗環境驗收。 |

## 全頁與功能細節追蹤

- [coverage.csv](coverage.csv)：298 張畫板的可檢視對照，包含本輪觸及範圍、既有來源、實作證據與未驗證界線。
- [coverage-summary.json](coverage-summary.json)：統計口徑與尚未完成的驗收。
- [pages.json](pages.json)：保留原始頁面與欄位文案，另加目前實作欄位；不以歷史設計狀態冒充本輪結果。
- [feature-requirements.json](feature-requirements.json)：263 組需求與來源檔案；來源雜湊／存在性與功能驗收分開記錄。未建立的映射保持明示，不由檔名猜測。

M08、M70、D02、N12 等頁面僅有局部區塊在本輪變更。M166／M167／M168 的即時 Figma 讀取受額度限制，已有原始設計資料及相關實作證據，仍不可宣稱逐畫面 live 對照通過。

## 驗證結果

| 驗證 | 結果 | 口徑 |
| --- | --- | --- |
| Jest／Vitest | **121 個測試檔、4,057 項通過、0 失敗、3 跳過** | [test-results-summary.json](test-results-summary.json) 對每個測試檔選取最新紀錄，重複執行不重複加總；包含既有回歸。不是一次全倉庫測試。 |
| 最新 main 整合 | **228 項通過** | [latest-main-integration-tests.json](latest-main-integration-tests.json)，已包含在上列去重統計；維持每次保護讀取前後的身分、連線與權限核對。 |
| 課表時鐘回歸 | **33 項通過** | [timetable-clock-final.json](../figma-workload-pickup-20261212/timetable-clock-final.json)，包含來源到期、登入到期與時間倒退；已包含於去重總數。 |
| 真實 Chromium 元件與互動檢查 | **95 個記錄情境／流程** | 文字作業 6、校園登入 24、Google 交接 16、草稿接續 10、教師總覽 16、工作量／課表／取餐 15、作業復原 8。各組粒度不同，保留各自原始結果。 |
| Web TypeScript | **strict 通過** | [web-strict-typecheck-result.json](web-strict-typecheck-result.json)，33 個產品入口及其遞迴匯入；不包含全專案測試檔。 |
| 原生 TypeScript | **專案既有設定通過** | [mobile-typecheck-result.json](mobile-typecheck-result.json)，完整原生產品 tsconfig；其 `strict` 為 `false`，不稱為 strict 驗證。 |
| 產品 ESLint | **284 個檔案、0 errors、40 warnings** | [eslint-result.json](eslint-result.json)。Web 200、原生 59、shared 25；使用各 package 自己的設定，保留既有 warning，沒有以停用規則消除錯誤。 |
| Maestro 靜態檢查 | **41 項通過** | [maestro-static-result.json](maestro-static-result.json)。是流程設定檢查，沒有執行裝置或模擬器。 |

瀏覽器測試使用實際產品元件、CSS、鍵盤互動及儲存／執行邏輯，API、帳號與排程等外部邊界使用合成資料。依不同流程涵蓋 320／390／1280／1440 寬度、明暗主題、200% 文字、44px 觸控範圍及零 console／page error；不是每一情境都含所有組合，也不是與正式帳號連線的全站 E2E。

三項跳過的測試需要兩條真實 PostgreSQL 連線，以驗證資料庫競態；現有 PGlite 原子性測試不取代這三項。原生 Jest 使用模組 mock，不替代裝置視覺、WebView、校方登入或真實 Google chooser 驗收。

## 既有功能與分支保留

[preservation.json](preservation.json) 記錄來源存在性查核：

- 相對查核時 main：171／171 個 Web 路由、288／288 個原生檔案均保留。
- 相對本輪原整合基底：183／183 個 Web 路由、293／293 個原生檔案均保留。
- #1155 的 21 個部署、權限與發布相關檔案與整合 main 完全相同。

這證明既有路由與檔案未被刪除，**不能單靠檔案存在就宣稱所有既有功能都已驗收**。產品行為的證據仍以對應測試與畫面紀錄為準。

## 重跑方式

使用專案既有 dependencies，Node 22。個別測試完整清單與 report 路徑見 `test-results-summary.json`，瀏覽器流程的 command 與邊界見各模組 README。

```bash
node node_modules/typescript/bin/tsc --noEmit --incremental false -p scripts/qa/figma-complete-20261212/check-types.tsconfig.json
node scripts/ui-design-gate.mjs --base 8996b4f750ba0cf1ee4b1851696161823dd327a8
```

原生型別檢查在 `apps/mobile` 執行 `node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`。Jest 使用 `--runInBand`；Web Vitest 使用 `--maxWorkers=1`，避免重型驗證競爭記憶體。

## 整合與發布狀態

本輪保存於獨立工作分支，沿用既有「nuni 程式碼現代化」單一主線協調者及 #1147 → #1148 的整合安排。沒有新增重疊 PR、推進候選 PR head、直接合併 main、執行正式資料庫遷移或部署 nuni.tw。

main 合併仍須保留指定 App 5504170 審查及正式 checks。本機結果與獨立工作分支保存不能替代這些條件。後續應依本清單完成餘下畫板驗收、三項真實 PostgreSQL 競態測試、原生帳號同意契約與裝置／校方環境驗證，再由主線協調者整合及發布。
