# TronClass 課程身分整合與學生證恢復流程

日期：2026-12-04（Asia/Taipei）

Base：`f066dcff8f753b2c06026ee75cb405a023ef580c`

狀態：已實作並進行本機驗證；尚未部署。這一階段完成課程身分接線與學號核對恢復流程，直接學生登入、統一帳號遷移及校方正式發證仍未完成。

## 產品決策

以學校提供的權威登入作為學生與教師的優先入口，讓 nuni 保存同一個人的帳號及各來源連線。Google 可作為同一帳號的其他登入方式；不能單憑相同 email、姓名或學號字串自動合併帳號。

身分須區分三個範圍：

| 範圍 | 需要的證據 | 用途 |
| --- | --- | --- |
| 帳號本人 | 經驗證的來源、學校及穩定 subject | 登入、帳號綁定與復原 |
| 校園成員資格 | 學校提供的有效學生／教師資格及期限 | 校園服務與可核發的 nuni 憑證 |
| 個別課程角色 | 該課程認證回應的角色與每次操作授權 | 修課、授課、作業及 Agent 功能 |

某門課的教師不等於全校管理員；某門課的學生也不等於已取得校方正式學生證。不同來源暫時離線不應使整個 nuni 帳號失效，來源連線撤銷則必須停止後續資料存取。

## 本輪已完成

### 課程角色來自認證來源

- 新增共用 `TronClassCourseRole` 與 parser，只接受已確認的 `student`／`teacher` 來源值；缺失、未知、未確認的助教代碼及互相矛盾的 `role`／`enroll_role` 回到 `unknown`。
- 角色屬於課程，沒有寫入全域 `campusRole`、學生證 claim 或平台管理權限。
- Scraper 移除缺欄時預設 `student` 的行為。原始欄位缺失時仍省略，保留既有獨立 HTML enrollment 正向核對流程；對外顯示角色則明確是 `unknown`。
- 兩個學生操作授權 gate 同時檢查 `role` 與 `enroll_role`；任一明確非學生值即拒絕，包含矛盾值。沒有用前端傳入的角色授權。

### Web、App、首頁、行事曆與 Agent 使用相同語意

- 課程列顯示「修課學生／授課教師／課程身分待確認」。同一個人可以在不同課程使用不同角色。
- 教師的作業顯示為「授課作業」，保留官方入口，不列為自己的未繳、已繳或逾期作業。
- 未知角色保留內容及來源，不推定個人繳交狀態，也不以空白待辦宣稱已完成所有作業。
- 只有確認為學生的課程進入個人期限與首頁待交計數。
- 新完整課程目錄的角色改變或課程移除會撤回舊課務、快取及編輯器。較舊或不完整目錄不能撤回較新的課務。
- App 會以最新已接受的課務及目錄時間比對回應；即使目錄請求較晚啟動、或使用者已返回課程清單，晚到的舊資料也不能覆寫較新課程與草稿。
- Workspace 的未知角色可進入既有手動核對流程；學生操作仍需後端獨立核對。教師不開啟學生編輯器，角色改變立即撤回舊編輯器。
- Agent 只對明確學生角色提供作業準備建議；教師及未知角色在呼叫準備服務前阻擋自動準備，保留可閱讀內容。過期或矛盾回覆不自動開啟學生編輯器。

### 學號核對的恢復入口

- Web 學生證頁對失效登入提供同校、回到同頁的重新登入；403 保持「資料或成員資格未通過」的真實含義，不保證重登即可恢復資格。
- 驗證入口暫停或查詢失敗時提供正確校方服務／重試，不把學生送到僅供教師使用的表單。
- 停用、刪除或刪除中的帳號不能藉此取得可核對卡片。
- 失敗訊息不會因原 QR 倒數自動關閉；仍保留失焦、切頁及離開畫面的清理。
- QR 用途明列為「nuni 學號核對」。此修改沒有授予正式校方學生證、門禁、圖書館或電子票證效力。

## API 與發布順序

`courses` 與 `sync` 的新 client 請求攜帶 `courseContextVersion: 1`，新後端才回傳額外的 `courseRole`。未帶版本及不支援的版本保留舊格式，不破壞既有嚴格 decoder；其他操作不能夾帶角色／版本作為授權。

1. 先部署接受版本欄位的新 BFF。
2. 再發布新版 App；Web 與 BFF 一起發布。
3. 驗證舊 App 仍能讀取原格式，新 App 正確處理學生、教師、未知角色與撤銷。

**新版 client 不相容於尚未更新的舊 BFF**：舊 BFF 的嚴格輸入會拒絕版本欄位。舊 App 即使能正常連到新 BFF，也需要更新才能取得新角色呈現。伺服器的獨立操作授權不依賴 App 版本。

## 本機驗證

沿用已安裝的 Vitest `4.1.12`、Jest `29.7.0`、TypeScript `5.9.3`，沒有修改 lockfile。環境為 Node `24.22.3`；專案要求 `>=22.23.5 <23`，Functions 另宣告 Jest `^30.5.2`。因此本機結果不能代替依 lockfile 安裝、使用指定 Node／package 工具版本的 CI。

