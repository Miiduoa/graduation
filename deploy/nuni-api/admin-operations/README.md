# nuni-api 管理操作擴充：候選補丁

管理頁（`/admin`、`/school/admin`）有幾件事是 API 本來做不到的：關閉的學校開不回來、不能替學校開放店家申請、不能替店家送件、公開表單的合作意向進不了審核清單、校方管理員讀不到自己學校的資料與店家、對方沒登入過就不能先給校方身分；平台管理員也查不到帳號、停用不了整個帳號，平台管理員名單只能改資料庫。本目錄是補上這些的三份 API 補丁。

**狀態：沒有部署。** 沒有建映像、沒有推 registry、沒有跑 migration、沒有套 GRANT、沒有碰任何正式機器。要上線需要擁有者另外的明確同意，並照「啟用順序」逐步做。

在這之前，網頁端的行為不變：管理頁每次載入先問 `GET /v1/auth/platform/ops/capabilities`，現行正式 API 沒有這個端點（404），頁面就不顯示下面任何一個新按鈕。

## 綁定

| 項目                          | 值                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 來源 commit                   | `Miiduoa/nuni-prod@9de47b4b3492325e430562c37bcad552867162db`                                                            |
| 開發與測試所用的基底          | tree `b0a10ac814cd03fbfb45132566035acce8339f17`（來源 commit ＋ `security/patches/0000-production-tree-b0a10ac.patch`） |
| `0001-admin-operations.patch` | 結果 tree `09585e0e08e29541e95492474d124c0189160ec6`，不需要 migration                                                  |
| `0002-school-invites.patch`   | 結果 tree `d2bad117f31963dfe7f45ff3754346ee30793942`，需要 migration `286_platform_school_invites`                      |
| `0003-platform-accounts.patch` | 結果 tree `9f0941809452fb9c9f379cd41a86924256fd8ea2`，需要 migration `291_platform_ops_audit_account_actions`          |
| 候選 tree                     | `9f0941809452fb9c9f379cd41a86924256fd8ea2`                                                                              |
| 現行正式（`currentProduction`） | 映像 `sha256:d9e8a6be…`：授權正式 checkout tree `ce60150a…` ＋ campus-login overlay（288、290、TronClass／Google-link host）——**沒有綁定** |
| 287／289 先上線時（`assignmentStack`） | 上面再加 287、289 與 submit-first（`--campus-login-assignment-candidate`）                                         |

### 為什麼沒有綁定現行正式來源

現行正式的 nuni-api 是授權正式 checkout（tree `ce60150a…`，不在本 repo，只在擁有者的 MacBook）加上 `account-linking` 的 campus-login overlay，映像 `registry.fly.io/nuni-api@sha256:d9e8a6be90064ee02e9d7c779dbf05be809a8469d121a51e8276bde927cc7f0b`。這裡重建不出 `ce60150a…`，也就沒辦法在它上面跑測試。本 repo 唯一能從封存的 nuni-prod 重建的 API 來源是 10 月的 `b0a10ac…`，所以補丁是在那棵 tree 上開發、測試與釘選的。

這代表：

- 候選 tree `9f094180…` **不能直接拿去建正式映像**。它沒有 migration 280–285、288、290 與之後的程式。
- 只上 `0001` 的結果 tree 沒有釘選（`liveStackRelease.candidateTreePinned` 是 `false`）。它要在擁有者那份來源上用 `build.py --admin-operations` 產生，產生時逐項核對輸入、套用與結果（見下一節）。
- 三份補丁依序釘選。`0001` 不需要 migration，可以先單獨上；`0002` 要等 286 與 GRANT；`0003` 是疊在 `0002` 之上做的（上下文含 `0002` 的程式），要等 286、291 與 GRANT。後兩份都不在只上 `0001` 的這次。只上 `0001` 時，API 不會回報 `school-invites`，網頁端也就不會出現「保留身分」。
- 若正式環境已先換成別的映像，`source.json` 的 `currentProduction` 要先改成當時真正在跑的映像與疊法。

## 在現行正式 API 上只上 0001

由下往上疊：

