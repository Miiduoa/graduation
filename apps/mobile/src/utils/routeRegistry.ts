/**
 * Route Registry — 中央 route ↔ tab 對照表
 *
 * React Navigation 的 `navigate('SomeRoute')` 在「目前所在 navigator 找不到 SomeRoute」
 * 時不會 throw，只會 silent console.warn → 按鈕看起來「沒反應」。
 *
 * 解法：所有 cross-tab navigation 都要用 `navigate('TabName', { screen: 'RouteName', params })`。
 * 本檔提供：
 *   - ROUTE_TO_TAB：route 名稱 → 所屬 tab 名稱
 *   - resolveTabForRoute(route)：查 tab
 *   - 給 safeNavigate 使用，自動 cross-tab 跳轉
 *
 * 同名 route 出現在多個 stack（例如 'AdminDashboard' 在 LearnStack 和 MeStack）→
 * 此處選「最主要展示位置」作為 canonical tab。
 */

export type TabName = 'Today' | '助理' | '學習' | '我的';

/**
 * Source of truth：每個 route 屬於哪個 tab。
 * 若某 route 沒列出 → 視為當前 stack 內路由（不需 cross-tab）。
 */
export const ROUTE_TO_TAB: Record<string, TabName> = {
  // ── Today tab ──────────────────────────────────────────
  TodayHome: 'Today',
  AIChat: '助理',
  AssistantAwareness: '助理',
  AssistantMemory: '助理',
  NuniTimetableAssistant: '我的',
  公告總覽: 'Today',
  公告詳情: 'Today',
  活動總覽: 'Today',
  活動詳情: 'Today',
  SmartCalendarScreen: 'Today',

  // ── 學習 tab（學生/老師/TA/主任/餐廳 cockpit 與相關工具）─────
  LearnHome: '學習',
  CoursesHome: '學習',
  // deprecated 別名：4+1 改版前的 'AcademicStack' 還有殘留 caller（LearnAiFirstScreen 等）。
  // 把它導向學習 tab，safeNavigate 會自動 fallback 到 LearnHome / CoursesHome 而不噴 alert。
  AcademicStack: '學習',
  CourseHub: '學習',
  CourseAppeals: '學習',
  CourseModules: '學習',
  CourseCatalog: '學習',
  TronClassWorkspace: '學習',
  CourseSchedule: '學習',
  PersonalImport: '學習',
  PersonalTimetable: '學習',
  PersonalCalendar: '學習',
  CourseMaterialViewer: '學習',
  CourseDiscussion: '學習',
  DiscussionThreadDetail: '學習',
  CourseNotes: '學習',
  CourseScores: '學習',
  CourseGradebook: '學習',
  AddCourse: '學習',
  Attendance: '學習',
  AttendanceLive: '學習',
  AttendanceAnalytics: '學習',
  AttendanceMultiMethod: '學習',
  Classroom: '學習',
  QuizCenter: '學習',
  QuizTaking: '學習',
  PeerReview: '學習',
  PeerReviewSubmit: '學習',
  HomeworkSubmit: '學習',
  TeacherGrading: '學習',
  VideoMaterial: '學習',
  Survey: '學習',
  MyQuizScores: '學習',
  MyAttendanceHistory: '學習',
  TeachingHub: '學習',
  AdminDashboard: '學習',
  AdminCourseVerify: '學習',
  Grades: '學習',
  AcademicOverview: '學習',
  AcademicInsights: '學習',
  LearningAnalytics: '學習',
  AICourseAdvisor: '學習',
  Calendar: '學習',
  // 共用 cockpit / AI / 新增 screen 都在 LearnStack
  TodayCockpit: '學習',
  TeacherCockpit: '學習',
  PomodoroSession: '學習',
  AIAgentObservatory: '學習',
  AIAgentConsole: '學習',
  StudentOrders: '學習',
  CreditAuditStack: '學習',

  // ── 助理 tab 內的校園巢狀堆疊（助理開啟校園服務）──────────
  CampusHome: '助理',
  Explore: '助理',
  MapV2: '助理',
  Library: '助理',
  LibraryCatalog: '助理',
  SchoolInfo: '助理',
  Dormitory: '助理',
  Career: '助理',
  Clubs: '助理',
  ClubDetail: '助理',
  Health: '助理',
  BusSchedule: '助理',
  BusStopDetail: '助理',
  BusV2: '助理',
  OnBusMode: '助理',
  TripPlanner: '助理',
  TransportHub: '助理',
  PoiDetail: '助理',
  AccessibleRoute: '助理',
  PlatformLostFound: '助理',
  LostFound: '助理',
  LostFoundDetail: '助理',
  LostFoundPost: '助理',
  PrintService: '助理',
  餐廳總覽: '助理',
  Cafeteria: '助理',
  Storefront: '助理',
  HonestOrder: '助理',
  MenuDetail: '助理',
  MenuSubscription: '助理',
  Ordering: '助理',
  Payment: '助理',
  AdminCafeteria: '助理',

  // ── 我的 tab 內的訊息巢狀堆疊（訊息收進「我的」）──────────
  MessagesHome: '我的',
  Inbox: '我的',
  Chat: '我的',
  Dms: '我的',
  Groups: '我的',
  GroupDetail: '我的',
  GroupMembers: '我的',
  GroupAssignments: '我的',
  GroupPost: '我的',
  AssignmentDetail: '我的',
  FriendSearch: '我的',
  FriendsManage: '我的',
  FollowingLists: '我的',
  CampusSocialScreen: '我的',
  BoardDetail: '我的',
  PostCompose: '我的',
  CreatorPostCompose: '我的',
  PostDetail: '我的',
  StoryCompose: '我的',
  CreatorProfile: '我的',
  Notifications: '我的',

  // ── 我的 tab ───────────────────────────────────────────
  MeHome: '我的',
  SSOLogin: '我的',
  NuniWorkspace: '我的',
  ProfileEdit: '我的',
  PrivacySettings: '我的',
  Settings: '我的',
  AssistantPermissions: '我的',
  NotificationSettings: '我的',
  LanguageSettings: '我的',
  AccessibilitySettings: '我的',
  AccountDeletion: '我的',
  BlockedUsers: '我的',
  BugReport: '我的',
  Feedback: '我的',
  Help: '我的',
  DataExport: '我的',
  ThemePreview: '我的',
  WidgetPreview: '我的',
  Achievements: '我的',
  MerchantHub: '我的',
  ServiceTickets: '我的',
  GlobalSearch: '我的',
  QRCode: '我的',
  StudentCard: '我的',
};

