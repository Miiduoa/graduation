# 站內連結盤點

掃描 apps/web/src 的正式程式碼，共 403 筆導航路徑、170 個頁面／端點；未列例外的不存在路由 0 筆。

按來源及目標推定主要角色，共用入口歸學生；這不是權限驗證。包含共用課務設定 webPath、next.config redirects、啟用時的 legacy rewrites 與 public 靜態檔。legacy 端點僅代表既有路由契約，不保證未啟用 legacy 時可用。

本次沒有能確認的錯字或改名斷鏈，因此沒有修改產品入口。僅因變數名稱含 path／url 的非導航常數不再納入；目前沒有需要保留的外部端點例外。

靜態分析從 href、明確設定欄位及導航呼叫的完整表達式遞迴解析條件式、邏輯式、模板、拼接與同作用域變數；動態值獨佔路徑段時以佔位值比對。未知計算、循環引用與無法判定的動態後綴另列未知，不判斷斷鏈。執行期 API／使用者資料提供的完整網址、任意跨檔函式計算結果不在靜態證明範圍，亦未驗證每筆動態資源存在或角色授權。

重建：`EXPO_NO_DOTENV=1 DOTENV_CONFIG_PATH=/dev/null LINK_INTEGRITY_REPORT=1 pnpm --filter web exec vitest run src/lib/link-integrity/internal-links.test.ts`

1142 筆目標無法靜態推導，列為未知、不判斷斷鏈。

