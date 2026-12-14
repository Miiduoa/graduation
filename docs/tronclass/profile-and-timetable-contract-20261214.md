# TronClass 個人資料與日期課表讀取契約（2026-12-14）

本次修改基底為 `fefe000a438f47af10456973fc4d0f219e2e00d7`。公開資產以匿名 HTTPS 下載，只閱讀原始文字，沒有執行第三方 JavaScript、使用帳密、推測私人課程 ID 或抓取任何學生的私人 API 回應。

## 已找出的資料缺口

個人資料原本主要接受 `{ name }` 型態的系所、班級與年級。校方若回傳字串、`*_name` 或把姓名與聯絡資料放在 `user`，資料就會遺失。新的共用正規化保留校方明確提供的姓名、學號、電子郵件、HTTPS 頭像、系所、年級、班級與學制。學號依然只接受明確的 `user_no`；不會從登入名稱、班級名稱或系所 ID 推算。學校身分的 subject、綁定帳號、角色與權限驗證維持原有條件。

校園身分 relay 原本以未正規化的設定字串比對 Fetch 的最終 URL。單純 origin 設定可被 Fetch 補上 `/`，造成來源驗證失敗。修改僅將設定 URL 用 `new URL(...).href` 正規化，仍比對完整 URL，不放寬 origin、path、query 或 redirect 檢查。

課程讀取原本只保留 `classroom_schedule`，但部署於 PU 的共用 TronClass 程式另有日期課表契約。官方 courseRepository 只有在 `excellentInstructorStudio` 開啟時才要求 `classroom_schedule`；本輪匿名 PU 頁面的該旗標為 `false`。因此，沒有這個欄位不能推出校方沒有上課時間；共用 bundle 有日期課表模組，也不能反過來證明 PU 帳號已啟用該功能。

後續已登入瀏覽器實際讀取 `/api/profile`，確認系所、年級與班級分別為 `department.name`、`grade.name`、`klass.name`；空白 `program.name` 保留未知。抽查一門已選課程時，bulk 補充來源回傳空的 `course_id_timetables`，detail 補充來源的 `classroom_schedule` 為 `null`、`timetables` 為空陣列。上述只證明這兩個補充來源沒有該課的時段，不等同於學生沒有上課。

## 共用日期課表的公開證據鏈與啟用界線

1. PU 公開頁載入的 module loader 有 `./user-time-table`，對應 chunk `9727.544f163b.js`。
2. 其 module `74429` 建立 `conditions.course_date`（`YYYY-MM-DD`）及 `sort_rule: time_table_sort_rule`，透過 courseRepository 讀取課程。UI 使用 `lesson_info_lst[0].lesson_slot_info.name` 判斷是否有課。
3. `24381.0c635568.js` module `924028` 的 `initCoursesWithPage` 把 `conditions`、`page`、`page_size` 和官方一般課程 `fields` 傳給 `POST /api/my-courses`。該選擇器**沒有**列 `lesson_info_lst`；日期課表卻直接使用回應的此屬性，因此本次沿用官方一般 selector，沒有另外猜測 selector 語法。
4. PU 公開頁直接引用的 `46056-bf17f3c8.js` module `29743`，其 `initCourseExtraInfo` 明確讀取每筆 `lesson_info_lst[].lesson_slot_info.start_time` 與 `end_time`。官方卡片把它們取最早開始、最晚結束，存成 `timeSlotRange`。nuni 保留每一筆時段，以免午休或空堂被合成持續上課。

`47485-e4f87a33.js` 的啟動器會先讀取 body 的 `-ng-app`，再從共用 registry 載入對應模組。匿名公開頁實際選用 `user-public-course`；本輪已登入的課程／首頁也未顯示日期課表入口。公開設定中 `calendar_timetable`、`newUserIndexAiTimetable`、`customizeTimetable`、`enableTodayCourse`、`enableTeachingScheduleAndOthers` 為 false，但尚未證明其中任何一項就是 `user-time-table` 的唯一開關。這些證據不能替代實際日期 API 回應。

