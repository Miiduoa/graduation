# TronClass 學生動作與介面（靜宜 tronclass.pu.edu.tw）

來源：2026-12-12 在使用者已登入的 Chrome 中，只讀取 TronClass 自家網頁前端 JS（/static/*.js，共 863 個檔）找出它呼叫的介面與送出的欄位。沒有送出、上傳或修改任何東西。
「已確認」= 在 TronClass 自家網頁程式碼看到完整呼叫與欄位；「只見路徑」= 只看到路徑或名稱，欄位未確認。
所有請求都帶使用者的 TronClass session cookie，同源 JSON。路徑中的 {id} 是數字 ID。

## 1. 作業繳交（已確認）
- 送出或存草稿：`POST /api/course/activities/{activityId}/submissions`
  - body：`{ comment: <HTML 字串，可空>, uploads: [uploadId...], slides: [slideId...], is_draft: <bool>, mode: homework.data.mode || "normal", other_resources: [來源為 LARK 的上傳物件], uploads_in_rich_text: [從 comment 內 <img> 解析出的 upload] }`
  - mode 為 "multiple" 時另加 `multiple_choice_title`。
  - 至少要有 comment、uploads 或 slides 其中之一，前端才允許送出。
  - 回應：`{ submission: {...}, student: {...}, is_announce_score_time_passed, message? }`。錯誤時回 `{ message, errors: { multiple_choice_title?: [...] } }`。
- 更新既有草稿：同一路徑改用 `PUT`，body 多 `submission_id: <draftId>`。`is_draft:false` 即把草稿正式送出。
- 撤回已送出的繳交（回到草稿）：`PUT /api/submissions/{submissionId}/retract`。撤回後前端把 `can_submit_times` 加 1。
- 讀自己的繳交紀錄：`GET /api/activities/{activityId}/students/{userId}/submission_list`（分組作業：`GET /api/activities/{activityId}/groups/{groupId}/submission_list`）。回應 `{ list: [...] }`，含 `is_draft`、`is_redo` 等。
- 老師批改附件：`GET /api/submissions/{id}/marked_attachments`、`/marked_attachments/{attId}`。
- 送出前要看的作業欄位：`submit_by_group`、`group_set_id`、`can_submit_times`、`non_submit_times`、`is_over_submit`、`make_up_record`、`homework.data.mode`、截止時間欄位（由作業 `GET /api/activities/{id}` 讀）。補交另有老師端 `PUT /api/homework/{id}/make-up-homework {closed_time,...}`，代表逾期後只有老師開補交才能交。
- 老師退回重交：老師端 `PUT /api/course/activities/{id}/submission/redo`；學生在 submission_list 會看到 `is_redo`。

## 2. 檔案上傳（已確認，作業附件、討論附件共用）
1. `POST /api/uploads`，body：`{ name, size, parent_type, parent_id, is_scorm, is_wmpkg, source, is_marked_attachment, embed_material_type }`（一般附件 `parent_id:0, is_scorm:false, is_wmpkg:false`）。回應含 `id, upload_url, storage_type, transcoder`。
2. 依 `storage_type` 傳檔：
   - `S3` 且 `transcoder == "WRPC"`：`PUT {upload_url}`，body 為原始檔案，`Content-Type` 用檔案 MIME。
   - `QINIU`：先 `GET /api/uptoken?id={uploadId}`，再對 `{upload_url}/mkblk/{size}`、`/mkfile/{size}` 分段上傳（`Authorization: UpToken ...`）。
   - 其他：`PUT {upload_url}`，body 為 FormData（欄位 `file`）。
3. 只有 S3+WRPC 時：`POST /internal-api/upload/callback/{uploadId}`，body `{ file_key: uploadId }`。
4. 把 uploadId 放進第 1 節的 `uploads` 才算交出。只上傳不等於繳交。
- 其他：`PUT /api/uploads/{id}/uploaded`（notifyUploaded）、`DELETE /api/uploads/{id}`、`PUT /api/uploads/{id} {name}`。

## 3. 測驗與考試（已確認，但見最後「不建議由助理代做」）
- 讀：`GET /api/exams/{id}`、`GET /api/exams/{id}/subjects`、`GET /api/exams/{id}/submissions`、`GET /api/exam/{id}/check-exam-qualification?check_status=...`（IP 限制、點名未到等檢查）。
- 開始作答（發卷）：`GET /api/exams/{id}/distribute` → `{ exam_paper_instance_id, subjects }`。
- 暫存：`POST /api/exams/{id}/submissions/storage`，body 同交卷；已有作答紀錄後改 `PUT /api/exams/submissions/{submissionId}/multiple-subjects`，body `{ exam_paper_instance_id, subjects_answers:[{index, subject_id, parent_id, answer}], play_record, progress }`。讀暫存：`GET .../submissions/storage`。
- 交卷：`POST /api/exams/{id}/submissions`，body `{ exam_paper_instance_id, exam_submission_id|null, subjects:[...], progress:{answered_num,total_subjects}, reason }`。
- 每題答案（collectAnswerData）：單選/是非 `{subject_id, subject_updated_at, answer_option_ids:[id]}`；多選 `answer_option_ids:[...]`；簡答 `{subject_id, answer, attachments}`；填空 `answers`；配對/克漏字/題組遞迴子題。
- 考試另有監考 socket（剩餘時間、離開視窗、切換裝置）與交卷 IP 檢查。
- 課件測驗：`POST /api/courseware-quiz/quiz/{id}/submissions`。影片內測驗：`POST /api/interaction-activities/{id}/submissions`（無 body，建立作答），`PUT /api/interaction-submissions/{id} {subjects}`。

## 4. 問卷（已確認）
- 暫存：`POST /api/questionnaire/{id}/submissions/storage`。送出：`POST /api/questionnaire/{id}/submissions`（body 同暫存格式，`submission_data.subjects` 逐題 `{subject_id, answer|answer_option_ids, attachments}`）。必答題未填前端會擋。

## 5. 討論區（已確認）
- 讀：`GET /api/forum/categories/{categoryId}`、`/is-replied`。
- 發主題：`POST /api/topics`，body `{ title, content(HTML), uploads:[id], category_id }`；編輯 `PUT /api/topics/{id}`；刪除 `DELETE /api/topics/{id}`。
- 回覆：`POST /api/topics/{topicId}/replies`，body `{ content, uploads }`；回覆下留言：`POST /api/replies/{replyId}/comments`，body `{ content, uploads }`；編輯/刪除 `PUT|DELETE /api/replies/{id}`。
- 按讚：`POST|DELETE /api/topics/{id}/likes`、`/api/replies/{id}/likes`。已讀：`POST /api/topics/{id}/read`、`POST /api/topics/{id}/replies/read {display_reply_num}`、`POST|DELETE /api/replies/{id}/read`。
- 活動留言：`POST /api/activities/{id}/comments`、`/comments/{cid}`（PUT/DELETE）、`PUT|DELETE /api/activities/{id}/reply/{rid}`（只見路徑）。

## 6. 已讀、完成度與公告
- 學習活動標記已讀/參加：`POST /api/course/activities-read/{activityId}`（body 依活動，影片類帶觀看區段，欄位未逐一確認）；考試：`POST /api/course/activities-read/exam/{id}`。
- 公告已讀：`POST /api/bulletins/{id}/read`。提醒訊息已讀：`PUT /api/alert/messages/read {ids}`。
- 課程完成度：`POST /api/course/{courseId}/course-completeness`（讀取用 POST）。
- 通知：首頁呼叫 `GET /ntf/users/{userId}/notifications`；標記已讀的路徑在前端沒找到。

## 7. 教材下載
- `GET /api/uploads/reference/{referenceId}/blob`（課程教材）、`GET /api/uploads/{uploadId}/blob`、資料夾 `GET /zip/uploads?upload_ids=...`、多檔 `POST /api/uploads/batch/blob {id}`。下載權限看 `allow_download` 或是否為上傳者。

## 8. 點名
- 網頁版只有老師端點名（開始、結束、名單）。學生答到（數字點名、自助簽到）不在網頁版前端；repo 的 tronClassAttendanceTransport 用 `/api/rollcall/{id}/answer_number_rollcall`、`answer_self_registration_rollcall`，這次沒有在網頁程式碼看到，未重新確認。
- 學生讀自己的點名紀錄：`GET /api/course/{courseId}/student/{userId}/rollcalls`（repo 已用）。

## 9. 其他學生可做的事（只見路徑與名稱）
- 筆記：`POST /api/my-note`、`PUT /api/my-notes/{id}/title|content`、`DELETE /api/my-notes/{id}`、`GET /api/user/my-notes`；`POST|PUT|DELETE /api/notes/{id}`。
- 錯題本：`POST /api/notebooks/{id}/correction-book {subject_id}`、`POST /api/notebooks/{id}/retake`、`/submit`。
- 行事曆：`GET|POST /api/calendar-events`、`PUT|DELETE /api/calendar-events/{id}`。
- 課程評價：`POST /api/course-estimate`、`POST /api/course-estimate-reply`。提問：`POST /api/courses/{id}/ask-question`。投票：`PUT /api/courses/interactions/vote/{id}`。
- 分組檔案：`PUT /api/groups/{id}/upload {uploads}`。釘選課程：`POST /api/user/course/{id}/stick|unstick`。個人資料：`PUT /api/user/nickname|avatar|mobile-phone`。
- 課程內 AI 對話：`GET|POST /api/user/chat {session_id, message}`。

## 給助理開發的提醒
- 網頁每次送出也會打 `statistics.track`（遙測），不是必要步驟。
- 測驗/考試作答、問卷代填、點名代答屬於學生本人要做的事：考試有監考與 IP 檢查，代點名等於代簽到。建議助理只做到「找到、提醒、開啟該頁」，作答與點名留給學生本人。作業繳交則可以由學生確認檔案與內容後送出。