1. 授權正式 checkout，tree `ce60150a…`。
2. campus-login overlay（`account-linking`）：288、290、TronClass／Google-link host。到這裡就是現行正式映像 `sha256:d9e8a6be…`。
3. 只有 287／289 與 submit-first 那一版已經先上線時，再加 `assignment-first-submission`。
4. `0001-admin-operations.patch`。不加 migration。286 屬於 `0002`，不在這次。

```sh
python3 deploy/nuni-api/build.py --campus-login-candidate --admin-operations \
  --campus-login-source <ce60150a checkout> --prepare-only --output-dir <新目錄>
# 287／289 已經上線時，把 --campus-login-candidate 換成 --campus-login-assignment-candidate
```

不帶 `--prepare-only` 時，會在暫存目錄裡 `docker build`。標籤是 `nuni-api:campus-login-admin-ops-candidate`（assignment 版是 `nuni-api:campus-login-assignment-admin-ops-candidate`），`org.opencontainers.image.revision` 是結果 tree。不推 registry、不部署、不跑 migration。`--admin-operations` 只能和這兩個旗標一起用；不帶它時，兩個旗標的行為與輸出都和原本一樣。

`build.py` 疊好 campus-login（或再加 287／289）之後，呼叫 `prepare.py` 的 `apply_on_live_stack()`。任何一項不符就拒絕，訊息以 `STOP` 結尾：

- **輸入**：工作目錄和 index 完全一致，沒有任何未追蹤或被忽略的檔案。288、290（assignment 版另加 287、289）的 sha256 與 `source.json` 相同。沒有任何 `286_` 檔。版本要對：campus-login 版不能有 287／289 或 submit-first，assignment 版一定要有。app.ts 有 TronClass／Google-link host，還沒有 `ops/capabilities`。
- **套用**：0001 的 sha256 必須等於 `source.json`。用 `git apply --index`，不用 `--3way`，也不放寬 context：行號可以位移，內容對不上就拒絕，不會模糊套用。套的是剛核對過校驗碼的那份位元組。套不上就停，不要改補丁，也不要換方法重試。
- **結果**：migration 目錄每個檔案的 sha256 前後完全相同。改到的路徑剛好是 0001 補丁標頭列的 9 個檔。288／290（287／289）仍然不變，app.ts 有 `ops/capabilities`。
- **輸出**：`{inputTree, candidateTree, patches: ["0001"], onAssignment, deploys: false, runsMigrations: false}`。