| 驗證範圍 | 結果 |
| --- | --- |
| Web／server／shared 行為：25 個 Vitest 檔 | 1,324 項通過 |
| App client／workspace：2 個 Jest 檔 | 176 項通過 |
| `tronClassScraper.test.js` | 202 項通過 |
| Web、App、shared TypeScript | 通過 |
| 異動 production TS/TSX 與重點測試 ESLint | 0 errors；保留既有 warnings |
| Scraper 與測試的 package ESLint | 0 errors、0 warnings |
| `git diff --check` | 通過 |

上述 1,702 項測試不重複加總各輪執行。涵蓋混合課程角色、來源缺欄／矛盾、未知身分、教師作業、舊回應相容、撤回、跨帳號隔離及學生證恢復；App 的晚到舊目錄與角色變更有正反回歸測試。沒有使用真實校園帳密、送出作業或執行生產發證，也未執行實機驗證或全庫測試。

Web 重現指令（於 `apps/web`）：

```bash
node ../../node_modules/vitest/vitest.mjs run --maxWorkers=3 \
  src/lib/tronClassCourseRole.test.ts \
  src/lib/tronClassCourseworkPresentation.test.ts \
  src/lib/server/tronClassIntegrationSource.test.ts \
  src/lib/server/tronClassIntegrationRoute.test.ts \
  src/lib/server/tronClassAgent.test.ts \
  src/lib/server/signInPuTeacher.test.ts \
  src/lib/server/tronClassCourseEnrollment.test.ts \
  src/lib/server/tronClassPuAuthorization.test.ts \
  src/lib/server/tronClassSubmissionAvailability.test.ts \
  src/lib/server/tronClassPreparationRead.test.ts \
  src/lib/tronClassIntegrationClient.test.ts \
  src/features/tronclass/TronClassWorkspace.test.tsx \
  src/features/tronclass/TronClassWorkspaceSession.test.tsx \
  src/features/nuni/assistant/AssistantTronClassResult.test.tsx \
  src/features/nuni/Assistant.tronclass.test.tsx \
  src/app/student-card/StudentCardPage.test.tsx \
  src/app/student-card/verify/StudentCardCheck.test.tsx \
  src/lib/server/studentCard.test.ts \
  src/components/today/TodaySchoolCoursework.test.tsx \
  src/lib/calendarCourseDeadlines.test.ts \
  src/components/calendar/PersonalCalendar.tronclass.test.tsx \
  src/components/calendar/PersonalCalendar.test.tsx \
  src/components/calendar/PersonalCalendar.dayFlow.test.tsx \
  src/components/calendar/PersonalCalendar.session.test.tsx \
  src/lib/useTronClassCoursework.test.tsx
```

其他重現指令：

```bash
# apps/mobile
node ../../node_modules/jest/bin/jest.js \
  src/__tests__/tronClassIntegration.test.ts \
  src/__tests__/TronClassWorkspaceScreen.test.tsx --runInBand

# backend/functions
node ../../node_modules/jest/bin/jest.js tronClassScraper.test.js --runInBand

# repository root
node scripts/build-functions-shared.cjs
node --max-old-space-size=6144 node_modules/typescript/bin/tsc -p apps/web/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p apps/mobile/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p packages/shared/tsconfig.json --noEmit
git diff --check
```

## 未完成項目與後續實作順序

1. 核實靜宜允許的直接學生登入介面、穩定來源 subject、學生／教師資格欄位及撤銷方式，再接到現有校園登入流程。現有教師 TronClass adapter 不代表學生登入已完成。
2. 依 [ADR 0004](../adr/0004-campus-first-identity-and-data.md) 整理 Firebase 校園帳號、nuni 平台帳號及 LMS binding，完成可回復的同人綁定與碰撞測試。不能因帳號名稱相同即合併。
3. 以真實授權測試環境驗證課程、作業狀態、公告及教材的端到端流程，再依來源能力增加其他讀取。
4. 交作業、公告發布、成績異動等分別新增明確操作授權、確認、重試及來源回執；不以登入成功直接打開所有寫入。
5. 從權威有效成員資格核發 nuni 的校園身分憑證。若要支援正式校方學生證及其服務，另外完成發行、驗證、撤銷與校方介面。

## 官方資料與判讀

- [靜宜玩課雲 Q&A](https://tdcenter.pu.edu.tw/p/406-1061-45102,r1105.php?Lang=zh-tw)：使用校園帳密；請假、補登點名等仍存在不同系統邊界。因此不把 TronClass 當成全部校務資料。
- [TronClass 平台說明](https://www.tronclass.com/platform.html)：公布單一登入及系統整合能力。這不足以證實靜宜租戶已提供可供 nuni 使用的第三方登入或完整 API；本輪沒有宣稱此介面已取得。
- [靜宜學生證服務](https://c026.pu.edu.tw/p/405-1059-23263,c3533.php?Lang=zh-tw)：正式學生證有獨立掛失、補發與離校失效流程。登入或課程角色不代替發證與有效性管理。

## 整合與審查狀態

- 開發過程已納入最新 main `f066dcff8f753b2c06026ee75cb405a023ef580c` 的課務請求撤回測試。
- 建立 PR 時需核對相鄰 PR #969（native workspace 回歸測試）及 #972（Web scoped sync boundary）；未擅自帶入尚未合併的其他分支。
- 這一輪涉及授權判斷與個人資料呈現，仍須指定版本 CI 與獨立人工審查。AI review 及本機測試不代替該審查，也不構成生產登入／發證完成證據。
