import { getStateFromPath, type LinkingOptions, type PathConfig } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import type { AssistantTabParamList, MeTabParamList, RootTabParamList } from './rootNavigation';
import { rewriteLegacyShopsPath } from './legacyShopsPath';
import { rewriteDeprecatedCampusPath } from './deprecatedCampusPath';
import { isReservedMaestroHarnessUrl } from './maestroHarnessLink';

/**
 * 助理／我的分頁的連結設定單獨標註型別：巢狀堆疊的 initialRouteName
 * 若寫在 schoolLinking 的物件字面值內，會被 React Navigation v7 的
 * PathConfigMap 條件型別推斷為 never（NavigatorScreenParams 聯合型別
 * 的推斷限制），但執行期 getStateFromPath 需要它來補上返回首頁
 *（例如 career 連結返回 Explore）。單獨標註後直接以索引型別檢查，
 * 可正確推斷。
 */
const assistantLinking: PathConfig<AssistantTabParamList> = {
  initialRouteName: 'AIChat',
  screens: {
    AIChat: 'assistant',
    AssistantAwareness: 'assistant/awareness',
    AssistantMemory: 'assistant/memory',
    校園: {
      initialRouteName: 'Explore',
      screens: {
        Explore: 'explore',
        CampusHome: 'campus',
        MapV2: 'map',
        PoiDetail: 'poi/:id',
        AccessibleRoute: 'accessible-route/:destination',
        BusSchedule: 'bus',
        餐廳總覽: 'cafeteria',
        MenuDetail: 'menu/:id',
        Ordering: 'ordering/:menuId',
        MenuSubscription: 'menu-subscription',
        Library: 'library',
        Dormitory: 'dormitory',
        Career: 'career',
        Clubs: 'clubs',
        ClubDetail: 'clubs/:groupId',
        SchoolInfo: 'school-info',
        Health: 'health',
        PrintService: 'print',
        LostFound: 'lost-found',
        PlatformLostFound: 'platform-lost-found/:id?',
        LostFoundDetail: 'lost-found/:id',
        LostFoundPost: 'lost-found/post',
        Payment: 'payment',
      },
    },
  },
};

const meLinking: PathConfig<MeTabParamList> = {
  initialRouteName: 'MeHome',
  screens: {
    MeHome: 'profile',
    Settings: 'settings',
    LanguageSettings: 'settings/language',
    NotificationSettings: 'notification-settings',
    ProfileEdit: 'profile/edit',
    QRCode: 'qrcode',
    StudentCard: 'student-card',
    GlobalSearch: 'search',
    Achievements: 'achievements',
    DataExport: 'data-export',
    AccountDeletion: 'account-deletion',
    BlockedUsers: 'blocked-users',
    SSOLogin: 'sso-login',
    NuniWorkspace: 'campus-one',
    訊息: {
      initialRouteName: 'Inbox',
      screens: {
        CampusSocialScreen: 'community',
        BoardDetail: 'board/:boardId',
        PostCompose: 'post/new',
        StoryCompose: 'story/new',
        PostDetail: 'post/:postId',
        CreatorProfile: 'community/member/:memberUid',
        Notifications: 'notifications',
        Inbox: 'inbox',
        MessagesHome: 'messages',
        Groups: 'groups',
        GroupDetail: 'group/:groupId',
        GroupPost: 'group/:groupId/post/:postId',
        GroupAssignments: 'group/:groupId/assignments',
        AssignmentDetail: 'group/:groupId/assignment/:assignmentId',
        Dms: 'dms',
        FriendSearch: 'friend-search',
        FriendsManage: 'friends',
        FollowingLists: 'following-lists',
        Chat: 'chat/:peerId',
        AdminCourseVerify: 'messages/course-verify',
      },
    },
  },
};

/** Keep public URI paths stable while resolving school-session links to their current tab. */
export const schoolLinking: LinkingOptions<RootTabParamList> = {
  prefixes: [Linking.createURL('/'), 'campus://'],
  config: {
    screens: {
      Today: {
        screens: {
          TodayHome: 'home',
          公告總覽: 'announcements',
          公告詳情: 'announcement/:id',
          活動總覽: 'events',
          活動詳情: 'event/:id',
          SmartCalendarScreen: 'calendar',
        },
      },
      學習: {
        initialRouteName: 'LearnHome',
        screens: {
          LearnHome: 'learn',
          CoursesHome: 'courses',
          TeachingHub: 'teaching',
          AdminDashboard: 'admin',
          CourseSchedule: 'schedule',
          PersonalTimetable: 'personal-timetable',
          AddCourse: 'course/new',
          CourseHub: 'course-hub',
          CourseCatalog: 'course-catalog',
          TronClassWorkspace: 'tronclass',
          CourseModules: 'course-modules',
          QuizCenter: 'quiz-center',
          Attendance: 'attendance',
          Classroom: 'classroom/:sessionId',
          AcademicOverview: 'academic-overview',
          AcademicInsights: 'academic-insights',
          LearningAnalytics: 'learning-analytics',
          CourseGradebook: 'course-gradebook',
          Grades: 'grades',
          Calendar: 'learn/calendar',
          PersonalCalendar: {
            path: 'personal-calendar/:eventId?',
            parse: {
              eventId: (value: string | undefined) => (value && value.length ? value : undefined),
            },
          },
          AICourseAdvisor: 'ai-advisor',
          AdminCourseVerify: 'course-verify',
        },
      },
      助理: assistantLinking,
      我的: meLinking,
    },
  },
  getStateFromPath: (path, options) =>
    getStateFromPath(rewriteDeprecatedCampusPath(rewriteLegacyShopsPath(path)), options),
  getInitialURL: async () => {
    const url = await Linking.getInitialURL();
    return isReservedMaestroHarnessUrl(url) ? null : url;
  },
  subscribe: (listener) => {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (!isReservedMaestroHarnessUrl(url)) listener(url);
    });
    return () => subscription.remove();
  },
};
