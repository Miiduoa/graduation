import { getStateFromPath, type LinkingOptions } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import type { RootTabParamList } from './rootNavigation';
import { rewriteLegacyShopsPath } from './legacyShopsPath';
import { isReservedMaestroHarnessUrl } from './maestroHarnessLink';

/** Keep public URI paths stable while resolving school-session links to their current tab. */
export const schoolLinking: LinkingOptions<RootTabParamList> = {
  prefixes: [Linking.createURL('/'), 'campus://'],
  config: {
    screens: {
      Nuni: {
        initialRouteName: 'NuniHome',
        screens: {
          NuniHome: 'nuni',
        },
      },
      Today: {
        screens: {
          TodayHome: 'home',
          公告總覽: 'announcements',
          公告詳情: 'announcement/:id',
          活動總覽: 'events',
          活動詳情: 'event/:id',
          SmartCalendarScreen: 'calendar',
          CampusGame: 'home/campus-game',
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
      校園: {
        initialRouteName: 'Explore',
        screens: {
          Explore: 'explore',
          CampusHome: 'campus',
          Map: 'map',
          PoiDetail: 'poi/:id',
          ARNavigation: 'ar-nav/:destinationId',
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
      我的: {
        initialRouteName: 'MeHome',
        screens: {
          MeHome: 'profile',
          Settings: 'settings',
          NotificationSettings: 'notification-settings',
          ProfileEdit: 'profile/edit',
          QRCode: 'qrcode',
          StudentCard: 'student-card',
          GlobalSearch: 'search',
          Achievements: 'achievements',
          CampusGarden: 'campus-garden',
          DataExport: 'data-export',
          AccountDeletion: 'account-deletion',
          SSOLogin: 'sso-login',
          NuniWorkspace: 'campus-one',
        },
      },
    },
  },
  getStateFromPath: (path, options) => getStateFromPath(rewriteLegacyShopsPath(path), options),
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