| 驗證                                                   | 在哪裡                                                   | 證明的事                                                                                                                                                                                                                         |
| ------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin-operations/prepare_test.py`                     | CI                                                       | app.ts 的 5 個 hunk 不靠模糊比對，就套得上 campus-login host 與 assignment host（以 `b0a10ac` 的實際片段拼成）。工作目錄不乾淨、有 286、288／290 漂移或缺少、版本不對、補丁校驗碼漂移、套不上、重複套、補丁帶 migration 都會拒絕。migration 目錄不變。`build.py` 旗標檢查、標籤與 revision。 |
| 本機完整檢查                                           | 本機，不在 CI（見「驗證範圍」）                          | 完整的 0001 套得上「`b0a10ac` ＋ 正式形狀的 host ＋ campus-login」，也套得上再加 287／289 的版本。型別檢查與相關測試的結果和套用前相同。                                                                                    |
| 擁有者的 `--prepare-only`                              | 擁有者的 MacBook，`ce60150a…` 那份來源                   | 0001 套得上真正的正式來源。**只有這裡能證明這件事。** 套不上就停。                                                                                                                                                              |
| `readonly-0001-privileges.mjs`                         | 擁有者的 MacBook，以現行正式映像在本機執行               | 服務角色 `neondb_owner` 有 A 節的 5 項權限。只讀（`BEGIN READ ONLY`，最後 `ROLLBACK`），不 GRANT，不印連線字串。缺任何一項就停，補權限是另一個決定。                                                                        |

**回滾**：把兩台服務機器 `857656ef1e7798`、`d897e35f345428` 一台一台用 `fly machine update <id> -a nuni-api --image <換之前的映像>` 換回去。0001 沒有 migration，也不改資料表結構，所以資料庫不用動，換回去的映像 migration 檔也一樣。這段期間透過新路徑寫進的資料（重新開通的學校、補上的主校區、開放申請的設定、代送的申請、稽核紀錄）都是既有資料表裡的資料列，不倒退。換回去之後，管理頁就不再顯示新按鈕。要不要回滾由擁有者決定。

## API 回報的能力

`GET /v1/auth/platform/ops/capabilities`（任何有效的平台 session）回 `{ "capabilities": [...] }`。每一項真正能不能做，仍由那條路徑自己的權限決定。

| 能力                             | 補丁 | 路徑                                                                                   | 誰能用                               |
| -------------------------------- | ---- | -------------------------------------------------------------------------------------- | ------------------------------------ |
| `school-reopen`                  | 0001 | `POST ops/schools/:tenantId/reopen`                                                    | 平台營運                             |
| `school-detail`                  | 0001 | `GET ops/schools/:tenantId`                                                            | 平台營運；該校的學校管理員           |
| `school-merchants`               | 0001 | `GET ops/schools/:tenantId/merchants`                                                  | 平台營運；該校的學校管理員           |
| `merchant-onboarding`            | 0001 | `GET`／`POST ops/schools/:tenantId/merchant-onboarding`                                | 平台營運（學校已開通時要先進代操作） |
| `merchant-application-on-behalf` | 0001 | `POST ops/merchants/applications/on-behalf`                                            | 平台營運                             |
| `merchant-interest-leads`        | 0001 | `GET ops/merchants` 的 `interest[]`、既有的意向審核路徑                                | 平台營運                             |
| `school-invites`                 | 0002 | `GET`／`POST ops/school-invites`、`POST ops/school-invites/:tenantId/:inviteId/revoke` | 平台營運（同上）；該校的學校管理員   |
| `account-lookup`                 | 0003 | `GET ops/accounts?email=` 或 `?accountId=`                                             | 平台營運                             |
| `account-suspension`             | 0003 | `POST ops/accounts/:platformAccountId/suspend`、`…/reinstate`                          | 平台營運                             |
| `platform-operators`             | 0003 | `GET`／`POST ops/operators`、`POST ops/operators/:platformAccountId/revoke`            | 平台營運                             |

路徑都在 `/v1/auth/platform/` 底下。既有路徑的行為不變。

### 0001 的行為

- **重新開通**：只接受已關閉的學校（否則 409 `SCHOOL_TENANT_REOPEN_STATE_INVALID`），需要 5–1000 字的原因。第一次開放與關閉仍走原本的路徑與判斷。關閉時收回的課班授權不會自動恢復，回應的 `honestyNote` 會講這件事。紀錄沿用「開放學校」，前後狀態是「關閉 → 開通」。
- **讀單一學校與其店家**：只是讀，營運不需要先進代操作。學校職員、別校的管理員、一般帳號都是 403。
- **開放店家申請**：`{ open, note?（最多 400 字）, idempotencyKey }`。學校一個校區都沒有時，開放會先補上「主校區」讓店家有校區可選；校區全部停用時回 409 `FOOD_ONBOARDING_CAMPUS_REQUIRED`；學校關閉中回 409 `FOOD_ONBOARDING_SCHOOL_CLOSED`。回報的 `open` 是「店家現在送不送得出申請」，學校關閉期間一律是 false，設定會留著。
- **代店家送件**：欄位和店家自己送件相同，多一個 `applicantEmail`。那個信箱要已經登入過（否則 404 `MERCHANT_APPLICANT_ACCOUNT_NOT_FOUND`），申請掛在店家自己的帳號底下，之後照原本的流程審核。不受「學校有沒有開放申請」限制，但學校要在服務中、校區要是使用中的。成功回 201，紀錄裡看得到是哪位營運代送的。
- **公開合作意向**：公開表單寫進的是 `merchant_partner_interest`，營運原本讀的是另一張表，所以一直看不到。現在兩邊合併進 `interest[]`；審核結果只寫稽核紀錄，不搬也不改留資那一列。公開表單只有一格聯絡方式，所以 `contactName`、`contactEmail` 其中一個會是空字串。

### 0002 的行為：先保留校方身分

加人需要對方已經有帳號，所以新學校的第一位管理員得先自己登入一次，再有人回頭把他加進去。保留身分把順序倒過來：

- **保留**：`POST ops/school-invites { tenantId, email, role, idempotencyKey }`。權限和直接加人完全一樣。保留 14 天，一所學校同時最多 50 筆。這些情況會拒絕：信箱格式不對（422 `SCHOOL_INVITE_EMAIL_INVALID`）、這個信箱已經有帳號（409 `SCHOOL_INVITE_ACCOUNT_EXISTS`，直接加人就好）、這所學校已經保留了這個信箱（409 `SCHOOL_INVITE_ALREADY_PENDING`）、名額已滿（409 `SCHOOL_INVITE_LIMIT_REACHED`）、學校還沒有管理員卻要保留職員（409 `SCHOOL_FIRST_PERSON_MUST_BE_ADMIN`）、示範校園。
- **查看與取消**：`GET ops/school-invites?tenantId=` 只列還在等、沒過期的。取消過的再取消一次算成功；已生效或過期的回 404 `SCHOOL_INVITE_NOT_FOUND`。
- **生效**：登入成功之後、而且登入方式為這次登入的信箱背書（`email_verified`）時，把保留給這個信箱的身分交給**正在登入的那個帳號**。不會用信箱回頭去找帳號，所以別的帳號就算資料上寫著同一個信箱也拿不到。登入的回應已經帶著新的身分。
- **不生效的情況**：信箱沒被背書、已取消、已過期、這個人在這所學校已經有校方紀錄（不管是使用中、停用或撤銷，那是別人明確做過的決定）、職員身分但學校當下沒有管理員。這些情況保留原樣留著，等下次登入或過期，不會只生效一半。
- **登入不會因此失敗**：生效的處理在登入完成之後才做，任何錯誤都只留一筆不含信箱的警告紀錄。
- **紀錄**：保留與取消會出現在營運與校方的紀錄清單（讀自保留的那一筆）；生效的那一刻寫一筆既有的「加人」，算在當初保留的人名下。稽核表的動作清單沒有改。
- 不寄信。通知對方來登入是保留的人自己的事，網頁端會提示。

### 0003 的行為：查帳號、停用整個帳號、平台管理員名單

- **查帳號**：`GET ops/accounts?email=` 或 `?accountId=pa_…`，兩個擇一（否則 422 `PLATFORM_ACCOUNT_LOOKUP_INVALID`）。只做完全比對：信箱去掉前後空白、不分大小寫，比對主要信箱或任何登入方式註冊時的信箱；沒有前綴或部分比對、沒有列表或分頁，最多 5 筆，舊的在前。停用中與已關閉的帳號也查得到，才能恢復。每筆回 `platformAccountId`、`displayName`、`state`、`email`、`createdAt`、`signInMethods`、`schoolRoles`（學校、角色、狀態）、`isPlatformOperator`、`isSelf`，只有處理一個人需要的欄位，不是匯出。每次查詢對每個結果寫一筆稽核（沒查到寫一筆 `none`），稽核只記查的方式（`email` 或 `id`），不記查了哪個信箱。
- **停用與恢復**：`POST ops/accounts/:id/suspend`、`…/reinstate`，`{ reason（5–1000 字）, idempotencyKey }`。效果和既有的校方停用相同：改狀態、停用時刪掉這個帳號所有平台 session、在 `platform_account_suspensions` 記一筆（`tenant_id` 為 `platform`，`decided_by` 為操作的平台管理員），再寫一筆營運稽核。已經是那個狀態就什麼都不寫、直接回狀態。拒絕：找不到（404 `PLATFORM_ACCOUNT_NOT_FOUND`）、帳號已被本人關閉（409 `PLATFORM_ACCOUNT_ALREADY_CLOSED`）、停用自己（409 `PLATFORM_ACCOUNT_SELF_SUSPEND`）、對方是平台管理員（409 `PLATFORM_ACCOUNT_OPERATOR_SUSPEND`，要先移除管理員身分）。登入方式保留，**沒有任何路徑會刪除帳號或資料**。和校方停用一樣，學校核發的校園 session 不在這次的範圍。
- **平台管理員名單**：`GET ops/operators` 列出使用中的平台管理員（舊的在前）。`POST ops/operators { platformAccountId, reason, idempotencyKey }` 新增：對方要是使用中的帳號，撤銷過的會重新啟用。`POST ops/operators/:id/revoke { reason, idempotencyKey }` 移除：不能移除自己（409 `PLATFORM_OPERATOR_SELF_REVOKE`），也不能移除最後一位（409 `PLATFORM_OPERATOR_LAST_ACTIVE`，先取交易鎖再數）；不是平台管理員回 404 `PLATFORM_OPERATOR_NOT_FOUND`。理由不足 5 字回 422 `PLATFORM_OPERATOR_REASON_REQUIRED`。
- **稽核**：五個新動作 `account-lookup`、`account-suspend`、`account-reinstate`、`operator-grant`、`operator-revoke`，紀錄清單顯示為「查詢帳號」「停用帳號」「恢復帳號」「新增平台管理員」「移除平台管理員」。
- 查詢的信箱放在網址參數裡，上游代理的存取紀錄可能會記下；API 自己的請求紀錄是關的。

## Migration 286 與權限

`286_platform_school_invites.sql`（sha256 `0ac17d80fa6564b0b51030965593ea4a674517f0fbc3da3966f06877dfb8d2e9`）只建一張新表 `platform_school_invites` 與四個索引。不改任何既有資料表，沒有 GRANT、沒有交易控制。正式環境已經跑到 290（288、290），286 是比它小的空號。正式的 migrate 依 id 補缺，不要求連號（見 `assignment-first-submission/migrate-gap-fill.test.mjs`），但現有的一次性 migration 閘門都拒絕 286，所以 `0002` 上線前要另外準備。只上 `0001` 時不跑 286。

`286_runtime_grants.review-only.sql` 是**只供審查**的權限清單，不會被映像、migration 或 `prepare.py` 執行：

- A 節是 `0001` 在既有資料表上新增的動作：讀 `merchant_partner_interest`、讀 `food_merchant_application_history`、寫 `campuses`、寫 `food_merchant_onboarding_policies`。這些表 API 原本只做另一種動作，所以要確認服務用的登入角色有這些權限。
- B 節是 286 新建的表，要在 286 成功之後、由新表的擁有者執行。

測試是用內嵌 PostgreSQL 以超級使用者跑的，**只證明查詢正確，不證明權限足夠**。檔案開頭附了用 `has_table_privilege` 核對的查詢。

## Migration 291 與權限

`291_platform_ops_audit_account_actions.sql`（sha256 `6bc4f2d34c54c7705a76fa871efb3ba1740d3efdbe42d3da5c2911689641b3c1`）只換 `platform_ops_audit.action` 的允許清單（`platform_ops_audit_action_check`），在 272 的 19 個動作後面加上 0003 的 5 個。不建表、不改資料、沒有 GRANT、沒有交易控制，也不需要 TEMP 權限。

換之前先核對，對不上就整支停下、什麼都不改：這條 CHECK 必須存在、形狀必須正好是 `action = ANY (ARRAY[…])`、清單排序後必須正好是 272 的 19 個（多、少、重複、夾帶別的條件都停），而且 `action` 欄位上沒有別的 CHECK。正式資料庫若被手動改過或已經跑過 291，也會停下來交給人看。

`291_runtime_grants.review-only.sql` 同樣**只供審查**：0003 需要的表權限，其中真正新增的是 `platform_operator_assignments` 的 INSERT 與 UPDATE；其餘（停用帳號、刪 session、寫停用紀錄、讀登入方式與校方身分）既有的校方停用與登入大多已經在用。角色名稱是佔位的 `neondb_owner`，實際的服務角色要擁有者確認。

### 相容回滾

286 或 291 套用之後，沒有這些 SQL 的映像在驗證模式下會拒絕啟動。所以套 286（或 291）之前要先準備好相容回滾映像：當時正在服務的映像加上同一份 286（與 291）SQL，資料庫不倒退。`Dockerfile.rollback` 是這個映像的定義，做法與 `agent-awareness/Dockerfile.rollback` 相同；它還沒有被建置過。只上 `0001` 時不需要。

## 準備來源

```sh
# 只核對 source.json、補丁與 SQL 的校驗碼
python3 deploy/nuni-api/admin-operations/prepare.py --verify-only

