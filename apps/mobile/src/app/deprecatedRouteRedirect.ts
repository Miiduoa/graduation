/** 已刪或已改名的路由：未處理的導覽 silent 轉到現行畫面，不再彈 alert。nest 為巢狀堆疊名稱（例如助理分頁內的「校園」）。 */
export type DeprecatedRouteRedirect = {
  tab: string;
  screen: string;
  nest?: string;
  mapParams?: (params?: Record<string, unknown>) => Record<string, unknown> | undefined;
};

function passParams(params?: Record<string, unknown>): Record<string, unknown> | undefined {
  return params;
}

function arNavigationParams(params?: Record<string, unknown>): Record<string, unknown> | undefined {
  const destinationId =
    typeof params?.destinationId === 'string' && params.destinationId.trim()
      ? params.destinationId.trim()
      : undefined;
  if (!destinationId) return params;
  return {
    ...params,
    focusPoiId: destinationId,
    toPoiId: destinationId,
    poiId: destinationId,
  };
}

export const DEPRECATED_ROUTE_REDIRECT: Record<string, DeprecatedRouteRedirect> = {
  AcademicStack: { tab: '學習', screen: 'CoursesHome' },
  TeachingStack: { tab: '學習', screen: 'TeachingHub' },
  StaffStack: { tab: 'Today', screen: 'TodayHome' },
  DepartmentStack: { tab: 'Today', screen: 'TodayHome' },
  AdminStack: { tab: '學習', screen: 'AdminDashboard' },
  StaffHub: { tab: 'Today', screen: 'TodayHome' },
  DepartmentHub: { tab: 'Today', screen: 'TodayHome' },
  DemoStory: { tab: 'Today', screen: 'TodayHome' },
  GradeWhatIf: { tab: 'Today', screen: 'TodayHome' },
  MistakeRepertoire: { tab: 'Today', screen: 'TodayHome' },
  StudentInbox: { tab: 'Today', screen: 'TodayHome' },
  MonthlySummary: { tab: 'Today', screen: 'TodayHome' },
  VendorRevenueReport: { tab: 'Today', screen: 'TodayHome' },
  VendorLoyaltyPush: { tab: 'Today', screen: 'TodayHome' },
  VendorMenuManage: { tab: 'Today', screen: 'TodayHome' },
  StudentRisk: { tab: 'Today', screen: 'TodayHome' },
  TeachingEvaluation: { tab: 'Today', screen: 'TodayHome' },
  AITrustCard: { tab: 'Today', screen: 'TodayHome' },
  AIStudyBuddy: { tab: 'Today', screen: 'TodayHome' },
  LifeRequests: { tab: 'Today', screen: 'TodayHome' },
  Clubs: { tab: 'Today', screen: 'TodayHome' },
  Career: { tab: 'Today', screen: 'TodayHome' },
  Dormitory: { tab: '助理', nest: '校園', screen: 'Dormitory' },
  DormitoryScreen: { tab: '助理', nest: '校園', screen: 'Dormitory' },
  SmartDashboard: { tab: 'Today', screen: 'TodayHome' },
  CourseHubV2: { tab: 'Today', screen: 'TodayHome' },
  CourseMaterialsV2: { tab: 'Today', screen: 'TodayHome' },
  CourseAssignmentsV2: { tab: 'Today', screen: 'TodayHome' },
  CourseAssignmentDetailV2: { tab: 'Today', screen: 'TodayHome' },
  CourseQuizzesV2: { tab: 'Today', screen: 'TodayHome' },
  CourseQuizTakingV2: { tab: 'Today', screen: 'TodayHome' },
  CourseForumV2: { tab: 'Today', screen: 'TodayHome' },
  CourseForumTopicV2: { tab: 'Today', screen: 'TodayHome' },
  CourseAnnouncementsV2: { tab: 'Today', screen: 'TodayHome' },
  CourseGradesV2: { tab: 'Today', screen: 'TodayHome' },
  CourseAIAssistantV2: { tab: 'Today', screen: 'TodayHome' },
  CourseQuestionBankV2: { tab: 'Today', screen: 'TodayHome' },
  CourseLiveV2: { tab: 'Today', screen: 'TodayHome' },
  DataFlowDebug: { tab: 'Today', screen: 'TodayHome' },
  PostLoginDebug: { tab: 'Today', screen: 'TodayHome' },
  ThemePreview: { tab: 'Today', screen: 'TodayHome' },
  WidgetPreview: { tab: 'Today', screen: 'TodayHome' },
  // 2026-12 分頁收斂後下導覽的畫面：舊 navigate / 深連結改走現行替代。
  Map: { tab: '助理', nest: '校園', screen: 'MapV2', mapParams: passParams },
  ARNavigation: {
    tab: '助理',
    nest: '校園',
    screen: 'MapV2',
    mapParams: arNavigationParams,
  },
  CampusGame: { tab: 'Today', screen: 'TodayHome' },
  CampusGarden: { tab: '我的', screen: 'Achievements' },
  Companion: { tab: '我的', screen: 'Achievements' },
  CompanionCollection: { tab: '我的', screen: 'Achievements' },
  Constellation: { tab: '我的', screen: 'Achievements' },
  AIModelManager: { tab: '我的', screen: 'Settings' },
};

export function resolveDeprecatedRouteRedirect(
  routeName: string,
): DeprecatedRouteRedirect | undefined {
  return DEPRECATED_ROUTE_REDIRECT[routeName];
}

/** 把舊路由名稱與參數轉成現行分頁／巢狀畫面，供 safeNavigate 與未處理導覽使用。 */
export function resolveDeprecatedNavigation(
  routeName: string,
  params?: Record<string, unknown>,
): { tab: string; screen: string; nest?: string; params?: Record<string, unknown> } | undefined {
  const redirect = DEPRECATED_ROUTE_REDIRECT[routeName];
  if (!redirect) return undefined;
  return {
    tab: redirect.tab,
    screen: redirect.screen,
    nest: redirect.nest,
    params: redirect.mapParams ? redirect.mapParams(params) : params,
  };
}
