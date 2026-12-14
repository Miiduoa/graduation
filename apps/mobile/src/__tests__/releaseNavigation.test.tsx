import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
  getActionFromState,
  type ParamListBase,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { primaryTabRouter, schoolNotificationAction } from '../app/primaryNavigation';
import { CampusTabBarView, type CampusTabItem } from '../app/CampusTabBar';
import { schoolLinking } from '../app/schoolLinking';
import {
  rootNavigateNested2,
  rootNavigationRef,
  type RootTabParamList,
} from '../app/rootNavigation';
import { safeNavigate } from '../utils/safeNavigate';
import { navigateToCourseScreen } from '../utils/courseNavigation';
import { navigateFromInboxTask } from '../services/inboxActions';
import type { InboxTask } from '../data/types';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Constants from 'expo-constants';
import { HomeStack } from '../screens/HomeStack';
import { LearnStack } from '../screens/LearnStack';
import { MeStack } from '../screens/MeStack';
import { AssistantStack } from '../screens/AssistantStack';
import { MapStack } from '../screens/MapStack';
import { MessagesStack } from '../screens/MessagesStack';
import { ensureLmsV2DemoSignIn } from '../services/lmsV2DemoSignIn';
import { askCampusAssistant } from '../features/campusAssistant';
jest.mock('@react-navigation/native', () => jest.requireActual('@react-navigation/native'));
jest.mock('expo-linking', () => ({
  ...jest.requireActual('expo-linking'),
  createURL: () => 'campus://',
}));
type ReleaseTestAuth = {
  user: { uid: string };
  profile: { uid: string; role: string; roleGroup: string; schoolId: string };
  loading: boolean;
  profileLoading: boolean;
  isAdmin?: boolean;
  isEditor?: boolean;
};
let mockAuth: ReleaseTestAuth;
const mockAuthContext = React.createContext<ReleaseTestAuth | null>(null);
let mockSchool = 'pu';
jest.mock('../state/auth', () => ({
  useAuth: () => require('react').useContext(mockAuthContext) ?? mockAuth,
}));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchool } }) }));
jest.mock('../state/theme', () => ({ useThemeMode: () => ({ mode: 'light' }) }));
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isStudent: true,
    isTeacher: false,
    isAdmin: false,
    displayName: '學生',
  }),
}));
jest.mock('../ui/RouteGuard', () => ({
  RouteGuard: ({ children, requires }: { children: React.ReactNode; requires: string }) => {
    const auth = require('react').useContext(mockAuthContext);
    return requires === 'admin.dashboard' && auth.profile?.role !== 'admin' ? null : children;
  },
}));
jest.mock('../services/lmsV2FeatureFlag', () => ({ isLmsV2Enabled: () => true }));
jest.mock('../services/lmsV2DemoSignIn', () => ({
  ensureLmsV2DemoSignIn: jest.fn().mockResolvedValue({ ok: true }),
}));
jest.mock('../features/courseAdvisor', () => ({
  OFFICIAL_CATALOG_URL: 'https://mypu.pu.edu.tw/Framework/Academic/CourseCatalogSys/',
}));
jest.mock('../features/campusAssistant', () => ({
  askCampusAssistant: jest.fn(),
  getOnDeviceAssistantReadiness: jest.fn(async () => ({
    available: true,
    ready: false,
    modelId: 'smollm2-1.7b',
    reason: '尚未下載免費模型',
  })),
}));
jest.mock('../services/companionSignalRecorder', () => ({ recordCompanionEvent: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../screens/AdminDashboardScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { AdminDashboardScreen: () => React.createElement(Text, null, 'AdminDashboardScreen') };
});
jest.mock('../screens/AICourseAdvisorScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AICourseAdvisorScreen: () => React.createElement(Text, null, 'AICourseAdvisorScreen'),
  };
});
jest.mock('../screens/AIModelManagerScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AIModelManagerScreen'),
  };
});
jest.mock('../screens/ARNavigationScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ARNavigationScreen: () => React.createElement(Text, null, 'ARNavigationScreen'),
  };
});
jest.mock('../screens/AcademicOverviewAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AcademicOverviewAiFirstScreen'),
  };
});
jest.mock('../screens/AcademicScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AcademicScreen: () => React.createElement(Text, null, 'AcademicScreen'),
  };
});
jest.mock('../screens/AccessibilitySettingsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AccessibilitySettingsScreen: () =>
      React.createElement(Text, null, 'AccessibilitySettingsScreen'),
  };
});
jest.mock('../screens/AccessibleRouteScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AccessibleRouteScreen: () => React.createElement(Text, null, 'AccessibleRouteScreen'),
  };
});
jest.mock('../screens/AccountDeletionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AccountDeletionScreen: () => React.createElement(Text, null, 'AccountDeletionScreen'),
  };
});
jest.mock('../screens/BlockedUsersScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    BlockedUsersScreen: () => React.createElement(Text, null, 'BlockedUsersScreen'),
  };
});
jest.mock('../screens/AchievementsAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AchievementsAiFirstScreen'),
  };
});
jest.mock('../screens/AdminCourseVerifyScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AdminCourseVerifyScreen: () => React.createElement(Text, null, 'AdminCourseVerifyScreen'),
  };
});
jest.mock('../screens/AnnouncementDetailAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AnnouncementDetailAiFirstScreen'),
  };
});
jest.mock('../screens/AnnouncementsListAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AnnouncementsListAiFirstScreen'),
  };
});
jest.mock('../screens/AttendanceAnalyticsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AttendanceAnalyticsScreen'),
  };
});
jest.mock('../screens/AttendanceLiveScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AttendanceLiveScreen'),
  };
});
jest.mock('../screens/AttendanceMultiMethodScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'AttendanceMultiMethodScreen'),
  };
});
jest.mock('../screens/AttendanceScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    AttendanceScreen: () => React.createElement(Text, null, 'AttendanceScreen'),
  };
});
jest.mock('../screens/BugReportScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    BugReportScreen: () => React.createElement(Text, null, 'BugReportScreen'),
  };
});
jest.mock('../screens/BusAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'BusAiFirstScreen') };
});
jest.mock('../screens/BusStopDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    BusStopDetailScreen: () => React.createElement(Text, null, 'BusStopDetailScreen'),
  };
});
jest.mock('../screens/CafeteriaAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CafeteriaAiFirstScreen'),
  };
});
jest.mock('../screens/CampusGameScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CampusGameScreen: () => React.createElement(Text, null, 'CampusGameScreen'),
  };
});
jest.mock('../screens/CampusGardenScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CampusGardenScreen: () => React.createElement(Text, null, 'CampusGardenScreen'),
  };
});
jest.mock('../screens/CampusHubScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CampusHubScreen: () => React.createElement(Text, null, 'CampusHubScreen'),
  };
});
jest.mock('../screens/ChatScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, ChatScreen: () => React.createElement(Text, null, 'ChatScreen') };
});
jest.mock('../screens/ClassroomScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ClassroomScreen: () => React.createElement(Text, null, 'ClassroomScreen'),
  };
});
jest.mock('../screens/CommunityScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CommunityScreen: () => React.createElement(Text, null, 'CommunityScreen'),
  };
});
jest.mock('../screens/CompanionCollectionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CompanionCollectionScreen'),
  };
});
jest.mock('../screens/CompanionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'CompanionScreen') };
});
jest.mock('../screens/ConstellationScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'ConstellationScreen'),
  };
});
jest.mock('../screens/CourseCatalogScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CourseCatalogScreen: () => React.createElement(Text, null, 'CourseCatalogScreen'),
  };
});
jest.mock('../screens/CourseDiscussionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseDiscussionScreen'),
  };
});
jest.mock('../screens/CourseGradebookScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CourseGradebookScreen: ({ route }: { route: { params: { groupId: string } } }) =>
      React.createElement(Text, null, `CourseGradebookScreen:${route.params.groupId}`),
  };
});
jest.mock('../screens/CourseHubAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseHubAiFirstScreen'),
  };
});
jest.mock('../screens/CourseMaterialViewerScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseMaterialViewerScreen'),
  };
});
jest.mock('../screens/CourseModulesScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CourseModulesScreen: () => React.createElement(Text, null, 'CourseModulesScreen'),
  };
});
jest.mock('../screens/CourseNotesScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'CourseNotesScreen') };
});
jest.mock('../screens/CourseScoresScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'CourseScoresScreen') };
});
jest.mock('../screens/CreditAuditStack', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    CreditAuditStack: () => React.createElement(Text, null, 'CreditAuditStack'),
  };
});
jest.mock('../screens/DataExportScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    DataExportScreen: () => React.createElement(Text, null, 'DataExportScreen'),
  };
});
jest.mock('../screens/DataFlowDebugScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'DataFlowDebugScreen'),
  };
});
jest.mock('../screens/DiscussionThreadDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'DiscussionThreadDetailScreen'),
  };
});
jest.mock('../screens/social/CampusFeedSection', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, CampusFeedSection: () => React.createElement(Text, null, 'CampusFeedSection') };
});
jest.mock('../screens/DmsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, DmsScreen: () => React.createElement(Text, null, 'DmsScreen') };
});
jest.mock('../screens/EventDetailAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'EventDetailAiFirstScreen'),
  };
});
jest.mock('../screens/EventsListAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'EventsListAiFirstScreen'),
  };
});
jest.mock('../screens/FeedbackScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    FeedbackScreen: () => React.createElement(Text, null, 'FeedbackScreen'),
  };
});
jest.mock('../screens/FollowingListsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    FollowingListsScreen: () => React.createElement(Text, null, 'FollowingListsScreen'),
  };
});
jest.mock('../screens/FriendSearchScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    FriendSearchScreen: () => React.createElement(Text, null, 'FriendSearchScreen'),
  };
});
jest.mock('../screens/FriendsManageScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    FriendsManageScreen: () => React.createElement(Text, null, 'FriendsManageScreen'),
  };
});
jest.mock('../screens/GlobalSearchScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GlobalSearchScreen: () => React.createElement(Text, null, 'GlobalSearchScreen'),
  };
});
jest.mock('../screens/GoogleMapsLikeScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GoogleMapsLikeScreen: () => React.createElement(Text, null, 'GoogleMapsLikeScreen'),
  };
});
jest.mock('../screens/GroupAssignmentsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GroupAssignmentsScreen: () => React.createElement(Text, null, 'GroupAssignmentsScreen'),
  };
});
jest.mock('../screens/GroupDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GroupDetailScreen: () => React.createElement(Text, null, 'GroupDetailScreen'),
  };
});
jest.mock('../screens/GroupMembersScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GroupMembersScreen: () => React.createElement(Text, null, 'GroupMembersScreen'),
  };
});
jest.mock('../screens/GroupPostScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    GroupPostScreen: () => React.createElement(Text, null, 'GroupPostScreen'),
  };
});
jest.mock('../screens/GroupsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, GroupsScreen: () => React.createElement(Text, null, 'GroupsScreen') };
});
jest.mock('../screens/ClubDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { ClubDetailScreen: () => React.createElement(Text, null, 'ClubDetailScreen') };
});
jest.mock('../screens/HealthScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, HealthScreen: () => React.createElement(Text, null, 'HealthScreen') };
});
jest.mock('../screens/HelpScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, HelpScreen: () => React.createElement(Text, null, 'HelpScreen') };
});
jest.mock('../screens/HomeworkSubmitScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'HomeworkSubmitScreen'),
  };
});
jest.mock('../screens/IndoorFloorMapScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    IndoorFloorMapScreen: () => React.createElement(Text, null, 'IndoorFloorMapScreen'),
  };
});
jest.mock('../screens/LanguageSettingsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LanguageSettingsScreen: () => React.createElement(Text, null, 'LanguageSettingsScreen'),
  };
});
jest.mock('../screens/LearnAiFirstScreen', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { modeSwitch?: React.ReactNode; courseScope?: string }) =>
      React.createElement(
        View,
        null,
        props?.modeSwitch ?? null,
        React.createElement(Text, null, 'LearnAiFirstScreen'),
        props?.courseScope ? React.createElement(Text, null, `courseScope:${props.courseScope}`) : null,
      ),
  };
});
jest.mock('../screens/LibraryAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'LibraryAiFirstScreen'),
  };
});
jest.mock('../screens/LibraryCatalogScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LibraryCatalogScreen: () => React.createElement(Text, null, 'LibraryCatalogScreen'),
  };
});
jest.mock('../screens/LostFoundDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LostFoundDetailScreen: () => React.createElement(Text, null, 'LostFoundDetailScreen'),
  };
});
jest.mock('../screens/LostFoundPostScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LostFoundPostScreen: () => React.createElement(Text, null, 'LostFoundPostScreen'),
  };
});
jest.mock('../screens/LostFoundScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LostFoundScreen: () => React.createElement(Text, null, 'LostFoundScreen'),
  };
});
jest.mock('../screens/MeAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'MeAiFirstScreen') };
});
jest.mock('../screens/MenuDetailAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'MenuDetailAiFirstScreen'),
  };
});
jest.mock('../screens/MenuSubscriptionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    MenuSubscriptionScreen: () => React.createElement(Text, null, 'MenuSubscriptionScreen'),
  };
});
jest.mock('../screens/MyAttendanceHistoryScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'MyAttendanceHistoryScreen'),
  };
});
jest.mock('../screens/MyQuizScoresScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'MyQuizScoresScreen') };
});
jest.mock('../screens/NotificationSettingsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    NotificationSettingsScreen: () => React.createElement(Text, null, 'NotificationSettingsScreen'),
  };
});
jest.mock('../screens/NotificationsAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'NotificationsAiFirstScreen'),
  };
});
jest.mock('../screens/OnBusModeScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    OnBusModeScreen: () => React.createElement(Text, null, 'OnBusModeScreen'),
  };
});
jest.mock('../screens/OrderingScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    OrderingScreen: () => React.createElement(Text, null, 'OrderingScreen'),
  };
});
jest.mock('../screens/PaymentScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PaymentScreen: () => React.createElement(Text, null, 'PaymentScreen'),
  };
});
jest.mock('../screens/PeerReviewScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PeerReviewScreen: () => React.createElement(Text, null, 'PeerReviewScreen'),
  };
});
jest.mock('../screens/PeerReviewSubmitScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'PeerReviewSubmitScreen'),
  };
});
jest.mock('../screens/PoiDetailAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'PoiDetailAiFirstScreen'),
  };
});
jest.mock('../screens/PomodoroSessionScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'PomodoroSessionScreen'),
  };
});
jest.mock('../screens/PostLoginDebugScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PostLoginDebugScreen: () => React.createElement(Text, null, 'PostLoginDebugScreen'),
  };
});
jest.mock('../screens/PrintServiceScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PrintServiceScreen: () => React.createElement(Text, null, 'PrintServiceScreen'),
  };
});
jest.mock('../screens/ProfileEditAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'ProfileEditAiFirstScreen'),
  };
});
jest.mock('../screens/QRCodeScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, QRCodeScreen: () => React.createElement(Text, null, 'QRCodeScreen') };
});
jest.mock('../screens/QuizCenterAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'QuizCenterAiFirstScreen'),
  };
});
jest.mock('../screens/QuizTakingScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    QuizTakingScreen: () => React.createElement(Text, null, 'QuizTakingScreen'),
  };
});
jest.mock('../screens/SSOLoginScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    SSOLoginScreen: () => React.createElement(Text, null, 'SSOLoginScreen'),
  };
});
jest.mock('../screens/SettingsAiFirstScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'SettingsAiFirstScreen'),
  };
});
jest.mock('../screens/StudentTodayScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'StudentTodayScreen') };
});
jest.mock('../screens/SurveyScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'SurveyScreen') };
});
jest.mock('../screens/TeacherGradingScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'TeacherGradingScreen'),
  };
});
jest.mock('../screens/TeacherTodayScreen', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { modeSwitch?: React.ReactNode }) =>
      React.createElement(
        View,
        null,
        props?.modeSwitch ?? null,
        React.createElement(Text, null, 'TeacherTodayScreen'),
      ),
  };
});
jest.mock('../screens/ThemePreviewScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemePreviewScreen: () => React.createElement(Text, null, 'ThemePreviewScreen'),
  };
});
jest.mock('../screens/TransportHubScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    TransportHubScreen: () => React.createElement(Text, null, 'TransportHubScreen'),
  };
});
jest.mock('../screens/TripPlannerScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    TripPlannerScreen: () => React.createElement(Text, null, 'TripPlannerScreen'),
  };
});
jest.mock('../screens/UnifiedCalendarScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    UnifiedCalendarScreen: () => React.createElement(Text, null, 'UnifiedCalendarScreen'),
  };
});
jest.mock('../screens/VideoMaterialScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'VideoMaterialScreen'),
  };
});
jest.mock('../screens/WidgetPreviewScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    WidgetPreviewScreen: () => React.createElement(Text, null, 'WidgetPreviewScreen'),
  };
});
jest.mock('../screens/lmsV2/CourseAIAssistantV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseAIAssistantV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseAnnouncementsV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseAnnouncementsV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseAssignmentDetailV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseAssignmentDetailV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseAssignmentsV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseAssignmentsV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseForumTopicV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseForumTopicV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseForumV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseForumV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseGradesV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseGradesV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseHubV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'CourseHubV2Screen') };
});
jest.mock('../screens/lmsV2/CourseLiveV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, default: () => React.createElement(Text, null, 'CourseLiveV2Screen') };
});
jest.mock('../screens/lmsV2/CourseMaterialsV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseMaterialsV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseQuestionBankV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseQuestionBankV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseQuizTakingV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseQuizTakingV2Screen'),
  };
});
jest.mock('../screens/lmsV2/CourseQuizzesV2Screen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'CourseQuizzesV2Screen'),
  };
});
jest.mock('../screens/social/BoardDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    BoardDetailScreen: () => React.createElement(Text, null, 'BoardDetailScreen'),
  };
});
jest.mock('../screens/social/PostComposeScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PostComposeScreen: () => React.createElement(Text, null, 'PostComposeScreen'),
  };
});
jest.mock('../screens/social/PostDetailScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    PostDetailScreen: () => React.createElement(Text, null, 'PostDetailScreen'),
  };
});
jest.mock('../screens/social/StoryComposeScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    StoryComposeScreen: () => React.createElement(Text, null, 'StoryComposeScreen'),
  };
});
jest.mock('../screens/social/CreatorProfileScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    CreatorProfileScreen: () => React.createElement(Text, null, 'CreatorProfileScreen'),
  };
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSchool = 'pu';
  mockAuth = {
    user: { uid: 'u1' },
    profile: { uid: 'u1', role: 'student', roleGroup: 'student', schoolId: 'pu' },
    loading: false,
    profileLoading: false,
  };
  Object.assign(Constants.expoConfig!, {
    extra: { appEnv: 'production', enableUniversalDevAccounts: true },
  });
  (askCampusAssistant as jest.Mock).mockResolvedValue({
    content: '這是伺服器核實的回答。',
    hasActions: false,
  });
});
async function mount(Stack: React.ComponentType) {
  const navigation = createNavigationContainerRef<ParamListBase>();
  const view = render(
    <mockAuthContext.Provider value={{ ...mockAuth }}>
      <NavigationContainer ref={navigation}>
        <Stack />
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  return { view, navigation };
}

async function mountRootTabs() {
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const onUnhandledAction = jest.fn();
  const view = render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={rootNavigationRef} onUnhandledAction={onUnhandledAction}>
        <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="校園" component={MapStack} />
          <Tabs.Screen name="訊息" component={MessagesStack} />
          <Tabs.Screen name="我的" component={MeStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(rootNavigationRef.isReady()).toBe(true));
  return { view, navigation: rootNavigationRef, onUnhandledAction };
}
test('release AddCourse navigates to real course advice, with no simulated enrollment', async () => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate('AddCourse'));
  expect(view.getByText('查課與加退選')).toBeTruthy();
  expect(view.queryByText('確認加選')).toBeNull();
  fireEvent.press(view.getByText('查詢課程與安排'));
  await waitFor(() => expect(view.getByText('AICourseAdvisorScreen')).toBeTruthy());
  expect(ensureLmsV2DemoSignIn).not.toHaveBeenCalled();
});