# 從封存的 nuni-prod 重建測試所用的來源，逐步核對 tree
python3 deploy/nuni-api/admin-operations/prepare.py --source <nuni-prod checkout> --out <新目錄>

# 在現行正式的疊法上只上 0001（見上一節）
python3 deploy/nuni-api/build.py --campus-login-candidate --admin-operations \
  --campus-login-source <ce60150a checkout> --prepare-only --output-dir <新目錄>
```

這三種用法都只在本機產生目錄，不部署、不跑 migration、不推 registry、不建映像。舊的 `prepare.py --production-source` 綁的是已經不在正式的 `6d4a8981…`，現在會直接拒絕，並指向上面的 `build.py`。

## 驗證範圍

在重建出來的 `b0a10ac…` 上、以內嵌 PostgreSQL（PGlite）執行：

- 兩個新的整合測試檔走真的 HTTP 路徑與真的登入流程：`platform-ops-admin-operations.test.ts`（16 項）、`school-invites.test.ts`（14 項），全部通過。
- `@campus/contracts` 的 `platform-ops`、`user-facing-api-error` 測試通過；`@campus/api` 與 `@campus/contracts` 型別檢查通過。
- 文案、設計、來源切片、裝置端 AI 邊界四個檢查通過。錯誤碼文案檢查在套補丁前後都是同樣的 5 項未解決，新增的錯誤碼都有對應文案。
- 新路徑沒登入時回 401，是由上面兩個新測試檔逐條確認的。既有的「所有路徑預設都要登入」檢查在基底上就停在更前面的一條點餐路徑（見下），走不到新路徑。
- `0003`（疊在 `0002` 之上，同樣在 PGlite）：`platform-ops-accounts.test.ts` 22 項走真的 HTTP 與登入，涵蓋每條路徑的 401／403、完全比對、稽核不記信箱、停用後對方 session 失效、各種拒絕與不能移除最後一位；`platform-ops-audit-account-actions-migration.test.ts` 10 項，證明 291 只在 272 的清單上動手，267 的清單、少一個、多一個、重複、已跑過、夾帶別的條件、找不到、另一條 CHECK 都會整支停下。連同 `platform-ops-admin-operations.test.ts`、`school-invites.test.ts`、`app.test.ts`、資料庫與 schema 相關測試共 18 個檔：188 項通過、14 項略過（需要真的 PostgreSQL）、1 項失敗；那 1 項是下表的 `app.test.ts`（`ONLINE_ORDERING_DISABLED`），在基底上一樣失敗。`@campus/api`、`@campus/contracts` 型別檢查通過，錯誤碼文案檢查和套用前一樣是那 5 項。
- 回歸：套完兩份補丁後重跑 52 個測試檔，包含被改動程式的既有測試、登入與帳號、權限矩陣、`app.test.ts`、migration 鏈與 schema 驗證。共 407 項：348 項通過、3 項略過（其中一個檔案需要真的 PostgreSQL）、56 項失敗。失敗的 56 項在未套補丁的基底上以同樣條件重跑，測試名稱與錯誤訊息逐項相同（見下表）。

沒有驗證的：

- 真正的正式來源 `ce60150a…` 上的任何行為。這裡只能用 `b0a10ac` 拼出正式形狀來代替（見下一節），真正的證明是擁有者的 `--prepare-only`。
- 真 PostgreSQL 上多連線同時操作的鎖競態。PGlite 是單連線，測到的是邏輯，不是並行。
- 正式資料庫的角色權限。
- `runtime-grant-matrix.json` 沒有重新產生；它在基底上本來就與來源不一致。

基底上原本就失敗、套補丁後仍然以同樣方式失敗的 56 項，都與本補丁無關：

| 原因                                                         | 項數 | 檔案                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ONLINE_ORDERING_DISABLED`（線上點餐尚未開放）               | 21   | `food-online-payment.test.ts`（17）、`food-merchant-mode-gating.test.ts`（3）、`app.test.ts`（1，「keeps every registered non-public route authenticated by default」停在 `POST /v1/food/quotes`）                                                           |
| 示範資料在分階段升級途中寫入還不存在的 `assignments.unit_id` | 33   | `career-application-purge-planning-migration.test.ts`（17）、`career-outbox-v2-transition-and-suppression-migration.test.ts`（8）、`career-application-purge-execution-expand-migration.test.ts`（7）、`staff-role-seed-respects-staged-schema.test.ts`（1） |
| `SCHOOL_OPS_PROXY_REQUIRED`                                  | 1    | `accounts/school-onboarding-service.test.ts`（「lets an operator open a provisioned tenant…」）                                                                                                                                                              |
| `calendar-service.ts` 有 4 個事件類型沒有註冊                | 1    | `event-governance/producer-event-types-registered.test.ts`                                                                                                                                                                                                   |