| 來源 | 結果 |
| --- | --- |
| app/.well-known/assetlinks.json/route.ts:11 | 未知：無法靜態推導完整站內目標 |
| app/.well-known/assetlinks.json/route.ts:14 | 未知：無法靜態推導完整站內目標 |
| app/.well-known/assetlinks.json/route.ts:27 | 未知：無法靜態推導完整站內目標 |
| app/admin/announcements/AnnouncementAdminForm.tsx:153 | 未知：無法靜態推導完整站內目標 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:45 | 未知：無法靜態推導完整站內目標 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:70 | 未知：無法靜態推導完整站內目標 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:184 | 未知：無法靜態推導完整站內目標 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:226 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentCards.tsx:109 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentCards.tsx:274 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentCards.tsx:785 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentWritePanel.tsx:184 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentWritePanel.tsx:190 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/AgentWritePanel.tsx:201 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:390 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:506 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:506 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:566 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:572 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:574 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:575 | 未知：無法靜態推導完整站內目標 |
| app/ai-assistant/LegacyAssistant.tsx:611 | 未知：無法靜態推導完整站內目標 |
| app/announcements/[id]/page.tsx:189 | 未知：無法靜態推導完整站內目標 |
| app/announcements/[id]/page.tsx:234 | 未知：無法靜態推導完整站內目標 |
| app/announcements/page.tsx:84 | 未知：無法靜態推導完整站內目標 |
| app/announcements/page.tsx:106 | 未知：無法靜態推導完整站內目標 |
| app/announcements/page.tsx:464 | 未知：無法靜態推導完整站內目標 |
| app/announcements/page.tsx:501 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/AccountEntry.tsx:88 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/AccountEntry.tsx:100 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/AccountEntry.tsx:259 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/legacyLogin.ts:341 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/legacyLogin.ts:445 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/legacyLogin.ts:689 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/legacyLogin.ts:798 | 未知：無法靜態推導完整站內目標 |
| app/auth/account/legacyLogin.ts:852 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/class-workspace/[workspaceId]/page.tsx:12 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:35 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:77 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:114 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:145 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:221 | 未知：無法靜態推導完整站內目標 |
| app/auth/platform/link/google/page.tsx:21 | 未知：無法靜態推導完整站內目標 |
| app/bus/BusContext.tsx:48 | 未知：無法靜態推導完整站內目標 |
| app/bus/registered/page.tsx:102 | 未知：無法靜態推導完整站內目標 |
| app/bus/registered/page.tsx:102 | 未知：無法靜態推導完整站內目標 |
| app/bus/registered/page.tsx:106 | 未知：無法靜態推導完整站內目標 |
| app/bus/registered/page.tsx:205 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/edit/page.tsx:183 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/order/page.tsx:87 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/order/page.tsx:131 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/order/page.tsx:150 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/page.tsx:110 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/page.tsx:153 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/[id]/page.tsx:521 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/page.tsx:168 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/page.tsx:370 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/page.tsx:443 | 未知：無法靜態推導完整站內目標 |
| app/cafeteria/page.tsx:449 | 未知：無法靜態推導完整站內目標 |
| app/calendar/page.tsx:30 | 未知：無法靜態推導完整站內目標 |
| app/calendar/page.tsx:30 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:51 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:85 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:102 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:113 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:142 | 未知：無法靜態推導完整站內目標 |
| app/career/page.tsx:151 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:17 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:18 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:19 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:34 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:38 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:56 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:70 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:80 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:83 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:85 | 未知：無法靜態推導完整站內目標 |
| app/classroom/classroomDeepLink.ts:87 | 未知：無法靜態推導完整站內目標 |
| app/classroom/course/[workspaceId]/ClassroomDeepLinkFocus.tsx:104 | 未知：無法靜態推導完整站內目標 |
| app/classroom/course/[workspaceId]/ClassroomDeepLinkFocus.tsx:111 | 未知：無法靜態推導完整站內目標 |
| app/classroom/course/[workspaceId]/ClassroomDeepLinkFocus.tsx:113 | 未知：無法靜態推導完整站內目標 |
| app/classroom/course/[workspaceId]/ClassroomDeepLinkFocus.tsx:119 | 未知：無法靜態推導完整站內目標 |
| app/classroom/grades/page.tsx:10 | 未知：無法靜態推導完整站內目標 |
| app/clubs/[groupId]/page.tsx:33 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/BoardsTab.tsx:282 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/BoardsTab.tsx:336 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CommunityAccess.tsx:27 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CommunityAccess.tsx:35 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CommunityAccess.tsx:47 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CommunityAccess.tsx:48 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorCardPanel.tsx:127 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorHighlight.tsx:116 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:67 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:307 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:333 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:334 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:427 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/CreatorProfile.tsx:437 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:469 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:547 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:645 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:688 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:700 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:726 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:766 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:802 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/FeedTab.tsx:827 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/RealtimeTab.tsx:328 | 未知：無法靜態推導完整站內目標 |
| app/community/_components/StoryReply.tsx:122 | 未知：無法靜態推導完整站內目標 |
| app/community/board/[boardId]/page.tsx:188 | 未知：無法靜態推導完整站內目標 |
| app/community/board/[boardId]/page.tsx:232 | 未知：無法靜態推導完整站內目標 |
| app/community/page.tsx:67 | 未知：無法靜態推導完整站內目標 |
| app/community/page.tsx:73 | 未知：無法靜態推導完整站內目標 |
| app/community/page.tsx:76 | 未知：無法靜態推導完整站內目標 |
| app/community/page.tsx:79 | 未知：無法靜態推導完整站內目標 |
| app/community/post/[postId]/page.tsx:348 | 未知：無法靜態推導完整站內目標 |
| app/community/post/[postId]/page.tsx:496 | 未知：無法靜態推導完整站內目標 |
| app/community/post/new/page.tsx:188 | 未知：無法靜態推導完整站內目標 |
| app/community/post/new/page.tsx:224 | 未知：無法靜態推導完整站內目標 |
| app/community/post/new/page.tsx:226 | 未知：無法靜態推導完整站內目標 |
| app/community/post/new/page.tsx:271 | 未知：無法靜態推導完整站內目標 |
| app/community/story/new/page.tsx:217 | 未知：無法靜態推導完整站內目標 |
| app/community/story/new/page.tsx:347 | 未知：無法靜態推導完整站內目標 |
| app/course/[courseId]/page.tsx:264 | 未知：無法靜態推導完整站內目標 |
| app/course/[courseId]/page.tsx:279 | 未知：無法靜態推導完整站內目標 |
| app/course/[courseId]/page.tsx:464 | 未知：無法靜態推導完整站內目標 |
| app/course/[courseId]/page.tsx:502 | 未知：無法靜態推導完整站內目標 |
| app/course/[courseId]/page.tsx:554 | 未知：無法靜態推導完整站內目標 |
| app/credit-planner/page.tsx:129 | 未知：無法靜態推導完整站內目標 |
| app/demo/oral-exam/OralExamPlayground.tsx:96 | 未知：無法靜態推導完整站內目標 |
| app/dms/[conversationId]/page.tsx:9 | 未知：無法靜態推導完整站內目標 |
| app/dms/new/page.tsx:16 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/announcements/[schoolId]/page.tsx:94 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/announcements/[schoolId]/page.tsx:102 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/announcements/[schoolId]/page.tsx:128 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/announcements/[schoolId]/page.tsx:130 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/announcements/[schoolId]/page.tsx:133 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:107 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:110 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:531 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:546 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:552 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:554 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:571 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:577 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:588 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:724 | 未知：無法靜態推導完整站內目標 |
| app/dormitory/page.tsx:902 | 未知：無法靜態推導完整站內目標 |
| app/friends/page.tsx:70 | 未知：無法靜態推導完整站內目標 |
| app/friends/page.tsx:557 | 未知：無法靜態推導完整站內目標 |
| app/friends/page.tsx:564 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubDirectory.tsx:26 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubOverview.tsx:29 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubOverview.tsx:29 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubPortal.tsx:283 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubPortal.tsx:336 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubPortal.tsx:523 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubPortal.tsx:551 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubPortal.tsx:556 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:42 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:58 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:106 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:117 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:129 | 未知：無法靜態推導完整站內目標 |
| app/groups/ClubProfile.tsx:138 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:247 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:260 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:268 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:276 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:283 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:373 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:379 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDirectory.tsx:395 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDiscussion.tsx:743 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDiscussion.tsx:744 | 未知：無法靜態推導完整站內目標 |
| app/groups/GroupDiscussion.tsx:756 | 未知：無法靜態推導完整站內目標 |
| app/groups/[groupId]/club/page.tsx:30 | 未知：無法靜態推導完整站內目標 |
| app/join/page.tsx:10 | 未知：無法靜態推導完整站內目標 |
| app/leave/LeavePageClient.tsx:153 | 未知：無法靜態推導完整站內目標 |
| app/leave/LeavePageClient.tsx:169 | 未知：無法靜態推導完整站內目標 |
| app/leave/LeavePageClient.tsx:387 | 未知：無法靜態推導完整站內目標 |
| app/leave/LeavePageClient.tsx:511 | 未知：無法靜態推導完整站內目標 |
| app/leave/LeaveStatusPanel.tsx:51 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:88 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:188 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:220 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:224 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:236 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:241 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:246 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:250 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:276 | 未知：無法靜態推導完整站內目標 |
| app/library/page.tsx:276 | 未知：無法靜態推導完整站內目標 |
| app/lms-admin/wave6/page.tsx:243 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:64 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:86 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:239 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:241 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:251 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:286 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:298 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:439 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:444 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:447 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:452 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:456 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:516 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:536 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:536 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:541 | 未知：無法靜態推導完整站內目標 |
| app/login/page.tsx:541 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/[id]/page.tsx:406 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/[id]/page.tsx:432 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/[id]/page.tsx:629 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/page.tsx:163 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/page.tsx:171 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/page.tsx:189 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/page.tsx:290 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/page.tsx:313 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/post/page.tsx:360 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/post/page.tsx:679 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/post/page.tsx:736 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/post/page.tsx:890 | 未知：無法靜態推導完整站內目標 |
| app/lost-found/post/page.tsx:898 | 未知：無法靜態推導完整站內目標 |
| app/map/CampusSpatialExplorer.tsx:2435 | 未知：無法靜態推導完整站內目標 |
| app/map/CampusSpatialExplorer.tsx:2568 | 未知：無法靜態推導完整站內目標 |
| app/map/CampusSpatialExplorer.tsx:2569 | 未知：無法靜態推導完整站內目標 |
| app/map/CampusSpatialExplorer.tsx:2594 | 未知：無法靜態推導完整站內目標 |
| app/map/CampusSpatialExplorer.tsx:2722 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:210 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:437 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:444 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:455 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:604 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:620 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:625 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:671 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:675 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:727 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:736 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:746 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:823 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:827 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:893 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:962 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:966 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:971 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:991 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1054 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1063 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1096 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1103 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1113 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1127 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1129 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1141 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1169 | 未知：無法靜態推導完整站內目標 |
| app/map/MapClient.tsx:1177 | 未知：無法靜態推導完整站內目標 |
| app/map/OfficialEntranceReference.tsx:35 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:64 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:75 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:88 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:101 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:104 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:107 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:112 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:143 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:250 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:532 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:637 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:640 | 未知：無法靜態推導完整站內目標 |
| app/map/PublicNavigationTask.tsx:643 | 未知：無法靜態推導完整站內目標 |
| app/map/buildingPlans/BuildingPlanFloorImporter.tsx:197 | 未知：無法靜態推導完整站內目標 |
| app/map/buildingPlans/BuildingPlanFloorManager.tsx:168 | 未知：無法靜態推導完整站內目標 |
| app/map/buildingPlans/BuildingPlanPreview.tsx:365 | 未知：無法靜態推導完整站內目標 |
| app/map/campusWalkingAudit.ts:204 | 未知：無法靜態推導完整站內目標 |
| app/map/campusWalkingEntrance.ts:166 | 未知：無法靜態推導完整站內目標 |
| app/map/campusWalkingGraph.ts:169 | 未知：無法靜態推導完整站內目標 |
| app/map/campusWalkingGraph.ts:170 | 未知：無法靜態推導完整站內目標 |
| app/map/campusWalkingOsm.ts:270 | 未知：無法靜態推導完整站內目標 |
| app/map/page.tsx:74 | 未知：無法靜態推導完整站內目標 |
| app/map/page.tsx:121 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:61 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:131 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:148 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:149 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:183 | 未知：無法靜態推導完整站內目標 |
| app/map/usePublicNavigationPort.ts:187 | 未知：無法靜態推導完整站內目標 |
| app/messages/page.tsx:31 | 未知：無法靜態推導完整站內目標 |
| app/messages/page.tsx:36 | 未知：無法靜態推導完整站內目標 |
| app/messages/page.tsx:42 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:8 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:10 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:11 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:23 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:27 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:34 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:35 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:41 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:43 | 未知：無法靜態推導完整站內目標 |
| app/orders/orderDeepLink.ts:47 | 未知：無法靜態推導完整站內目標 |
| app/orders/page.tsx:282 | 未知：無法靜態推導完整站內目標 |
| app/orders/page.tsx:363 | 未知：無法靜態推導完整站內目標 |
| app/orders/page.tsx:375 | 未知：無法靜態推導完整站內目標 |
| app/orders/page.tsx:458 | 未知：無法靜態推導完整站內目標 |
| app/orders/page.tsx:460 | 未知：無法靜態推導完整站內目標 |
| app/page.tsx:178 | 未知：無法靜態推導完整站內目標 |
| app/page.tsx:323 | 未知：無法靜態推導完整站內目標 |
| app/privacy/page.tsx:43 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:95 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:105 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:106 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:106 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:132 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:132 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:141 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:141 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:163 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:163 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:164 | 未知：無法靜態推導完整站內目標 |
| app/profile/MySocialProfile.tsx:183 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:97 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:131 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:131 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:144 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:185 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:211 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:217 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:217 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:217 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:231 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:233 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:233 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:233 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:248 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:248 | 未知：無法靜態推導完整站內目標 |
| app/profile/page.tsx:267 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:126 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:202 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:290 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:314 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:596 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:610 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:614 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/PublicCourseSearch.tsx:618 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:141 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:150 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:171 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:188 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:200 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:238 | 未知：無法靜態推導完整站內目標 |
| app/school-courses/page.tsx:240 | 未知：無法靜態推導完整站內目標 |
| app/school-info/page.tsx:113 | 未知：無法靜態推導完整站內目標 |
| app/school-info/page.tsx:121 | 未知：無法靜態推導完整站內目標 |
| app/school-info/page.tsx:148 | 未知：無法靜態推導完整站內目標 |
| app/school-info/page.tsx:173 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:67 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:68 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:154 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:174 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:183 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:275 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:290 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:307 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:314 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:353 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/LmsPageClient.tsx:355 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:54 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:57 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:62 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:127 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:139 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:141 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:151 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:161 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/homework/[courseId]/[homeworkId]/LmsPageClient.tsx:162 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/schoolLmsNavigation.ts:9 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/schoolLmsNavigation.ts:11 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/schoolLmsNavigation.ts:16 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/schoolLmsNavigation.ts:40 | 未知：無法靜態推導完整站內目標 |
| app/school-lms/schoolLmsNavigation.ts:40 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:306 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:421 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:421 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:424 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:587 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:632 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:632 | 未知：無法靜態推導完整站內目標 |
| app/search/page.tsx:636 | 未知：無法靜態推導完整站內目標 |
| app/search/searchResultNavigation.ts:31 | 未知：無法靜態推導完整站內目標 |
| app/search/searchResultNavigation.ts:37 | 未知：無法靜態推導完整站內目標 |
| app/settings/AgentMemorySettings.tsx:76 | 未知：無法靜態推導完整站內目標 |
| app/settings/AgentMemorySettings.tsx:331 | 未知：無法靜態推導完整站內目標 |
| app/settings/PlatformAssistantPermissions.tsx:59 | 未知：無法靜態推導完整站內目標 |
| app/settings/PlatformAssistantPermissions.tsx:59 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:271 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:682 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:686 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:714 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:714 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:723 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:750 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:881 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1099 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1141 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1141 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1152 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1191 | 未知：無法靜態推導完整站內目標 |
| app/settings/page.tsx:1352 | 未知：無法靜態推導完整站內目標 |
| app/settings/settingsNavigation.ts:22 | 未知：無法靜態推導完整站內目標 |
| app/settings/settingsNavigation.ts:26 | 未知：無法靜態推導完整站內目標 |
| app/settings/settingsNavigation.ts:32 | 未知：無法靜態推導完整站內目標 |
| app/shops/page.tsx:18 | 未知：無法靜態推導完整站內目標 |
| app/sso-callback/page.tsx:97 | 未知：無法靜態推導完整站內目標 |
| app/sso-callback/page.tsx:101 | 未知：無法靜態推導完整站內目標 |
| app/sso-callback/page.tsx:143 | 未知：無法靜態推導完整站內目標 |
| app/staff/dorm/page.tsx:24 | 未知：無法靜態推導完整站內目標 |
| app/staff/dorm/page.tsx:36 | 未知：無法靜態推導完整站內目標 |
| app/student-card/AccountDemoStudentCard.tsx:178 | 未知：無法靜態推導完整站內目標 |
| app/student-card/AccountDemoStudentCard.tsx:263 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:67 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:74 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:79 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:105 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:207 | 未知：無法靜態推導完整站內目標 |
| app/student-card/StudentCardPage.tsx:302 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/gradebook/page.tsx:42 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/gradebook/page.tsx:52 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:42 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:57 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:60 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:63 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:91 | 未知：無法靜態推導完整站內目標 |
| app/teacher/course/[courseId]/page.tsx:126 | 未知：無法靜態推導完整站內目標 |
| app/teacher/page.tsx:87 | 未知：無法靜態推導完整站內目標 |
| app/terms/page.tsx:47 | 未知：無法靜態推導完整站內目標 |
| app/timetable/page.tsx:15 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoFeature.tsx:49 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoFeature.tsx:50 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoFeature.tsx:51 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoFeature.tsx:52 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoFeature.tsx:53 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:78 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:79 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:80 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:81 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:82 | 未知：無法靜態推導完整站內目標 |
| components/AccountDemoSettings.tsx:83 | 未知：無法靜態推導完整站內目標 |
| components/AccountIdentity.tsx:132 | 未知：無法靜態推導完整站內目標 |
| components/AccountIdentity.tsx:144 | 未知：無法靜態推導完整站內目標 |
| components/AccountRoleLinks.tsx:5 | 未知：無法靜態推導完整站內目標 |
| components/AccountWorkspaces.tsx:46 | 未知：無法靜態推導完整站內目標 |
| components/AccountWorkspaces.tsx:54 | 未知：無法靜態推導完整站內目標 |
| components/AccountWorkspaces.tsx:136 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:215 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:251 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:430 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:430 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:447 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:453 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:492 | 未知：無法靜態推導完整站內目標 |
| components/AppHeader.tsx:494 | 未知：無法靜態推導完整站內目標 |
| components/AssistantReplyLink.tsx:14 | 未知：無法靜態推導完整站內目標 |
| components/AssistantReplyLink.tsx:20 | 未知：無法靜態推導完整站內目標 |
| components/AssistantReplyLink.tsx:22 | 未知：無法靜態推導完整站內目標 |
| components/AssistantReplyLink.tsx:28 | 未知：無法靜態推導完整站內目標 |
| components/AssistantReplyLink.tsx:41 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:26 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:28 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:32 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:41 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:46 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:65 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:68 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:68 | 未知：無法靜態推導完整站內目標 |
| components/AssistantServiceLinks.tsx:76 | 未知：無法靜態推導完整站內目標 |
| components/AssistantWorkspaceEntry.tsx:63 | 未知：無法靜態推導完整站內目標 |
| components/AssistantWorkspaceProvider.tsx:222 | 未知：無法靜態推導完整站內目標 |
| components/AssistantWorkspaceProvider.tsx:499 | 未知：無法靜態推導完整站內目標 |
| components/AssistantWorkspaceProvider.tsx:499 | 未知：無法靜態推導完整站內目標 |
| components/AssistantWorkspaceProvider.tsx:505 | 未知：無法靜態推導完整站內目標 |
| components/AuthGuard.tsx:205 | 未知：無法靜態推導完整站內目標 |
| components/AuthGuard.tsx:341 | 未知：無法靜態推導完整站內目標 |
| components/AwarenessBriefing.tsx:19 | 未知：無法靜態推導完整站內目標 |
| components/AwarenessBriefing.tsx:29 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:61 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:195 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:217 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:217 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:239 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:239 | 未知：無法靜態推導完整站內目標 |
| components/CampusServiceMenu.tsx:506 | 未知：無法靜態推導完整站內目標 |
| components/CourseAttendance.tsx:770 | 未知：無法靜態推導完整站內目標 |
| components/CourseAttendance.tsx:789 | 未知：無法靜態推導完整站內目標 |
| components/DirectBusSearch.tsx:176 | 未知：無法靜態推導完整站內目標 |
| components/DirectBusSearch.tsx:260 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:84 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:164 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:175 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:261 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:287 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:287 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:341 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:359 | 未知：無法靜態推導完整站內目標 |
| components/ExploreExperiences.tsx:359 | 未知：無法靜態推導完整站內目標 |
| components/GroupCover.tsx:50 | 未知：無法靜態推導完整站內目標 |
| components/LoginLink.tsx:19 | 未知：無法靜態推導完整站內目標 |
| components/LoginLink.tsx:22 | 未知：無法靜態推導完整站內目標 |
| components/LoginLink.tsx:22 | 未知：無法靜態推導完整站內目標 |
| components/LoginRequiredLostFoundComments.tsx:20 | 未知：無法靜態推導完整站內目標 |
| components/NavigationLinkFeedback.tsx:9 | 未知：無法靜態推導完整站內目標 |
| components/NuniSignIn.tsx:107 | 未知：無法靜態推導完整站內目標 |
| components/NuniSignIn.tsx:116 | 未知：無法靜態推導完整站內目標 |
| components/PWAInstallBanner.tsx:57 | 未知：無法靜態推導完整站內目標 |
| components/PageRecovery.tsx:52 | 未知：無法靜態推導完整站內目標 |
| components/PageRecovery.tsx:52 | 未知：無法靜態推導完整站內目標 |
| components/PageRecovery.tsx:61 | 未知：無法靜態推導完整站內目標 |
| components/PrivateAttachment.tsx:56 | 未知：無法靜態推導完整站內目標 |
| components/PrivateAttachment.tsx:152 | 未知：無法靜態推導完整站內目標 |
| components/PublicCourseAssistantResult.tsx:58 | 未知：無法靜態推導完整站內目標 |
| components/PublicCourseAssistantResult.tsx:59 | 未知：無法靜態推導完整站內目標 |
| components/PublicSourceNotice.tsx:83 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:156 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:156 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:163 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:165 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:193 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:348 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:421 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:520 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:520 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:556 | 未知：無法靜態推導完整站內目標 |
| components/QuickCampusEntry.tsx:567 | 未知：無法靜態推導完整站內目標 |
| components/RequireAdmin.tsx:20 | 未知：無法靜態推導完整站內目標 |
| components/RequireAdmin.tsx:24 | 未知：無法靜態推導完整站內目標 |
| components/SchoolAccountRequired.tsx:37 | 未知：無法靜態推導完整站內目標 |
| components/SchoolAccountRequired.tsx:71 | 未知：無法靜態推導完整站內目標 |
| components/SchoolDataScope.tsx:17 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:29 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:29 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:42 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:43 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:46 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:47 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:50 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:53 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:55 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:57 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:61 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:120 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:129 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:133 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:139 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:154 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:160 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:165 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:165 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:171 | 未知：無法靜態推導完整站內目標 |
| components/SchoolPublicServiceLinks.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/SelectedSchoolProvider.tsx:284 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:46 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:48 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:64 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:64 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:64 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:85 | 未知：無法靜態推導完整站內目標 |
| components/ServiceBreadcrumbs.tsx:85 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:144 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:144 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:183 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:183 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:346 | 未知：無法靜態推導完整站內目標 |
| components/ServiceDirectory.tsx:347 | 未知：無法靜態推導完整站內目標 |
| components/StudentCardEntry.tsx:11 | 未知：無法靜態推導完整站內目標 |
| components/TodayCampusEntry.tsx:461 | 未知：無法靜態推導完整站內目標 |
| components/TransitExplorer.tsx:154 | 未知：無法靜態推導完整站內目標 |
| components/TransitExplorer.tsx:207 | 未知：無法靜態推導完整站內目標 |
| components/TransitExplorer.tsx:210 | 未知：無法靜態推導完整站內目標 |
| components/TransitExplorer.tsx:217 | 未知：無法靜態推導完整站內目標 |
| components/TransitExplorer.tsx:401 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:89 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:95 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:109 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:109 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:109 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:119 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:119 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:134 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicNavigation.tsx:135 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:92 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:122 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:134 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:141 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:279 | 未知：無法靜態推導完整站內目標 |
| components/academic/AcademicPage.tsx:286 | 未知：無法靜態推導完整站內目標 |
| components/academic/CreditTranscriptReview.tsx:110 | 未知：無法靜態推導完整站內目標 |
| components/academic/CreditTranscriptReview.tsx:117 | 未知：無法靜態推導完整站內目標 |
| components/academic/GradesTabs.tsx:25 | 未知：無法靜態推導完整站內目標 |
| components/academic/GradesTabs.tsx:31 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolCourseReconciliation.tsx:123 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolCourseReconciliation.tsx:159 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolCourseReconciliation.tsx:170 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolLearningLinks.tsx:14 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolLearningLinks.tsx:27 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolLearningLinks.tsx:29 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolLearningLinks.tsx:31 | 未知：無法靜態推導完整站內目標 |
| components/academic/SchoolLearningLinks.tsx:42 | 未知：無法靜態推導完整站內目標 |
| components/assistant/AssistantShell.tsx:65 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1228 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1419 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1474 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1487 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1505 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1526 | 未知：無法靜態推導完整站內目標 |
| components/calendar/PersonalCalendar.tsx:1527 | 未知：無法靜態推導完整站內目標 |
| components/calendar/monthCalendarNavigation.ts:5 | 未知：無法靜態推導完整站內目標 |
| components/calendar/monthCalendarNavigation.ts:37 | 未知：無法靜態推導完整站內目標 |
| components/calendar/monthCalendarNavigation.ts:40 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerHost.tsx:19 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerHost.tsx:30 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerHost.tsx:62 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerHost.tsx:75 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerInternship.tsx:103 | 未知：無法靜態推導完整站內目標 |
| components/career/CareerWorkstudy.tsx:48 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:9 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:11 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:12 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:16 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:23 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:24 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:30 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:32 | 未知：無法靜態推導完整站內目標 |
| components/classroom/sessionDeepLink.ts:36 | 未知：無法靜態推導完整站內目標 |
| components/dorm/DormWorkflow.tsx:127 | 未知：無法靜態推導完整站內目標 |
| components/events/CampusEventSavedSection.tsx:97 | 未知：無法靜態推導完整站內目標 |
| components/events/EventDetail.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/events/EventDetail.tsx:200 | 未知：無法靜態推導完整站內目標 |
| components/events/EventDetail.tsx:229 | 未知：無法靜態推導完整站內目標 |
| components/events/EventDetail.tsx:259 | 未知：無法靜態推導完整站內目標 |
| components/events/EventDetail.tsx:264 | 未知：無法靜態推導完整站內目標 |
| components/events/EventList.tsx:324 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:90 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:105 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:117 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:131 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:142 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:173 | 未知：無法靜態推導完整站內目標 |
| components/events/EventRegistrationPanel.tsx:184 | 未知：無法靜態推導完整站內目標 |
| components/events/ScopedEventDetail.tsx:45 | 未知：無法靜態推導完整站內目標 |
| components/events/eventPresentation.ts:97 | 未知：無法靜態推導完整站內目標 |
| components/home/FeedbackList.tsx:35 | 未知：無法靜態推導完整站內目標 |
| components/home/FeedbackList.tsx:84 | 未知：無法靜態推導完整站內目標 |
| components/imports/PersonalImportCenter.tsx:2583 | 未知：無法靜態推導完整站內目標 |
| components/imports/PersonalImportCenter.tsx:2933 | 未知：無法靜態推導完整站內目標 |
| components/imports/PersonalImportSummary.tsx:39 | 未知：無法靜態推導完整站內目標 |
| components/lost-found/LostFoundItemTag.tsx:47 | 未知：無法靜態推導完整站內目標 |
| components/lost-found/LostFoundNextStep.tsx:30 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:180 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:192 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:193 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:324 | 未知：無法靜態推導完整站內目標 |
| components/messaging/Messaging.tsx:992 | 未知：無法靜態推導完整站內目標 |
| components/messaging/NewPrivateConversation.tsx:105 | 未知：無法靜態推導完整站內目標 |
| components/teaching/TeacherAssignments.tsx:386 | 未知：無法靜態推導完整站內目標 |
| components/teaching/UnavailableCourseTool.tsx:27 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:9 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:12 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:14 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:28 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:43 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:51 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:53 | 未知：無法靜態推導完整站內目標 |
| components/teaching/assignmentDeepLink.ts:54 | 未知：無法靜態推導完整站內目標 |
| components/timetable/CourseEditor.tsx:118 | 未知：無法靜態推導完整站內目標 |
| components/timetable/CourseEditor.tsx:130 | 未知：無法靜態推導完整站內目標 |
| components/timetable/CourseEditor.tsx:208 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:100 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:100 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:139 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:139 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:151 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:434 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:666 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:1005 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:1098 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:1117 | 未知：無法靜態推導完整站內目標 |
| components/timetable/PersonalTimetable.tsx:1150 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:70 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:107 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:131 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:134 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:156 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:207 | 未知：無法靜態推導完整站內目標 |
| components/timetable/TodayTimetable.tsx:208 | 未知：無法靜態推導完整站內目標 |
| components/today/CampusPersonalization.tsx:432 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:298 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:298 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:361 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:366 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:405 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:427 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:434 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:494 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:502 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:520 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:544 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:555 | 未知：無法靜態推導完整站內目標 |
| components/today/StudentToday.tsx:626 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:94 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:116 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:123 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:137 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:139 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:185 | 未知：無法靜態推導完整站內目標 |
| components/today/TeacherToday.tsx:208 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayAgentPanel.tsx:150 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayAgentPanel.tsx:153 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayAgentPanel.tsx:177 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayAgentPanel.tsx:332 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayClassCalendarConflict.tsx:24 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayClassRows.tsx:50 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayClassRows.tsx:50 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayClassRows.tsx:83 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayClassRows.tsx:102 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayDeadlineReminder.tsx:84 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayDeadlineReminder.tsx:84 | 未知：無法靜態推導完整站內目標 |
| components/today/TodaySchoolCoursework.tsx:115 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:63 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:64 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:143 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:149 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:158 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:175 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:181 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:192 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:192 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:205 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayUnreadNotifications.tsx:211 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:63 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:72 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:72 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:87 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:87 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:92 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:93 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:157 | 未知：無法靜態推導完整站內目標 |
| components/today/TodayWelcome.tsx:157 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:133 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:133 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:157 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:157 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:173 | 未知：無法靜態推導完整站內目標 |
| components/ui/EmptyState.tsx:173 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminAffiliationReview.tsx:92 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminAffiliationReview.tsx:165 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminLogin.tsx:35 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminLogin.tsx:50 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminLogin.tsx:167 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminMerchantReview.tsx:122 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminSchoolDetail.tsx:562 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminSchoolPeople.tsx:49 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminSchoolPeople.tsx:159 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminWorkspace.tsx:71 | 未知：無法靜態推導完整站內目標 |
| features/admin/AdminWorkspace.tsx:75 | 未知：無法靜態推導完整站內目標 |
| features/food/AccountDemoDining.tsx:45 | 未知：無法靜態推導完整站內目標 |
| features/food/AccountDemoDining.tsx:154 | 未知：無法靜態推導完整站內目標 |
| features/food/AccountDemoDining.tsx:218 | 未知：無法靜態推導完整站內目標 |
| features/food/AccountDemoDining.tsx:226 | 未知：無法靜態推導完整站內目標 |
| features/food/AccountDemoDiningPanel.tsx:66 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodMenu.tsx:275 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodMenu.tsx:307 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodOrders.tsx:475 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodPickupAgent.tsx:277 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodWorkspace.tsx:108 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodWorkspace.tsx:129 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodWorkspace.tsx:130 | 未知：無法靜態推導完整站內目標 |
| features/food/FoodWorkspace.tsx:402 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:75 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:95 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:252 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:274 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:281 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:305 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFound.tsx:335 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFoundDetail.tsx:93 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFoundDetail.tsx:103 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFoundList.tsx:174 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFoundList.tsx:191 | 未知：無法靜態推導完整站內目標 |
| features/lost-found/PlatformLostFoundList.tsx:280 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOperations.tsx:730 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOperations.tsx:779 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOperations.tsx:791 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOperations.tsx:808 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOperations.tsx:847 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOrderDesk.tsx:440 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantOrderDesk.tsx:468 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantWorkspace.tsx:185 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantWorkspace.tsx:185 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantWorkspace.tsx:627 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantWorkspace.tsx:811 | 未知：無法靜態推導完整站內目標 |
| features/merchant/MerchantWorkspace.tsx:868 | 未知：無法靜態推導完整站內目標 |
| features/nuni/AssignmentFileFields.tsx:323 | 未知：無法靜態推導完整站內目標 |
| features/nuni/AssignmentFileFields.tsx:324 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:230 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:231 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:232 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:285 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:287 | 未知：無法靜態推導完整站內目標 |
| features/nuni/Assistant.tsx:1750 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterialSearch.tsx:258 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterials.tsx:50 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterials.tsx:304 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterials.tsx:305 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterials.tsx:449 | 未知：無法靜態推導完整站內目標 |
| features/nuni/CourseMaterials.tsx:458 | 未知：無法靜態推導完整站內目標 |
| features/nuni/MaterialBookmarks.tsx:141 | 未知：無法靜態推導完整站內目標 |
| features/nuni/MaterialBookmarks.tsx:153 | 未知：無法靜態推導完整站內目標 |
| features/nuni/MaterialBookmarks.tsx:213 | 未知：無法靜態推導完整站內目標 |
| features/nuni/NuniApp.tsx:93 | 未知：無法靜態推導完整站內目標 |
| features/nuni/NuniApp.tsx:289 | 未知：無法靜態推導完整站內目標 |
| features/nuni/NuniApp.tsx:375 | 未知：無法靜態推導完整站內目標 |
| features/nuni/NuniApp.tsx:648 | 未知：無法靜態推導完整站內目標 |
| features/nuni/NuniApp.tsx:681 | 未知：無法靜態推導完整站內目標 |
| features/nuni/PhotoPdfEditor.tsx:191 | 未知：無法靜態推導完整站內目標 |
| features/nuni/StudentGrades.tsx:224 | 未知：無法靜態推導完整站內目標 |
| features/nuni/StudentGrades.tsx:286 | 未知：無法靜態推導完整站內目標 |
| features/nuni/StudentGrades.tsx:460 | 未知：無法靜態推導完整站內目標 |
| features/nuni/StudyAgenda.tsx:89 | 未知：無法靜態推導完整站內目標 |
| features/nuni/WorkspaceList.tsx:144 | 未知：無法靜態推導完整站內目標 |
| features/nuni/WorkspaceList.tsx:199 | 未知：無法靜態推導完整站內目標 |
| features/nuni/WorkspaceList.tsx:375 | 未知：無法靜態推導完整站內目標 |
| features/nuni/WorkspaceList.tsx:413 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AccountDemoAssistantCard.tsx:65 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AccountDemoAssistantCard.tsx:69 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCampusEvents.tsx:52 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCards.tsx:25 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCards.tsx:35 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCards.tsx:38 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCards.tsx:55 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantCards.tsx:119 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantFollowthrough.tsx:144 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantFollowthrough.tsx:147 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantMarkdown.tsx:27 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantRoleTasks.tsx:40 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantTaskPlan.tsx:156 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantTaskPlan.tsx:159 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantThread.tsx:416 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantThread.tsx:417 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantThread.tsx:418 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantThread.tsx:536 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantTronClassResult.tsx:99 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantTronClassResult.tsx:110 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/AssistantTronClassResult.tsx:111 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/markdown.ts:98 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/markdown.ts:114 | 未知：無法靜態推導完整站內目標 |
| features/nuni/assistant/markdown.ts:133 | 未知：無法靜態推導完整站內目標 |
| features/nuni/courseStudyNavigation.ts:16 | 未知：無法靜態推導完整站內目標 |
| features/nuni/courseStudyNavigation.ts:21 | 未知：無法靜態推導完整站內目標 |
| features/nuni/courseStudyNavigation.ts:26 | 未知：無法靜態推導完整站內目標 |
| features/nuni/courseStudyNavigation.ts:29 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:19 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:23 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:39 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:48 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:67 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:91 | 未知：無法靜態推導完整站內目標 |
| features/nuni/studyNavigation.ts:106 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassCreate.tsx:56 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassCreate.tsx:61 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassCreate.tsx:82 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassCreate.tsx:91 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassJoin.tsx:58 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassJoin.tsx:63 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassJoin.tsx:90 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassJoin.tsx:98 | 未知：無法靜態推導完整站內目標 |
| features/platform/ClassroomSessions.tsx:123 | 未知：無法靜態推導完整站內目標 |
| features/platform/WorkspaceExtras.tsx:146 | 未知：無法靜態推導完整站內目標 |
| features/school-admin/SchoolAdminConsole.tsx:22 | 未知：無法靜態推導完整站內目標 |
| features/school-admin/SchoolAdminConsole.tsx:56 | 未知：無法靜態推導完整站內目標 |
| features/school-admin/SchoolAdminConsole.tsx:106 | 未知：無法靜態推導完整站內目標 |
| features/school-admin/SchoolAdminConsole.tsx:159 | 未知：無法靜態推導完整站內目標 |
| features/social/SocialWorkspace.tsx:73 | 未知：無法靜態推導完整站內目標 |
| features/social/SocialWorkspace.tsx:112 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassAssignment.tsx:691 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassAssignment.tsx:791 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassSource.tsx:20 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassSubmissionHistory.tsx:116 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassWorkspace.tsx:1168 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassWorkspace.tsx:1200 | 未知：無法靜態推導完整站內目標 |
| features/tronclass/TronClassWorkspace.tsx:1213 | 未知：無法靜態推導完整站內目標 |
| lib/academicChanges.ts:113 | 未知：無法靜態推導完整站內目標 |
| lib/academicSections.ts:6 | 未知：無法靜態推導完整站內目標 |
| lib/accountDemoAssistant.ts:51 | 未知：無法靜態推導完整站內目標 |
| lib/accountDestination.ts:50 | 未知：無法靜態推導完整站內目標 |
| lib/accountIdentity.ts:73 | 未知：無法靜態推導完整站內目標 |
| lib/accountIdentity.ts:104 | 未知：無法靜態推導完整站內目標 |
| lib/assistantPersonalReads.ts:43 | 未知：無法靜態推導完整站內目標 |
| lib/assistantPresentation.ts:37 | 未知：無法靜態推導完整站內目標 |
| lib/calendarCourseDeadlines.ts:60 | 未知：無法靜態推導完整站內目標 |
| lib/calendarCourseDeadlines.ts:98 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigation.ts:18 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:7 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:7 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:14 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:36 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:40 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:52 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:52 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:60 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:67 | 未知：無法靜態推導完整站內目標 |
| lib/campusNavigationLinks.ts:68 | 未知：無法靜態推導完整站內目標 |
| lib/currentTabNavigation.ts:12 | 未知：無法靜態推導完整站內目標 |
| lib/dormAnnouncementLink.ts:7 | 未知：無法靜態推導完整站內目標 |
| lib/homeOverview.ts:175 | 未知：無法靜態推導完整站內目標 |
| lib/leaveRequestLink.ts:2 | 未知：無法靜態推導完整站內目標 |
| lib/leaveRequestLink.ts:2 | 未知：無法靜態推導完整站內目標 |
| lib/leaveRequestLink.ts:7 | 未知：無法靜態推導完整站內目標 |
| lib/leaveRequestLink.ts:10 | 未知：無法靜態推導完整站內目標 |
| lib/leaveRequestLink.ts:14 | 未知：無法靜態推導完整站內目標 |
| lib/lmsStudentGrades.ts:292 | 未知：無法靜態推導完整站內目標 |
| lib/lmsStudentGrades.ts:320 | 未知：無法靜態推導完整站內目標 |
| lib/lmsStudentGrades.ts:372 | 未知：無法靜態推導完整站內目標 |
| lib/lostFoundListNavigation.ts:15 | 未知：無法靜態推導完整站內目標 |
| lib/lostFoundListNavigation.ts:22 | 未知：無法靜態推導完整站內目標 |
| lib/lostFoundListNavigation.ts:51 | 未知：無法靜態推導完整站內目標 |
| lib/lostFoundListNavigation.ts:55 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:32 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:41 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:42 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:51 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:58 | 未知：無法靜態推導完整站內目標 |
| lib/merchantWorkspaceNavigation.ts:77 | 未知：無法靜態推導完整站內目標 |
| lib/mobileNavigationInset.ts:54 | 未知：無法靜態推導完整站內目標 |
| lib/mobileNavigationInset.ts:105 | 未知：無法靜態推導完整站內目標 |
| lib/mobileNavigationInset.ts:108 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:10 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:14 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:20 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:22 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:22 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:26 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:38 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:68 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:73 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:73 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:84 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:88 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:113 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:133 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:142 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:152 | 未知：無法靜態推導完整站內目標 |
| lib/navigation.ts:177 | 未知：無法靜態推導完整站內目標 |
| lib/notificationInboxNavigation.ts:4 | 未知：無法靜態推導完整站內目標 |
| lib/notificationInboxNavigation.ts:4 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:107 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:134 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:150 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:182 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:190 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/agentAwarenessSources.ts:219 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantContracts.ts:86 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/actions.ts:606 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/actions.ts:615 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/adapter.ts:405 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/adapter.ts:409 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/campusMap.ts:172 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/campusMap.ts:203 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/campusMapAdapter.ts:133 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/campusMapAdapter.ts:154 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossService.ts:94 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:146 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:222 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:222 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:233 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:236 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:236 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:327 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:328 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:343 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:344 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:352 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/crossServiceRequest.ts:354 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:82 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:82 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:85 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:85 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:91 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/directRead.ts:91 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:47 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:52 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:53 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:54 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:58 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/information.ts:110 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/libraryCatalog.ts:40 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/libraryCatalog.ts:67 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/lostFound.ts:136 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/lostFoundAdapter.ts:17 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/merchantWorkspace.ts:222 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicCampus.ts:101 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicCampusAdapter.ts:48 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicCampusAdapter.ts:81 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicCampusAdapter.ts:129 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicCampusSelection.ts:20 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicEventAdapter.ts:66 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/publicSocial.ts:161 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/runner.ts:1012 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/schoolInfo.ts:87 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/schoolInfo.ts:116 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/teacherWorkspace.ts:153 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:137 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:140 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:141 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:189 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:207 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:287 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:505 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:509 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:516 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1084 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1188 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1232 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1266 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1284 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1295 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1347 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1467 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/assistantV2/tools.ts:1744 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:29 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:34 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:44 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:49 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:50 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:51 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:52 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:55 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:57 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:60 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:62 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:67 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:71 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:79 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:90 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:102 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:120 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:121 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:130 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:131 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:138 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:144 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:146 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:151 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:154 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:158 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:170 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:173 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:175 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/googleAccountLink.ts:176 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/oauth.ts:48 | 未知：無法靜態推導完整站內目標 |
| lib/nuni/oauth.ts:204 | 未知：無法靜態推導完整站內目標 |
| lib/nuniHomeOverview.ts:97 | 未知：無法靜態推導完整站內目標 |
| lib/nuniHomeOverview.ts:170 | 未知：無法靜態推導完整站內目標 |
| lib/nuniStudentGrades.ts:29 | 未知：無法靜態推導完整站內目標 |
| lib/nuniStudentGrades.ts:80 | 未知：無法靜態推導完整站內目標 |
| lib/primaryNavigation.ts:15 | 未知：無法靜態推導完整站內目標 |
| lib/primaryNavigation.ts:24 | 未知：無法靜態推導完整站內目標 |
| lib/primaryNavigation.ts:30 | 未知：無法靜態推導完整站內目標 |
| lib/primaryNavigation.ts:47 | 未知：無法靜態推導完整站內目標 |
| lib/primaryNavigation.ts:55 | 未知：無法靜態推導完整站內目標 |
| lib/privateFiles.ts:84 | 未知：無法靜態推導完整站內目標 |
| lib/privateFiles.ts:124 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:841 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:850 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:853 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:864 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:868 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:871 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:874 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:882 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:894 | 未知：無法靜態推導完整站內目標 |
| lib/privateMessages.ts:937 | 未知：無法靜態推導完整站內目標 |
| lib/schoolCourseReconciliation.ts:158 | 未知：無法靜態推導完整站內目標 |
| lib/schoolStudentGrades.ts:94 | 未知：無法靜態推導完整站內目標 |
| lib/schoolStudentGrades.ts:109 | 未知：無法靜態推導完整站內目標 |
| lib/server/campusIpv4Fetch.ts:62 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileRoutes.ts:224 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileRoutes.ts:249 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileRoutes.ts:269 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileRoutes.ts:327 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileRoutes.ts:337 | 未知：無法靜態推導完整站內目標 |
| lib/server/privateFileUploads.ts:195 | 未知：無法靜態推導完整站內目標 |
| lib/server/puCampusClient.ts:607 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:117 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:120 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:123 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:125 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:172 | 未知：無法靜態推導完整站內目標 |
| lib/server/puEdgeRelay.ts:249 | 未知：無法靜態推導完整站內目標 |
| lib/server/signInPuStudentId.ts:159 | 未知：無法靜態推導完整站內目標 |
| lib/server/signInPuStudentId.ts:162 | 未知：無法靜態推導完整站內目標 |
| lib/server/signInPuStudentId.ts:200 | 未知：無法靜態推導完整站內目標 |
| lib/server/signInPuStudentId.ts:274 | 未知：無法靜態推導完整站內目標 |
| lib/server/timetableShareHandlers.ts:249 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassCoursesHandler.ts:59 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassDownloadTransport.ts:110 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassIntegrationSource.ts:85 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassIntegrationSource.ts:102 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassIntegrationSource.ts:166 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassIntegrationSource.ts:186 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassIntegrationSource.ts:188 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassLmsHandler.ts:172 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassLmsHandler.ts:197 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassLmsHandler.ts:217 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassLmsHandler.ts:226 | 未知：無法靜態推導完整站內目標 |
| lib/server/tronClassSubmissionCandidate.ts:103 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:13 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:21 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:21 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:25 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:29 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:44 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:48 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:51 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:53 | 未知：無法靜態推導完整站內目標 |
| lib/serviceListNavigation.ts:55 | 未知：無法靜態推導完整站內目標 |
| lib/todayCourseWork.ts:130 | 未知：無法靜態推導完整站內目標 |
| lib/todayScreen.ts:48 | 未知：無法靜態推導完整站內目標 |
| lib/transit-direct.ts:285 | 未知：無法靜態推導完整站內目標 |
| lib/transit-direct.ts:321 | 未知：無法靜態推導完整站內目標 |
| lib/transit-direct.ts:336 | 未知：無法靜態推導完整站內目標 |
| lib/transit-server.ts:573 | 未知：無法靜態推導完整站內目標 |
| lib/transit-transfer.ts:319 | 未知：無法靜態推導完整站內目標 |
| lib/transit-transfer.ts:544 | 未知：無法靜態推導完整站內目標 |
| lib/transit.ts:890 | 未知：無法靜態推導完整站內目標 |
| lib/transit.ts:1092 | 未知：無法靜態推導完整站內目標 |
| lib/tronClassLms.ts:53 | 未知：無法靜態推導完整站內目標 |
| lib/tronClassLms.ts:68 | 未知：無法靜態推導完整站內目標 |
| lib/tronClassLms.ts:77 | 未知：無法靜態推導完整站內目標 |
| lib/tronClassLmsSnapshot.ts:27 | 未知：無法靜態推導完整站內目標 |