test('「我的訂單」開的是真的訂單列表，不是尚未開放', async () => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate('StudentOrders'));
  await waitFor(() => expect(view.getAllByText('我的訂單').length).toBeGreaterThan(0));
  expect(view.queryByText(/校園訂餐尚未開放/)).toBeNull();
});

test.each([
  'GradeWhatIf',
  'MonthlySummary',
  'VendorRevenueReport',
  'VendorLoyaltyPush',
  'VendorMenuManage',
  'StudentRisk',
  'TeachingEvaluation',
  'AIStudyBuddy',
  'LifeRequests',
  'MistakeRepertoire',
  'StudentInbox',
  'AITrustCard',
  'StaffHub',
  'DepartmentHub',
  'DemoStory',
])('release route %s is no longer registered', async (route) => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate(route, { courseId: 'demo_c001' }));
  expect(view.getByText('LearnAiFirstScreen')).toBeTruthy();
  expect(view.queryByText(/尚未開放/)).toBeNull();
  expect(view.queryByText(`${route}Screen`)).toBeNull();
});
test.each([
  'CourseHubV2',
  'CourseMaterialsV2',
  'CourseAssignmentsV2',
  'CourseAssignmentDetailV2',
  'CourseQuizzesV2',
  'CourseQuizTakingV2',
  'CourseForumV2',
  'CourseForumTopicV2',
  'CourseAnnouncementsV2',
  'CourseGradesV2',
  'CourseAIAssistantV2',
  'CourseQuestionBankV2',
  'CourseLiveV2',
])('a direct %s deep link is not registered', async (route) => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate(route, { courseId: 'demo-course' }));
  expect(view.getByText('LearnAiFirstScreen')).toBeTruthy();
  expect(view.queryByText(/這項課程功能尚未開放/)).toBeNull();
  expect(ensureLmsV2DemoSignIn).not.toHaveBeenCalled();
});
test('SmartDashboard is no longer registered on Home', async () => {
  const { view, navigation } = await mount(HomeStack);
  act(() => navigation.navigate('SmartDashboard'));
  expect(view.getByText('StudentTodayScreen')).toBeTruthy();
});