52 個檔案一次跑完、機器又同時在跑別的東西時，`app.test.ts`、`auth/endpoint-auth-matrix.test.ts`、`food-refund-merchant-error-semantics.test.ts`、`notifications/notification-delivery-worker.test.ts`、`registration-override-closed-loop-migration.test.ts` 會出現逾時（30 秒的 hook、15 秒的測試）。降低並行數重跑就通過，基底也是一樣。

### 在現行正式的疊法上只上 0001（本機完整檢查，不在 CI）

2026-12-15 在本機做過一次。真正的正式來源 `ce60150a…` 不在這裡，所以用能重建的東西拼出最接近的形狀：

1. 從封存的 nuni-prod 重建 `b0a10ac…`，commit。
2. 換上正式形狀的 host：用 `account-linking` 的 `reconstruct_production_host_app()` 把 assistant 與 lost-found 的 host 行加進真正的 `app.ts`（6574 行），並放進兩者的執行模組讓 import 解得開（不含 282），commit。
3. 跑 `account-linking` 的 `apply_extension()`：加上 288、290 與 TronClass／Google-link host，tree `27779468…`。這是「套 0001 之前」的對照。
4. 跑 `apply_on_live_stack()`：完整的 0001（9 個檔）直接套上，app.ts 的 5 個 hunk 只有行號位移（2 行與 10 行），沒有模糊比對。結果 tree `5bb62838…`。migration 目錄前後逐檔相同（278 個檔，最後兩個是 288、290）。
5. 另外在第 3 步之後加上 `assignment-first-submission`（287、289、submit-first），tree `1e6cc724…`，再套 0001：一樣套得上（位移 2 行與 35 行），結果 tree `906ed4f0…`，migration 目錄前後逐檔相同（280 個檔）。在這份 287／289 版本上用 campus-login 版的參數呼叫，會被拒絕並要求改用 `--campus-login-assignment-candidate`。