/**
 * 巢狀堆疊對照：某些 route 不在分頁 stack 的第一層，而是掛在分頁內的巢狀 stack。
 * 例如校園服務在「助理」分頁內的「校園」巢狀 MapStack，訊息在「我的」分頁內的
 * 「訊息」巢狀 MessagesStack。跨分頁導覽需多帶一層 screen 參數。
 */
export const ROUTE_NEST: Record<string, string> = {
  CampusHome: '校園',
  Explore: '校園',
  MapV2: '校園',
  Library: '校園',
  LibraryCatalog: '校園',
  SchoolInfo: '校園',
  Dormitory: '校園',
  Career: '校園',
  Clubs: '校園',
  ClubDetail: '校園',
  Health: '校園',
  BusSchedule: '校園',
  BusStopDetail: '校園',
  BusV2: '校園',
  OnBusMode: '校園',
  TripPlanner: '校園',
  TransportHub: '校園',
  PoiDetail: '校園',
  AccessibleRoute: '校園',
  PlatformLostFound: '校園',
  LostFound: '校園',
  LostFoundDetail: '校園',
  LostFoundPost: '校園',
  PrintService: '校園',
  餐廳總覽: '校園',
  Cafeteria: '校園',
  Storefront: '校園',
  HonestOrder: '校園',
  MenuDetail: '校園',
  MenuSubscription: '校園',
  Ordering: '校園',
  Payment: '校園',
  AdminCafeteria: '校園',
  MessagesHome: '訊息',
  Inbox: '訊息',
  Chat: '訊息',
  Dms: '訊息',
  Groups: '訊息',
  GroupDetail: '訊息',
  GroupMembers: '訊息',
  GroupAssignments: '訊息',
  GroupPost: '訊息',
  AssignmentDetail: '訊息',
  FriendSearch: '訊息',
  FriendsManage: '訊息',
  FollowingLists: '訊息',
  CampusSocialScreen: '訊息',
  BoardDetail: '訊息',
  PostCompose: '訊息',
  CreatorPostCompose: '訊息',
  PostDetail: '訊息',
  StoryCompose: '訊息',
  CreatorProfile: '訊息',
  Notifications: '訊息',
};

export function resolveNestForRoute(route: string): string | null {
  return ROUTE_NEST[route] ?? null;
}

export function resolveTabForRoute(route: string): TabName | null {
  return ROUTE_TO_TAB[route] ?? null;
}

/**
 * 判斷目前 navigator 或可向上傳遞導航的祖先是否註冊此路由。
 * 兄弟分頁已掛載的子路由仍須帶上分頁名稱，不能直接 navigate 到該子路由。
 */
export function isRouteRegistered(
  navigation: { getState?: () => unknown; getParent?: () => unknown } | null | undefined,
  route: string,
): boolean {
  try {
    let cursor: unknown = navigation;
    const visited = new Set<unknown>();
    for (let depth = 0; depth < 10 && cursor && typeof cursor === 'object'; depth++) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const navigator = cursor as { getState?: () => unknown; getParent?: () => unknown };
      const state = navigator.getState?.();
      if (state && typeof state === 'object') {
        const names = (state as { routeNames?: unknown }).routeNames;
        if (Array.isArray(names) && names.includes(route)) return true;
      }
      cursor = navigator.getParent?.();
    }
    return false;
  } catch {
    return false;
  }
}