test('legacy TodayCockpit selects the authenticated live dashboard instead of a synthetic story', async () => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate('TodayCockpit'));
  expect(view.getByText('StudentTodayScreen')).toBeTruthy();
});
test.each([
  'teacher',
  'ta',
  'club_officer',
  'department_head',
  'admin',
  'vendor',
  'staff',
  'alumni',
])('authenticated %s cannot be routed to a fabricated dashboard', async (role) => {
  mockAuth.profile = { ...mockAuth.profile, role, roleGroup: role === 'vendor' ? 'staff' : role };
  const { view } = await mount(HomeStack);
  if (role === 'teacher') expect(view.getByText('TeacherTodayScreen')).toBeTruthy();
  else if (role === 'admin') {
    expect(view.queryByText('管理公告與活動')).toBeNull();
    expect(view.getByText('開啟校園服務')).toBeTruthy();
  }
  else if (role === 'vendor') {
    expect(view.getByText('這個帳號尚未獲指派門市')).toBeTruthy();
    expect(view.getByText('前往店家進駐與門市管理')).toBeTruthy();
    expect(view.queryByText('待接單')).toBeNull();
    expect(view.queryByText(/此身分的工作台尚未開放/)).toBeNull();
  } else {
    expect(view.queryByText(/此身分的工作台尚未開放/)).toBeNull();
    expect(view.getByText('常用功能')).toBeTruthy();
    expect(view.getByText('日常與帳號')).toBeTruthy();
    expect(view.queryByText('StudentTodayScreen')).toBeNull();
  }
});

// A nested navigator uses the same tab/screen navigation contract as AppTabNavigator.
// Its sibling stacks catch the silent cross-tab failure that a single-stack mount misses.
const JourneyStack = createNativeStackNavigator<
  Record<'Today' | '學習' | '校園' | '訊息' | '助理' | '我的', undefined>,
  undefined
>();
function RoleJourneyNavigation() {
  return (
    <JourneyStack.Navigator id={undefined} screenOptions={{ headerShown: false }}>
      <JourneyStack.Screen name="Today" component={HomeStack} />
      <JourneyStack.Screen name="學習" component={LearnStack} />
      <JourneyStack.Screen name="校園" component={MapStack} />
      <JourneyStack.Screen name="訊息" component={MessagesStack} />
      <JourneyStack.Screen name="助理" component={AssistantStack} />
      <JourneyStack.Screen name="我的" component={MeStack} />
    </JourneyStack.Navigator>
  );
}

