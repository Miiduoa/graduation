# 授課作業待批摘要

`POST /v1/auth/platform/course-access/assignment-review-queue` 接受 `workspaceId`、`schoolId`。服務在同一筆資料庫交易核對帳號、有效工作區成員、課程歸屬與教師審核紀錄後，統計該課程所有未撤回的作業繳交。回應包含工作區、校園、課程 ID、課程版本、首次待批份數與回饋後重新繳交的份數。

從專案根目錄組裝隔離的整合測試候選：

```sh
python3 deploy/nuni-api/build.py --teacher-review-queue-candidate --prepare-only --output-dir /tmp/nuni-grading-candidate
```

此指令從已封存的資料重建含助理權限的基準，加上路由與統計查詢，並比對清單中的來源樹與成品樹。API 測試使用合成帳號與隔離資料庫。將下列驗證檔複製進候選後即可執行：

```sh
cp deploy/nuni-api/teacher-review-queue/assignment-review-queue.integration.test.ts /tmp/nuni-grading-candidate/apps/api/src/course-access/
cd /tmp/nuni-grading-candidate
pnpm --filter @campus/api... install --frozen-lockfile
pnpm --filter @campus/api exec vitest run src/course-access/assignment-review-queue.integration.test.ts
```

正式發布應將同一個增量 patch 疊加到發布當時的完整 API 來源，保留後續平台功能與資料庫遷移，並以該版本重跑測試。服務沿用 `CAMPUS_COURSE_ACCESS_ENABLED`。API 版本尚未提供端點或無法核對時，Agent 會顯示無法核對待批摘要。