## 學生（331 筆）

| 來源 | 目標 | 結果 |
| --- | --- | --- |
| app/account-deletion/page.tsx:18 | /settings | 有路由／已知導向／靜態檔 |
| app/account-deletion/page.tsx:25 | /account-deletion/status | 有路由／已知導向／靜態檔 |
| app/account-deletion/status/DeletionStatusView.tsx:146 | /privacy | 有路由／已知導向／靜態檔 |
| app/account-deletion/status/DeletionStatusView.tsx:148 | /account-deletion | 有路由／已知導向／靜態檔 |
| app/ai-assistant/AgentCards.tsx:274 | /map?route=__dynamic__,__dynamic__ | 有路由／已知導向／靜態檔 |
| app/ai-assistant/AgentCards.tsx:390 | /map?focus=__dynamic__ | 有路由／已知導向／靜態檔 |
| app/ai-assistant/AgentCards.tsx:996 | /map?route=__dynamic__,__dynamic__ | 有路由／已知導向／靜態檔 |
| app/ai-assistant/CampusSensePanel.tsx:87 | /today-v2 | 有路由／已知導向／靜態檔 |
| app/ai-assistant/CampusSensePanel.tsx:113 | /announcements | 有路由／已知導向／靜態檔 |
| app/ai-assistant/CampusSensePanel.tsx:136 | /timetable | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:338 | /timetable | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:339 | /#courses | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:340 | /map | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:341 | /cafeteria | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:382 | /orders | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:575 | /explore | 有路由／已知導向／靜態檔 |
| app/ai-assistant/LegacyAssistant.tsx:611 | /ai-assistant | 有路由／已知導向／靜態檔 |
| app/ai-assistant/page.tsx:15 | /food | 有路由／已知導向／靜態檔 |
| app/announcements/[id]/page.tsx:234 | /announcements | 有路由／已知導向／靜態檔 |
| app/announcements/page.tsx:129 | /announcements | 有路由／已知導向／靜態檔 |
| app/announcements/page.tsx:213 | /announcements | 有路由／已知導向／靜態檔 |
| app/announcements/page.tsx:557 | /announcements | 有路由／已知導向／靜態檔 |
| app/appeals/page.tsx:68 | /appeals | 有路由／已知導向／靜態檔 |
| app/appeals/page.tsx:243 | /timetable | 有路由／已知導向／靜態檔 |
| app/auth/account/AccountEntry.tsx:355 | /privacy | 有路由／已知導向／靜態檔 |
| app/auth/account/AccountEntry.tsx:356 | /terms | 有路由／已知導向／靜態檔 |
| app/auth/account/AccountEntry.tsx:357 | /support | 有路由／已知導向／靜態檔 |
| app/auth/account/AccountEntry.tsx:358 | /account-deletion | 有路由／已知導向／靜態檔 |
| app/auth/account/callback/page.tsx:34 | /auth/account?method=school | 有路由／已知導向／靜態檔 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:177 | /auth/platform/link/google/start | 有路由／已知導向／靜態檔 |
| app/auth/platform/link/google/GoogleLinkEntry.tsx:250 | /classroom/account | 有路由／已知導向／靜態檔 |
| app/calendar/page.tsx:12 | /events | 有路由／已知導向／靜態檔 |
| app/calendar/page.tsx:13 | /calendar | 有路由／已知導向／靜態檔 |
| app/community/_components/CommunityAccess.tsx:18 | /social | 有路由／已知導向／靜態檔 |
| app/community/_components/CreatorProfile.tsx:335 | /settings | 有路由／已知導向／靜態檔 |
| app/community/page.tsx:45 | /social?campus=all | 有路由／已知導向／靜態檔 |
| app/community/page.tsx:106 | /dms | 有路由／已知導向／靜態檔 |
| app/community/page.tsx:109 | /groups | 有路由／已知導向／靜態檔 |
| app/community/page.tsx:112 | /friends | 有路由／已知導向／靜態檔 |
| app/community/page.tsx:115 | /social | 有路由／已知導向／靜態檔 |
| app/community/post/[postId]/page.tsx:432 | /community | 有路由／已知導向／靜態檔 |
| app/community/post/new/page.tsx:207 | /login | 有路由／已知導向／靜態檔 |
| app/community/post/new/page.tsx:427 | /community | 有路由／已知導向／靜態檔 |
| app/demo/account/page.tsx:4 | /settings?section=platform | 有路由／已知導向／靜態檔 |
| app/dms/new/page.tsx:16 | /dms/new | 有路由／已知導向／靜態檔 |
| app/groups/ClubAdmin.tsx:300 | /login | 有路由／已知導向／靜態檔 |
| app/hub/page.tsx:5 | / | 有路由／已知導向／靜態檔 |
| app/layout.tsx:70 | /icons/icon-180x180.png | 有路由／已知導向／靜態檔 |
| app/leave/LeavePageClient.tsx:153 | /leave | 有路由／已知導向／靜態檔 |
| app/leave/LeavePageClient.tsx:169 | /leave | 有路由／已知導向／靜態檔 |
| app/leave/LeavePageClient.tsx:461 | /timetable | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:87 | /import | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:145 | /search | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:241 | /login | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:281 | /tronclass | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:444 | /privacy | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:447 | /terms | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:452 | /login | 有路由／已知導向／靜態檔 |
| app/login/page.tsx:456 | / | 有路由／已知導向／靜態檔 |
| app/lost-found/page.tsx:80 | /lost-found | 有路由／已知導向／靜態檔 |
| app/lost-found/page.tsx:145 | /lost-found | 有路由／已知導向／靜態檔 |
| app/map/CampusSpatialExplorer.tsx:2127 | /api/public/providence-footprint-reference | 有路由／已知導向／靜態檔 |
| app/map/CampusSpatialExplorer.tsx:2129 | /api/public/providence-remaining-reference | 有路由／已知導向／靜態檔 |
| app/me/page.tsx:5 | /profile | 有路由／已知導向／靜態檔 |
| app/orders/page.tsx:220 | /food | 有路由／已知導向／靜態檔 |
| app/page.tsx:279 | /tronclass | 有路由／已知導向／靜態檔 |
| app/page.tsx:279 | /classroom | 有路由／已知導向／靜態檔 |
| app/profile/MySocialProfile.tsx:105 | /settings?section=account | 有路由／已知導向／靜態檔 |
| app/profile/MySocialProfile.tsx:164 | /dms | 有路由／已知導向／靜態檔 |
| app/profile/MySocialProfile.tsx:183 | /community | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:97 | /settings?section=account | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:145 | /profile | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:151 | /timetable | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:152 | /events?saved=1 | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:154 | /community/me | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:155 | /grades?tab=semester | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:156 | /credit-planner | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:158 | /grades?tab=feedback | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:159 | /import?kind=grades | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:161 | /import?kind=grades | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:163 | /library | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:167 | /settings?section=assistant | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:170 | /settings?section=platform | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:173 | /settings?section=notifications | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:175 | /settings?section=appearance | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:176 | /settings?section=privacy | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:185 | /student-card | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:211 | /social | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:231 | /settings?section=account | 有路由／已知導向／靜態檔 |
| app/profile/page.tsx:267 | /settings | 有路由／已知導向／靜態檔 |
| app/school-courses/PublicCourseSearch.tsx:261 | /import?kind=timetable | 有路由／已知導向／靜態檔 |
| app/school-courses/PublicCourseSearch.tsx:290 | /import | 有路由／已知導向／靜態檔 |
| app/school-courses/page.tsx:187 | /school-lms?course=__dynamic__&campus=__dynamic__ | 有路由／已知導向／靜態檔 |
| app/school-courses/page.tsx:187 | /classroom | 有路由／已知導向／靜態檔 |
| app/school-lms/homework/[courseId]/[homeworkId]/page.tsx:9 | /classroom | 有路由／已知導向／靜態檔 |
| app/school-lms/layout.tsx:7 | /classroom | 有路由／已知導向／靜態檔 |
| app/school-lms/page.tsx:9 | /classroom | 有路由／已知導向／靜態檔 |
| app/school/account/page.tsx:44 | /school-info | 有路由／已知導向／靜態檔 |
| app/school/account/page.tsx:57 | /auth/account?method=school | 有路由／已知導向／靜態檔 |
| app/search/page.tsx:208 | /search | 有路由／已知導向／靜態檔 |
| app/search/page.tsx:287 | /search | 有路由／已知導向／靜態檔 |
| app/search/page.tsx:372 | /search | 有路由／已知導向／靜態檔 |
| app/search/page.tsx:400 | /search | 有路由／已知導向／靜態檔 |
| app/settings/AgentMemorySettings.tsx:76 | /settings?section=assistant | 有路由／已知導向／靜態檔 |
| app/settings/PlatformServiceControls.tsx:28 | /settings?section=assistant | 有路由／已知導向／靜態檔 |
| app/settings/PlatformServiceControls.tsx:36 | /dms | 有路由／已知導向／靜態檔 |
| app/settings/page.tsx:271 | /settings | 有路由／已知導向／靜態檔 |
| app/settings/page.tsx:706 | /classroom | 有路由／已知導向／靜態檔 |
| app/settings/page.tsx:1352 | /profile | 有路由／已知導向／靜態檔 |
| app/shops/page.tsx:18 | /food | 有路由／已知導向／靜態檔 |
| app/sso-callback/page.tsx:143 | /login | 有路由／已知導向／靜態檔 |
| app/student-card/StudentCardPage.tsx:96 | /settings?section=account | 有路由／已知導向／靜態檔 |
| app/timetable/page.tsx:15 | /classroom | 有路由／已知導向／靜態檔 |
| app/today-v2/page.tsx:4 | / | 有路由／已知導向／靜態檔 |
| app/today/page.tsx:5 | / | 有路由／已知導向／靜態檔 |
| components/AccountRoleLinks.tsx:22 | /classroom | 有路由／已知導向／靜態檔 |
| components/AccountRoleLinks.tsx:32 | /auth/account?method=school | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:251 | / | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:351 | /profile | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:447 | /life | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:453 | /support | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:492 | /ai-assistant | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:494 | /explore | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:519 | / | 有路由／已知導向／靜態檔 |
| components/AssistantWorkspaceEntry.tsx:63 | /explore | 有路由／已知導向／靜態檔 |
| components/AssistantWorkspaceProvider.tsx:499 | / | 有路由／已知導向／靜態檔 |
| components/AssistantWorkspaceProvider.tsx:505 | /ai-assistant | 有路由／已知導向／靜態檔 |
| components/AuthGuard.tsx:307 | /login | 有路由／已知導向／靜態檔 |
| components/AuthGuard.tsx:426 | / | 有路由／已知導向／靜態檔 |
| components/CampusServiceMenu.tsx:180 | /search | 有路由／已知導向／靜態檔 |
| components/CampusServiceMenu.tsx:195 | / | 有路由／已知導向／靜態檔 |
| components/ExploreExperiences.tsx:164 | /search | 有路由／已知導向／靜態檔 |
| components/ExploreExperiences.tsx:177 | /explore | 有路由／已知導向／靜態檔 |
| components/GlobalRecovery.tsx:32 | / | 有路由／已知導向／靜態檔 |
| components/GlobalRecovery.tsx:63 | / | 有路由／已知導向／靜態檔 |
| components/GlobalRecovery.tsx:64 | /support | 有路由／已知導向／靜態檔 |
| components/HomeCampusBusCard.tsx:83 | /bus | 有路由／已知導向／靜態檔 |
| components/NuniAccountPanel.tsx:183 | /classroom | 有路由／已知導向／靜態檔 |
| components/NuniAccountPanel.tsx:186 | /classroom/account | 有路由／已知導向／靜態檔 |
| components/NuniSignIn.tsx:154 | /privacy | 有路由／已知導向／靜態檔 |
| components/NuniSignIn.tsx:154 | /terms | 有路由／已知導向／靜態檔 |
| components/PWAInstallBanner.tsx:57 | /settings?section=general | 有路由／已知導向／靜態檔 |
| components/PageRecovery.tsx:29 | /search | 有路由／已知導向／靜態檔 |
| components/PageRecovery.tsx:61 | /search | 有路由／已知導向／靜態檔 |
| components/QuickCampusEntry.tsx:163 | /search | 有路由／已知導向／靜態檔 |
| components/QuickCampusEntry.tsx:193 | / | 有路由／已知導向／靜態檔 |
| components/RequireAdmin.tsx:14 | /classroom | 有路由／已知導向／靜態檔 |
| components/ServiceDirectory.tsx:348 | /life | 有路由／已知導向／靜態檔 |
| components/ServiceDirectory.tsx:348 | /connect | 有路由／已知導向／靜態檔 |
| components/SiteFooter.tsx:13 | /terms | 有路由／已知導向／靜態檔 |
| components/SiteFooter.tsx:14 | /privacy | 有路由／已知導向／靜態檔 |
| components/SiteFooter.tsx:15 | /support | 有路由／已知導向／靜態檔 |
| components/SiteFooter.tsx:16 | /account-deletion | 有路由／已知導向／靜態檔 |
| components/SiteFooter.tsx:17 | /settings | 有路由／已知導向／靜態檔 |
| components/StudentCardEntry.tsx:11 | /student-card | 有路由／已知導向／靜態檔 |
| components/TodayCampusEntry.tsx:461 | /explore | 有路由／已知導向／靜態檔 |
| components/academic/AcademicNavigation.tsx:109 | /timetable | 有路由／已知導向／靜態檔 |
| components/academic/AcademicNavigation.tsx:119 | /import?kind=events | 有路由／已知導向／靜態檔 |
| components/academic/AcademicNavigation.tsx:119 | /import?kind=grades | 有路由／已知導向／靜態檔 |
| components/academic/AcademicNavigation.tsx:119 | /import?kind=timetable | 有路由／已知導向／靜態檔 |
| components/academic/GradesTabs.tsx:25 | /grades?tab=feedback | 有路由／已知導向／靜態檔 |
| components/academic/GradesTabs.tsx:31 | /grades?tab=semester | 有路由／已知導向／靜態檔 |
| components/academic/SchoolLearningLinks.tsx:31 | /import?kind=timetable | 有路由／已知導向／靜態檔 |
| components/academic/SchoolLearningLinks.tsx:47 | /tronclass | 有路由／已知導向／靜態檔 |
| components/calendar/PersonalCalendar.tsx:391 | /tronclass?campus=pu | 有路由／已知導向／靜態檔 |
| components/calendar/PersonalCalendar.tsx:445 | /import?kind=events | 有路由／已知導向／靜態檔 |
| components/calendar/PersonalCalendar.tsx:446 | / | 有路由／已知導向／靜態檔 |
| components/calendar/PersonalCalendar.tsx:1482 | /tronclass?campus=pu | 有路由／已知導向／靜態檔 |
| components/events/CampusEventsWorkspace.tsx:27 | /events | 有路由／已知導向／靜態檔 |
| components/events/CampusEventsWorkspace.tsx:39 | /events | 有路由／已知導向／靜態檔 |
| components/events/EventList.tsx:75 | /events | 有路由／已知導向／靜態檔 |
| components/events/EventList.tsx:100 | /events | 有路由／已知導向／靜態檔 |
| components/events/EventList.tsx:158 | /events | 有路由／已知導向／靜態檔 |
| components/imports/PersonalImportCenter.tsx:2453 | /classroom | 有路由／已知導向／靜態檔 |
| components/imports/PersonalImportSummary.tsx:16 | /import?kind=__dynamic__ | 有路由／已知導向／靜態檔 |
| components/imports/PersonalImportSummary.tsx:49 | /import?kind=__dynamic__ | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:177 | /dms | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:180 | /messages | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:193 | /messages | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:193 | /dms | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:267 | /dms/new | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:270 | /friends | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:273 | /groups | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:371 | /dms/new | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:605 | /dms | 有路由／已知導向／靜態檔 |
| components/messaging/Messaging.tsx:606 | /dms/new | 有路由／已知導向／靜態檔 |
| components/messaging/NewPrivateConversation.tsx:57 | /dms | 有路由／已知導向／靜態檔 |
| components/messaging/NewPrivateConversation.tsx:157 | /dms | 有路由／已知導向／靜態檔 |
| components/messaging/NewPrivateConversation.tsx:158 | /dms/new | 有路由／已知導向／靜態檔 |
| components/timetable/PersonalTimetable.tsx:1291 | /friends | 有路由／已知導向／靜態檔 |
| components/today/StudentToday.tsx:259 | /classroom | 有路由／已知導向／靜態檔 |
| components/today/StudentToday.tsx:298 | / | 有路由／已知導向／靜態檔 |
| components/today/StudentToday.tsx:494 | /calendar | 有路由／已知導向／靜態檔 |
| components/today/StudentToday.tsx:502 | /calendar | 有路由／已知導向／靜態檔 |
| components/today/StudentToday.tsx:520 | /classroom | 有路由／已知導向／靜態檔 |
| components/today/TodayAgentPanel.tsx:323 | /settings?section=assistant | 有路由／已知導向／靜態檔 |
| components/today/TodayAgentPanel.tsx:400 | /classroom | 有路由／已知導向／靜態檔 |
| components/today/TodaySchoolCoursework.tsx:37 | /tronclass?campus=pu | 有路由／已知導向／靜態檔 |
| components/today/TodaySchoolCoursework.tsx:46 | /tronclass?campus=pu | 有路由／已知導向／靜態檔 |
| components/today/TodayUnreadNotifications.tsx:62 | /messages | 有路由／已知導向／靜態檔 |
| components/today/TodayWelcome.tsx:73 | /life | 有路由／已知導向／靜態檔 |
| components/today/TodayWelcome.tsx:87 | / | 有路由／已知導向／靜態檔 |
| components/today/TodayWelcome.tsx:92 | /classroom | 有路由／已知導向／靜態檔 |
| components/today/TodayWelcome.tsx:93 | /calendar | 有路由／已知導向／靜態檔 |
| components/today/TodayWelcome.tsx:121 | /search | 有路由／已知導向／靜態檔 |
| features/food/FoodWorkspace.tsx:101 | /cafeteria | 有路由／已知導向／靜態檔 |
| features/food/FoodWorkspace.tsx:104 | /orders | 有路由／已知導向／靜態檔 |
| features/food/FoodWorkspace.tsx:130 | /food | 有路由／已知導向／靜態檔 |
| features/nuni/NuniApp.tsx:626 | /tronclass | 有路由／已知導向／靜態檔 |
| features/nuni/NuniApp.tsx:648 | /classroom | 有路由／已知導向／靜態檔 |
| features/nuni/NuniApp.tsx:652 | /auth/platform/link/google | 有路由／已知導向／靜態檔 |
| features/nuni/NuniApp.tsx:681 | /classroom | 有路由／已知導向／靜態檔 |
| features/nuni/StudentGrades.tsx:166 | /classroom | 有路由／已知導向／靜態檔 |
| features/nuni/StudentGrades.tsx:425 | /classroom | 有路由／已知導向／靜態檔 |
| features/nuni/StudentGrades.tsx:440 | /classroom | 有路由／已知導向／靜態檔 |
| features/nuni/WorkspaceList.tsx:199 | /grades?tab=feedback | 有路由／已知導向／靜態檔 |
| features/nuni/assistant/AssistantTronClassResult.tsx:71 | /tronclass | 有路由／已知導向／靜態檔 |
| features/nuni/assistant/AssistantTronClassResult.tsx:139 | /tronclass | 有路由／已知導向／靜態檔 |
| features/nuni/studyNavigation.ts:48 | /classroom/material-bookmarks | 有路由／已知導向／靜態檔 |
| features/nuni/studyNavigation.ts:48 | /classroom | 有路由／已知導向／靜態檔 |
| features/social/SocialWorkspace.tsx:76 | /community | 有路由／已知導向／靜態檔 |
| features/social/SocialWorkspace.tsx:141 | /community | 有路由／已知導向／靜態檔 |
| features/tronclass/TronClassAgentAccess.tsx:116 | /tronclass | 有路由／已知導向／靜態檔 |
| features/tronclass/TronClassAgentAccess.tsx:132 | /ai-assistant?q=TronClass%E6%9C%89%E5%93%AA%E4%BA%9B%E6%9C%AA%E4%BA%A4%E4%BD%9C%E6%A5%AD | 有路由／已知導向／靜態檔 |
| features/tronclass/TronClassWorkspace.tsx:117 | /classroom | 有路由／已知導向／靜態檔 |
| features/tronclass/TronClassWorkspace.tsx:121 | /auth/platform/link/google | 有路由／已知導向／靜態檔 |
| features/tronclass/TronClassWorkspace.tsx:139 | /classroom/login?returnUrl=%2Ftronclass | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:15 | /school-courses | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:16 | /school-lms | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:32 | /classroom | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:33 | /classroom | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:34 | /leave | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:36 | /grades?tab=feedback | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:37 | /food | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:39 | /community/me | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:40 | /dms | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:41 | /library | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:42 | /library | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:43 | /dormitory | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:44 | /announcements | 有路由／已知導向／靜態檔 |
| lib/accountDestination.ts:51 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusNavigationLinks.ts:12 | /clubs | 有路由／已知導向／靜態檔 |
| lib/campusNavigationLinks.ts:13 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:32 | /student-card | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:38 | /calendar | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:40 | /calendar | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:48 | /import | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:54 | /timetable | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:56 | /timetable | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:64 | /leave | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:81 | /appeals | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:96 | /grades | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:98 | /grades?tab=semester | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:106 | /grades?tab=feedback | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:110 | /grades?tab=semester | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:113 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:115 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:123 | /classroom/material-bookmarks | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:128 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:131 | /school-courses | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:133 | /school-courses | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:137 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:140 | /school-lms | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:142 | /school-lms | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:146 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:149 | /credit-planner | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:151 | /credit-planner | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:159 | /groups | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:163 | /classroom | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:168 | /announcements | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:176 | /events | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:184 | /clubs | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:192 | /messages | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:200 | /dms | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:208 | /social | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:216 | /community | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:224 | /friends | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:232 | /map | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:240 | /bus | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:248 | /food | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:256 | /cafeteria | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:260 | /food | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:265 | /orders | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:269 | /food | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:274 | /dormitory | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:282 | /lost-found | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:298 | /library | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:306 | /career | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:314 | /school-info | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:322 | /ai-assistant | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:330 | /support | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:338 | /account-deletion | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:346 | /profile | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:354 | /settings | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:362 | /classroom/account | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:47 | /timetable | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:80 | /clubs | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:113 | / | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:124 | / | 有路由／已知導向／靜態檔 |
| lib/notificationInboxNavigation.ts:8 | /messages?view=__dynamic__ | 有路由／已知導向／靜態檔 |
| lib/notificationInboxNavigation.ts:8 | /messages | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/contracts.ts:301 | /settings?section=assistant | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/tools.ts:321 | /bus | 有路由／已知導向／靜態檔 |
| lib/nuni/oauth.ts:109 | /classroom/login | 有路由／已知導向／靜態檔 |
| lib/nuni/server.ts:147 | / | 有路由／已知導向／靜態檔 |
| lib/privateMessages.ts:853 | /announcements | 有路由／已知導向／靜態檔 |
| lib/privateMessages.ts:868 | /events | 有路由／已知導向／靜態檔 |
| lib/privateMessages.ts:871 | /library | 有路由／已知導向／靜態檔 |
| lib/privateMessages.ts:874 | /friends | 有路由／已知導向／靜態檔 |
| lib/privateMessages.ts:882 | /orders | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:2 | /map | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:3 | /bus | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:4 | /announcements | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:5 | /events | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:6 | /career | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:7 | /cafeteria | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:8 | /library | 有路由／已知導向／靜態檔 |
| lib/publicCampusServices.ts:9 | /school-info | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:31 | /announcements/ann-4 | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:62 | /announcements/ann-1 | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:71 | /course/c3 | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:80 | /clubs | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:110 | /announcements | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:142 | /clubs | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:151 | /clubs | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:214 | /announcements | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:4 | /timetable | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:4 | /classroom | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:4 | /grades | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:4 | /credit-planner | 有路由／已知導向／靜態檔 |
| lib/academicSections.ts:4 | /calendar | 有路由／已知導向／靜態檔 |