test.each(['ta', 'department_head', 'admin'])(
  '%s teaching task reaches the existing authorized course screen instead of looping to its landing',
  async (role) => {
    mockAuth.profile = { ...mockAuth.profile, role, roleGroup: role };
    const { view, navigation } = await mount(RoleJourneyNavigation);
    fireEvent.press(view.getByText('查看教學待辦'));
    await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TeachingHub'));
    expect(view.getByText('TeacherTodayScreen')).toBeTruthy();
    expect(ensureLmsV2DemoSignIn).not.toHaveBeenCalled();
  },
);

test.each(['student', 'staff', 'alumni', 'guest'])(
  '%s cannot become a teacher by opening the teaching deep link',
  async (role) => {
    mockAuth.profile = { ...mockAuth.profile, role, roleGroup: role };
    const { view, navigation } = await mount(LearnStack);
    act(() => navigation.navigate('TeachingHub'));
    expect(view.queryByText('TeacherTodayScreen')).toBeNull();
    expect(ensureLmsV2DemoSignIn).not.toHaveBeenCalled();
  },
);

test.each(['teacher', 'professor', 'ta'])(
  '%s learning tab defaults to teaching and can switch to their own enrolled coursework',
  async (role) => {
    mockAuth.profile = { ...mockAuth.profile, role, roleGroup: role === 'professor' ? 'teacher' : role };
    const { view } = await mount(LearnStack);
    expect(view.getByText('TeacherTodayScreen')).toBeTruthy();
    expect(view.getByRole('tab', { name: '授課' }).props.accessibilityState.selected).toBe(true);
    expect(view.getByRole('tab', { name: '修課' }).props.accessibilityState.selected).toBe(false);
    fireEvent.press(view.getByRole('tab', { name: '修課' }));
    expect(view.getByText('LearnAiFirstScreen')).toBeTruthy();
    expect(view.getByText('courseScope:enrolled')).toBeTruthy();
    expect(view.queryByText('TeacherTodayScreen')).toBeNull();
    expect(view.getByRole('tab', { name: '修課' }).props.accessibilityState.selected).toBe(true);
    fireEvent.press(view.getByRole('tab', { name: '授課' }));
    expect(view.getByText('TeacherTodayScreen')).toBeTruthy();
    expect(view.queryByText('LearnAiFirstScreen')).toBeNull();
  },
);

test('a student learning tab keeps the full coursework landing without a teaching switch', async () => {
  const { view } = await mount(LearnStack);
  expect(view.getByText('LearnAiFirstScreen')).toBeTruthy();
  expect(view.queryByText(/courseScope:/)).toBeNull();
  expect(view.queryByRole('tab', { name: '授課' })).toBeNull();
  expect(view.queryByText('TeacherTodayScreen')).toBeNull();
});

test('the explicit teaching deep link still opens teaching work directly', async () => {
  mockAuth.profile = { ...mockAuth.profile, role: 'teacher', roleGroup: 'teacher' };
  const { view, navigation } = await mount(LearnStack);
  fireEvent.press(view.getByRole('tab', { name: '修課' }));
  act(() => navigation.navigate('TeachingHub'));
  expect(view.getByText('TeacherTodayScreen')).toBeTruthy();
});

test.each([
  ['club_officer', 'club_officer', '我的社團', 'Clubs'],
  ['principal', 'department_head', '查看校方公告', '公告總覽'],
  ['department', 'department_head', '查詢開課與課綱', 'CourseCatalog'],
  ['department_head', 'department_head', '查詢開課與課綱', 'CourseCatalog'],
  ['school', 'admin', '管理公告與活動', 'AdminDashboard'],
  ['alumni', 'alumni', '查看校園活動', '活動總覽'],
  ['guest', 'guest', '查看校方公告', '公告總覽'],
  ['parent', '', '查看校方公告', '公告總覽'],
])('%s opens its daily task from Today', async (role, roleGroup, action, destination) => {
  mockAuth.profile = { ...mockAuth.profile, role, roleGroup };
  mockAuth.isAdmin = role === 'school';
  const { view, navigation, onUnhandledAction } = await mountRootTabs();
  if (role === 'principal' || role === 'department') {
    expect(view.getByRole('header', { name: role === 'principal' ? '校務工作' : '系所工作' })).toBeTruthy();
    expect(view.queryByText('查看教學待辦')).toBeNull();
  }
  fireEvent.press(view.getByText(action));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe(destination));
  if (role === 'club_officer') {
    expect(navigation.getCurrentRoute()?.params).toEqual({ initialSegment: 'mine' });
  }
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each(['staff', 'department', 'principal'])('school-assigned %s editor opens management from Today', async (role) => {
  mockAuth.profile = { ...mockAuth.profile, role, roleGroup: role === 'staff' ? 'staff' : 'department_head' };
  mockAuth.isEditor = true;
  const { view, navigation, onUnhandledAction } = await mountRootTabs();
  fireEvent.press(view.getByText('管理公告與活動'));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('AdminDashboard'));
  expect(view.getByText('AdminDashboardScreen')).toBeTruthy();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('club officer can resume personal coursework from the work landing', async () => {
  mockAuth.profile = { ...mockAuth.profile, role: 'club_officer', roleGroup: 'club_officer' };
  const { view, navigation } = await mount(RoleJourneyNavigation);
  fireEvent.press(view.getByText('處理我的課務'));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('LearnHome'));
  expect(view.getByText('LearnAiFirstScreen')).toBeTruthy();
});

test('staff can return to their account through the collapsed daily section', async () => {
  mockAuth.profile = { ...mockAuth.profile, role: 'staff', roleGroup: 'staff' };
  const { view, navigation } = await mount(RoleJourneyNavigation);
  expect(view.queryByText('我的帳號與設定')).toBeNull();
  fireEvent.press(view.getByText('日常與帳號'));
  fireEvent.press(view.getByText('我的帳號與設定'));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('MeHome'));
});

test('department work does not expose platform or school admin permissions', async () => {
  mockAuth.profile = { ...mockAuth.profile, role: 'department_head', roleGroup: 'department_head' };
  const { view } = await mount(HomeStack);
  expect(view.queryByText('管理公告與活動')).toBeNull();
  expect(view.queryByText('AdminDashboardScreen')).toBeNull();
  expect(view.getByText('查看教學待辦')).toBeTruthy();
});

test('role comes from the current authenticated profile, never a UID prefix or a prior account', async () => {
  mockAuth.user.uid = 'demo_admin_sys';
  mockAuth.profile.uid = 'demo_admin_sys';
  const { view, navigation } = await mount(HomeStack);
  expect(view.getByText('StudentTodayScreen')).toBeTruthy();
  mockAuth.user = { uid: 'new-user' };
  view.rerender(
    <mockAuthContext.Provider value={{ ...mockAuth }}>
      <NavigationContainer ref={navigation}>
        <HomeStack />
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  expect(view.queryByText('StudentTodayScreen')).toBeNull();
  expect(view.getByText(/目前無法確認帳號身分/)).toBeTruthy();
});
test.each(['AIChat', 'AIAgentConsole'])(
  'Home %s sends through the callable chat UI and displays only its reply',
  async (route) => {
    const { view, navigation } = await mount(HomeStack);
    act(() => navigation.navigate(route));
    fireEvent.press(view.getByRole('button', { name: '工具與設定' }));
    fireEvent.press(view.getAllByText(/^(校園模式|查詢校園即時資訊)$/)[0]);
    // Campus mode sends questions to the cloud, so it needs explicit consent first.
    fireEvent.press(view.getByRole('button', { name: '同意並使用校園模式' }));
    fireEvent.changeText(view.getByLabelText('詢問校園助理'), '本週有哪些活動？');
    await act(async () => fireEvent.press(view.getByRole('button', { name: '送出問題' })));
    expect(askCampusAssistant).toHaveBeenCalledTimes(1);
    expect(view.getByText('這是伺服器核實的回答。')).toBeTruthy();
  },
);
test.each(['AIAgentConsole', 'AIAgentObservatory'])(
  'Learn %s uses the same real assistant entry',
  async (route) => {
    const { view, navigation } = await mount(LearnStack);
    act(() => navigation.navigate(route));
    expect(view.getByLabelText('詢問校園助理')).toBeTruthy();
    expect(view.queryByText('AIAgentConsoleScreen')).toBeNull();
  },
);
test('Map retired DormitoryScreen is not registered and does not open an unavailable dorm page', async () => {
  const { view, navigation } = await mount(MapStack);
  act(() => navigation.navigate('DormitoryScreen'));
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
  expect(view.queryByText(/尚未開放/)).toBeNull();
  expect(view.queryByText('前往靜宜住宿服務組官網')).toBeNull();
});

test('Map has a dedicated dormitory workspace route', async () => {
  const { view, navigation } = await mount(MapStack);
  act(() => navigation.navigate('Dormitory'));
  expect(navigation.getCurrentRoute()?.name).toBe('Dormitory');
  expect(view.queryByText(/宿舍包裹查詢與線上報修尚未開放/)).toBeNull();
  expect(await view.findByText('我的住宿')).toBeTruthy();
});

test('opening a resident parcel notice keeps the current dorm draft on the back stack', async () => {
  Object.assign(Constants.expoConfig!.extra!, {
    release: { releasedSchoolIds: ['pu'], features: { enabled: true, sso: true } },
  });
  const { view, navigation } = await mount(MapStack);
  act(() => navigation.navigate('Dormitory'));
  const draft = await view.findByLabelText('宿舍／學苑');
  fireEvent.changeText(draft, '尚未儲存的住宿備忘');
  const original = navigation.getCurrentRoute()?.key;
  act(() =>
    navigation.navigate('Dormitory', { notificationView: 'parcels', sourceSchoolId: 'tw-pu' }),
  );
  expect(navigation.getCurrentRoute()?.key).not.toBe(original);
  await view.findByText('校方登錄包裹');
  const noticeScreen = navigation.getCurrentRoute()?.key;
  fireEvent.press(view.getByText('查看宿舍總覽'));
  expect(navigation.getCurrentRoute()?.key).toBe(original);
  expect((await view.findByLabelText('宿舍／學苑')).props.value).toBe('尚未儲存的住宿備忘');
  act(() =>
    navigation.navigate('Dormitory', { notificationView: 'parcels', sourceSchoolId: 'tw-pu' }),
  );
  expect(navigation.getCurrentRoute()?.key).toBe(noticeScreen);
  await view.findByText('校方登錄包裹');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.key).toBe(original);
  expect((await view.findByLabelText('宿舍／學苑')).props.value).toBe('尚未儲存的住宿備忘');
});

