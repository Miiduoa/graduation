# nuni Web：逐頁響應式與角色情境驗收清冊

來源：`60b044a1fd39c148018ad1464142ebac0450ee5f` 的 Git tree。掃描 `apps/web/src/app/**/page.tsx`（含根頁），每列是一個頁面模板，不將動態參數展開，不包括 API、layout、實際租戶與內容狀態。共 **188** 個模板，包含 **35** 個動態模板。角色分組是排測用途、不是權限判定。

「已有候選 fixture」只代表 repo 中找到可重用的合成腳本或元件，**不代表已在本輪跑過、不是完整路由驗收，更不是正式站登入驗收**。未標註表示這一輪沒對應，並不宣稱全 repo 無測試。這一輪 188 個正式環境頁面都不先填為已驗證。頁首修正及額外合成案例：[PR #1394](https://github.com/Miiduoa/graduation/pull/1394)。

## 批次及通過門檻

1. 訪客：首頁→找校園服務→地圖、餐點及課表公開資訊→返回。驗空結果及載入失敗。
2. 學生：登入/校園身分→今日→課表及作業→助理權限→預覽與逐次確認；用隔離帳號，不送真實作業。
3. 教師：我的工作→課程切換→點名→成績冊→送出前預覽；以空班／長班名／大班列表測試。
4. 店家：申請→待補件→門市→菜單→接單／停單；只用隔離資料，不接受真訂單。
5. 住戶／舍監：公告→報修／查進度→分流→結案；另測非本人房間看不到、換房權限與值班交接。
6. 校方／平台：切校與角色→審核佇列→核對結果→返回；跨校無權限要清空上一校狀態，不把有導覽當有權限。

每組先測 320、375、390、768、1280 px，正常與 200% 字體、明暗色、短橫向視窗和鍵盤操作。比對水平捲動、固定導覽遮住焦點、頁首/按鈕截斷、44px 主操作、HTML 語意與閱讀順序；記錄版本、角色、資料環境、步驟、截圖和修正 PR。匿名正式站可唯讀，登入角色只採可驗證且經授權的測試帳號，不為了驗收開權限或外寫。

- 訪客探索／登入擴充：26
- 公開／登入與帳務入口：27
- 學生／校園日常及帳號：79
- 平台管理：9
- 助理／登入使用者：3
- 店家／店員：6
- 學生／住宿：2
- 校方管理／LMS 管理：20
- 校方工作人員：1
- 舍監／校方：1
- 教師：14

| 路由模板 | 優先角色 | 可重用合成 fixture |
|---|---|---|
| `/` | 訪客探索／登入擴充 | first-value + interface-design |
| `/about` | 公開／登入與帳務入口 | 待對應 |
| `/academics` | 學生／校園日常及帳號 | 待對應 |
| `/account-deletion` | 公開／登入與帳務入口 | 待對應 |
| `/account-deletion/status` | 公開／登入與帳務入口 | 待對應 |
| `/account/sign-in-methods` | 學生／校園日常及帳號 | 待對應 |
| `/achievements` | 學生／校園日常及帳號 | 待對應 |
| `/admin` | 平台管理 | 待對應 |
| `/admin/announcements` | 平台管理 | 待對應 |
| `/admin/course-verifications` | 平台管理 | 待對應 |
| `/admin/login` | 平台管理 | 待對應 |
| `/admin/members` | 平台管理 | 待對應 |
| `/admin/ops` | 平台管理 | 待對應 |
| `/admin/school-review` | 平台管理 | 待對應 |
| `/admin/students` | 平台管理 | 待對應 |
| `/admin/students/[id]` | 平台管理 | 待對應 |
| `/ai-assistant` | 助理／登入使用者 | ai-workspace (對話流程) |
| `/ai-assistant/tasks` | 助理／登入使用者 | 待對應 |
| `/announcements` | 訪客探索／登入擴充 | 待對應 |
| `/announcements/[id]` | 訪客探索／登入擴充 | 待對應 |
| `/appeals` | 學生／校園日常及帳號 | 待對應 |
| `/assignments` | 學生／校園日常及帳號 | 待對應 |
| `/assistant` | 助理／登入使用者 | 待對應 |
| `/auth/account` | 公開／登入與帳務入口 | 待對應 |
| `/auth/account/callback` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/campus` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/class-workspace/[workspaceId]` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/class-workspace/join` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/class-workspace/new` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/google/complete` | 公開／登入與帳務入口 | 待對應 |
| `/auth/platform/link/google` | 公開／登入與帳務入口 | 待對應 |
| `/bus` | 訪客探索／登入擴充 | 待對應 |
| `/bus/registered` | 訪客探索／登入擴充 | 待對應 |
| `/cafeteria` | 訪客探索／登入擴充 | 待對應 |
| `/cafeteria/[id]` | 訪客探索／登入擴充 | 待對應 |
| `/cafeteria/[id]/edit` | 店家／店員 | 待對應 |
| `/cafeteria/[id]/order` | 訪客探索／登入擴充 | 待對應 |
| `/cafeteria/reminders` | 訪客探索／登入擴充 | 待對應 |
| `/calendar` | 學生／校園日常及帳號 | calendar-workspace |
| `/career` | 學生／校園日常及帳號 | 待對應 |
| `/classroom` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/account` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/course/[workspaceId]` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/grades` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/login` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/material-bookmarks` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/review` | 學生／校園日常及帳號 | 待對應 |
| `/classroom/school/[courseId]` | 學生／校園日常及帳號 | 待對應 |
| `/clubs` | 學生／校園日常及帳號 | 待對應 |
| `/clubs/[groupId]` | 學生／校園日常及帳號 | 待對應 |
| `/community` | 學生／校園日常及帳號 | 待對應 |
| `/community/board/[boardId]` | 學生／校園日常及帳號 | 待對應 |
| `/community/me` | 學生／校園日常及帳號 | 待對應 |
| `/community/member/[uid]` | 學生／校園日常及帳號 | 待對應 |
| `/community/post/[postId]` | 學生／校園日常及帳號 | 待對應 |
| `/community/post/new` | 學生／校園日常及帳號 | 待對應 |
| `/community/story/new` | 學生／校園日常及帳號 | 待對應 |
| `/connect` | 學生／校園日常及帳號 | interface-design（實際頁面／合成邊界） |
| `/connect/services` | 學生／校園日常及帳號 | 待對應 |
| `/cookies` | 公開／登入與帳務入口 | 待對應 |
| `/cookies/policy` | 公開／登入與帳務入口 | 待對應 |
| `/course/[courseId]` | 學生／校園日常及帳號 | 待對應 |
| `/course/[courseId]/attendance` | 學生／校園日常及帳號 | 待對應 |
| `/course/[courseId]/discussion` | 學生／校園日常及帳號 | 待對應 |
| `/course/[courseId]/notes` | 學生／校園日常及帳號 | 待對應 |
| `/credit-planner` | 學生／校園日常及帳號 | 待對應 |
| `/credit-planner/review` | 學生／校園日常及帳號 | 待對應 |
| `/demo/account` | 公開／登入與帳務入口 | 待對應 |
| `/demo/oral-exam` | 公開／登入與帳務入口 | 待對應 |
| `/dms` | 學生／校園日常及帳號 | 待對應 |
| `/dms/[conversationId]` | 學生／校園日常及帳號 | 待對應 |
| `/dms/new` | 學生／校園日常及帳號 | 待對應 |
| `/dormitory` | 學生／住宿 | 待對應 |
| `/dormitory/announcements/[schoolId]` | 學生／住宿 | 待對應 |
| `/events` | 訪客探索／登入擴充 | 待對應 |
| `/events/[id]` | 訪客探索／登入擴充 | 待對應 |
| `/explore` | 訪客探索／登入擴充 | 待對應 |
| `/food` | 訪客探索／登入擴充 | 待對應 |
| `/friends` | 學生／校園日常及帳號 | 待對應 |
| `/friends/qr` | 學生／校園日常及帳號 | 待對應 |
| `/grades` | 學生／校園日常及帳號 | 待對應 |
| `/groups` | 學生／校園日常及帳號 | 待對應 |
| `/groups/[groupId]` | 學生／校園日常及帳號 | 待對應 |
| `/groups/[groupId]/club` | 學生／校園日常及帳號 | 待對應 |
| `/groups/[groupId]/club/overview` | 學生／校園日常及帳號 | 待對應 |
| `/groups/course-verification` | 學生／校園日常及帳號 | 待對應 |
| `/health` | 學生／校園日常及帳號 | 待對應 |
| `/hub` | 學生／校園日常及帳號 | 待對應 |
| `/import` | 學生／校園日常及帳號 | 待對應 |
| `/join` | 公開／登入與帳務入口 | 待對應 |
| `/learning` | 學生／校園日常及帳號 | 待對應 |
| `/learning-analytics` | 學生／校園日常及帳號 | 待對應 |
| `/leave` | 學生／校園日常及帳號 | 待對應 |
| `/leave/review` | 學生／校園日常及帳號 | 待對應 |
| `/library` | 學生／校園日常及帳號 | 待對應 |
| `/licenses` | 公開／登入與帳務入口 | 待對應 |
| `/life` | 訪客探索／登入擴充 | interface-design（實際頁面／合成邊界） |
| `/life/services` | 訪客探索／登入擴充 | interface-design（實際頁面／合成邊界） |
| `/lms-admin` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/ai-compliance` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/audit` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/bulk-import` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/courses` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/dashboard` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/export-jobs` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/lti` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/members` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/notify` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/push-logs` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/reports` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/role-matrix` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/wave5` | 校方管理／LMS 管理 | 待對應 |
| `/lms-admin/wave6` | 校方管理／LMS 管理 | 待對應 |
| `/login` | 公開／登入與帳務入口 | 待對應 |
| `/lost-found` | 訪客探索／登入擴充 | 待對應 |
| `/lost-found/[id]` | 訪客探索／登入擴充 | 待對應 |
| `/lost-found/platform` | 訪客探索／登入擴充 | 待對應 |
| `/lost-found/platform/[id]` | 訪客探索／登入擴充 | 待對應 |
| `/lost-found/platform/post` | 訪客探索／登入擴充 | 待對應 |
| `/lost-found/post` | 訪客探索／登入擴充 | 待對應 |
| `/map` | 訪客探索／登入擴充 | campus-spatial；AI 路徑 fixture |
| `/map/accessibility` | 訪客探索／登入擴充 | 待對應 |
| `/me` | 學生／校園日常及帳號 | 待對應 |
| `/me/workspaces` | 學生／校園日常及帳號 | role-workflows（工作入口元件） |
| `/merchant` | 店家／店員 | 待對應 |
| `/merchant/apply` | 店家／店員 | 待對應 |
| `/merchant/counter` | 店家／店員 | 待對應 |
| `/merchant/start` | 店家／店員 | 待對應 |
| `/merchant/workspace` | 店家／店員 | merchant-workspace + role-workflows |
| `/messages` | 學生／校園日常及帳號 | 待對應 |
| `/orders` | 學生／校園日常及帳號 | 待對應 |
| `/orders/[id]/pickup` | 學生／校園日常及帳號 | 待對應 |
| `/print` | 學生／校園日常及帳號 | 待對應 |
| `/privacy` | 公開／登入與帳務入口 | 待對應 |
| `/privacy/manage` | 公開／登入與帳務入口 | 待對應 |
| `/privacy/requests` | 公開／登入與帳務入口 | 待對應 |
| `/profile` | 學生／校園日常及帳號 | 待對應 |
| `/profile/saved` | 學生／校園日常及帳號 | 待對應 |
| `/profile/work` | 學生／校園日常及帳號 | 待對應 |
| `/records` | 學生／校園日常及帳號 | 待對應 |
| `/refunds` | 公開／登入與帳務入口 | 待對應 |
| `/requests` | 學生／校園日常及帳號 | 待對應 |
| `/saved` | 學生／校園日常及帳號 | 待對應 |
| `/school-courses` | 學生／校園日常及帳號 | 待對應 |
| `/school-info` | 訪客探索／登入擴充 | 待對應 |
| `/school-lms` | 學生／校園日常及帳號 | 待對應 |
| `/school-lms/homework/[courseId]/[homeworkId]` | 學生／校園日常及帳號 | 待對應 |
| `/school/account` | 學生／校園日常及帳號 | 待對應 |
| `/school/admin` | 校方管理／LMS 管理 | 待對應 |
| `/school/admin/members` | 校方管理／LMS 管理 | 待對應 |
| `/school/admin/records` | 校方管理／LMS 管理 | 待對應 |
| `/school/admin/review` | 校方管理／LMS 管理 | 待對應 |
| `/school/admin/settings` | 校方管理／LMS 管理 | 待對應 |
| `/search` | 訪客探索／登入擴充 | interface-design（實際頁面／合成邊界） |
| `/services` | 學生／校園日常及帳號 | 待對應 |
| `/settings` | 學生／校園日常及帳號 | 待對應 |
| `/shops` | 訪客探索／登入擴充 | 待對應 |
| `/social` | 學生／校園日常及帳號 | 待對應 |
| `/sso-callback` | 公開／登入與帳務入口 | 待對應 |
| `/staff` | 校方工作人員 | 待對應 |
| `/staff/dorm` | 舍監／校方 | 待對應 |
| `/student-card` | 學生／校園日常及帳號 | 待對應 |
| `/student-card/verify` | 學生／校園日常及帳號 | 待對應 |
| `/study` | 學生／校園日常及帳號 | 待對應 |
| `/support` | 公開／登入與帳務入口 | 待對應 |
| `/teacher` | 教師 | 待對應 |
| `/teacher/appeals` | 教師 | 待對應 |
| `/teacher/attendance` | 教師 | 待對應 |
| `/teacher/content` | 教師 | 待對應 |
| `/teacher/course/[courseId]` | 教師 | 待對應 |
| `/teacher/course/[courseId]/attendance` | 教師 | 待對應 |
| `/teacher/course/[courseId]/gradebook` | 教師 | teacher-gradebook（成績冊元件） |
| `/teacher/course/[courseId]/members` | 教師 | 待對應 |
| `/teacher/course/[courseId]/modules` | 教師 | 待對應 |
| `/teacher/course/[courseId]/question-banks` | 教師 | 待對應 |
| `/teacher/course/[courseId]/quizzes` | 教師 | 待對應 |
| `/teacher/course/[courseId]/rubrics` | 教師 | 待對應 |
| `/teacher/grading` | 教師 | 待對應 |
| `/teacher/requests` | 教師 | 待對應 |
| `/terms` | 公開／登入與帳務入口 | 待對應 |
| `/timetable` | 學生／校園日常及帳號 | Timetable Browser（訪客） |
| `/timetable/s/[token]` | 學生／校園日常及帳號 | 待對應 |
| `/today` | 學生／校園日常及帳號 | 待對應 |
| `/today-v2` | 學生／校園日常及帳號 | 待對應 |
| `/tronclass` | 學生／校園日常及帳號 | 待對應 |
| `/unsubscribe` | 公開／登入與帳務入口 | 待對應 |
| `/unsubscribe/marketing` | 公開／登入與帳務入口 | 待對應 |
| `/wallet` | 學生／校園日常及帳號 | 待對應 |