### nuni 的主要 request / response 契約

主要 request 為 `POST https://tronclass.pu.edu.tw/api/my-courses`；JSON body 使用官方一般課程 selector，加上日期條件及既有分頁參數。既有的非課表課程清單與權限查詢不會新增日期讀取。

| 欄位 | 處理方式 |
| --- | --- |
| `conditions.status` | 保留原清單狀態；不對 `ended` 課程查詢目前日期。 |
| `conditions.course_date` | 台北時間本週一到下週日，共 14 個明確日期。 |
| `conditions.sort_rule` | 使用官方的 `time_table_sort_rule`。 |
| `courses[].id` | 必須在先前已驗證課程清單內；日期回應不能增加可見課程或改寫角色。 |
| `courses[].lesson_info_lst` | 必須是陣列。空陣列可表示該課該日無時段，缺少或異常型態列為不完整。 |
| `lesson_slot_info.start_time/end_time` | 僅接受可驗證的明確時間，缺少結束時間不推算。 |

日期條件回傳的每一個 clock 都綁定該次查詢日期，輸出 `datedMeetings: [{ date, startTime, endTime, location? }]`。不從單日課程推測每週重複，也不把一週讀取擴張成整學期已讀完成。

純 clock 接受嚴格 `HH:mm` 或秒數為零的 `HH:mm:ss`，保留為校方在該日期提供的鐘點。帶完整日期的 timestamp 必須有 `Z` 或明確 offset，轉換為台北時間後日期仍須符合本次查詢。沒有 offset 的完整 timestamp、未知數字格式、跨日或倒置區間、非零秒數及缺少起訖時間皆不猜測。公開程式碼證明欄位名稱與用途，**尚未提供已登入 PU API 的原始時間格式 fixture**；以上是可接受格式的保守白名單，不代表已觀察到所有格式。

`scheduleWindow: { startDate, endDate }` 為 inclusive 的 14 日查詢範圍。完整且空的結果只涵蓋這段範圍；不代表範圍以外沒有課。部分結果亦保留範圍，並附帶錯誤狀態。

## 補充來源與排除的來源

主要日期來源不完整時，最多對 40 門缺少時間的已列課程補取；18 門課不會因這個上限而漏掉補取。主要 14 日來源本身不受 40 門補取上限影響。

| 公開來源 | 已證實的契約 | 本次使用方式 |
| --- | --- | --- |
| `49592.0ad88a29.js` module `588062` | `GET /api/courses/lesson-timetable`，`conditions.course_ids`，回應 `course_id_timetables` 以課程 ID 對應陣列。官方會讀 `day_of_week` 與 `timetable_slot.id`。 | 一次讀取已授權課程 ID。只有回應同時帶有明確日期起訖時刻時才產生日期時段；單純 slot ID 不換算成節次或鐘點。 |
| 同一 chunk 的課程編輯讀取 | 一般 `GET /api/courses/{id}` 的 `fields` 明列 `timetables`。 | 要求 `id,classroom_schedule,timetables`，驗證回應 ID 後才保留補充時間。 |
| `13149-ab088423.js` module `566117` | 單課 `GET /api/courses/{id}/lesson-timetable` 的 rows 使用 `start_time`、`end_time`、`room.room_name`。 | **不呼叫此 endpoint**。`72914-965f4ad4.js` 證明其頁面呼叫受 `deliveryOrg === SHTVU` 限制，不拿它當 PU 必需來源。此模型只用來辨識補充來源中實際出現的明確日期欄位。 |
| `58960.1daf8fad.js` 的舊 `./user-timetable` | `/api/user/classrooms` 依日期範圍與課號讀取；程式使用 `clas_id`、`time_date`、`time_begin`。 | 不接入。只看到開始時間，官方舊 UI 硬編碼的節次表不等於 PU 時段表，不能據此猜結束時間。 |
| `72914-965f4ad4.js` 的 calendar | `/api/calendar-timetables` 可包含日、週、自訂重複規則。 | 不接入。尚未證明 PU 啟用這個來源，亦不能把每個重複規則當作單一或永久週課表。 |

