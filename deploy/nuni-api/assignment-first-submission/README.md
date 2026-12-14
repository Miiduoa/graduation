# 首次作業繳交介面

此候選把 Agent 的「使用者提供文字 → 預覽 → 確認 → 送出 → 讀回本人回執」接到既有作業服務。`submit-first` 是獨立路徑；舊版主機沒有此路徑時，BFF 回報服務尚未接通，絕不回退到會覆寫既有內容的 `/submit`。

## 契約

`GET /v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first` 使用原有 Platform session，驗證目前使用者能查閱該作業後，回傳 `{version: 1, atomicIfUnsubmitted: true, workspaceId, assignmentId}`。此呼叫沒有寫入。

同一路徑的 `POST` 只接受 `{body, idempotencyKey}`。它沿用 `ClassWorkspaceService.submitAssignment` 的有效帳號、學生身分、作業鎖與冪等交易；新增的 `firstOnly` 分支在原有 `SELECT ... FOR UPDATE` 下執行 `INSERT ... ON CONFLICT DO NOTHING`，已有繳交列或已交附件時回 409。原 `/submit` 的手動修改行為保留。首交分支也拒絕已封存課班及過期作業。

BFF 仍先使用 `assignmentFileService.submitFiles` 的持久冪等與附件索引；只有該服務內的文字提交 transport 指向 `/submit-first`。成功後另讀原作業，再由 `hydrateSubmission` 核對本人內容。新權限 `submitAssignment` 預設關閉，須由使用者明確開啟。

## 候選建置

```sh
python3 deploy/nuni-api/assignment-first-submission/prepare.py --verify-only
python3 deploy/nuni-api/assignment-first-submission/prepare.py --source <production-source-checkout> --out <new-build-context>
# 疊在現況正式 campus-login（ce60150a + 288/290 + TronClass/Google-link host）：
python3 deploy/nuni-api/build.py --campus-login-assignment-candidate \
  --campus-login-source /path/to/ce60150a --prepare-only --output-dir /tmp/nuni-assignment
python3 deploy/nuni-api/assignment-first-submission/prepare.py \
  --on-campus-login --source /path/to/ce60150a --out /tmp/nuni-assignment-direct
```

`prepare.py` 先呼叫既有 `security/current-base/prepare.py`，完整驗證其來源、依賴修補與 Node 版本，取得固定 security tree `ce60150ace32def36e1565952e4b63313fb05794`，再新增兩個 API 路徑、原子 INSERT helper，以及 `287_platform_assistant_assignment_permission.sql` 與 `289_platform_assistant_tronclass_permission.sql`（TronClass 代交權限欄位，預設關閉）。既有 283 migration 與其 frozen manifest 不變。來源插入點或 checksum 漂移會中止；腳本不會部署、執行 migration、推送 registry 或修改服務開關。

`--campus-login-assignment-candidate` / `--on-campus-login` 改疊在 campus-login 候選上（與現況正式映像相同：288 checksum `ee03d488…`、290 checksum `0f920ad8…`、host overlay）。組裝後必須仍是這兩份 checksum、只新增 287 與 289，且不得含 286。未加該旗標時仍要求精確 security tree，不能直接疊在 campus-login 結果上。

287／289 登記後的相容回滾是「現況 campus-login 正式 digest（已含 288／290）＋同一份 287 與 289 SQL」，資料庫不倒退。建置時由環境提供 `NUNI_API_PRODUCTION_DIGEST`（64 hex，不要寫成指令裡的固定值）；拒絕 security-only 的舊 digest。一次性 migration 憑證與 2026-12-14 套用 290 相同：`--owner-url-file` 注入，見 [composed/RUNBOOK.md](../composed/RUNBOOK.md) 第 8 節。

287 與 289 會複製到既有 API migrator 讀取的 `apps/api/src/migrations/`，不是只保留在 graduation 儲存庫。成功建置會輸出實際 input/candidate tree。尚未取得完整的現行正式來源 checkout 前，不發布或捏造 candidate tree、部署完成紀錄或線上可用性證明。

## 驗證

`apps/web/src/lib/nuni/assistantV2/assignmentSubmission.atomic.test.ts` 對 pinned 上游方法實際套用本 prepare 的修改，載入真正的 SQL helper 與 API routes，使用獨立 PGlite PostgreSQL 執行交易。涵蓋兩次並行首交只允許一個成功、已有文字和附件保持不變、舊手動修改仍可用、冪等回放不能蓋掉較新內容、權限與截止時間，以及原生 session/輸入欄位檢查。測試只使用合成身分與內容。

```sh
cd apps/web
NUNI_ASSIGNMENT_TEST_PGLITE=<absolute-pglite-module> node ../../node_modules/vitest/vitest.mjs run src/lib/nuni/assistantV2/assignmentSubmission.atomic.test.ts --maxWorkers=1
node ../../node_modules/vitest/vitest.mjs run src/lib/nuni/assistantV2/assignmentSubmission.integration.test.ts src/lib/nuni/assistantV2/assignmentSubmissionAdapter.test.ts --maxWorkers=1
```

SQL 測試不讀取產品的 DATABASE_URL；未指定獨立測試 runtime 時不連線。BFF 整合測試則直接走既有附件服務、SQL index adapter、`createNuniClasses` 與正式 `createAdapter`，包含 12 次上游請求預算、確認前零寫入、帳號/校別/來源變動拒絕、提交後斷線的只讀回復，及未知結果不重送。
