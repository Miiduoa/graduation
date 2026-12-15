/**
 * Where an engine link ("/timetable", "/announcements/<id>", ...) leads on the
 * phone, and back: which web path a phone screen stands for, so activity is
 * recorded with the same paths the web records.
 *
 * Route names are copied from the navigators, never imported from a screen:
 * - tabs: AppTabNavigator in apps/mobile/App.tsx (Today, 學習, 校園, 訊息, 我的,
 *   plus the hidden 助理 tab opened from the top bar's 「問 nuni」);
 * - screens: src/screens/HomeStack.tsx (Today), LearnStack.tsx (學習),
 *   MapStack.tsx (校園), MessagesStack.tsx (訊息), MeStack.tsx (我的),
 *   AssistantStack.tsx (助理), and PreAuthStack.tsx for the public navigation.
 *   No target is nested today; `nest` stays for a screen that lives in a
 *   stack inside a tab, and callers then use rootNavigateNested2.
 * The mapping follows VERIFIED_SERVICE_ROUTES in CampusAssistantScreen.tsx.
 * A test reads those files and checks every name below exists there.
 */
export type AgentTabName = 'Today' | '學習' | '校園' | '訊息' | '我的' | '助理';
export type AgentNestName = '校園' | '訊息';

export type AgentRoute =
  | { nav: 'school'; tab: AgentTabName; nest?: AgentNestName; screen: string; params?: Record<string, unknown> }
  | { nav: 'public'; screen: string; params?: Record<string, unknown> };

export type AgentRouteContext = { nav: 'school' | 'public'; schoolId: string };

type Target = { tab: AgentTabName; nest?: AgentNestName; screen: string; publicScreen: string | null };

/** The "nuni 注意到" screen (the list, then its settings), registered in MeStack and PreAuthStack under this name. */
export const AGENT_SETTINGS_SCREEN = 'AgentPerceptionSettings';
/**
 * Where a link with no page of its own, or one the phone cannot open, lands: the "nuni 注意到"
 * screen. It holds the list for every role and in both navigations; the Today card is the
 * student's only, and the conversation shows the list only while it is empty.
 */
export const AGENT_SCHOOL_FALLBACK = { tab: '我的', screen: AGENT_SETTINGS_SCREEN } as const;
export const AGENT_PUBLIC_FALLBACK = AGENT_SETTINGS_SCREEN;

/** First path segment of an engine link -> screen. Longer paths under it open the same screen. */
const TARGETS: Readonly<Record<string, Target>> = {
  timetable: { tab: '學習', screen: 'PersonalTimetable', publicScreen: 'PersonalTimetable' },
  calendar: { tab: '學習', screen: 'PersonalCalendar', publicScreen: 'PersonalCalendar' },
  announcements: { tab: 'Today', screen: '公告總覽', publicScreen: '公告總覽' },
  events: { tab: 'Today', screen: '活動總覽', publicScreen: '活動總覽' },
  dormitory: { tab: '校園', screen: 'Dormitory', publicScreen: 'Dormitory' },
  classroom: { tab: '學習', screen: 'CoursesHome', publicScreen: null },
  grades: { tab: '學習', screen: 'Grades', publicScreen: null },
  messages: { tab: '訊息', screen: 'Notifications', publicScreen: null },
  dms: { tab: '訊息', screen: 'Dms', publicScreen: null },
  library: { tab: '校園', screen: 'Library', publicScreen: 'Library' },
  bus: { tab: '校園', screen: 'BusV2', publicScreen: 'BusSchedule' },
  map: { tab: '校園', screen: 'MapV2', publicScreen: 'Map' },
  food: { tab: '校園', screen: '餐廳總覽', publicScreen: null },
  cafeteria: { tab: '校園', screen: '餐廳總覽', publicScreen: null },
  orders: { tab: '校園', screen: 'StudentOrders', publicScreen: null },
  settings: { tab: '我的', screen: 'Settings', publicScreen: null },
  today: { tab: 'Today', screen: 'TodayHome', publicScreen: null },
};

function fallback(ctx: AgentRouteContext): AgentRoute {
  return ctx?.nav === 'public'
    ? { nav: 'public', screen: AGENT_PUBLIC_FALLBACK }
    : { nav: 'school', tab: AGENT_SCHOOL_FALLBACK.tab, screen: AGENT_SCHOOL_FALLBACK.screen };
}

function schoolPage(target: Target, screen: string, params?: Record<string, unknown>): AgentRoute {
  return {
    nav: 'school',
    tab: target.tab,
    ...(target.nest ? { nest: target.nest } : {}),
    screen,
    ...(params ? { params } : {}),
  };
}

function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * The page an engine link has in this navigation, or null: a link that is not followed (only
 * same-app paths are: '/x', never '//host' or a scheme), a null link (a reminder) and a page this
 * navigation does not have.
 */
