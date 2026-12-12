# TronClass 本人課程成績：公開前端契約查核

本次只使用靜宜大學 TronClass 官方公開 JavaScript 的匿名 HTTPS GET，確認學生頁面的課程成績來源及公布條件。沒有登入校方帳號、讀取真人課程成績、呼叫教師成績冊或執行任何校方寫入。這是可重查的官方前端實作證據，不是正式環境或真人帳號的端對端驗收，也不改變提交作業、發布或合併的既有門檻。

## 來源與版本

查核日期：2026-12-06（台灣時間）。版本以實際下載的檔名與原始 bytes 的 SHA-256 固定；未把第三方 bundle 複製到 repository。

| 官方來源 | 定位及用途 | 原始 SHA-256 |
| --- | --- | --- |
| [main-portal-cc072a5a.js](https://tronclass.pu.edu.tw/static/main-portal-cc072a5a.js) | module `703066` 的 GET API；module `783679` 的 `S/gq` 與 `x/RI` 資料模型 | `sha256:9ec7c6600506cccccf1aba9e60cc9f35dc2e7fa3d3d8fd3f04be0dfc59478eef` |
| [47485-e4f87a33.js](https://tronclass.pu.edu.tw/static/47485-e4f87a33.js) | `./student-score` → module `565079` 及其依賴 chunk 清單 | `sha256:17ac532be024dff8a52e1649fa805ee82158c60c7a48521e2c4386a81f234724` |
| [main-public-course-e9dcc59d.js](https://tronclass.pu.edu.tw/static/main-public-course-e9dcc59d.js) | `/static/` 路徑及 chunk ID → hash 對照 | `sha256:b1ab26188160701c416c081e8b09e861bf5c92c82d94a45a1669a27e9592ed58` |
| [79137.cf5b6a1f.js](https://tronclass.pu.edu.tw/static/79137.cf5b6a1f.js) | module `160182`（`ScoreStudentCtrl`）的兩個公布判斷；module `782554` 的本人資料來源 | `sha256:4e729d062911574e3d1cfa2a94dc48dece96a224f9abcc401bb247ea020ee745` |
| [95078.fcfc24e6.js](https://tronclass.pu.edu.tw/static/95078.fcfc24e6.js) | 學生頁共用的課程角色 hidden input 判斷及成績 helper | `sha256:c19786e5ec2a7fe858bfac41f77236a4edb0059ad740238cfad42e63be9ecaad` |
| [99224.622b68bb.js](https://tronclass.pu.edu.tw/static/99224.622b68bb.js) | 上述學生頁的另一個依賴 chunk；未作為公布規則的主要證據 | `sha256:bb01b9b650e2155a020ff261c46b64c58b9a9e417cf9d31656f920eab8b590dd` |

## 已確認的來源契約

| 用途 | 官方 GET 路徑 | 已觀察欄位與用法 |
| --- | --- | --- |
| 本人課程分數 | `/api/course/{courseId}/student-self-score` | 回應 `self_score`；模型包含 `total_score`、`raw_score`、`instructor_score_time`，經 camelize 後成為 `totalScore`、`rawScore`、`instructorScoreTime`。學生 controller 使用相同的 snake_case 欄位。請求不含其他學生 ID。 |
| 課程成績公布設定 | `/api/courses/{courseId}/announce-score-settings` | 回應 `announce_score_settings`，內有兩組獨立的公布類型、時間與已到公布時間旗標。 |

`student-self-score` 的路徑是單數 `course`，設定路徑是複數 `courses`。本實作不嘗試舊文件中未確認的 `/self-score`、`/gradebook` 或 `/grade-items` 備用端點。HTTP、JSON 或來源形狀錯誤會保留為讀取失敗，不轉成成功的空成績。

官方 `displayFinalScore` 與 `displayOriginalScore` 分別依下列規則判斷：

| 類型 | 課程總成績 | 原始成績 |
| --- | --- | --- |
| `immediate_announce` | 可公開 | 可公開 |
| `no_announce` | 未公布 | 未公布 |
| `timed_announce` | 只有 `is_announce_score_time_passed === true` 才可公開 | 只有 `is_announce_raw_score_time_passed === true` 才可公開 |

總成績的類型欄位為 `announce_score_type`，原始成績為 `announce_raw_score_type`。nuni 僅接受明確布林值；字串 `"true"`、數字 `1`、缺欄位或未知類型皆為無法確認。`announce_score_time` 及 `announce_raw_score_time` 不用來自行推算公布，也不根據裝置時間提前顯示。

官方舊 controller 在整份設定不存在時會採寬鬆顯示，且把缺少的原始分數預設為零。本實作保留更嚴格的資料邊界：無法核對公布條件時不顯示分數，缺少分數不造出零分；只有來源明確提供的有限 `number` 才能顯示，真實 `0` 完整保留。文字、數字字串、物件或非有限數值回傳 `unavailable`，不猜測換算方式。

中文介面使用「課程總成績」「原始成績」，對應上述兩個 API 欄位及 controller 名稱。本次未讀取受保護的完整中文 HTML template，這些標籤不是逐字引用校方頁面。也不將 TronClass 課程成績稱為教務系統正式學期成績，不推算及格、不讀班級排名或其他學生資料。

## nuni 的身分與撤回邊界

新的 `course-grades` 動作僅接受課程 ID 與目前綁定版本；平台身分、校方 Cookie 與校方使用者 ID 均由伺服器取得。課程必須存在於目前帳號的課程清單。沿用測驗本人紀錄的學生驗證：

1. 保留 ongoing/upcoming 原始角色欄位的拒絕證據。教師、助教、明示未知角色與矛盾角色皆不得被學生形狀的 HTML 覆蓋。
2. 固定課程 HTML 必須有唯一、有效的 hidden `courseId`，以及值精確為 `True` 的 `enrollment-is-student`。只有完全沒有原始角色欄位的舊版資料可用這條學生驗證路徑。
3. 先讀取公布設定。兩種成績都不可公開時，不呼叫含分數的本人端點。
4. 讀分數後再次讀公布設定、兩個課程角色來源與學生 HTML；最後再次核對綁定版本及平台登入。撤回公布、移出課程、角色變更、換帳號或取消請求都不能回傳先前讀到的分數。

所有讀取沿用既有單次操作的取消訊號與總時間預算。兩個新增校方 GET 各自最多 8 秒、64 KiB，沒有重試替代來源。新的動作使用既有每人每分鐘 15 次的測驗／本人成績讀取額度，不呼叫提交服務或改變任何寫入旗標。

## 回應

`TronClassCourseGradesResult` 僅包含 `source: 'tronclass'`、`schoolId: 'pu'`、`courseId`、`revision`、`fetchedAt` 與 `totalScore` / `rawScore`。兩個分數分別是以下其中之一：

```ts
{ state: 'published', score: number }
{ state: 'unpublished', score: null }
{ state: 'unavailable', score: null }
```

共用 decoder 必須收到呼叫端預期的 `courseId` 與 `revision`，並核對來源、學校、標準 ISO 時間與 state/score 關係。額外的原始回應、學生識別、其他成績列或 Cookie 不屬於這個契約。

## 驗證與限制

回歸測試使用合成資料，涵蓋固定 GET 路徑、來源大小與時間限制、取消、零分、獨立公布、撤回、未知格式、原始角色衝突、身分切換、目前課程與版本，以及 API 認證與讀取限額。既有測驗本人紀錄與課程 HTML 授權測試必須一起通過，避免抽出共用驗證時改變原行為。

公開 bundle 足以支持這個有限的只讀契約，但不是完整校方伺服器 schema，也沒有證明每一種課程評分制度都提供數值。本次不宣稱真人帳號登入、production 設定、正式發布或原生裝置流程已驗收；這些結果需由對應版本的獨立驗證紀錄提供。
