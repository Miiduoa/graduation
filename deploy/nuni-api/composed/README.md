# 281 與撤回過濾的 API 發布來源

## 2026-12-14：日期型與週末課表的來源綁定

課表新增單次上課日期與週六、週日支援後，`imports/records.ts`、`imports/types.ts`、`imports/validation.ts`、`timetable/periods.ts` 的內容與既有來源綁定不符。本輪依下述固定來源重建，只更新這四份來源 checksum、實際產出的 tree，以及引用它們的後續 manifest。

經指定版本的只讀授權取得上游 `9de47b4b3492325e430562c37bcad552867162db` 完整 ZIP；3,096 個 tracked blobs、36,542,629 bytes 均逐一核對 authenticated Git tree metadata 的 blob hash、大小與檔案模式。完整 root tree 為 `0dc4e9d6562f2aba622b8a6df02631d8bd425b4d`。由原始 signed payload 與 signature 重建的 commit 物件 hash 精確相符，僅建立該 commit 的 shallow archive，不讀取祖先版本；完整工作樹乾淨，`git fsck --full --strict` 通過。

在第一份獨立 clone 核對並套用 `../source.json` 四份 base patches，確認 patched base tree 後，執行 `prepare.py --checkout <patched-base> --refresh-manifest`。第二份全新 clone 執行相同 base 流程及一般 `prepare.py --checkout <patched-base>`，兩次 composed 結果完全相同。另用兩份全新 clone 執行既有 `build.py --assistant-permissions-candidate --prepare-only`、`build.py --teacher-review-queue-candidate --prepare-only`，均透過 `--assistant-permissions-source` 指定上述完整本機 archive，未修改 builder 或略過來源檢查。

| 階段 | 經實際重建核對的 Git tree |
| --- | --- |
| 四份 base patches 後 | `6776b19a7cea998728469c3091c0ea7c264f6aa3` |
| 三項 overlay 後 | `c65ff1131e3a234e5a98ec48a49862e63b3db357` |
| Composed candidate | `c59d0836f3d0980f004a0368891527957b017d4e` |
| Lost-found candidate／permissions input | `0cc97cd2d05cff358f203ea2da83853d878fae25` |
| Assistant permissions candidate | `c424bbbcfb38067276a278937e06a192e530652b` |
| Teacher review queue candidate | `3096c6d818b5af559b29887a4b22171582b8c53e` |

同步更新 `lost-found`、`assistant-permissions`、`teacher-review-queue` 的來源綁定；`tronclass-account-closure` 與 `agent-awareness` 只更新前置 manifest checksum，既有正式 input tree／migration 限制原樣保留。這兩個正式來源候選未在本輪重建；其 `--verify-only` 僅確認來源 checksum，不能當成正式 runtime checkout 回執。所有 adapter、base／overlay patches、app.ts checksum 與 SQL migrations 均未變更。

資料相容性核對：279 的 `records` 是 JSONB array，沒有將星期限制為一至五的 SQL 欄位或 constraint。`date`／`endDate` 原已存在於傳輸白名單；一般週課的 `personalImportKey` 不變，日期型課程才加入日期，且日期須有效、與星期一致並限於同日。由實際 composed checkout 編譯的同步模組以 strict TypeScript 核對，並驗證兩個不同週日的單次課程不互相去重、重複單次課程仍拒絕、原有週課 key 保留、無效日期／星期／跨日範圍及額外 owner／不同學校輸入仍拒絕。

驗證結果：personal-import-sync／composed 9、lost-found 11、assistant-permissions 9、closure 17、awareness 22、food-ordering 13，共 81 項封裝回歸通過。個人匯入／備份／同步／同步引擎四檔 161 項回歸通過，包含週日日期備份還原與重複還原。此輪完成完整來源物化、一般 prepare 重建及局部編譯／契約測試；未建 Docker image、未執行完整 API suite 或實際 PostgreSQL migration、未部署或核驗正式 ACL。正式發布仍須遵守下方發布前證據與既有來源選擇流程。

## 2026-11-26：匯入備份來源驗證修正

共用匯入備份改用 `PERSONAL_IMPORT_MAX_ID_LENGTH` 後，`imports/backup.ts` 與 `imports/types.ts` 的內容已更新，封裝來源綁定也須一起更新。已先核對固定上游 `9de47b4b3492325e430562c37bcad552867162db` 的完整 Git tree metadata、所用原始 blobs 與四份補丁 checksum，重現既有 base／composed／permissions tree，再重建新的三層來源綁定。

本次 overlay tree 為 `8e98dca58e5072e417a09ebbaabbc331dd21c3ca`，composed candidate tree 為 `4a157f31adafa910d2dda2260b1b307958cd83cf`。對應的 lost-found input 與 assistant-permissions tree 也同步重算，來源見各自的 `source.json`。未下載的上游 blobs 保留其 Git 物件 ID；本次驗證的是完整 tree 結構與來源差異，正式封裝仍使用具備完整 Git objects 與工作樹的一般 prepare 流程。

