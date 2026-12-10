# TronClass 登入沿用已驗證校園身分

日期：2026-12-08（Asia/Taipei）

## 修正的問題

TronClass 校園登入原本只建立平台 session 與 LMS binding。數位學生證、校園會員資料、Firestore 與私密檔案等功能使用另一套 Firebase 校園 session，因此已登入的人仍會遇到「尚未連結學校帳號」。

本輪在既有登入後自動交換校園 session，沿用伺服器保存的 TronClass 連線，不再要求使用者輸入第二次學校密碼。Web 與 App 都在共用 providers 啟動這個流程。

## 身分與權限

`POST /api/tronclass/school-session` 只接受 `expectedRevision`。帳號、學校、角色、來源 subject、學號都由伺服器確認；前端不能提交這些欄位作為授權。

1. 驗證目前平台／Firebase actor 與 binding revision。
2. 使用伺服器解密的 cookie，讀取固定官方來源 `https://tronclass.pu.edu.tw/api/profile`。
3. 核對來源 subject、登入帳號與既有 binding；角色需來自明確的全域 profile 欄位。
4. 在同一 Firestore transaction 建立既有 canonical 校園 UID 的 user、school member、來源對應與有效期 grant。
5. 再次核對 actor／revision，簽發 Firebase custom token；只有確認的學生才有學生證學號 claim。

若校方在 profile 回應輪替 Cookie，先以原 jar 的 compare-and-swap 保存嚴格驗證過的新 jar，只更換加密內容，不延長 binding 期限。不同網域、不同根路徑、歧義或刪除 session 的回應會被拒絕；同 revision 的較舊輪替也不能蓋掉較新的 Cookie。

既有管理員／編輯者權限沿用學校會員資料。學生編輯者仍維持學生身分，不會因公告管理權限失去學生證。教師不會被升為學生或全校管理員。

未知／矛盾角色回傳 `TRONCLASS_CAMPUS_ROLE_UNVERIFIED` 及 `schoolVerified: true`；不能用帳號格式、某門課的角色或預設值核發學生資格。既有非 canonical Firebase UID 也不會被直接移動資料或與另一人合併。

## 有效期與撤銷

| 狀況 | 校園身分行為 |
| --- | --- |
| 校方確認為學生／教師 | 建立最長 24 小時的校園 grant，沿用同一校園 UID |
| 多分頁同時交換 | transaction 保持最新的驗證時間與期限；舊請求不會縮短新 token 的有效期 |
| LMS cookie 到期、retention 清除 cookie binding | 仍可沿用尚未到期、未撤銷的校園 grant |
| 解除連結／替換 binding revision | 同交易撤回對應 grant 與 user/member mirrors |
| 平台帳號永久關閉 | 保留 closed barrier，撤回 grant；私密資料清完後才刪除 grant 指標 |
| 校園 Firebase 帳號刪除 | 清除該 UID 所有 owner grants 與雙向來源對應；不影響其他人 |
| 平台登出／換帳號 | client 清理本 bridge 建立的 session；獨立校園登入沿用原流程 |

每個 token 也保存自己的 `schoolIdentityExpiresAt`。後續續發 grant 不會延長已核發 token 的期限。

Web Admin SDK wrapper、Functions callable／HTTP 入口與 Firestore rules 使用相同 grant 語意。Storage 使用受保護的 user/member mirror，維持每個請求最多讀取兩份 Firestore 文件的限制。client 無法自行建立或更改 mirror。

學生證 QR 及已產生的核對結果會在讀取時再核對 mirror；解除連結後，舊 QR 不再有效。presentation 只保存必要 scope，沒有增加未遮罩學號、登入 cookie 或平台 owner 的公開資料。

## Web／App 恢復流程

兩端共用 controller，依平台 owner、session context 與 binding revision 隔離請求。Firebase 登入／登出依序執行，不能中止的登入在完成後還會核對原 owner；晚到的回覆不會替換新帳號。

恢復中的校園 session 會先完成 claims 分類及 admission，才發布給私密資料讀取元件。平台切換的第一個 render 就會隱藏前一個人的校園 user。Firebase 初始化與校園交換各自維護 loading，避免冷啟動互相等待。

若 cookie binding 已被 retention 刪除，必須透過 server read 取得仍有效的 user mirror 才恢復既有校園登入，不能只憑本機快取或舊 claims 繼續顯示。

## 驗證範圍

本輪測試涵蓋官方 profile 嚴格解析、來源與 UID 衝突、停用會員、transaction 競態、claims／grant／mirror 撤銷、舊學生證、Web 與 App 冷啟動及帳號切換，並使用真正 Firestore／Storage emulators 執行規則。

| 驗證 | 結果 |
| --- | --- |
| Web server／Firebase／學生證，7 suites | 329 項通過 |
| Web auth／providers／bridge，7 suites | 131 項通過 |
| App auth／bridge／client／boundary，6 suites | 69 項通過 |
| Functions session／私密檔案／帳號關閉，7 suites | 173 項通過 |
| 完整 `backend/tests/security-rules.test.js`，真 Firestore／Storage emulator | 695 項通過，0 失敗、0 跳過 |
| Web、App 完整 TypeScript；shared TypeScript 與 CJS build | 通過 |
| 異動 Web／App／shared／Functions 程式 lint | 0 errors；Web 有 5 warnings |
| UI design gate、`git diff --check` | 通過 |