test('Map opens the real selected-school career page and returns to CampusDirectory', async () => {
  mockSchool = 'ncku';
  const { view, navigation } = await mount(MapStack);
  act(() => navigation.navigate('Career'));
  expect(navigation.getCurrentRoute()?.name).toBe('Career');
  expect(await view.findByRole('header', { name: '校內工讀、實習與校徵' })).toBeTruthy();
  expect(view.getByRole('header', { name: '我的實習' })).toBeTruthy();
  expect(view.getByRole('button', { name: '前往成大生涯發展與就業輔導組' })).toBeTruthy();
  expect(view.queryByText('新增紀錄')).toBeNull();
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
});

test('Map school information keeps real official housing and career services after retiring old routes', async () => {
  const { view, navigation } = await mount(MapStack);
  act(() => navigation.navigate('SchoolInfo'));
  expect(navigation.getCurrentRoute()?.name).toBe('SchoolInfo');
  expect(view.getByRole('header', { name: '服務資訊' })).toBeTruthy();
  expect(view.getByRole('button', { name: '學校連線與登入' })).toBeTruthy();
  // The old section heading is removed copy; the official service rows themselves stay.
  expect(view.queryByText('住宿與職涯資訊')).toBeNull();
  expect(view.getByText('前往靜宜住宿服務組')).toBeTruthy();
  expect(view.getByText('前往靜宜職涯發展暨產業促進處')).toBeTruthy();
});
test.each([
  ['MerchantHub', '這個帳號尚未獲指派門市'],
  ['ServiceTickets', '沒有可處理的服務工作'],
])(
  'Me %s no longer shows fictitious account data',
  async (route, explanation) => {
    const { view, navigation } = await mount(MeStack);
    act(() => navigation.navigate(route));
    expect(view.getByText(new RegExp(explanation))).toBeTruthy();
  },
);
test('the blocked people list that Settings opens is a real Me route', async () => {
  const { view, navigation } = await mount(MeStack);
  act(() => navigation.navigate('BlockedUsers'));
  expect(view.getByText('BlockedUsersScreen')).toBeTruthy();
});
test('Notifications mounts the live inbox instead of hardcoded samples', async () => {
  const { view, navigation } = await mount(MeStack);
  act(() => navigation.navigate('Notifications'));
  expect(view.getByText('NotificationsAiFirstScreen')).toBeTruthy();
  expect(view.queryByText(/通知彙整尚未開放/)).toBeNull();
  expect(view.queryByText('陳老師（資料庫）')).toBeNull();
});
test('message landing reaches live private conversations and its old alias has no synthetic people', async () => {
  const { view, navigation } = await mount(MessagesStack);
  // 跨校與追蹤從「限時動態與社群服務」進入，舊的 ?tab= 連結仍開在交流首頁。
  act(() => navigation.navigate('ConnectHome', { tab: 'public' }));
  expect(view.getByText('登入 nuni 查看跨校交流')).toBeTruthy();
  expect(view.queryByRole('button', { name: '發布貼文' })).toBeNull();
  expect(view.getByRole('button', { name: '跨校發表（網頁）' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '回到校園' }));
  expect(view.getByRole('button', { name: '發布貼文' })).toBeTruthy();
  fireEvent.press(view.getByTestId('community-services'));
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectServices');
  fireEvent.press(view.getByTestId('community-following'));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome'));
  expect(view.getByRole('header', { name: '追蹤的動態' })).toBeTruthy();
  // 交流首頁（ConnectHome）以校園／社團／訊息切換；對話清單在「訊息」頁，不再嵌在首頁。
  expect(view.getByTestId('community-tabs-messages')).toBeTruthy();
  expect(view.queryByText('DmsScreen')).toBeNull();
  expect(view.queryByTestId('messages-back')).toBeNull();
  fireEvent.press(view.getByTestId('community-tabs-messages'));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Dms'));
  expect(view.getAllByText('DmsScreen').length).toBeGreaterThan(0);
  act(() => navigation.navigate('MessagesHome'));
  await waitFor(() => expect(view.getAllByTestId('community-tabs-messages').length).toBeGreaterThan(0));
  expect(view.queryByText('林助教')).toBeNull();
  act(() => navigation.navigate('Groups'));
  await waitFor(() => expect(view.getByText('GroupsScreen')).toBeTruthy());
});
test('Inbox 深連結開交流 landing，抽屜訊息開 Dms', async () => {
  const { view, navigation } = await mount(MessagesStack);
  act(() => navigation.navigate('Inbox'));
  expect(navigation.getCurrentRoute()?.name).toBe('Inbox');
  expect(view.getByRole('header', { name: '交流' })).toBeTruthy();
  expect(view.queryByText('DmsScreen')).toBeNull();
  act(() => navigation.navigate('Dms'));
  expect(navigation.getCurrentRoute()?.name).toBe('Dms');
  expect(view.getByText('DmsScreen')).toBeTruthy();
});
test('從我的開啟交流後，返回控制會回到 MeHome', async () => {
  const { view, navigation } = await mount(MeStack);
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
  act(() => navigation.navigate('訊息', { screen: 'Inbox' }));
  expect(navigation.getCurrentRoute()?.name).toBe('Inbox');
  // Inside 我的 the shared top bar offers 返回, so the page draws no second back control.
  expect(view.queryByTestId('messages-back')).toBeNull();
  fireEvent.press(view.getAllByTestId('top-bar-back').at(-1)!);
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
});
test('HomeworkSubmit mounts the live text submission page', async () => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate('HomeworkSubmit', { courseId: 'course-a', hwId: 'hw-a' }));
  expect(view.getByText('HomeworkSubmitScreen')).toBeTruthy();
  expect(view.queryByText(/此入口尚未提供線上繳交/)).toBeNull();
});
test.each([
  ['QuizTaking', 'QuizTakingScreen'],
  ['HomeworkSubmit', 'HomeworkSubmitScreen'],
])('%s stays mounted during a same-account profile refresh', async (route, label) => {
  const { view, navigation } = await mount(LearnStack);
  act(() => navigation.navigate(route, { courseId: 'course-a', hwId: 'hw-a', quizId: 'quiz-a' }));
  const before = view.getByText(label);
  view.rerender(
    <mockAuthContext.Provider value={{ ...mockAuth, profile: { ...mockAuth.profile } }}>
      <NavigationContainer ref={navigation}>
        <LearnStack />
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  expect(view.getByText(label)).toBe(before);
});

test('assignment deep links open the live text submission page', async () => {
  const { view, navigation } = await mount(MessagesStack);
  act(() => navigation.navigate('AssignmentDetail', { assignmentId: 'A001', groupId: 'G001' }));
  expect(view.getByText('HomeworkSubmitScreen')).toBeTruthy();
  expect(view.queryByText(/此作業入口尚未提供線上繳交/)).toBeNull();
});

test.each([MeStack, LearnStack])(
  'school management follows the current school membership, not the primary role',
  async (Stack) => {
    const { view, navigation } = await mount(Stack);
    act(() => navigation.navigate('AdminDashboard'));
    expect(view.queryByText('AdminDashboardScreen')).toBeNull();
    expect(view.getByText('這個帳號沒有本校的管理工作')).toBeTruthy();
    const rerender = (auth: ReleaseTestAuth) =>
      view.rerender(
        <mockAuthContext.Provider value={auth}>
          <NavigationContainer ref={navigation}>
            <Stack />
          </NavigationContainer>
        </mockAuthContext.Provider>,
      );

    // 主要角色寫成 admin，但不是本校管理員：不能進入。
    rerender({ ...mockAuth, profile: { ...mockAuth.profile, role: 'admin', roleGroup: 'admin' } });
    expect(view.queryByText('AdminDashboardScreen')).toBeNull();

    // 主要角色是學生的本校公告編輯：可以進入。
    rerender({ ...mockAuth, isEditor: true });
    expect(view.getByText('AdminDashboardScreen')).toBeTruthy();
  },
);

jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => null }));
jest.mock('../data/firebaseSource', () => ({
  firebaseSource: {
    listGrades: jest.fn(async () => [
      {
        id: 'g1',
        userId: 'u1',
        schoolId: 'pu',
        courseId: 'course-1',
        courseName: '測試課程',
        gradeSource: 'firebase-course',
        score: 80,
        publishedAt: '2026-01-01T00:00:00Z',
      },
    ]),
  },
}));
test('student grade row reaches its workspace gradebook through the navigator', async () => {
  const { view, navigation } = await mount(LearnStack);
  await act(async () => {
    navigation.navigate('Grades');
  });
  await view.findByText('測試課程');
  fireEvent.press(view.getByText('測試課程'));
  expect(navigation.getCurrentRoute()?.name).toBe('GradeRecordDetail');
  fireEvent.press(await view.findByRole('button', { name: '查看課內成績' }));
  await view.findByText('CourseGradebookScreen:course-1');
  expect(navigation.getCurrentRoute()?.name).toBe('CourseGradebook');
  expect(navigation.getCurrentRoute()?.params).toMatchObject({
    groupId: 'course-1',
    sourceSystem: 'workspace',
  });
});

