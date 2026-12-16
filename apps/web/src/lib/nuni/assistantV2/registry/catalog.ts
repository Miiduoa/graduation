import type {
  ActionDefinition,
  ActionRole,
  ActionUndo,
  CatalogSummary,
} from './types';

// Existing flags gate the assistant as it is today.
const V2 = 'CAMPUS_ASSISTANT_V2_ENABLED';
const V2_WRITES = 'CAMPUS_ASSISTANT_V2_WRITES_ENABLED';
const V2_ORDERING = 'CAMPUS_ASSISTANT_V2_ORDERING_ENABLED';
// Future per-domain write flags. Every one defaults to off.
const AG_PERSONAL = 'CAMPUS_ASSISTANT_AGENT_PERSONAL_WRITES_ENABLED';
const AG_ACCOUNT = 'CAMPUS_ASSISTANT_AGENT_ACCOUNT_WRITES_ENABLED';
const AG_LOST_FOUND = 'CAMPUS_ASSISTANT_AGENT_LOST_FOUND_WRITES_ENABLED';
const AG_CLUB = 'CAMPUS_ASSISTANT_AGENT_CLUB_WRITES_ENABLED';
const AG_COMMUNITY = 'CAMPUS_ASSISTANT_AGENT_COMMUNITY_WRITES_ENABLED';
const AG_LEAVE = 'CAMPUS_ASSISTANT_AGENT_LEAVE_WRITES_ENABLED';
const AG_MESSAGING = 'CAMPUS_ASSISTANT_AGENT_MESSAGING_ENABLED';
const AG_SCHOOL = 'CAMPUS_ASSISTANT_AGENT_SCHOOL_WRITES_ENABLED';
const AG_TEACHING = 'CAMPUS_ASSISTANT_AGENT_TEACHING_WRITES_ENABLED';
const AG_MERCHANT = 'CAMPUS_ASSISTANT_AGENT_MERCHANT_WRITES_ENABLED';
const AG_ADMIN = 'CAMPUS_ASSISTANT_AGENT_ADMIN_WRITES_ENABLED';

type RequiredKeys = 'id' | 'domain' | 'title' | 'risk' | 'status' | 'uiApi';
type Draft = Pick<ActionDefinition, RequiredKeys> & Partial<Omit<ActionDefinition, RequiredKeys>>;
type ReadDraft = Omit<Draft, 'risk'>;

const READ_ONLY: ActionUndo = { kind: 'none', reason: '唯讀動作，不會改變任何資料' };
const IRREVERSIBLE: ActionUndo = { kind: 'none', reason: '送出後無法復原' };
const NOT_DEFINED: ActionUndo = { kind: 'none', reason: '尚未提供復原方式' };

const PERSONAL_EVENT_UNDO: ActionUndo = {
  kind: 'inverse',
  via: '依 mutationId 自個人行事曆紀錄移除該筆資料，並以 CAS 寫回',
  windowMinutes: 10,
};

const WORK_ROLES: readonly ActionRole[] = ['teacher', 'club_admin', 'merchant', 'school_admin', 'platform_admin'];

function define(draft: Draft): ActionDefinition {
  const writes = draft.risk !== 'R0';
  return {
    roles: ['student'],
    site: 'bff',
    idempotency: 'none',
    undo: !writes ? READ_ONLY : draft.risk === 'R3' ? IRREVERSIBLE : NOT_DEFINED,
    requiresConfirmation: writes,
    ...draft,
  };
}

const read = (draft: ReadDraft): ActionDefinition => define({ risk: 'R0', flag: V2, ...draft });

/**
 * One declarative entry for every user action in nuni (design doc section 2).
 * Rows that carry several model tools in the design doc are split so each
 * existing tool name appears exactly once. Descriptive only: nothing in the
 * existing tool selection or dispatch reads this catalog.
 */