共 1,397 項不重複計數的測試。規則完整回歸也修正了新增 session 核對造成的重複運算與文件讀取上限：同一群組／學校的授權在共同入口驗一次，仍完整核對 grant／binding；學生發文與交作業、教師編輯作業與原子評分更正均有 derived token 的正反向案例。

關鍵測試檔：

- `apps/web/src/lib/server/tronClassSchoolIdentity.test.ts`
- `apps/web/src/lib/server/tronClassSchoolSession.test.ts`
- `apps/web/src/lib/server/tronClassBinding.test.ts`
- `apps/web/src/lib/server/firebaseAdmin.schoolSession.test.ts`
- `apps/web/src/lib/server/studentCard.tronclass.test.ts`
- `apps/web/src/lib/tronClassSchoolSession.test.ts`
- `apps/web/src/components/TronClassSchoolSessionBridge.integration.test.tsx`
- `apps/mobile/src/__tests__/TronClassSchoolSessionAdmission.test.tsx`
- `apps/mobile/src/__tests__/TronClassSchoolSessionBridge.test.tsx`
- `backend/functions/tronClassSchoolSession.test.js`
- `backend/functions/accountDeletion.test.js`
- `backend/tests/security-rules.test.js`

本機沿用已安裝的 Node 24.22.3、Vitest 4.1.12、Jest 29.7.0 與 TypeScript 5.9.3，沒有修改 lockfile。正式 CI 仍須依專案 Node 22.23.5 與 lockfile 驗證。官方 profile 測試使用合成資料；尚未用真實靜宜帳號確認正式 `/api/profile` 的全域角色欄位，也沒有宣稱完成實機或正式發證驗收。

## 發布順序

先部署包含 grant 核對與撤銷的 Firestore／Storage rules、Fly Functions，再發布交換 token 的 Web／BFF 與新版 App。既有獨立學校登入不需要 bridge claims，仍使用原授權流程。

本修正以目前校園登入整合分支為基底，需以獨立差異審查後整合，再對整合後的確切 head 執行完整 CI。登入、權限與規則變更仍遵循既有獨立人工審查與正式發布條件；本機測試成功不代表已上線。

## 後續審查修正與帳號頁一致性

PR #1089 的三個審查問題已補上回歸：

- 刪帳中途清理失敗後，只允許已認證的本人、正確刪帳確認與伺服器既有刪帳中標記共同成立時，通過已撤銷 grant 的清除重試。一般操作仍拒絕失效 grant；最近登入時間、財務與管理責任檢查維持原 handler 的限制。測試經過真正 callable wrapper，涵蓋 grant 已撤銷與已刪除兩種情況。
- 校園 profile writer 在來源省略 `department` 時保留既有系所；來源明確提供字串才更新，新使用者仍使用空字串預設。
- Web 與 App bridge 遵守既有 TronClass 功能開關。關閉時不查詢或交換身分，待 Firebase 初始化完成後清理橋接登入；獨立學校登入仍保留，已在途的交換也不能遲到套用。

Web 與 App 帳號頁原本只讀平台的學校資格申請清單，因此該清單為空時，即使已取得校園登入仍顯示未驗證。現在另顯示同一平台 owner／context 已完成 admission 的校園身分，並將保留的申請表標示為「申請其他學校資格」。未完成 admission、獨立的另一套學校登入、不同 owner／context，以及平台已拒絕的 session 都不能產生這個已連結狀態。這只是顯示已驗證結果，不建立平台資料庫的 membership 或新增管理權限。

本次追加驗證包含帳號頁、過期 session 與切換帳號回歸；Functions 刪帳／grant guard 3 suites 96 項、Web profile／交換 4 suites 105 項通過。瀏覽器 fixture 也明確模擬未確認全域角色的交換結果，並對並行 status 讀取、換帳號與解除連結保留原有邊界。完整 GitHub CI 需在能與最新主線合併的整合候選上執行；功能差異仍保留在 #1089 供獨立審查，候選驗證不取代正式整合版本的檢查。

## 帳號已驗證、校園資格待確認的顯示

官方已核對帳號但尚未確認全域角色時，伺服器會回覆 `403 TRONCLASS_CAMPUS_ROLE_UNVERIFIED` 與 `schoolVerified: true`。原本兩端只保留錯誤碼，帳號頁又只辨識完成 Firebase admission 的身分，因此全域提示雖說已連結，帳號頁仍沒有對應的學校帳號。

Web 與 App 現在只在這個 school-session endpoint 的狀態碼、錯誤碼及嚴格布林旗標三者都符合時，保留一份僅供顯示的帳號驗證結果。缺少旗標、`false`、錯誤狀態碼或其他 endpoint 都不能產生這份結果。原本角色未確認時的派生 session 清除仍會執行。

這份結果只存在記憶體，綁定本次 controller、平台 owner/context 與 binding revision，不保存學校帳號、學號或 token。最長顯示 10 分鐘，且不超過本次已確認的 binding 到期時間；沒有可靠的未來到期時間就不發布。換帳號、暫停驗證、登出、連線異動、重新確認、卸載或到期時同步清除；到期不增加背景重試。同步訂閱者在發布時切換 scope 或卸載，也不能讓舊流程重新掛上肯定提示。

帳號頁沿用既有學校狀態列：已完成 admission 時維持「已連結・已驗證」；只有帳號驗證結果時顯示「學校帳號已連結・已驗證」及「學生／教師資格待確認」。平台申請清單為空不再遮掉這個帳號，其他學校資格的申請仍保留。這份顯示結果不建立 member、grant 或 Firebase admission，也不核發學生證權限。