## 2026-11-07：Agent 單筆行程核對的來源增量

Agent 的單筆行程核對新增可選的 `acknowledged` 裝置同步元資料，對應來源為 `packages/shared/src/imports/sync.ts`。本輪以既有固定上游 commit、四份 checksum 相符的補丁與 base tree，重新執行 `prepare.py --refresh-manifest`；再於另一份獨立乾淨 checkout 執行一般 prepare，兩次產出相同的 candidate tree。

這次 manifest 只有三個值更新：該份 `sync.ts` 的 SHA256、`overlayTree` 與 `candidateTree`。目前 overlay tree 為 `530a378f0b3df9b282805488521e24c0e03daeb4`，candidate tree 為 `83381c1b04e3a603389f562ada17ef11b9d5facf`；完整固定來源見 `source.json`。封裝回歸測試 9／9 通過。這是來源重建紀錄，正式部署仍需完成下列發布前驗證與既有合併閘門。

## 既有 281 發布紀錄

本次範圍固定為 `build.py --imports-candidate`。相較正式映像 `be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2`（OCI revision tree `b0a10ac814cd03fbfb45132566035acce8339f17`），僅六個檔案不同：撤回過濾、281 SQL、匯入型別、餐廳文案及兩個測試檔。**本次不含安全依賴更新**；`--security-candidate` 另案發布，不能宣稱本次是「main 全部 API 修正」。也不含 food-ordering opt-in。

278、279、公開餐廳、課班審核、個人匯入同步與教材穩定游標分頁均已在正式來源。本次唯一新增的 API migration manifest 是 281；不重跑或修改 278／279、不加入缺號 277。280 是既有 BFF 表，並不在 API manifest。正式 DB 狀態來自來源與既有審查推定，發布者仍需安全核對。

`source.json` 綁定每份來源、adapter、patch checksum、overlay tree 與最後 candidate tree。一般重建遇到漂移即停止；只有在已驗證 base 的獨立 checkout 才能執行 `prepare.py --checkout <source> --refresh-manifest`，並審查結果。

建置入口（以下兩個原入口會做本機 Docker build，本次修正作業未執行）：

```sh
python3 deploy/nuni-api/build.py --imports-candidate
python3 deploy/nuni-api/build.py --imports-compatible-rollback
```

低磁碟環境使用 `--prepare-only --output-dir <不存在的目錄>`，只重建、核驗來源或輸出回滾 context，不建映像、不推送、不部署、不套 migration。Fly 遠端 builder、digest 紀錄、migration、兩台機器更新與驗收的完整順序見 [部署與回滾 runbook](RUNBOOK.md)。無參數 builder 仍是歷史 v20，不能用來升級正式 API。

## 遷移與緊急回滾

281 不含 BEGIN／COMMIT，交易由 `database.ts:applyMigration` 擁有：同一 `database.transaction` 內設定 search path、取得 transaction advisory lock、執行 SQL，再寫入 `schema_migrations` 的 ID/checksum，最後由外層提交。任何一步失敗一起回滾。不要裸跑 SQL 取代 runner；建表成功不等於 manifest 已登記。

`rollback-source.json` 與 `Dockerfile.rollback` 固定實際正式 digest／tree；保留原 API 與 278／279，加入與候選相同 checksum 的 281 SQL 至 `/app/apps/api/dist/migrations/`。此包只供緊急相容回滾，DB 不倒退、不刪 280／281 或冪等資料。

負責人已接受：相容回滾會失去撤回過濾，已撤回的本人繳交版本可能重新對其授課老師（含共同授課者）顯示，也可能再次被回饋；此接受範圍不包含其他學生或非成員。隔離驗收若發現超出此授權邊界，停止發布。281 登記後不能直接回原 be815455 digest，必須用事前驗證且記錄 digest 的相容包。

## 發布前證據

須以相同 pinned 來源完成 API typecheck、build、完整既有 suite、真 PostgreSQL migration 原子性與 HTTP 回歸、相容包在新 manifest 下啟動測試。現有 `scripts/verify-nuni-import-api.mjs` 僅允許 loopback 與專用隔離 DB；合成登入不代表正式 Google OAuth 成功。完整點餐測試可明確設定 `ONLINE_ORDERING_ENABLED=true`，正式仍保留既有關閉值。

既有 runtime-grant inventory 的 `BLOCK` 不是 ACL 或 READY 回執；須核對 API 對 281 的 SELECT、BFF 的 SELECT／INSERT 及必要 schema/function privileges。既有 `CAMPUS_COURSE_ACCESS_ENABLED`、`CAMPUS_PERSONAL_IMPORT_SYNC_ENABLED` 及其他線上旗標保留，不因歷史文件重設。