test.each([HomeStack, MessagesStack])(
  '個人頁發文使用獨立路由，保留一般發文路由與舊入口',
  async (Stack) => {
    const { navigation } = await mount(Stack);
    act(() => navigation.navigate('PostCompose'));
    const draftKey = navigation
      .getRootState()
      .routes.find((route) => route.name === 'PostCompose')?.key;
    expect(draftKey).toBeTruthy();
    act(() => navigation.navigate('CreatorPostCompose'));
    expect(navigation.getCurrentRoute()?.name).toBe('CreatorPostCompose');
    expect(
      navigation.getRootState().routes.find((route) => route.name === 'PostCompose')?.key,
    ).toBe(draftKey);
  },
);

test('交流首頁開啟社群與貼文後，返回仍在原來的交流堆疊', async () => {
  const { view, navigation } = await mount(MessagesStack);
  expect(view.getByText('交流')).toBeTruthy();
  expect(view.queryByRole('button', { name: '前往校園社群' })).toBeNull();
  // 社群服務（限時動態與社群服務）is the in-app entry to the campus community.
  fireEvent.press(view.getByTestId('community-services'));
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectServices');
  fireEvent.press(view.getByTestId('community-boards'));
  expect(navigation.getCurrentRoute()?.name).toBe('CampusSocialScreen');
  expect(view.getByText('CommunityScreen')).toBeTruthy();
  act(() => navigation.navigate('BoardDetail', { boardId: 'campus-board', boardName: '校園板' }));
  expect(navigation.getCurrentRoute()?.params).toMatchObject({ boardId: 'campus-board' });
  act(() => navigation.navigate('PostDetail', { postId: 'campus-post' }));
  expect(navigation.getCurrentRoute()?.params).toMatchObject({ postId: 'campus-post' });
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('BoardDetail');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('CampusSocialScreen');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectServices');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
  expect(view.getByTestId('community-compose')).toBeTruthy();
});

test('交流的通知入口留在同一堆疊，返回仍保有對話入口', async () => {
  const { view, navigation } = await mount(MessagesStack);
  expect(view.queryByRole('button', { name: '前往通知' })).toBeNull();
  // Notifications open from the shared top-bar bell.
  fireEvent.press(view.getAllByTestId('top-bar-notifications').at(-1)!);
  expect(navigation.getCurrentRoute()?.name).toBe('Notifications');
  expect(view.getByText('NotificationsAiFirstScreen')).toBeTruthy();
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
  expect(view.getByTestId('community-tabs-messages')).toBeTruthy();
});

test.each([
  ['community', 'CampusSocialScreen', '訊息', 'ConnectHome'],
  ['post/shared-post', 'PostDetail', '訊息', 'ConnectHome'],
  ['notifications', 'Notifications', '訊息', 'ConnectHome'],
  ['inbox', 'Inbox', '訊息', 'ConnectHome'],
  ['career?schoolId=pu', 'Career', '校園', 'CampusDirectory'],
  ['settings', 'Settings', '我的', 'MeHome'],
  ['personal-timetable', 'PersonalTimetable', '學習', 'LearnHome'],
  ['grades', 'Grades', '學習', 'LearnHome'],
  ['course-hub?groupId=course-1', 'CourseHub', '學習', 'LearnHome'],
  ['personal-calendar/event-1', 'PersonalCalendar', '學習', 'LearnHome'],
])('冷啟動 %s 連結使用正確分頁且可返回該分頁首頁', async (path, screen, tab, home) => {
  if (screen === 'Career') mockSchool = 'ncku';
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const navigation = createNavigationContainerRef<RootTabParamList>();
  const initialState = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={navigation} initialState={initialState}>
        <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="校園" component={MapStack} />
          <Tabs.Screen name="訊息" component={MessagesStack} />
          <Tabs.Screen name="我的" component={MeStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe(screen));
  let state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe(tab);
  if (screen === 'Career') {
    expect(mockSchool).toBe('ncku');
    expect(mockAuth.profile.role).toBe('student');
  }
  expect(navigation.canGoBack()).toBe(true);
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe(home);
  state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe(tab);
});