補充來源的完整日期 row 如果實際存在，必須有合法的 `start_time/end_time` 且屬同一台北日期，才會保留到查詢範圍。公開證據尚未證明 PU 的 bulk API 一定回傳這些日期欄位；它若只給 slot ID，結果會保留為不完整，並不聲稱成功取得上課時間。

## 完整性、錯誤與資源限制

學校日期查詢及補取最多使用 12 秒，沿用外層較短的 deadline，每個 request 最長 8 秒、最大 2 MiB，並行最多四個。課程清單已成功時，補取逾時會保留課程並標記 partial。真正 caller abort 與 session 失效仍使整次讀取失敗。

`scheduleReadError` 只回傳固定原因：`unavailable`、`invalid-response`、`timeout`、`course-limit`。不回傳學校原始 error body、credentials 或私人 debug 字串。完整 fallback 成功可解除較早的失敗；未知、錯誤課程、未完成日期或有效資料與錯誤資料混雜時不得報完整空白。

## 來源版本與 SHA-256

取得日期為 2026-12-14，PU 匿名公開頁顯示版本 `1.78.118597-hotfix-v1-78-eefefe8e`。完整 bundles 未加入 Git；以下為可重查的官方公開來源與下載內容指紋。

| 官方 URL | SHA-256 |
| --- | --- |
| https://tronclass.pu.edu.tw/public-course | `ec6a1bd8d645783047f6a1b0f88dbce295d2710977b8caae244d8c5274f26dd1` |
| https://tronclass.pu.edu.tw/static/47485-e4f87a33.js | `17ac532be024dff8a52e1649fa805ee82158c60c7a48521e2c4386a81f234724` |
| https://tronclass.pu.edu.tw/static/runtime~js/main-public-course-e9dcc59d.js | `b1ab26188160701c416c081e8b09e861bf5c92c82d94a45a1669a27e9592ed58` |
| https://tronclass.pu.edu.tw/static/9727.544f163b.js | `d3d1381cb860834d895b4e11c15776b64dd5bbbad60054bca885699bb0fe8771` |
| https://tronclass.pu.edu.tw/static/24381.0c635568.js | `c97496ca8af72d44047a2f9beeee6d0b532c296c89a8cc0cc33be95c2c904a65` |
| https://tronclass.pu.edu.tw/static/46056-bf17f3c8.js | `63272881c1b32c5050f6b734724daccc96f6181e7f1ba1f9b166169b38386923` |
| https://tronclass.pu.edu.tw/static/49592.0ad88a29.js | `e6d9b9396d76a1ba56b9d86bcaf5b15c829b2e9e95f26972ad25c181313a3ff0` |
| https://tronclass.pu.edu.tw/static/13149-ab088423.js | `a23010c11c5f0dfaa88841dbb86c2011c2db06d0e9b13e1335bb868624011f69` |
| https://tronclass.pu.edu.tw/static/72914-965f4ad4.js | `ec0f18dd4da0b05bc656334e0a05306d0e61fe912d34130c288efd398f7d1d77` |
| https://tronclass.pu.edu.tw/static/58960.1daf8fad.js | `54281c6be6971a3aff81738fe7a980456d82d0b694d183da2491c4337741bca6` |

## 驗證界線

本輪以合成資料與 mock transport 測試正常日期資料、台北週界、14 日範圍、分頁、保留分節、UTC/offset 日期核對、未知格式、缺少結束時間、錯誤課程 ID、fallback、時間限制及取消。這些測試驗證 nuni 的資料處理，不是 PU 正式帳號的端到端讀取證明。正式站仍須用已登入的校方頁面與 API 實際回應核對，才能判定特定帳號的課表格式與完整性；不能僅憑通過單元測試聲稱 18 門課的上課時間已恢復。