export const ACTION_CATALOG: readonly ActionDefinition[] = Object.freeze([
  // ── 學生：讀取 ──
  read({ id: 'student_today_context', domain: 'personal', title: '查今天概況與下一堂課', status: 'agent',
    toolName: 'get_today_context', uiApi: 'get_today_context（個人匯入 ledger＋課表）' }),
  read({ id: 'student_week_schedule', domain: 'personal', title: '查一週課表', status: 'agent',
    toolName: 'get_schedule', uiApi: 'get_schedule；lib/timetable/store.ts' }),
  read({ id: 'student_calendar', domain: 'personal', title: '查個人行事曆', status: 'agent',
    toolName: 'get_calendar', uiApi: 'get_calendar（personal-import ledger）' }),
  read({ id: 'student_day_overview', domain: 'personal', title: '查某天總覽', status: 'agent',
    toolName: 'get_day_overview', uiApi: 'get_day_overview' }),
  read({ id: 'student_find_free_time', domain: 'personal', title: '找空檔', status: 'agent',
    toolName: 'find_free_time', uiApi: 'find_free_time' }),
  read({ id: 'student_due_work', domain: 'school', title: '查待繳作業與截止時間', status: 'agent',
    toolName: 'get_due_work', uiApi: 'get_due_work' }),
  read({ id: 'student_course_work', domain: 'school', title: '查課程作業與測驗', status: 'agent',
    toolName: 'get_course_work', uiApi: 'get_course_work' }),
  read({ id: 'student_course_materials', domain: 'school', title: '查課程教材', status: 'agent',
    toolName: 'get_materials', uiApi: 'get_materials' }),
  read({ id: 'student_course_list', domain: 'school', title: '查修課清單', status: 'agent',
    toolName: 'list_courses', uiApi: 'list_courses' }),
  read({ id: 'student_tronclass_overview', domain: 'school', title: '查 TronClass 課程與作業', status: 'agent',
    toolName: 'get_tronclass', uiApi: 'get_tronclass（tronClassOverview／tronClassDueWork，用本人授權）' }),
  read({ id: 'student_grades', domain: 'school', title: '查成績與評語', status: 'suggest',
    uiApi: 'lib/lmsStudentGrades.ts、/grades' }),
  read({ id: 'student_imported_academics', domain: 'personal', title: '查已匯入的學業紀錄與學分', status: 'agent',
    toolName: 'get_imported_academics', uiApi: 'get_imported_academics；puOfficialCreditAuditClient' }),
  read({ id: 'public_courses_search', domain: 'campus', title: '搜尋公開開課', status: 'agent',
    toolName: 'get_public_courses', uiApi: 'get_public_courses' }),
  read({ id: 'student_profile', domain: 'account', title: '查自己的個人資料', status: 'agent',
    toolName: 'get_my_profile', uiApi: 'get_my_profile' }),
  read({ id: 'student_notifications', domain: 'personal', title: '查通知', status: 'suggest',
    toolName: 'get_notifications', uiApi: 'notificationCenterStore；get_notifications 正式環境尚未接通' }),
  read({ id: 'student_read_messages', domain: 'messaging', title: '讀私訊', status: 'suggest', flag: AG_MESSAGING,
    uiApi: 'lib/privateMessages.ts、/messages、/dms' }),
  read({ id: 'student_food_orders', domain: 'ordering', title: '查自己的餐點訂單', status: 'agent',
    toolName: 'list_food_orders', uiApi: 'list_food_orders' }),
  read({ id: 'student_food_order_detail', domain: 'ordering', title: '查單筆訂單明細', status: 'agent',
    toolName: 'get_food_order', uiApi: 'get_food_order' }),
  read({ id: 'food_locations', domain: 'ordering', title: '查可點餐的店家', status: 'agent',
    toolName: 'get_food_locations', uiApi: 'get_food_locations' }),
  read({ id: 'food_menu', domain: 'ordering', title: '查菜單與價格', status: 'agent',
    toolName: 'get_food_menu', uiApi: 'get_food_menu' }),
  read({ id: 'student_clubs', domain: 'club', title: '查社團', status: 'agent',
    toolName: 'list_clubs', uiApi: 'list_clubs' }),
  read({ id: 'student_club_feed', domain: 'club', title: '查社團動態', status: 'agent',
    toolName: 'get_club_feed', uiApi: 'get_club_feed' }),
  read({ id: 'campus_announcements', domain: 'campus', title: '查校園公告', status: 'agent',
    toolName: 'get_campus_announcements', uiApi: 'get_campus_announcements' }),
  read({ id: 'campus_events', domain: 'campus', title: '查校園活動', status: 'agent',
    toolName: 'get_campus_events', uiApi: 'get_campus_events' }),
  read({ id: 'campus_map', domain: 'campus', title: '查地點與教室位置', status: 'agent',
    toolName: 'get_campus_map', uiApi: 'get_campus_map' }),
  read({ id: 'campus_info', domain: 'campus', title: '查校園資訊入口', status: 'agent',
    toolName: 'get_campus_info', uiApi: 'get_campus_info' }),
  read({ id: 'campus_transit', domain: 'campus', title: '查公車到站', status: 'agent',
    toolName: 'get_transit', uiApi: 'get_transit（lib/transit-server.ts）' }),
  read({ id: 'campus_dining', domain: 'campus', title: '查學餐', status: 'agent',
    toolName: 'get_dining', uiApi: 'get_dining' }),
  read({ id: 'library_catalog', domain: 'campus', title: '查圖書館館藏入口', status: 'agent',
    toolName: 'get_library_catalog', uiApi: 'get_library_catalog' }),
  read({ id: 'lost_found_search', domain: 'lost_found', title: '查失物招領', status: 'agent',
    toolName: 'get_lost_found', uiApi: 'get_lost_found' }),
  read({ id: 'public_social_feed', domain: 'community', title: '看公開交流', status: 'agent',
    toolName: 'get_public_social', uiApi: 'get_public_social' }),
  read({ id: 'school_info', domain: 'campus', title: '查學校地址、電話與官網', status: 'agent',
    toolName: 'get_school_info', uiApi: 'get_school_info' }),
  read({ id: 'campus_services', domain: 'campus', title: '查校園服務入口', status: 'agent',
    toolName: 'list_campus_services', uiApi: 'list_campus_services' }),
  read({ id: 'dorm_status', domain: 'school', title: '查宿舍申請狀態', status: 'suggest',
    uiApi: 'lib/dormWorkflowClient.ts、/dormitory' }),
  read({ id: 'leave_records', domain: 'school', title: '查請假紀錄', status: 'suggest',
    uiApi: 'lib/leaveRequests.ts、/leave' }),

  // ── 學生：個人寫入（R1） ──
  define({ id: 'add_personal_event', domain: 'personal', title: '新增個人行程', risk: 'R1', status: 'agent',
    toolName: 'propose_personal_event', uiApi: 'propose_personal_event → personal-import API（CAS＋mutationId）',
    idempotency: 'mutationId', undo: PERSONAL_EVENT_UNDO, flag: AG_PERSONAL, permissionKey: 'createPersonalEvent' }),
  define({ id: 'plan_study_blocks', domain: 'personal', title: '排讀書計畫', risk: 'R1', status: 'agent',
    toolName: 'propose_study_plan', uiApi: 'propose_study_plan（多張確認卡依序 revision）',
    idempotency: 'mutationId', flag: AG_PERSONAL, permissionKey: 'createPersonalEvent',
    undo: { kind: 'inverse', via: '同一批次的個人行程依 mutationId 一併撤回', windowMinutes: 10 } }),
  define({ id: 'remove_personal_event', domain: 'personal', title: '移除助理建立的個人行程', risk: 'R1',
    status: 'agent', uiApi: 'personal-imports write（CAS；僅限助理建立、依 mutationId 識別的行程）',
    idempotency: 'natural', undo: { kind: 'none', reason: '已移除的行程需重新新增' },
    flag: AG_PERSONAL, permissionKey: 'createPersonalEvent' }),
  define({ id: 'pickup_to_calendar', domain: 'personal', title: '把取餐時間加入行事曆', risk: 'R1', status: 'agent',
    uiApi: 'foodPickupRequest.ts（pickupGuard）', idempotency: 'mutationId', undo: PERSONAL_EVENT_UNDO,
    flag: V2_WRITES, permissionKey: 'createPersonalEvent' }),
  read({ id: 'open_page', domain: 'campus', title: '開啟站內頁面', status: 'agent',
    toolName: 'propose_open_page', uiApi: 'propose_open_page（固定 route map）' }),
  define({ id: 'import_timetable', domain: 'account', title: '匯入課表', risk: 'R1', status: 'suggest',
    uiApi: 'timetable/store.ts POST、puTimetableClient、personalImportCloud(Image)',
    idempotency: 'mutationId', flag: AG_ACCOUNT }),
  define({ id: 'toggle_import_sync', domain: 'account', title: '開關個人匯入同步', risk: 'R1', status: 'unsupported',
    uiApi: 'setPersonalImportSyncEnabled', idempotency: 'natural', flag: AG_ACCOUNT }),
  define({ id: 'study_reminder', domain: 'personal', title: '設定學習提醒', risk: 'R1', status: 'unsupported',
    uiApi: 'agentReminders.createAgentReminder、todayAgentFollowups', site: 'client',
    idempotency: 'client-doc-id', flag: AG_PERSONAL }),
  define({ id: 'notes_and_bookmarks', domain: 'personal', title: '筆記、教材書籤與標記已讀', risk: 'R1',
    status: 'unsupported', uiApi: 'courseNotes、materialBookmarks、markMaterialRead', site: 'client',
    idempotency: 'natural', flag: AG_PERSONAL }),
  define({ id: 'favorite_like_follow', domain: 'community', title: '收藏、按讚與追蹤', risk: 'R1', status: 'unsupported',
    uiApi: 'addFavorite/removeFavorite、toggleCampusPostLike、community/bookmarks、follows、toggleStorefrontLike',
    site: 'client', idempotency: 'natural', flag: AG_COMMUNITY }),
  define({ id: 'map_favorite', domain: 'personal', title: '收藏地圖地點', risk: 'R1', status: 'unsupported',
    uiApi: 'setMapFavorite、setDeviceMapFavorite', site: 'client', idempotency: 'natural', flag: AG_PERSONAL }),
  define({ id: 'update_profile', domain: 'account', title: '更新個人資料', risk: 'R1', status: 'unsupported',
    uiApi: 'updateUserProfile', site: 'client', idempotency: 'natural', flag: AG_ACCOUNT }),
  define({ id: 'upload_private_file', domain: 'personal', title: '上傳私人檔案', risk: 'R1', status: 'unsupported',
    uiApi: 'uploadPrivateFile、claimPrivateFile', site: 'client', idempotency: 'client-doc-id', flag: AG_PERSONAL }),

  // ── 學生：影響他人、金流或學校系統（R2／R3） ──
  define({ id: 'order_food', domain: 'ordering', title: '線上點餐下單', risk: 'R3', status: 'suggest',
    toolName: 'propose_food_order', uiApi: 'createNuniFoodClient quotes → orders；confirmCreateOrder',
    idempotency: 'derived', flag: V2_ORDERING, permissionKey: 'prepareFoodOrder' }),
  define({ id: 'reorder_last_food_order', domain: 'ordering', title: '再點上次那份餐點', risk: 'R3', status: 'suggest',
    toolName: 'reorder_last_food_order', uiApi: 'reorder_last_food_order → createNuniFoodClient quotes → orders',
    idempotency: 'derived', flag: V2_ORDERING, permissionKey: 'prepareFoodOrder' }),
  define({ id: 'submit_tronclass_assignment', domain: 'school', title: '送出 TronClass 作業', risk: 'R3',
    status: 'suggest',
    uiApi: 'tronClassSubmission、tronClassControlledSubmission、tronClassAttachmentCandidate',
    idempotency: 'derived', flag: AG_SCHOOL, permissionKey: 'submitAssignment' }),
  define({ id: 'submit_nuni_assignment', domain: 'school', title: '送出 nuni 課程作業', risk: 'R3', status: 'unsupported',
    uiApi: 'submitFirstNuniAssignment、submitCourseText、uploadAndSubmitFiles',
    idempotency: 'mutationId', flag: AG_SCHOOL }),
  define({ id: 'submit_leave_request', domain: 'school', title: '送出請假申請', risk: 'R2', status: 'suggest',
    uiApi: 'submitLeaveRequest → leaveRequestHandlers', site: 'client', idempotency: 'client-doc-id',
    flag: AG_LEAVE, undo: { kind: 'none', reason: '送審前是否可撤回尚待核實，暫不宣告復原' } }),
  define({ id: 'attendance_check_in', domain: 'school', title: '點名簽到', risk: 'R3', status: 'never',
    uiApi: 'joinCourseAttendance、tronClassAttendance PUT、requestAttendance' }),
  define({ id: 'join_club', domain: 'club', title: '加入社團或群組', risk: 'R2', status: 'unsupported',
    uiApi: 'joinGroup、joinByCode', site: 'client', idempotency: 'natural', flag: AG_CLUB,
    undo: { kind: 'inverse', via: 'leaveGroup', windowMinutes: 30 } }),
  define({ id: 'leave_club', domain: 'club', title: '退出群組', risk: 'R2', status: 'unsupported',
    uiApi: 'leaveGroup、leaveMemberGroup', site: 'client', idempotency: 'natural', flag: AG_CLUB,
    undo: { kind: 'none', reason: '退出後重新加入可能需要審核' } }),
  define({ id: 'event_registration', domain: 'club', title: '報名或取消校園活動', risk: 'R2', status: 'unsupported',
    uiApi: 'submitCampusEventIntent、campusEventRegistration、cancelEventRegistration', site: 'client',
    idempotency: 'natural', flag: AG_CLUB, undo: { kind: 'inverse', via: 'cancelEventRegistration', windowMinutes: 30 } }),
  define({ id: 'cancel_library_seat', domain: 'school', title: '取消圖書館座位預約', risk: 'R2', status: 'suggest',
    uiApi: 'cancelLibrarySeatReservation', idempotency: 'natural', flag: AG_SCHOOL,
    undo: { kind: 'none', reason: '座位釋出後無法保證重新取得' } }),
  define({ id: 'lost_found_create', domain: 'lost_found', title: '刊登失物或拾獲物（僅文字）', risk: 'R2',
    status: 'agent', uiApi: 'POST /v1/auth/platform/lost-found/create（handleLostFound，附 id 與 mutationId）',
    idempotency: 'mutationId', flag: AG_LOST_FOUND,
    undo: { kind: 'inverse', via: 'lost-found/remove（以 expectedVersion 為 1 撤下剛建立的刊登，內容被改過就不復原）',
      windowMinutes: 30 } }),
  define({ id: 'lost_found_resolve', domain: 'lost_found', title: '將自己的失物招領標示為已結案', risk: 'R2',
    status: 'agent', uiApi: 'POST /v1/auth/platform/lost-found/resolve（handleLostFound，expectedVersion＋mutationId）',
    idempotency: 'mutationId', flag: AG_LOST_FOUND,
    undo: { kind: 'none', reason: '結案時會清除聯絡方式，無法還原' } }),
  define({ id: 'lost_found_withdraw', domain: 'lost_found', title: '撤下自己的失物招領', risk: 'R2',
    status: 'agent', uiApi: 'POST /v1/auth/platform/lost-found/remove（handleLostFound，expectedVersion＋mutationId）',
    idempotency: 'mutationId', flag: AG_LOST_FOUND,
    undo: { kind: 'none', reason: '撤下後無法復原' } }),
  define({ id: 'lost_found_update', domain: 'lost_found', title: '修改失物招領內容', risk: 'R2',
    status: 'unsupported', uiApi: 'POST /v1/auth/platform/lost-found/update（handleLostFound）',
    idempotency: 'mutationId', flag: AG_LOST_FOUND }),
  define({ id: 'send_private_message', domain: 'messaging', title: '傳送私訊與照片', risk: 'R3', status: 'suggest',
    uiApi: 'sendPrivateMessage、sendPreparedPrivateMessage、uploadDmPhoto/confirmDmPhoto', site: 'client',
    idempotency: 'client-doc-id', flag: AG_MESSAGING }),
  define({ id: 'message_read_react', domain: 'messaging', title: '私訊標已讀與加表情', risk: 'R1', status: 'unsupported',
    uiApi: 'markConversationRead、togglePrivateMessageReaction', site: 'client', idempotency: 'natural',
    flag: AG_MESSAGING }),
  define({ id: 'campus_post_write', domain: 'community', title: '發布、修改或刪除校園貼文', risk: 'R2',
    status: 'unsupported', uiApi: 'createCampusPost/updateCampusPost/deleteCampusPost、uploadCampusMedia',
    site: 'client', idempotency: 'client-doc-id', flag: AG_COMMUNITY,
    undo: { kind: 'inverse', via: 'deleteCampusPost', windowMinutes: 30 } }),
  define({ id: 'campus_comment', domain: 'community', title: '留言與回覆', risk: 'R2', status: 'unsupported',
    uiApi: 'addCampusReply、postComment/deleteComment', site: 'client', idempotency: 'client-doc-id',
    flag: AG_COMMUNITY, undo: { kind: 'inverse', via: 'deleteComment', windowMinutes: 30 } }),
  define({ id: 'story_publish', domain: 'community', title: '發布限時動態與回覆動態', risk: 'R2', status: 'unsupported',
    uiApi: 'publishStory、sendStoryReply', site: 'client', idempotency: 'client-doc-id', flag: AG_COMMUNITY,
    undo: { kind: 'none', reason: '限時動態的撤回方式尚未核實' } }),
  define({ id: 'course_review', domain: 'community', title: '撰寫課程評價', risk: 'R2', status: 'unsupported',
    uiApi: 'submitCourseReview、toggleReviewHelpful', site: 'client', idempotency: 'client-doc-id',
    flag: AG_COMMUNITY, undo: { kind: 'none', reason: '評價的撤回流程尚未核實' } }),
  define({ id: 'report_content', domain: 'community', title: '檢舉內容', risk: 'R2', status: 'unsupported',
    uiApi: 'submitCampusReport', site: 'client', idempotency: 'client-doc-id', flag: AG_COMMUNITY,
    undo: { kind: 'none', reason: '檢舉送出後無法由使用者撤回' } }),
  define({ id: 'friend_request', domain: 'community', title: '交友邀請、接受與拒絕', risk: 'R2', status: 'unsupported',
    uiApi: 'sendFriendRequest/acceptFriendRequest/declineFriendRequest/cancelFriendRequest', site: 'client',
    idempotency: 'natural', flag: AG_COMMUNITY,
    undo: { kind: 'inverse', via: 'cancelFriendRequest', windowMinutes: 30 } }),
  define({ id: 'share_timetable_meetup', domain: 'community', title: '分享課表與約聚', risk: 'R2', status: 'unsupported',
    uiApi: 'createServerShare、createMeetup/deleteMeetup', site: 'client', idempotency: 'client-doc-id',
    flag: AG_COMMUNITY, undo: { kind: 'inverse', via: 'deleteMeetup', windowMinutes: 30 } }),
  define({ id: 'course_appeal', domain: 'school', title: '提出課程申訴', risk: 'R2', status: 'unsupported',
    uiApi: 'createCourseAppeal', site: 'client', idempotency: 'client-doc-id', flag: AG_SCHOOL }),
  define({ id: 'study_group_join_create', domain: 'community', title: '建立或加入讀書小組', risk: 'R2',
    status: 'unsupported', uiApi: 'StudyBuddyTab → studyGroups addDoc／updateDoc', site: 'client',
    idempotency: 'client-doc-id', flag: AG_COMMUNITY }),
  define({ id: 'group_discussion_post', domain: 'club', title: '小組討論發文', risk: 'R2', status: 'unsupported',
    uiApi: 'createGroupDiscussionPost/update/delete', site: 'client', idempotency: 'client-doc-id', flag: AG_CLUB,
    undo: { kind: 'inverse', via: '小組討論貼文刪除函式', windowMinutes: 30 } }),
  define({ id: 'submit_feedback', domain: 'account', title: '送出意見回饋', risk: 'R2', status: 'unsupported',
    uiApi: 'submitFeedback', site: 'client', idempotency: 'client-doc-id', flag: AG_ACCOUNT }),
  define({ id: 'dorm_application', domain: 'school', title: '宿舍申請', risk: 'R3', status: 'suggest',
    uiApi: 'dormWorkflowClient POST', idempotency: 'mutationId', flag: AG_SCHOOL }),
  define({ id: 'internship_workstudy_application', domain: 'school', title: '實習與工讀申請', risk: 'R3',
    status: 'unsupported', uiApi: 'careerInternshipHandlers、careerWorkstudyHandlers',
    idempotency: 'mutationId', flag: AG_SCHOOL }),
  define({ id: 'student_card', domain: 'account', title: '學生證產生與驗證', risk: 'R3', status: 'never',
    uiApi: 'StudentCardPage POST、server/studentCard.ts' }),
  define({ id: 'link_accounts', domain: 'account', title: '綁定 TronClass、學校登入與 Google 帳號', risk: 'R3',
    status: 'never',
    uiApi: 'tronClassBinding、TronClassSchoolSessionBridge、googleAccountLink、campusAccountLogin' }),
  define({ id: 'change_assistant_permissions', domain: 'account', title: '變更助理權限（助理只導向設定頁）', risk: 'R3',
    status: 'never', uiApi: 'togglePlatformAssistantPermission' }),
  define({ id: 'delete_account', domain: 'account', title: '刪除帳號', risk: 'R3', status: 'never',
    uiApi: 'account-deletion/status/deletionStatus.ts POST' }),

  // ── 老師／助教 ──
  read({ id: 'teaching_overview', domain: 'teaching', title: '查授課概況', status: 'agent', roles: ['teacher'],
    toolName: 'get_teaching_overview', uiApi: 'get_teaching_overview' }),
  read({ id: 'teaching_review_queue', domain: 'teaching', title: '查待批改佇列', status: 'agent', roles: ['teacher'],
    uiApi: 'adapter.assignmentReviewQueue、lmsReviewQueue（以授課概況呈現收件數）' }),
  define({ id: 'work_session_block', domain: 'personal', title: '安排角色工作時段', risk: 'R1', status: 'agent',
    roles: WORK_ROLES, uiApi: 'propose_personal_event（work-session 任務圖）', idempotency: 'mutationId',
    undo: PERSONAL_EVENT_UNDO, flag: V2_WRITES, permissionKey: 'createPersonalEvent' }),
  read({ id: 'teacher_gradebook_export', domain: 'teaching', title: '匯出成績簿', status: 'unsupported',
    roles: ['teacher'], flag: AG_TEACHING, uiApi: 'teacherGradebookExport' }),
  read({ id: 'teacher_learning_analytics', domain: 'teaching', title: '看學習分析', status: 'unsupported',
    roles: ['teacher'], flag: AG_TEACHING, uiApi: 'app/learning-analytics/data.ts' }),
  define({ id: 'publish_teacher_assignment', domain: 'teaching', title: '發布或修改作業', risk: 'R2', status: 'suggest',
    roles: ['teacher'], uiApi: 'publishTeacherAssignment、updateTeacherAssignment', idempotency: 'mutationId',
    flag: AG_TEACHING }),
  define({ id: 'publish_submission_grade', domain: 'teaching', title: '批改並發布成績', risk: 'R3', status: 'suggest',
    roles: ['teacher'], uiApi: 'publishSubmissionGrade', idempotency: 'mutationId', flag: AG_TEACHING }),
  define({ id: 'live_session_attendance', domain: 'teaching', title: '開課堂點名', risk: 'R2', status: 'unsupported',
    roles: ['teacher'], uiApi: 'createLiveSessionHandlers', idempotency: 'mutationId', flag: AG_TEACHING }),
  define({ id: 'course_survey', domain: 'teaching', title: '建立課程問卷', risk: 'R2', status: 'unsupported',
    roles: ['teacher'], uiApi: 'createCourseSurvey', idempotency: 'mutationId', flag: AG_TEACHING }),
  define({ id: 'approve_leave_request', domain: 'teaching', title: '審核學生請假', risk: 'R3', status: 'suggest',
    roles: ['teacher'], uiApi: 'leaveRequestHandlers', idempotency: 'mutationId', flag: AG_TEACHING }),
  define({ id: 'course_discussion_post', domain: 'teaching', title: '課程討論發文', risk: 'R2', status: 'unsupported',
    roles: ['teacher'], uiApi: 'courseDiscussion.ts', idempotency: 'mutationId', flag: AG_TEACHING }),

  // ── 社團幹部 ──
  define({ id: 'club_announcement_post', domain: 'club', title: '發布社團公告與貼文', risk: 'R2', status: 'suggest',
    roles: ['club_admin'], uiApi: 'postToGroup、clubPortalService POST', site: 'client',
    idempotency: 'client-doc-id', flag: AG_CLUB }),
  define({ id: 'club_cover', domain: 'club', title: '更換社團封面', risk: 'R2', status: 'unsupported',
    roles: ['club_admin'], uiApi: 'GroupCover → updateDoc(groups)', site: 'client', idempotency: 'natural',
    flag: AG_CLUB }),
  define({ id: 'club_create_portal', domain: 'club', title: '建立社團入口', risk: 'R2', status: 'unsupported',
    roles: ['club_admin'], uiApi: 'clubService POST、clubPortalHandlers', idempotency: 'mutationId', flag: AG_CLUB }),
  define({ id: 'club_invite_members', domain: 'club', title: '邀請成員', risk: 'R2', status: 'unsupported',
    roles: ['club_admin'], uiApi: 'groupInviteHandlers', idempotency: 'mutationId', flag: AG_CLUB }),
  define({ id: 'club_transfer_owner', domain: 'club', title: '轉移社團擁有者', risk: 'R3', status: 'unsupported',
    roles: ['club_admin'], uiApi: 'groupOwnershipService（confirmActorNoLongerOwner）',
    idempotency: 'mutationId', flag: AG_CLUB }),

  // ── 店家 ──
  read({ id: 'merchant_overview', domain: 'merchant', title: '查門市營運概況', status: 'agent', roles: ['merchant'],
    toolName: 'get_merchant_overview', uiApi: 'get_merchant_overview' }),
  define({ id: 'merchant_accepting_toggle', domain: 'merchant', title: '開關接單與門市設定', risk: 'R2',
    status: 'suggest', roles: ['merchant'], uiApi: 'setStoreAccepting、setCounterStoreSettings',
    idempotency: 'natural', flag: AG_MERCHANT }),
  define({ id: 'merchant_menu_edit', domain: 'merchant', title: '上下架與刪除菜單品項', risk: 'R2',
    status: 'unsupported', roles: ['merchant'],
    uiApi: 'createMerchantMenuClient、deleteCounterMenuItem、createMerchantConfirmations',
    idempotency: 'mutationId', flag: AG_MERCHANT }),
  define({ id: 'cancel_counter_order', domain: 'merchant', title: '取消櫃台訂單', risk: 'R3', status: 'unsupported',
    roles: ['merchant'], uiApi: 'cancelCounterOrder', idempotency: 'mutationId', flag: AG_MERCHANT }),
  define({ id: 'merchant_refund', domain: 'merchant', title: '退款', risk: 'R3', status: 'suggest',
    roles: ['merchant'], uiApi: '/refunds、nuniMerchantOperations', idempotency: 'derived', flag: AG_MERCHANT }),
  define({ id: 'remove_counter_staff', domain: 'merchant', title: '移除店員', risk: 'R3', status: 'never',
    roles: ['merchant'], uiApi: 'removeCounterStaff' }),
  define({ id: 'update_storefront', domain: 'merchant', title: '更新店面頁資訊', risk: 'R2', status: 'unsupported',
    roles: ['merchant'], uiApi: 'lib/storefront.ts → updateDoc(cafeteria)', site: 'client', idempotency: 'natural',
    flag: AG_MERCHANT }),

  // ── 校方管理員 ──
  define({ id: 'school_announcement_publish', domain: 'admin', title: '發布或刪除學校公告', risk: 'R2',
    status: 'unsupported', roles: ['school_admin'],
    uiApi: 'schoolAnnouncementsAdmin（deleteSchoolAnnouncement）、AnnouncementTopicEditor',
    idempotency: 'mutationId', flag: AG_ADMIN }),
  define({ id: 'change_member_role', domain: 'admin', title: '變更成員角色', risk: 'R3', status: 'never',
    roles: ['school_admin'], uiApi: 'updateSchoolMemberRole' }),
  define({ id: 'send_course_verification', domain: 'admin', title: '寄送課程驗證', risk: 'R2', status: 'unsupported',
    roles: ['school_admin'], uiApi: 'admin/course-verifications/verification.ts sendVerification',
    idempotency: 'mutationId', flag: AG_ADMIN }),
  define({ id: 'handle_course_appeal', domain: 'admin', title: '處理課程申訴', risk: 'R2', status: 'unsupported',
    roles: ['school_admin'], uiApi: 'timetable/store.ts → updateDoc(courseAppeals)', site: 'client',
    idempotency: 'natural', flag: AG_ADMIN }),
  define({ id: 'lms_admin', domain: 'admin', title: 'LMS 管理', risk: 'R2', status: 'unsupported',
    roles: ['school_admin'], uiApi: '/lms-admin', idempotency: 'mutationId', flag: AG_ADMIN }),

  // ── 平台管理員 ──
  define({ id: 'platform_inbox', domain: 'admin', title: '處理平台收件匣', risk: 'R2', status: 'suggest',
    roles: ['platform_admin'], uiApi: 'app/api/platform-inbox/route.ts', idempotency: 'mutationId', flag: AG_ADMIN }),
  define({ id: 'platform_oversight', domain: 'admin', title: '帳號處置與監管', risk: 'R3', status: 'never',
    roles: ['platform_admin'], uiApi: 'platformOversight、features/admin/oversightApi.ts' }),
  define({ id: 'demo_account_admin', domain: 'admin', title: '示範帳號管理', risk: 'R2', status: 'unsupported',
    roles: ['platform_admin'], uiApi: 'accountDemoRoute、accountDemoStore', idempotency: 'mutationId',
    flag: AG_ADMIN }),
  define({ id: 'tronclass_platform_closure', domain: 'admin', title: 'TronClass 平台關閉作業', risk: 'R3',
    status: 'never', roles: ['platform_admin'], uiApi: 'tronClassPlatformClosure worker' }),
]);

const BY_ID = new Map(ACTION_CATALOG.map((action) => [action.id, action]));
const BY_TOOL = new Map(
  ACTION_CATALOG.flatMap((action) => (action.toolName ? [[action.toolName, action] as const] : [])),
);

export function getAction(id: string): ActionDefinition | undefined {
  return BY_ID.get(id);
}

export function actionsForRole(role: ActionRole): readonly ActionDefinition[] {
  return ACTION_CATALOG.filter((action) => action.roles.includes(role));
}

export function actionByToolName(name: string): ActionDefinition | undefined {
  return BY_TOOL.get(name);
}

export function summarizeCatalog(catalog: readonly ActionDefinition[] = ACTION_CATALOG): CatalogSummary {
  const summary: CatalogSummary = {
    total: catalog.length,
    agent: 0,
    suggest: 0,
    unsupported: 0,
    never: 0,
    byRisk: { R0: 0, R1: 0, R2: 0, R3: 0 },
  };
  for (const action of catalog) {
    summary[action.status] += 1;
    summary.byRisk[action.risk] += 1;
  }
  return summary;
}
