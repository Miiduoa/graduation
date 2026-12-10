# 靜宜 TronClass 點名公開前端契約（2026-12-11）

本次以匿名 HTTPS GET 讀取靜宜 TronClass 的公開課程頁及其實際載入的 JavaScript，確認點名使用 **rollcall** 路徑。未登入、未讀取真人點名資料、未建立教師點名，也未替任何人簽到。這份文件提供官方前端的來源證據；測試中依此建立的資料是合成 fixture，不能稱為真人回應或正式環境驗收。

原有 `/api/courses/{id}/attendance` 等路徑的 404 只證明那些路徑失敗，不能推論整個 TronClass 沒有點名 API。舊版 `tcFetchAttendance()` 直接回傳空陣列也不能證明使用者沒有點名紀錄。

## 來源、版本與重查方式

公開入口：[https://tronclass.pu.edu.tw/public-course](https://tronclass.pu.edu.tw/public-course)。取得時間為台灣時間 2026-12-11；HTML 版本為 `1.78.118597-hotfix-v1-78-eefefe8e`。先讀 HTML 的 script 清單，再依公開 module loader 與 runtime 中的 chunk 對照載入 rollcall、user-time-table 模組，沒有猜測私人課程 ID。

| 官方公開資源 | 定位與用途 | 原始 bytes 的 SHA-256 |
| --- | --- | --- |
| [47485-e4f87a33.js](https://tronclass.pu.edu.tw/static/47485-e4f87a33.js) | `./rollcall` 與 `./user-time-table` 的依賴清單 | `17ac532be024dff8a52e1649fa805ee82158c60c7a48521e2c4386a81f234724` |
| [main-public-course-e9dcc59d.js](https://tronclass.pu.edu.tw/static/runtime~js/main-public-course-e9dcc59d.js) | runtime `.u` 將 chunk ID 對應至檔名 | `b1ab26188160701c416c081e8b09e861bf5c92c82d94a45a1669a27e9592ed58` |
| [71196.5077b7df.js](https://tronclass.pu.edu.tw/static/71196.5077b7df.js) | module `866230`：點名服務；`926483`：本人歷史 | `c2f5ede1c5469b08d4d9cb47474f0c3078738f9f601fa7687c93db059c0a92d6` |
| [9727.544f163b.js](https://tronclass.pu.edu.tw/static/9727.544f163b.js) | module `74429`：課表點名讀取與狀態；`644559`：學生輸入；`866230`：同一點名服務 | `d3d1381cb860834d895b4e11c15776b64dd5bbbad60054bca885699bb0fe8771` |
| [28605.fa92e51e.js](https://tronclass.pu.edu.tw/static/28605.fa92e51e.js) | module `427373`：課程清單、點名明細與成績 API | `f46bae80bf5aa7d4e3be37e963b97cb2243c17bd37e6e9b29f2fb000d431d377` |
| [85489.5300ac04.js](https://tronclass.pu.edu.tw/static/85489.5300ac04.js) | module `886681`：教師建立、編輯與啟動 | `4c89eb3320ebb69f23cfe56cd43d5141625e34f70c3d7da410c9349c29b20483` |

完整第三方 bundles 不存入 repository。雜湊只能定位本次讀取的程式版本，不能證明登入後端點允許目前帳號操作。

## 學生當日點名與本人狀態

### 讀取

module `866230` 的 `getTimeTableRollcalls` 使用：

```text
GET /api/timetable_rollcalls
query: course_ids = 所選課程 ID 陣列, rollcall_date = YYYY-MM-DD
```

module `74429` 消費 `response.data.rollcalls`，逐筆以 `row.course.id` 對照課程；再從 `row.student_rollcalls` 尋找 `student_id` 等於登入頁面本人 ID 的列。BFF 應由綁定取得本人 ID，並先驗證目前帳號的課程歸屬，不接受前端傳入任意學生 ID 或來源 URL。

| 來源欄位 | 官方 client 已觀察到的使用方式 | nuni 所需處理 |
| --- | --- | --- |
| envelope `rollcalls` | 點名陣列 | 缺欄位、錯型別及讀取失敗不能當成空清單 |
| `id` | 簽到、啟動與讀回所用場次 ID | 驗證正整數，依同課程來源列定位，不接受只憑使用者輸入的 ID |
| `course.id` | 對照目前課程 | 拒絕錯課列；未證實頂層 `course_id` 可替代 |
| `status` | 點名場次狀態，已觀察 `in_progress`、`finished` | 不把未知或缺值推定為進行中 |
| `type` | 已觀察 `self_registration`、`another`，服務另辨識多種模式 | 只啟用已實作且已辨識的模式 |
| `is_number` | truthy 時辨識數字點名；課表將 `another` 加此旗標轉為 `number` | 不以缺少旗標推定模式；嚴格型別要求屬 nuni 的驗證策略 |
| `is_radar` | 模式 helper 優先辨識雷達點名 | 不把雷達當成一般數字或自主報到 |
| `end_time` | 倒數時計使用；有值時按 UTC 解析 | 缺值不等於已結束；格式錯誤不能放行；學校的場次狀態仍須重新讀取 |
| `rollcall_time` | 點名時間顯示 | 保留來源時間，不能改稱本人的簽到時間 |
| `student_rollcalls` | 從中找到本人列 | 只投影本人狀態；不向學生端傳出同學清單 |
| 本人列 `student_id` | 與登入者 ID 比對 | 必須對應目前綁定；重複、缺少或錯型別不能視為本人已簽到 |
| 本人列 `status` | `on_call` 顯示已簽到；`absent` 搭配場次狀態判斷是否可簽到 | 保留未知；不能把缺列當成 absent 或 on_call |

官方的學生狀態判斷為：場次 `in_progress` 且本人 `absent` 才顯示待簽到；本人 `on_call` 顯示已簽到；場次 `finished` 且本人 `absent` 顯示缺席。其餘情況不產生上述結果。這些是 client 的顯示判斷，不能取代伺服器權限檢查。

### 日期與截止時間

module `74429` 的預設查詢日期來自 `moment(ServerDate.now()).utc().format('YYYY-MM-DD')`。日期篩選器接受嚴格的 `YYYY-MM-DD`。**官方預設使用 UTC 日期**；台灣凌晨 00:00–07:59 與台灣當日日期不同。公開 client 尚不能證明伺服器將 `rollcall_date` 視為哪個時區的日期，不能擅自寫成「校方 API 一律使用台灣日期」。

`end_time` 倒數以 `moment.utc(end_time)` 減去伺服器校時後的現在。教師 client 在時間到且場次仍進行時會呼叫停止端點；學生不能因此獲得教師的停止權限。沒有 `end_time` 時官方不顯示倒數，這不是推定無限有效的依據；送出前仍須取得目前場次狀態。

### 自主報到、數字點名

module `866230` 的 `answerRollcall` 明確列出兩種寫入：

| 模式 | 官方方法與路徑 | JSON 本文 |
| --- | --- | --- |
| 自主報到 `self_registration` | `PUT /api/rollcall/{id}/answer_self_registration_rollcall` | `{}` |
| 數字點名 `number` | `PUT /api/rollcall/{id}/answer_number_rollcall` | `{ "numberCode": "0123" }`，此處為合成範例 |

官方學生輸入元件初始化四個輸入格、只接受數字，再串成字串，因此 nuni 採四位十進位字串並保留開頭的零。這兩條 Web 呼叫沒有加 `deviceId`、GPS 或任意學生 ID；不應從第三方腳本加入偽造裝置或定位欄位。

官方這個公開版本還有以來源 `number_code` 在前端比對輸入的程式。nuni 不依賴該欄位，不回傳、記錄或自行填入教師點名碼；只能送出本人主動輸入的四位碼，讓校方驗證。來源仍可能包含已移除或未啟用的舊分支，不能以這段 JavaScript 證明目前伺服器一定回傳點名碼。

簽到後，官方學生元件發出課程更新事件並重新取得課表點名資料。nuni 應比對同綁定、同課程、同場次與本人列；HTTP 2xx 只能表示請求獲得回應，不能單獨作為已確認的本人點名紀錄。讀回未取得、逾時、狀態未知或綁定改變時，保留待核對狀態，先重新讀取原場次，不自動再次 PUT。明確的錯碼或上游限流錯誤也不得自動換碼重試。

## 本人歷史與教師來源的區別

module `926483` 的學生本人歷史：

```text
GET /api/course/{courseId}/student/{boundStudentId}/rollcalls?page=1&page_size=10
```

來源取 `rollcalls`；已觀察使用 `title`、`student_rollcall_id`、`status`、`student_status`、`student_status_detail`、`scored`。此處 `status` 是較細的學生考勤值，例如 `on_call_fine`、`on_call_arrive_late`；它與課表回應外層的場次 `status` 不同。此端點有分頁參數，不能將單頁冒稱完整學期紀錄。

同日再次核對相同版本的 module `926483`，確認以下界線：

- 官方這條讀取固定要求 `page=1&page_size=10`，並未在該回應路徑消費可靠的總頁數或下一頁標記。`page_size` 是請求值，不能據此證明上游實際總筆數或一定只回傳十筆。
- PU／CITYU 分支對已回傳陣列按 `title` 升冪排序；沒有伺服器排序參數可證明第一頁就是最新資料。因此未來若實作有限範圍的歷史，應標示第一頁，不稱為「最近十筆」。
- `title` 可是一般文字。官方只有在日期解析成功時才改寫顯示名稱；該歷史流程沒有使用獨立的簽到時間，不能由名稱推造本人簽到時間或時區。
- `student_rollcall_id` 是個別學生紀錄識別碼，尚無證據可與當日場次 `rollcall.id` 相等或互換。不能靠相同數字、名稱或日期推定未知寫入已完成。
- `scored` 在官方以 truthy 方式篩選；細項考勤值與缺席折算另有設定。未確認完整來源與計分規則前，單頁資料不足以計算學期出席率或總缺席次數。

module `427373` 另有 `GET /api/course/{courseId}/rollcalls`（`rollcalls` envelope）、`GET /api/rollcall/{id}/student_rollcalls`（含 `student_rollcalls` 的場次物件）、`GET /api/course/{courseId}/rollcall-score`。這些方法也服務教師畫面；存在路徑不等於學生應取得全班資料或教師權限。本人簽到應使用已確認的本人課表來源與本人投影。

## 教師操作的公開程式證據

module `886681` 的新增表單依模式設定 payload 後呼叫 `POST /api/course/{courseId}/rollcall`。成功回應取 `id`，接續 `POST /api/rollcall/{id}/start-rollcall`。兩步不是原子操作，逾時不能盲目重建，否則可能形成重複場次。

| 場景 | 已觀察行為 |
| --- | --- |
| 基本建立 | `comment`、`scored`、`student_rollcalls`，一般模式帶格式化 `title`；學生列為 `student_id` 與 `student_rollcall_status` |
| 數字點名 | `status: in_progress`、`is_number: true`、四位 `number_code`、`default_rollcall_status: absent`；有時間限制才帶 UTC `end_time` |
| 自主報到 | `status: in_progress`、`type: self_registration`、`default_rollcall_status: absent`；同樣可帶 `end_time` |
| 停止課表點名 | `PUT /api/rollcall/{id}/stop_time_table_rollcall` |
| 編輯場次與學生狀態 | `PUT /api/rollcall/{id}`，表單使用 `status: finished` 與學生狀態清單，因此不能當成無副作用的單欄位修改 |
| 自主報到選項 | 教師表單僅在 `showSelfRegistration` 為真時加入選項；尚未取得該服務設定的完整授權來源 |

上述僅支持實作後續教師能力的契約研究。沒有教師登入、課程教師角色、全班名單、建立後讀回或服務開通的線上驗證；學生流程不得自動呼叫這些操作。

## 本輪證據能支持與不能支持的結論

可以確認：靜宜公開部署有點名讀取、本人狀態、數字簽到與自主報到的 Web client 路徑；舊文件把 attendance 路徑失敗推成整體功能不存在，是錯誤推論。

仍未確認：登入後實際 response 的完整型別、Cookie／CSRF 行為、所有學校版本、所有點名方式、日期查詢的服務端時區語意，以及一次真人簽到與教師端紀錄一致的結果。QR、雷達、藍牙或裝置驗證未從本次來源取得完整合法提交契約，不能以數字點名的成功推定它們也已完成。

官方 [點名 FAQ](https://support.tronclass.com/tw/question/interaction/) 描述既有 App 點名操作與雷達距離。靜宜 [玩課雲 Q&A](https://tdcenter.pu.edu.tw/p/406-1061-45102,r1105.php?Lang=zh-tw) 說明玩課雲點名紀錄每日凌晨同步校內點名系統；因此 TronClass 讀回確認與 E 校園同步完成是不同事件。