test.each(['system', 'button'])('從我的首頁開啟收件匣深連結後可返回 MeHome（%s）', async (method) => {
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const navigation = createNavigationContainerRef<RootTabParamList>();
  const inboxState = schoolLinking.getStateFromPath?.('inbox', schoolLinking.config);
  expect(inboxState).toBeDefined();
  if (!inboxState) throw new Error('inbox linking must resolve to a navigation state');
  const inboxAction = getActionFromState(inboxState, schoolLinking.config);
  expect(inboxAction).toBeDefined();
  if (!inboxAction) throw new Error('inbox linking must resolve to a navigation action');
  const view = render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={navigation}>
        <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="校園" component={MapStack} />
          <Tabs.Screen name="訊息" component={MessagesStack} />
          <Tabs.Screen name="我的" component={MeStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  if (method === 'button') {
    // Maestro visits the independent community tab before following the link from Me.
    act(() => navigation.navigate('訊息', { screen: 'ConnectHome' }));
    expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
    act(() => navigation.navigate('校園', { screen: 'Explore' }));
    expect(navigation.getCurrentRoute()?.name).toBe('Explore');
  }
  act(() => navigation.navigate('我的', { screen: 'MeHome' }));
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
  act(() => navigation.dispatch(inboxAction));
  expect(navigation.getCurrentRoute()?.name).toBe('Inbox');
  expect(navigation.canGoBack()).toBe(true);
  expect(navigation.getRootState().routes[navigation.getRootState().index].name).toBe('訊息');
  if (method === 'button') {
    // The in-app control returns to Me using the parent tab's history.
    fireEvent.press(view.getByTestId('messages-back'));
    expect(view.queryByTestId('messages-back')).toBeNull();
  } else {
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
    act(() => navigation.goBack());
  }
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
  const me = navigation.getRootState().routes.find((route) => route.name === '我的');
  expect(me?.state?.routes.map((route) => route.name)).toEqual(['MeHome']);
});

test('explore 深連結後切到我的分頁落在 MeHome，不是訊息巢狀堆疊', async () => {
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const navigation = createNavigationContainerRef<RootTabParamList>();
  const exploreState = schoolLinking.getStateFromPath?.('explore', schoolLinking.config);
  expect(exploreState).toBeDefined();
  if (!exploreState) {
    throw new Error('explore linking must resolve to a navigation state');
  }
  const exploreAction = getActionFromState(exploreState, schoolLinking.config);
  expect(exploreAction).toBeDefined();
  if (!exploreAction) {
    throw new Error('explore linking must resolve to a navigation action');
  }
  render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={navigation} initialState={exploreState}>
        <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="校園" component={MapStack} />
          <Tabs.Screen name="訊息" component={MessagesStack} />
          <Tabs.Screen name="我的" component={MeStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('Explore'));
  act(() => navigation.dispatch(exploreAction));
  act(() => navigation.navigate('學習'));
  act(() => navigation.dispatch(exploreAction));
  // Tab bar first visit must name MeHome; bare navigate('我的') can open 訊息/Inbox.
  act(() => navigation.navigate('我的', { screen: 'MeHome' }));
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
  const me = navigation.getRootState().routes.find((route) => route.name === '我的');
  expect(me?.state?.routes.map((route) => route.name) ?? ['MeHome']).toEqual(['MeHome']);
});

const courseTaskCases: Array<{
  label: string;
  task: Partial<InboxTask>;
  teaching?: boolean;
  screen: string;
  params: Record<string, unknown>;
}> = [
  {
    label: '繳交作業',
    task: { kind: 'assignment', assignmentId: 'assignment-1' },
    screen: 'HomeworkSubmit',
    params: {
      courseId: 'course-1',
      hwId: 'assignment-1',
      hwTitle: '本週課務',
      dueAt: '2026-11-18T15:59:00.000Z',
      scrollToSubmit: true,
    },
  },
  {
    label: '開啟測驗',
    task: { kind: 'quiz', assignmentId: 'quiz-1' },
    screen: 'QuizTaking',
    params: {
      groupId: 'course-1',
      groupName: '資料庫',
      quizId: 'quiz-1',
      dueAt: '2026-11-18T15:59:00.000Z',
    },
  },
  {
    label: '課堂簽到',
    task: { kind: 'live', sessionId: 'session-1' },
    screen: 'AttendanceMultiMethod',
    params: { courseId: 'course-1', sessionId: 'session-1' },
  },
  {
    label: '課程討論',
    task: { kind: 'group' },
    screen: 'CourseDiscussion',
    params: { groupId: 'course-1', groupName: '資料庫' },
  },
  {
    label: '教師批改',
    teaching: true,
    task: { kind: 'assignment', assignmentId: 'assignment-1' },
    screen: 'TeacherGrading',
    params: {
      courseId: 'course-1',
      courseName: '資料庫',
      assignmentId: 'assignment-1',
      assignmentTitle: '本週課務',
    },
  },
];

function courseTask(overrides: Partial<InboxTask> = {}): InboxTask {
  return {
    id: 'task-1',
    kind: 'assignment',
    groupId: 'course-1',
    groupName: '資料庫',
    title: '本週課務',
    subtitle: '課程待辦',
    priority: 3,
    dueAt: new Date('2026-11-18T15:59:00.000Z'),
    ...overrides,
  };
}

test.each(courseTaskCases)(
  '首次從今天$label後能返回課務首頁，再回原首頁',
  async ({ task, teaching, screen, params }) => {
    if (teaching) mockAuth.profile = { ...mockAuth.profile, role: 'teacher', roleGroup: 'teacher' };
    const { navigation, onUnhandledAction } = await mountRootTabs();
    const source = navigation.getCurrentRoute();
    expect(
      navigation.getRootState().routes.find((route) => route.name === '學習')?.state,
    ).toBeUndefined();
    act(() => {
      expect(
        navigateFromInboxTask(navigation, courseTask(task), {
          role: teaching ? 'teacher' : 'student',
          isTeachingRole: !!teaching,
          scrollToSubmit: true,
        }),
      ).toBe(true);
    });
    expect(navigation.getCurrentRoute()).toMatchObject({ name: screen, params });
    expect(
      navigation
        .getRootState()
        .routes.find((route) => route.name === '學習')
        ?.state?.routes.map((route) => route.name),
    ).toEqual(['LearnHome', screen]);
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()?.name).toBe('LearnHome');
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()).toEqual(source);
    expect(onUnhandledAction).not.toHaveBeenCalled();
  },
);

test('跨分頁開啟而單獨落在課務堆疊的畫面有返回；再點課務分頁回到課務首頁', async () => {
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const navigation = createNavigationContainerRef<RootTabParamList>();
  const tabs: CampusTabItem[] = [
    { key: 'Today', label: '今天', icon: 'ic_tab_today' },
    { key: '學習', label: '課務', icon: 'ic_tab_study' },
  ];
  const view = render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={navigation}>
        <Tabs.Navigator
          id={undefined}
          UNSTABLE_router={primaryTabRouter}
          backBehavior="history"
          screenOptions={{ headerShown: false }}
          tabBar={(props) => <CampusTabBarView {...props} tabs={tabs} unreadMessages={0} />}
        >
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('TodayHome'));
  // The home of a tab keeps the wordmark: no back on 今天.
  expect(view.queryAllByTestId('top-bar-back')).toHaveLength(0);
  act(() =>
    navigation.navigate('學習', {
      screen: 'CourseHub',
      params: { groupId: 'course-1' },
      initial: true,
    }),
  );
  const learnRoutes = () =>
    navigation
      .getRootState()
      .routes.find((route) => route.name === '學習')
      ?.state?.routes.map((route) => route.name);
  expect(learnRoutes()).toEqual(['CourseHub']);
  // Not 課務's home and the tab has history: the top bar offers 返回 (it used to show the wordmark).
  fireEvent.press(view.getAllByTestId('top-bar-back').at(-1)!);
  expect(navigation.getCurrentRoute()?.name).toBe('TodayHome');

  act(() => navigation.navigate('學習'));
  expect(navigation.getCurrentRoute()?.name).toBe('CourseHub');
  fireEvent.press(view.getByRole('tab', { name: '課務' }));
  await waitFor(() => expect(navigation.getCurrentRoute()?.name).toBe('LearnHome'));
  expect(learnRoutes()).toEqual(['LearnHome']);
});

test('首次從通知開啟指定課程，保留來源參數與課務首頁回程', async () => {
  const { navigation, onUnhandledAction } = await mountRootTabs();
  act(() => safeNavigate(navigation, 'Notifications'));
  const notifications = navigation.getCurrentRoute();
  const params = { source: 'tronclass', courseId: 321, groupName: '來源課程' };
  act(() => navigateToCourseScreen(navigation, 'student', 'CourseHub', params));
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'CourseHub', params });
  expect(
    navigation
      .getRootState()
      .routes.find((route) => route.name === '學習')
      ?.state?.routes.map((route) => route.name),
  ).toEqual(['LearnHome', 'CourseHub']);
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('LearnHome');
  act(() => navigation.navigate('訊息'));
  expect(navigation.getCurrentRoute()).toEqual(notifications);
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each(['Today', '我的'] as const)(
  '從%s開啟作業時保留既有課務堆疊、參數與返回順序',
  async (sourceTab) => {
    const { navigation, onUnhandledAction } = await mountRootTabs();
    act(() => safeNavigate(navigation, 'CourseCatalog', { schoolId: 'pu', keyword: '資料庫' }));
    act(() =>
      navigateToCourseScreen(navigation, 'student', 'CourseHub', {
        groupId: 'original-course',
        groupName: '原課程',
        sourceSystem: 'workspace',
      }),
    );
    const before = navigation.getRootState().routes.find((route) => route.name === '學習')
      ?.state?.routes;
    expect(before?.map((route) => route.name)).toEqual(['LearnHome', 'CourseCatalog', 'CourseHub']);
    act(() => navigation.navigate(sourceTab));
    act(() =>
      navigateFromInboxTask(navigation, courseTask({ assignmentId: 'assignment-1' }), {
        role: 'student',
        isTeachingRole: false,
      }),
    );
    const after = navigation.getRootState().routes.find((route) => route.name === '學習')
      ?.state?.routes;
    expect(after?.slice(0, -1)).toEqual(before);
    expect(navigation.getCurrentRoute()).toMatchObject({
      name: 'HomeworkSubmit',
      params: { courseId: 'course-1', hwId: 'assignment-1' },
    });
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()).toEqual(before?.[2]);
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()).toEqual(before?.[1]);
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()).toEqual(before?.[0]);
    expect(onUnhandledAction).not.toHaveBeenCalled();
  },
);