接著在每個目錄跑 `pnpm install --frozen-lockfile --filter "@campus/api..." --ignore-scripts`、型別檢查與測試，和套 0001 之前比：

| 項目                                                     | campus-login，套 0001 前 | campus-login，套 0001 後 | 加 287／289，套 0001 後 |
| -------------------------------------------------------- | ------------------------ | ------------------------ | ----------------------- |
| `@campus/api` 型別檢查                                   | 0 個錯誤                 | 0 個錯誤                 | 0 個錯誤（套用前也是 0） |
| `@campus/contracts` 型別檢查                             | 通過                     | 通過                     | 通過                    |
| `platform-ops-admin-operations.test.ts`                  | 還沒有這個檔             | 16 項全部通過            | 跑不了（見下）          |
| 被改動程式的既有測試與相關測試（10 個檔）                | 97 通過、2 失敗          | 97 通過、2 失敗          | 跑不了（見下）          |
| `@campus/contracts` 的 `platform-ops`、`user-facing-api-error` | 377 通過          | 382 通過（多的 5 項是 0001 加的） | 382 通過        |

10 個檔是 `accounts/platform-ops-service`、`accounts/school-onboarding-service`、`food-merchant-onboarding`、`food-refund-merchant-error-semantics`、`food/food-merchant-applicant-account-unavailable`、`merchant-onboarding-reviewer-entrance`、`accounts/platform-password-routes`、`app`、`account-linking/platform-entry-host`、`accounts/school-directory-routes`。2 項失敗在套 0001 前後的測試名稱與錯誤訊息完全相同，就是上表原本就有的 `app.test.ts`（`ONLINE_ORDERING_DISABLED`）與 `school-onboarding-service.test.ts`（`SCHOOL_OPS_PROXY_REQUIRED`）。

