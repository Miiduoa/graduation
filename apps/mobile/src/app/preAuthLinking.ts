import { getStateFromPath, type LinkingOptions, type PathConfigMap } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import type { useGuestCampusHandoff } from './guestCampusHandoff';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import {
  PUBLIC_STACKS,
  publicTabForShellTab,
  publicTabHome,
  type PublicTabName,
  type PublicTabParamList,
} from './publicShell';
import type { RootTabName } from './rootNavigation';
import { schoolLinking } from './schoolLinking';
import { rewriteLegacyShopsPath } from './legacyShopsPath';
import { rewriteDeprecatedCampusPath } from './deprecatedCampusPath';
import { isReservedMaestroHarnessUrl } from './maestroHarnessLink';
import { parseStudentCardDeepLink } from './studentCardDeepLink';

function ignorePublicNavigationUrl(url: string | null | undefined): boolean {
  return Boolean(parseStudentCardDeepLink(url) || isReservedMaestroHarnessUrl(url));
}

async function initialPublicURL(read: () => Promise<string | null> = () => Linking.getInitialURL()) {
  const url = await read();
  return ignorePublicNavigationUrl(url) ? null : url;
}

type PublicStackScreens = PathConfigMap<PreAuthStackParamList>;

/**
 * 公開頁面的連結路徑，依所屬分頁分組。路徑與學校殼層（schoolLinking）相同、分頁也相同，
 * 所以同一個連結不論有沒有學校連線，都會落在同一個分頁。
 */
const publicTabScreens: Record<PublicTabName, PublicStackScreens> = {
  PublicToday: {
    公告總覽: 'announcements',
    公告詳情: 'announcement/:id',
    活動總覽: 'events',
    活動詳情: 'event/:id',
  },
  PublicAssistant: {
    AIChat: 'assistant',
    AssistantAwareness: 'assistant/awareness',
    AssistantMemory: 'assistant/memory',
    AssistantPermissions: 'assistant/permissions',
  },
  PublicConnect: { PublicConnectHome: 'connect' },
  PublicExplore: {
    CampusDirectory: 'campus-directory',
    Explore: 'explore',
    Map: 'map',
    Library: 'library',
    LibraryCatalog: 'library/catalog',
    Dormitory: 'dormitory',
    Career: 'career',
    Health: 'health',
    PlatformLostFound: 'platform-lost-found/:id?',
    SchoolInfo: 'school-info',
    BusSchedule: 'bus',
  },
  PublicLearn: {
    CourseCatalog: 'course-catalog',
    TronClassWorkspace: 'tronclass',
    OralExamDemo: 'demo/oral-exam',
    PersonalTimetable: 'personal-timetable',
    PersonalCalendar: {
      path: 'personal-calendar/:eventId?',
      parse: {
        eventId: (value: string | undefined) => (value && value.length ? value : undefined),
      },
    },
  },
  PublicMe: {
    DeviceSettings: 'settings',
    LanguageSettings: 'settings/language',
    StudentCard: 'student-card',
    NuniWorkspace: 'campus-one',
    SSOLogin: 'sso-login',
  },
};

const publicShellScreens = Object.fromEntries(
  PUBLIC_STACKS.map((tab) => [
    tab.name,
    { initialRouteName: tab.home, screens: publicTabScreens[tab.name] },
  ]),
) as NonNullable<LinkingOptions<PublicTabParamList>['config']>['screens'];

/** 學校殼層各分頁的首頁；公開殼層改開同一分頁的公開首頁。 */
const SCHOOL_TAB_HOMES = new Set(['TodayHome', 'LearnHome', 'CampusDirectory', 'ConnectHome', 'MeHome', 'AIChat']);

