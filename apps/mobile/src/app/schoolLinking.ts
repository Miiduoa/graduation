import { getStateFromPath, type LinkingOptions, type PathConfig } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import type {
  AssistantTabParamList,
  CampusStackParamList,
  MeTabParamList,
  MessagesStackParamList,
  RootTabParamList,
} from './rootNavigation';
import { rewriteLegacyShopsPath } from './legacyShopsPath';
import { rewriteDeprecatedCampusPath } from './deprecatedCampusPath';
import { isReservedMaestroHarnessUrl } from './maestroHarnessLink';

/** Each stack supplies its own home so a cold deep link can return to the correct section. */
const assistantLinking: PathConfig<AssistantTabParamList> = {
  initialRouteName: 'AIChat',
  screens: {
    AIChat: 'assistant',
    AssistantAwareness: 'assistant/awareness',
    AssistantMemory: 'assistant/memory',
    AssistantTaskLog: 'assistant/tasks',
  },
};

const meLinking: PathConfig<MeTabParamList> = {
  initialRouteName: 'MeHome',
  screens: {
    MeHome: 'profile',
    PrivacySettings: 'settings/privacy',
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
    SyncStatus: 'sync-status',
    SSOLogin: 'sso-login',
    NuniWorkspace: 'campus-one',
  },
};

const campusLinking: PathConfig<CampusStackParamList> = {
  initialRouteName: 'CampusDirectory',
  screens: {
    CampusDirectory: 'campus-directory',
    Explore: 'explore',
    CampusHome: 'campus',
    MapV2: 'map',
    PoiDetail: 'poi/:id',
    AccessibleRoute: {
      path: 'accessible-route/:destination?',
      parse: {
        destination: (value: string | undefined) => (value && value.length ? value : undefined),
      },
    },
    TripPlanner: 'trip-planner',
    TransportHub: 'transport',
    StudentOrders: {
      path: 'orders',
      parse: {
        source: (value: string | undefined) => (value && value.length ? value : undefined),
        orderId: (value: string | undefined) => (value && value.length ? value : undefined),
        schoolId: (value: string | undefined) => (value && value.length ? value : undefined),
      },
    },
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
};

const messagesLinking: PathConfig<MessagesStackParamList> = {
  initialRouteName: 'ConnectHome',
  screens: {
    ConnectHome: 'connect',
    ConnectServices: 'connect/services',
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
};

/** Keep public URI paths stable while resolving school-session links to their current tab. */
export const schoolLinking: LinkingOptions<RootTabParamList> = {
  prefixes: [Linking.createURL('/'), 'campus://'],
  config: {
    screens: {
      Today: {
        // A cold link to the calendar or an event keeps 今天 under it, so Back has a path.
        initialRouteName: 'TodayHome',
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
          Grades: {
            path: 'grades',
            parse: {
              tab: (value: string | undefined) => (value && value.length ? value : undefined),
            },
          },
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
      校園: campusLinking,
      訊息: messagesLinking,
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