## 老師（18 筆）

| 來源 | 目標 | 結果 |
| --- | --- | --- |
| app/leave/review/LeaveReviewPageClient.tsx:43 | /leave/review | 有路由／已知導向／靜態檔 |
| app/leave/review/LeaveReviewPageClient.tsx:152 | /leave | 有路由／已知導向／靜態檔 |
| app/map/CampusSpatialExplorer.tsx:2128 | /api/public/providence-east-teaching-reference | 有路由／已知導向／靜態檔 |
| app/page.tsx:284 | /teacher | 有路由／已知導向／靜態檔 |
| app/teacher/page.tsx:26 | /classroom | 有路由／已知導向／靜態檔 |
| components/RequireAdmin.tsx:15 | /teacher | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:35 | /leave/review | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:72 | /leave/review | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:89 | /teacher | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:58 | /teacher/course/c1 | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:69 | /teacher/course/c1 | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/teacherWorkspace.ts:163 | /classroom | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/teacherWorkspaceAdapter.ts:55 | /classroom | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/teacherWorkspaceAdapter.ts:120 | /classroom/course/__dynamic__ | 有路由／已知導向／靜態檔 |
| lib/nuni/assistantV2/teacherWorkspaceAdapter.ts:155 | /classroom/course/__dynamic__ | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:92 | /teacher/course/c1/gradebook | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:101 | /teacher/course/c1/attendance | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:122 | /teacher/course/c1/gradebook | 有路由／已知導向／靜態檔 |