/** 學校專屬頁面在「連接學校帳號」說明裡的名稱；只用這份固定對照，不採用連結內的任何文字。 */
const SCHOOL_FEATURE_LABELS: Record<string, string> = {
  SmartCalendarScreen: '校園行事曆',
  CampusGame: '校園遊戲',
  CoursesHome: '課程',
  TeachingHub: '授課工作',
  AdminDashboard: '校園管理',
  CourseSchedule: '學校課表',
  AddCourse: '新增課程',
  CourseHub: '課程工作區',
  CourseModules: '課程單元',
  QuizCenter: '測驗',
  Attendance: '點名',
  Classroom: '課堂',
  AcademicOverview: '學業總覽',
  AcademicInsights: '學業分析',
  LearningAnalytics: '學習分析',
  CourseGradebook: '成績簿',
  Grades: '成績',
  Calendar: '學習行事曆',
  AICourseAdvisor: '選課助理',
  AdminCourseVerify: '課程認證',
  CampusHome: '校園服務目錄',
  PoiDetail: '地點詳情',
  ARNavigation: 'AR 導航',
  AccessibleRoute: '無障礙路線',
  餐廳總覽: '校園餐廳',
  MenuDetail: '校園餐廳菜單',
  Ordering: '校園餐廳訂單',
  MenuSubscription: '菜單訂閱',
  Clubs: '社團',
  ClubDetail: '社團',
  PrintService: '列印服務',
  LostFound: '校內失物招領',
  LostFoundDetail: '校內失物招領',
  LostFoundPost: '校內失物招領',
  Payment: '校園支付',
  CampusSocialScreen: '校園社群',
  ConnectServices: '社群服務',
  BoardDetail: '校園社群看板',
  PostCompose: '校園社群發文',
  StoryCompose: '校園社群限時動態',
  PostDetail: '校園社群貼文',
  CreatorProfile: '校園個人頁',
  Notifications: '通知',
  Inbox: '訊息',
  MessagesHome: '訊息',
  Groups: '群組',
  GroupDetail: '群組',
  GroupPost: '群組貼文',
  GroupAssignments: '群組作業',
  AssignmentDetail: '作業',
  Dms: '私訊',
  FriendSearch: '找朋友',
  FriendsManage: '好友',
  FollowingLists: '追蹤名單',
  Chat: '對話',
  PrivacySettings: '隱私與資料',
  Settings: '設定',
  NotificationSettings: '通知設定',
  ProfileEdit: '個人資料',
  QRCode: 'QR 名片',
  GlobalSearch: '搜尋',
  Achievements: '成就紀錄',
  CampusGarden: '校園花園',
  DataExport: '資料匯出',
  AccountDeletion: '刪除學校帳號資料',
  ServiceTickets: '設施與工單',
};

type LinkState = ReturnType<typeof getStateFromPath>;

/**
 * 公開殼層收到學校專屬連結（例如通知裡的群組或成績）時，不開啟任何學校頁面，
 * 也不帶連結參數；改在同一個分頁顯示「連接學校帳號」說明，而不是什麼都不做。
 */
function leafRouteName(state: { routes?: Array<{ name: string; state?: { routes?: Array<{ name: string; state?: unknown }> } }> } | undefined): string | undefined {
  const routes = state?.routes;
  if (!routes?.length) return undefined;
  const last = routes[routes.length - 1];
  return last.state ? leafRouteName(last.state as typeof state) : last.name;
}

function schoolOnlyLinkState(path: string): LinkState {
  const school = getStateFromPath(path, schoolLinking.config);
  const tabRoute = school?.routes[school.routes.length - 1];
  if (!tabRoute) return undefined;
  const tab = publicTabForShellTab(tabRoute.name as RootTabName);
  const home = publicTabHome(tab);
  const leaf = leafRouteName(tabRoute.state);
  if (!leaf || SCHOOL_TAB_HOMES.has(leaf)) {
    return { routes: [{ name: tab, state: { routes: [{ name: home }] } }] } as LinkState;
  }
  return {
    routes: [
      {
        name: tab,
        state: {
          index: 1,
          routes: [
            { name: home },
            { name: 'SchoolConnection', params: { feature: SCHOOL_FEATURE_LABELS[leaf] ?? '這個頁面' } },
          ],
        },
      },
    ],
  } as LinkState;
}

/** 訪客與 nuni 帳號使用的公開五分頁殼層（PublicTabNavigator）的連結設定。 */
export const preAuthLinking: LinkingOptions<PublicTabParamList> = {
  prefixes: [Linking.createURL('/'), 'campus://'],
  config: { screens: publicShellScreens },
  getStateFromPath: (path, options) => {
    const rewritten = rewriteDeprecatedCampusPath(rewriteLegacyShopsPath(path));
    return getStateFromPath(rewritten, options) ?? schoolOnlyLinkState(rewritten);
  },
  getInitialURL: () => initialPublicURL(),
  subscribe: (listener) => {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (!ignorePublicNavigationUrl(url)) listener(url);
    });
    return () => subscription.remove();
  },
};

/**
 * readInitialURL：App 傳入「每次啟動只處理一次」的開啟連結（見 launchLink），
 * 避免公開導覽重新掛載時又把同一個連結推回畫面。
 */
export function publicLinkingForHandoff(
  handoff: ReturnType<typeof useGuestCampusHandoff>,
  readInitialURL?: () => Promise<string | null>,
) {
  if (!handoff && !readInitialURL) return preAuthLinking;
  return {
    ...preAuthLinking,
    getInitialURL: async () => {
      const url = await initialPublicURL(readInitialURL);
      return handoff ? handoff.initialURL(url) : url;
    },
  };
}