加 287／289 的版本在這裡跑不了執行期測試：287、289 是對 `platform_assistant_permissions` 加欄，那張表由 283 建立，而 `b0a10ac` 沒有 283，所以內嵌資料庫在跑 migration 時就失敗了。沒有 0001 的同一份來源也是一樣的錯誤，與 0001 無關。這個版本只驗證了套用、migration 目錄不變、兩個型別檢查與 contracts 測試。

`readonly-0001-privileges.mjs` 在本機一個拋棄式 PostgreSQL 16 上跑過真的查詢：權限齊全時 exit 0；少 UPDATE、少一張表、或用別的角色連線時 exit 2。全程在 `BEGIN READ ONLY` 裡，結束時沒有留下未結束的交易。

這證明的是：0001 套得上「`b0a10ac` ＋ 正式形狀的 host ＋ campus-login（＋ 287／289）」，而且不改變上面這些測試的結果。這**不證明** 0001 套得上 `ce60150a…`，因為 `ce60150a…` 還有 280–285 與之後的程式，這裡沒有。這一點只有擁有者在 MacBook 上跑 `--prepare-only` 才能證明；套不上會在那一步停下，不會建出映像。

## 啟用順序（尚未執行）

缺一步就停。每一步都需要擁有者的明確同意。

1. 唯讀確認兩台服務機器跑的映像：都是 `sha256:d9e8a6be…` 就用 `--campus-login-candidate`；都是已核對過的 287／289 版本就用 `--campus-login-assignment-candidate`。兩台不同或是別的映像就停。
2. 唯讀核對 A 節權限（`readonly-0001-privileges.mjs`）。缺任何一項就停；補權限是另一個決定。
3. 在 `ce60150a…` 來源上跑 `build.py … --admin-operations --prepare-only`，接著在產生的目錄裡跑 API 型別檢查、`platform-ops-admin-operations.test.ts` 與被改動檔案的既有測試。套不上或測試失敗就停。
4. 建映像、推到 registry（不部署）。離線核對：映像裡的 migration 檔與換之前的映像逐檔相同、`dist` 裡有 `ops/capabilities`。
5. 一台一台換映像（`fly machine update <id> --image`），不碰 `8303d0c7191918`，不 `fly deploy`，不跑 migration，不改 env 或開關。
6. 用平台營運帳號開 `/admin`，確認新按鈕出現。
7. `0002` 另案：先建好相容回滾映像、準備好套 286 的一次性程序，再跑 migration 286，接著套 B 節 GRANT，最後換上含 `0002` 的映像。用一個沒登入過的信箱走一次「保留身分 → 對方登入 → 身分生效」。
8. `0003` 另案，在 `0002` 之後（或和 `0002` 一起）：唯讀確認 `platform_ops_audit_action_check` 還是 272 的 19 個動作，唯讀核對 `291_runtime_grants.review-only.sql` 的權限；相容回滾映像要同時帶 286 與 291；跑 migration 291，換上含 `0003` 的映像。用平台管理員查一個測試帳號、停用再恢復，新增再移除一位測試管理員，確認紀錄清單出現這五種動作。