function pageFor(href: string | null | undefined, ctx: AgentRouteContext): AgentRoute | null {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  const path = href.split(/[?#]/)[0];
  const segments = path.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..' || /^%2e/i.test(segment))) return null;
  // '/' is the Today page on the web ("回今日頁面").
  const head = segments[0] ?? 'today';
  const target = Object.prototype.hasOwnProperty.call(TARGETS, head) ? TARGETS[head] : null;
  if (!target) return null;
  let screen = target.screen;
  let publicScreen = target.publicScreen;
  let params: Record<string, unknown> | undefined;
  // 「開啟持續留意」 and 「留意與通知設定」 link to the assistant section of the web settings; on the
  // phone that is the screen with the "nuni 注意到" switches, in both navigations.
  if (head === 'settings' && segments.length === 1 && /(?:^|[?&])section=assistant(?:&|#|$)/.test(href)) {
    return ctx?.nav === 'public'
      ? { nav: 'public', screen: AGENT_SETTINGS_SCREEN }
      : { nav: 'school', tab: '我的', screen: AGENT_SETTINGS_SCREEN };
  }
  if (head === 'announcements' && segments.length === 2) {
    const id = decoded(segments[1]);
    if (!id) return null;
    screen = '公告詳情';
    publicScreen = '公告詳情';
    // The detail screen refuses an announcement of another campus when schoolId is given.
    params = { id, schoolId: ctx.schoolId };
  }
  if (head === 'orders') {
    const query = href.includes('?') ? href.slice(href.indexOf('?') + 1).split('#')[0] : '';
    const source = new URLSearchParams(query).get('source');
    if (source) params = { ...(params ?? {}), source };
  }
  if (head === 'grades') {
    const query = href.includes('?') ? href.slice(href.indexOf('?') + 1).split('#')[0] : '';
    const tab = new URLSearchParams(query).get('tab');
    if (tab) params = { ...(params ?? {}), tab };
  }
  if (head === 'map' && segments[1] === 'accessibility') {
    screen = 'AccessibleRoute';
    const query = href.includes('?') ? href.slice(href.indexOf('?') + 1).split('#')[0] : '';
    const destination =
      decoded(segments[2] ?? '') || new URLSearchParams(query).get('destination') || undefined;
    params = destination ? { ...(params ?? {}), destination } : params;
  }
  if (ctx?.nav === 'public') {
    if (!publicScreen) return null;
    return params ? { nav: 'public', screen: publicScreen, params } : { nav: 'public', screen: publicScreen };
  }
  return schoolPage(target, screen, params);
}

/** The phone screen for an engine link; one with no page of its own here lands on the fallback. */
export function agentRouteForHref(href: string | null | undefined, ctx: AgentRouteContext): AgentRoute {
  return pageFor(href, ctx) ?? fallback(ctx);
}

/**
 * Whether a link has a page of its own in this navigation. A button for one that has none would
 * only lead to the list, under a label that promises something else.
 */
export function agentHrefOpens(href: string | null | undefined, ctx: AgentRouteContext): href is string {
  return pageFor(href, ctx) !== null;
}

/**
 * Phone screen -> the web path it stands for, as agentActivityAreaForPath and agentActivityEvent in
 * @campus/shared/src/agentActivity read it. Screens not listed are not recorded.
 */
const PATHS: Readonly<Record<string, string>> = {
  TodayHome: '/today',
  StudentToday: '/today',
  TodayCockpit: '/today',
  PersonalTimetable: '/timetable',
  CourseSchedule: '/timetable',
  NuniTimetableAssistant: '/timetable',
  PersonalCalendar: '/calendar',
  Calendar: '/calendar',
  SmartCalendarScreen: '/calendar',
  CoursesHome: '/classroom',
  LearnHome: '/classroom',
  CourseHub: '/classroom',
  CourseModules: '/classroom',
  Classroom: '/classroom',
  TronClassWorkspace: '/tronclass',
  QuizCenter: '/classroom',
  HomeworkSubmit: '/classroom',
  CourseMaterialViewer: '/classroom',
  Grades: '/grades',
  CourseGradebook: '/grades',
  MyQuizScores: '/grades',
  CourseScores: '/grades',
  公告總覽: '/announcements',
  公告詳情: '/announcements',
  活動總覽: '/events',
  活動詳情: '/events',
  餐廳總覽: '/food',
  Cafeteria: '/food',
  MenuDetail: '/food',
  StudentOrders: '/orders',
  Library: '/library',
  LibraryCatalog: '/library',
  BusSchedule: '/bus',
  BusV2: '/bus',
  BusStopDetail: '/bus',
  Map: '/map',
  MapV2: '/map',
  PoiDetail: '/map',
  Dormitory: '/dormitory',
  LostFound: '/lost-found',
  PlatformLostFound: '/lost-found',
  Clubs: '/clubs',
  ClubDetail: '/clubs',
  Groups: '/groups',
  GroupDetail: '/groups',
  CampusSocialScreen: '/community',
  ConnectServices: '/connect/services',
  Inbox: '/messages',
  MessagesHome: '/messages',
  Notifications: '/messages',
  Dms: '/dms',
  Chat: '/dms',
  CreditAuditStack: '/credit-planner',
  Career: '/career',
  StudentCard: '/student-card',
  SchoolInfo: '/school-info',
  CourseAppeals: '/appeals',
  GlobalSearch: '/search',
  AIChat: '/ai-assistant',
  CampusAssistant: '/ai-assistant',
  Settings: '/settings',
  NotificationSettings: '/settings',
  MeHome: '/me',
};

/**
 * The web path recorded for a visit to this screen, or null when it is not recorded. For an
 * announcement detail, pass its params to keep the announcement (the activity module keeps ids of
 * public content and drops anything that looks like a person).
 */
export function agentPathForRoute(routeName: string | null | undefined, params?: unknown): string | null {
  if (typeof routeName !== 'string' || !Object.prototype.hasOwnProperty.call(PATHS, routeName)) return null;
  const path = PATHS[routeName];
  if (routeName === '公告詳情' && params && typeof params === 'object') {
    const raw = (params as { id?: unknown; announcementId?: unknown }).id ?? (params as { announcementId?: unknown }).announcementId;
    if (typeof raw === 'string' && raw && !raw.includes('/') && raw !== '.' && raw !== '..') {
      return `${path}/${encodeURIComponent(raw)}`;
    }
  }
  return path;
}

/** Test seam: every target and recorded screen, to check them against the navigators. */
export const AGENT_ROUTE_TABLE = {
  targets: TARGETS,
  paths: PATHS,
};