## 學校管理者（13 筆）

| 來源 | 目標 | 結果 |
| --- | --- | --- |
| app/lms-admin/page.tsx:14 | /lms-admin/courses | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:17 | /lms-admin/reports | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:20 | /lms-admin/role-matrix | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:23 | /lms-admin/members | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:26 | /lms-admin/notify | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:29 | /lms-admin/push-logs | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:32 | /lms-admin/export-jobs | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:35 | /lms-admin/ai-compliance | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:38 | /lms-admin/audit | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:41 | /lms-admin/bulk-import | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:44 | /lms-admin/wave5 | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:47 | /lms-admin/wave6 | 有路由／已知導向／靜態檔 |
| app/lms-admin/page.tsx:50 | /lms-admin/dashboard | 有路由／已知導向／靜態檔 |

## 店家（21 筆）

| 來源 | 目標 | 結果 |
| --- | --- | --- |
| components/AccountIdentity.tsx:151 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| components/AccountIdentity.tsx:159 | /merchant/apply | 有路由／已知導向／靜態檔 |
| components/AccountRoleLinks.tsx:25 | /merchant/apply | 有路由／已知導向／靜態檔 |
| components/AccountRoleLinks.tsx:28 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| components/AccountWorkspaces.tsx:121 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| components/NuniAccountPanel.tsx:189 | /merchant | 有路由／已知導向／靜態檔 |
| features/food/FoodWorkspace.tsx:108 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:85 | /merchant | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:90 | /merchant/apply | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:95 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:627 | /merchant | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:627 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:669 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:679 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:695 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:736 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:757 | /merchant/apply | 有路由／已知導向／靜態檔 |
| features/merchant/MerchantWorkspace.tsx:897 | /merchant/apply | 有路由／已知導向／靜態檔 |
| lib/accountDemoAssistant.ts:38 | /merchant/workspace | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:290 | /merchant | 有路由／已知導向／靜態檔 |
| lib/merchantWorkspaceNavigation.ts:79 | /merchant/workspace | 有路由／已知導向／靜態檔 |

