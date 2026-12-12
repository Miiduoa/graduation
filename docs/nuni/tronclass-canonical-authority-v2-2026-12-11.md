# TronClass 統一校園授權 v2

日期：2026-12-11（台灣）。開發基底：`4fb98d4118335535475d32ff64dcda983fdb3a0b`；提交前整合至最新主線 `279cb1aa33d7257edc14b63bf6222a92153945e3`（課程認證與老師申訴後端）。沒有合併衝突。

## 問題與本次範圍

[#1104](https://github.com/Miiduoa/graduation/pull/1104) 的 canonical owner API 已合併，但主線 `handleTronClassSchoolSession` 尚未使用它。原本的 Firestore source/identity 記錄允許第一個寫入者補上 owner，且相同校園 UID 的獨立 Firebase 登入與平台登入互相競爭這個欄位。只修正新的發證程序，也無法讓歷史上缺少 ownership proof 的 token、grant、mirror 或學生證 QR 自動失效。

本次把既有 API 接到實際 Web/App 共用的校園 token 交換程序；沒有建立另一個帳號系統，也沒有依姓名、email 或學號猜測合併平台帳號。`#1119`、`#1123` 的平台入口／Google／課務 UI 是另外的變更，不能用本次測試推論那些 PR 已通過。

## 授權流程

1. 沿用目前登入 transport 驗證 actor，並檢查已綁定的 revision。
2. 從固定校方來源驗證本人 subject、account、全域學生／教師角色。
3. 平台登入以同一個 Platform bearer，或 sealed cookie 與 session context，呼叫 `POST /v1/auth/platform/campus-login/verify-owner`，body 僅含已驗證的 `subject`。只接受精確的 `{ platformAccountId, matched: true }` 且帳號與目前 actor 相同。
4. Firestore transaction 核對 binding、來源對應及既有 member/profile 狀態，寫入 v2 grant 與兩份 mirror。每次發證有不同的 server-only `issuanceId`。
5. 簽署帶有 `schoolIdentityAuthorityVersion: '2'` 的 custom token；簽署後再次核對 binding、actor 及 canonical owner，成功才回傳。
6. 初次 owner lookup 或簽署後檢查若明確回覆 401/403/409，撤銷本次觀察到／本次寫入且 `issuanceId` 仍相同的 grant，並原子移除其 user/member mirror。較新的成功發證、其他 owner 與個人設定不會被遲到失敗覆蓋。暫時性 503 不會被當成已確認的撤權。

這是兩個資料庫之間的當下核對及失敗補償，不是分散式原子交易。對尚未再次交換 token 的既存使用者，持續撤權仍需下述背景事件接線。

## 身分對應與歷史資料

- `_tronClassSchoolIdentities/{uid}` 與 `_tronClassSchoolSubjects/{sourceHash}` 維持 `uid`、`schoolId`、`sourceKey` 一致。
- `platformOwnerKey` 只由 SQL 已確認的 platform actor 建立。獨立的 `firebase:<canonical school uid>` 仍能使用同一校園身分，並保留已存在的平台歸屬。
- 舊記錄沒有平台 owner，或 legacy owner 就是同一平台／同一 canonical Firebase UID 時，才可在證據成立後正規化。
- 既有來源、UID、不同平台 owner、兩份對應彼此矛盾或欄位型別異常，會保持原資料並回傳衝突；不自動選擇勝方或搬移私密資料。這類記錄需要有證據的 reconciliation。
- 平台衍生的 Firebase token 不可再冒充獨立 Firebase owner，繞過原平台的解除連結或關帳範圍。沒有 bridge marker 的普通學校登入保留原行為。

## v2 契約

| 儲存／傳輸位置 | 必要版本 |
| --- | --- |
| 已簽署 Firebase claims | `schoolIdentityAuthorityVersion: '2'` |
| `_tronClassSchoolGrants` | `authorityVersion: '2'` |
| user/member mirror | `authorityVersion: '2'` |
| 私有學生證 presentation | 保留 signed scope 的 `schoolIdentityAuthorityVersion` |

共用 admission、Firebase Admin wrapper、Functions、Firestore rules、Storage rules、Web/App bridge、學生證發放與兌換均遵循相同版本。單獨出現版本欄位也是 bridge marker，不會退回一般登入。舊 token 與舊 QR／兌換 receipt，即使遇到剛更新的 v2 mirror 也無法恢復有效。規則未新增 Firestore 文件讀取；Storage 保留兩份文件上限。

Web/App 收到明確 owner conflict、帳號停用或會員停用時清除派生登入；不清除獨立 Firebase 登入。暫時性服務錯誤仍可重試。

## 本機驗證

使用 Node 22.23.5、pnpm 10.28.2，依既有 lockfile 安裝，未修改依賴或 lockfile。

| 範圍 | 結果 |
| --- | --- |
| Web owner transport、issuer、actor、學生證、Firebase admission、controller、bridge 與帳號呈現 | 9 suites，298 tests 通過 |
| Mobile bridge、admission、NuniWorkspaceScreen | 3 suites，86 tests 通過 |
| Functions school-session／accountDeletion 及相符相關 suite | 3 suites，94 tests 通過 |
| 帳號後端 Node service/routes | 56 tests 通過 |
| 真實 PostgreSQL 17.12 + Fastify 5.10.0 / pg 8.22.0 | 39 tests 通過，0 skipped |
| 真實 Firestore + Storage emulators | 15 個相關案例通過，0 skipped；兩套 rules 編譯通過 |
| Shared 完整 TypeScript、受影響 server/shared 依賴圖 TypeScript | 通過 |
| 修改檔案 ESLint、`git diff --check` | 通過 |

完整 Web TypeScript 在此環境被記憶體限制終止（SIGKILL / exit 137），沒有取得通過結果；聚焦 TypeScript 不取代完整檢查。完整 Next production build 未在本機執行，必須以本 PR 精確 head 的 CI 查核。

PostgreSQL 測試使用臨時 loopback 叢集及既有 CI 固定測試帳密，未接觸正式資料庫。新增帳號鎖競態覆蓋停權、來源憑證撤銷與 session 刪除；新增 Fastify 案例覆蓋 staged／delivered／cancel 及目前 actor 的精確 request body。

Storage emulator 初次受到本環境 HTTP proxy 干擾。本機模擬器程序移除 proxy 並設 `NODE_USE_ENV_PROXY=0` 後，同一組程式與案例通過；沒有修改 rules 來跳過失敗。

## 發布阻擋條件與順序

### 現行 API 來源

主線 [`security/current-base/source.json`](../../deploy/nuni-api/security/current-base/source.json) 記錄正式 API 來源 tree 為 `6d4a898131e24530c7dac9eb70fb36243e825b14`，由另一份 `api-src-a5f9512c` checkout 加 awareness overlay 產生。[`admin-operations/README.md`](../../deploy/nuni-api/admin-operations/README.md) 說明該完整 checkout 不在本 repository。

本輪向 graduation、archived nuni-prod 與先前使用的 nuni-v2／nuni-staging／campus-one-v2 查詢同一 tree，均未取得來源。現有舊 `b0a10ac…` 重建與合成 host 測試不能取代現行 production host、schema、ACL 及 rollback 驗證。`#1119`／`#1123` 的 migration 287 編號與 host patch 也須回到該完整來源核對。

### 尚未接完的持續撤權

現有 migration 284 的 outbox 只涵蓋 platform account `closed`／`deleted` 或 DELETE，未涵蓋暫停及 TronClass credential 撤銷。既有派生 token 在沒有再次交換、沒有 Firestore 撤權事件時，仍可能使用到最長 24 小時期限。本次的 v2 與發證前後檢查沒有消除此背景事件缺口，不能宣稱平台撤權已即時同步所有裝置。

啟用前須依現行正式 schema 完成可重試、可觀測的 suspension／credential revocation 事件，清除對應 grant/mirror，並驗證延遲及恢復語意。暫停不能直接使用永久關帳墓碑，否則恢復帳號後仍可能被鎖住。

### 協調發布

1. 取得上述正式 API 完整來源，核對 migration/checksum manifest、實際 runtime ACL、limiter、來源驗證 key pair 及回滾。
2. 先部署／驗證 canonical owner API，接完並驗證持續撤權事件。此 API 不存在時，新 Web 的平台校園 token 交換會回 503；不得用舊 first-writer 規則補放行。
3. 確認所有 Web instance 能核發 v2，再協調 Functions/shared runtime、Firestore/Storage、Web/App admission 及學生證的版本限制。rolling 期間舊橋接登入需要重新確認；普通獨立學校登入維持。
4. 核對精確 head 的完整 CI、CodeQL、相關裝置測試與指定來源的 merge gate。依 `.github/copilot-instructions.md` 與 `docs/security/merge-governance.md`，authentication/security 變更仍需獨立人工審查；本機或代理審查不能替代。
5. 以授權測試帳號驗證學生／教師官方角色、TronClass 和 Google 共用平台帳號、獨立學校登入、跨裝置、unlink、停權、撤銷及刪帳；確認已發 token、QR 與舊裝置的拒絕結果。

本次未修改正式 flags、schema、金鑰或部署。必要的安全回滾是關閉未完成的 bridge 並保留獨立學校登入，不是重新接受 v1 或略過 canonical owner 檢查。