test.each(['root', 'safe'] as const)('%s 首次由我的開啟公開社群頁，返回交流首頁', async (entry) => {
  const { navigation, onUnhandledAction } = await mountRootTabs();
  act(() => navigation.navigate('我的'));
  expect(navigation.getCurrentRoute()?.name).toBe('MeHome');
  const messagesState = () =>
    navigation
      .getRootState()
      .routes.find((route) => route.name === '訊息')?.state;
  expect(messagesState()).toBeUndefined();
  act(() => {
    if (entry === 'root') rootNavigateNested2('我的', '訊息', 'CreatorProfile', { memberUid: 'u1' });
    else safeNavigate(navigation, 'CreatorProfile', { memberUid: 'u1' });
  });
  expect(navigation.getCurrentRoute()).toMatchObject({
    name: 'CreatorProfile',
    params: { memberUid: 'u1' },
  });
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
  const state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe('訊息');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each(['root', 'safe'] as const)(
  '%s 再次跨入已開啟交流堆疊，保留原看板與返回路徑',
  async (entry) => {
    const { navigation, onUnhandledAction } = await mountRootTabs();
    act(() => navigation.navigate('我的', { screen: '訊息' }));
    act(() =>
      navigation.navigate('我的', {
        screen: '訊息',
        params: { screen: 'BoardDetail', params: { boardId: 'board-1', boardName: '原看板' } },
      }),
    );
    const stackBefore = navigation
      .getRootState()
      .routes.find((route) => route.name === '訊息')?.state;
    const keysBefore = stackBefore?.routes.map((route) => route.key);
    act(() => navigation.navigate('我的'));
    act(() => {
      if (entry === 'root') rootNavigateNested2('我的', '訊息', 'PostDetail', { postId: 'post-1' });
      else safeNavigate(navigation, 'PostDetail', { postId: 'post-1' });
    });
    expect(navigation.getCurrentRoute()?.name).toBe('PostDetail');
    const stackAfter = navigation
      .getRootState()
      .routes.find((route) => route.name === '訊息')?.state;
    expect(stackAfter?.routes.slice(0, -1).map((route) => route.key)).toEqual(keysBefore);
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()).toMatchObject({
      name: 'BoardDetail',
      params: { boardId: 'board-1', boardName: '原看板' },
    });
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()?.name).toBe('ConnectHome');
    expect(onUnhandledAction).not.toHaveBeenCalled();
  },
);

test('career announcements open Today while Explore preserves the selected-school career page', async () => {
  mockSchool = 'ncku';
  const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
  const navigation = createNavigationContainerRef<RootTabParamList>();
  const onUnhandledAction = jest.fn();
  const view = render(
    <mockAuthContext.Provider value={mockAuth}>
      <NavigationContainer ref={navigation} onUnhandledAction={onUnhandledAction}>
        <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
          <Tabs.Screen name="Today" component={HomeStack} />
          <Tabs.Screen name="助理" component={AssistantStack} />
          <Tabs.Screen name="學習" component={LearnStack} />
          <Tabs.Screen name="校園" component={MapStack} />
          <Tabs.Screen name="訊息" component={MessagesStack} />
          <Tabs.Screen name="我的" component={MeStack} />
        </Tabs.Navigator>
      </NavigationContainer>
    </mockAuthContext.Provider>,
  );
  await waitFor(() => expect(navigation.isReady()).toBe(true));
  // 舊版「助理 → 校園」導向現在的校園分頁。
  act(() => navigation.navigate('助理', { screen: '校園' }));
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
  act(() => navigation.navigate('助理', { screen: '校園', params: { screen: 'Career' } }));
  expect(await view.findByRole('button', { name: '前往成大生涯發展與就業輔導組' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '查看校方公告' }));
  expect(navigation.getCurrentRoute()?.name).toBe('公告總覽');
  let state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe('Today');
  expect(view.getByText('AnnouncementsListAiFirstScreen')).toBeTruthy();
  act(() => navigation.navigate('校園'));
  expect(navigation.getCurrentRoute()?.name).toBe('Career');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
  state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe('校園');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('club discovery and details keep the Explore stack and return through the same directory', async () => {
  const { navigation, view, onUnhandledAction } = await mountRootTabs();
  act(() => safeNavigate(navigation, 'Clubs'));
  expect(navigation.getCurrentRoute()?.name).toBe('Clubs');
  expect(view.getByText('GroupsScreen')).toBeTruthy();
  const directoryKey = navigation.getCurrentRoute()?.key;
  act(() => safeNavigate(navigation, 'ClubDetail', { groupId: 'photo' }));
  expect(navigation.getCurrentRoute()).toMatchObject({
    name: 'ClubDetail',
    params: { groupId: 'photo' },
  });
  expect(view.getByText('ClubDetailScreen')).toBeTruthy();
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'Clubs', key: directoryKey });
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
  const state = navigation.getRootState();
  expect(state.routes[state.index].name).toBe('校園');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each(['clubs', 'clubs/photo'])(
  'cold club link %s returns to CampusDirectory without sending an unhandled action',
  async (path) => {
    const Tabs = createBottomTabNavigator<RootTabParamList, undefined>();
    const navigation = createNavigationContainerRef<RootTabParamList>();
    const onUnhandledAction = jest.fn();
    const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
    render(
      <mockAuthContext.Provider value={mockAuth}>
        <NavigationContainer
          ref={navigation}
          initialState={state}
          onUnhandledAction={onUnhandledAction}
        >
          <Tabs.Navigator id={undefined} UNSTABLE_router={primaryTabRouter} backBehavior="history" screenOptions={{ headerShown: false }}>
            <Tabs.Screen name="Today" component={HomeStack} />
            <Tabs.Screen name="助理" component={AssistantStack} />
            <Tabs.Screen name="學習" component={LearnStack} />
            <Tabs.Screen name="校園" component={MapStack} />
            <Tabs.Screen name="訊息" component={MessagesStack} />
            <Tabs.Screen name="我的" component={MeStack} />
          </Tabs.Navigator>
        </NavigationContainer>
      </mockAuthContext.Provider>,
    );
    await waitFor(() => expect(navigation.isReady()).toBe(true));
    expect(navigation.getCurrentRoute()?.name).toBe(path === 'clubs' ? 'Clubs' : 'ClubDetail');
    act(() => navigation.goBack());
    expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
    expect(onUnhandledAction).not.toHaveBeenCalled();
  },
);

test('school bell returns to the same account screen and keeps the exchange inbox intact', async () => {
  const { onUnhandledAction } = await mountRootTabs();
  act(() => rootNavigationRef.navigate('訊息', { screen: 'Inbox', initial: false }));
  const inbox = rootNavigationRef.getCurrentRoute()?.key;
  act(() => rootNavigationRef.navigate('我的', { screen: 'Settings', initial: false }));
  const settings = rootNavigationRef.getCurrentRoute()?.key;

  const ring = () => {
    const state = rootNavigationRef.getRootState();
    rootNavigationRef.dispatch(schoolNotificationAction(state.routes[state.index].name));
  };
  act(ring);
  const state = rootNavigationRef.getRootState();
  expect(state.routes[state.index].name).toBe('我的');
  expect(rootNavigationRef.getCurrentRoute()?.name).toBe('Notifications');
  const notice = rootNavigationRef.getCurrentRoute()?.key;
  act(ring);
  expect(rootNavigationRef.getCurrentRoute()?.key).toBe(notice);
  act(() => rootNavigationRef.goBack());
  expect(rootNavigationRef.getCurrentRoute()?.key).toBe(settings);
  act(() => rootNavigationRef.navigate('訊息'));
  expect(rootNavigationRef.getCurrentRoute()?.key).toBe(inbox);
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('school bell opens the exchange notifications from a tab without that screen', async () => {
  const { onUnhandledAction } = await mountRootTabs();
  act(() => rootNavigationRef.navigate('學習'));
  act(() => rootNavigationRef.dispatch(schoolNotificationAction('學習')));
  const state = rootNavigationRef.getRootState();
  expect(state.routes[state.index].name).toBe('訊息');
  expect(rootNavigationRef.getCurrentRoute()?.name).toBe('Notifications');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});