## 營運（20 筆）

| 來源 | 目標 | 結果 |
| --- | --- | --- |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:83 | / | 有路由／已知導向／靜態檔 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:89 | / | 有路由／已知導向／靜態檔 |
| app/admin/announcements/SchoolAnnouncementsAdmin.tsx:185 | /announcements | 有路由／已知導向／靜態檔 |
| components/AccountRoleLinks.tsx:36 | /admin/login | 有路由／已知導向／靜態檔 |
| components/AccountWorkspaces.tsx:145 | /admin | 有路由／已知導向／靜態檔 |
| components/AppHeader.tsx:365 | /admin | 有路由／已知導向／靜態檔 |
| components/NuniAccountPanel.tsx:218 | /admin | 有路由／已知導向／靜態檔 |
| features/admin/AdminHeader.tsx:25 | / | 有路由／已知導向／靜態檔 |
| features/admin/AdminHeader.tsx:34 | / | 有路由／已知導向／靜態檔 |
| features/platform/ClassCreate.tsx:83 | /login | 有路由／已知導向／靜態檔 |
| features/platform/ClassJoin.tsx:89 | /login | 有路由／已知導向／靜態檔 |
| features/school-admin/SchoolAdminConsole.tsx:184 | /admin | 有路由／已知導向／靜態檔 |
| lib/campusServices.ts:370 | /admin | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:91 | /admin | 有路由／已知導向／靜態檔 |
| lib/demoRole.ts:102 | /admin | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:163 | /admin | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:172 | /admin | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:184 | /admin | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:193 | /admin | 有路由／已知導向／靜態檔 |
| lib/roleNotifications.ts:202 | /admin | 有路由／已知導向／靜態檔 |
