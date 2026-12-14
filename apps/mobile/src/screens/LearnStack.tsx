import { AdminDashboardScreen } from './AdminDashboardScreen';
import { SchoolManagementGuard } from '../ui/SchoolManagementGuard';
/* eslint-disable */
/**
 * LearnStack — 底部「課務」入口
 * ═══════════════════════════════════════════════════════════════════════
 * 取代原本的：
 *   - 課程 Tab (AcademicStack)
 *   - 教學 Tab (TeachingStack)
 *   - 服務 Tab (StaffStack)
 *   - 審核 Tab (DepartmentStack)
 *   - 管理 Tab (AdminStack)
 *
 * 設計：所有角色看到同一個入口「課務」，內容依角色自動切換。
 *  - 學生/校友 → CoursesHomeScreen (我的課程、作業、成績、行事曆)
 *  - 教師/教授 → TeachingHubScreen (我的班、待批改、出席、評量)
 *  - 系所主管/校方 → DepartmentHubScreen (審核 + 教學狀況)
 *  - 管理員 → AdminDashboardScreen (全校管理)
 *  - 職員/商家 → StaffHubScreen (服務工單) 或 MerchantHubScreen
 *
 * 心理學：Tab 統一名字 = 一致心智模型；內容感知角色 = 個人化體驗。
 */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
// 學習 Tab 主入口換新版
import LearnAiFirstScreen, { LearnLoadingScreen } from './LearnAiFirstScreen';
import GradesAiFirstScreen from './GradesAiFirstScreen';
import GradeRecordDetailScreen from './GradeRecordDetailScreen';
import CourseHubAiFirstScreen from './CourseHubAiFirstScreen';
import AcademicOverviewAiFirstScreen from './AcademicOverviewAiFirstScreen';
import QuizCenterAiFirstScreen from './QuizCenterAiFirstScreen';
import AddCourseAiFirstScreen from './AddCourseAiFirstScreen';
import TeacherTodayScreen from './TeacherTodayScreen';
import { AcademicAccessDenied, AcademicScreen } from './AcademicScreen';
import { CreditAuditStack } from './CreditAuditStack';
import { AICourseAdvisorScreen } from './AICourseAdvisorScreen';
import { CourseGradebookScreen } from './CourseGradebookScreen';
import { CourseCatalogScreen } from './CourseCatalogScreen';
import { CourseModulesScreen } from './CourseModulesScreen';
import { AttendanceScreen } from './AttendanceScreen';
import { ClassroomScreen } from './ClassroomScreen';
import { QuizTakingScreen } from './QuizTakingScreen';
import { PeerReviewScreen } from './PeerReviewScreen';
import AttendanceLiveScreen from './AttendanceLiveScreen';
import AttendanceAnalyticsScreen from './AttendanceAnalyticsScreen';
import { AdminCourseVerifyScreen } from './AdminCourseVerifyScreen';
import CourseDiscussionScreen from './CourseDiscussionScreen';
import DiscussionThreadDetailScreen from './DiscussionThreadDetailScreen';
import CourseMaterialViewerScreen from './CourseMaterialViewerScreen';
import CourseAnnouncementsScreen from './CourseAnnouncementsScreen';
import HomeworkSubmitScreen from './HomeworkSubmitScreen';
import VideoMaterialScreen from './VideoMaterialScreen';
import SurveyScreen from './SurveyScreen';
import PeerReviewSubmitScreen from './PeerReviewSubmitScreen';
import TeacherGradingScreen from './TeacherGradingScreen';
import CourseNotesScreen from './CourseNotesScreen';
import AttendanceMultiMethodScreen from './AttendanceMultiMethodScreen';
import MyQuizScoresScreen from './MyQuizScoresScreen';
import MyAttendanceHistoryScreen from './MyAttendanceHistoryScreen';
import ClassCheckInScreen from './attendance/ClassCheckInScreen';
import AttendanceResultScreen from './attendance/AttendanceResultScreen';
import LeaveRequestScreen from './attendance/LeaveRequestScreen';
import RequestProgressScreen from './attendance/RequestProgressScreen';
import CourseScoresScreen from './CourseScoresScreen';
import PomodoroSessionScreen from './PomodoroSessionScreen';
// LMS v2 — 新版課程子頁 (取代舊 Course*Screen 系列)
import CourseHubV2Screen from './lmsV2/CourseHubV2Screen';
import CourseMaterialsV2Screen from './lmsV2/CourseMaterialsV2Screen';
import CourseAssignmentsV2Screen from './lmsV2/CourseAssignmentsV2Screen';
import CourseAssignmentDetailV2Screen from './lmsV2/CourseAssignmentDetailV2Screen';
import CourseQuizzesV2Screen from './lmsV2/CourseQuizzesV2Screen';
import CourseAnnouncementsV2Screen from './lmsV2/CourseAnnouncementsV2Screen';
import { COURSE_V2_ROUTES } from './lmsV2/courseV2Routes';
import CourseQuizTakingV2Screen from './lmsV2/CourseQuizTakingV2Screen';
import CourseForumV2Screen from './lmsV2/CourseForumV2Screen';
import CourseForumTopicV2Screen from './lmsV2/CourseForumTopicV2Screen';
import CourseGradesV2Screen from './lmsV2/CourseGradesV2Screen';
import CourseLiveV2Screen from './lmsV2/CourseLiveV2Screen';
import { isLmsV2Enabled } from '../services/lmsV2FeatureFlag';
import { ensureLmsV2DemoSignIn } from '../services/lmsV2DemoSignIn';
import { useThemeMode } from '../state/theme';
import { useAppStackChrome } from '../components/AppTopBar';
import { RouteGuard } from '../ui/RouteGuard';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../state/auth';
import RoleAwareTodayScreen, {
  resolveDashboardRole,
  RoleWorkspaceScreen,
} from './RoleAwareTodayScreen';
import MyOrdersScreen from './MyOrdersScreen';
import { CampusAssistantScreen } from './CampusAssistantScreen';
import PersonalTimetableScreen from './PersonalTimetableScreen';
import PersonalImportScreen from './PersonalImportScreen';
import PersonalCalendarScreen from './PersonalCalendarScreen';
import { UnifiedCalendarScreen } from './UnifiedCalendarScreen';
import StudyPlanScreen from './StudyPlanScreen';
import CourseAppealsScreen from './CourseAppealsScreen';
import AssignmentsScreen from './AssignmentsScreen';
import GradeFeedbackScreen from './GradeFeedbackScreen';
import ShopDockScreen from './ShopDockScreen';
import { isDevelopmentDemoSession } from '../services/release';
import {
  TeachingLearningSwitch,
  type TeachingLearningMode,
} from '../components/TeachingLearningSwitch';

const Stack = createNativeStackNavigator<any, undefined>();

type AcademicTab = 'grades' | 'insights' | 'gradebook' | 'analytics';

function withAcademicInitialTab(tab: AcademicTab) {
  return function AcademicTabRoute(props: any) {
    const mergedParams = { ...(props.route?.params ?? {}), initialTab: tab };
    return <AcademicScreen {...props} route={{ ...props.route, params: mergedParams }} />;
  };
}

const AcademicGradesRoute = withAcademicInitialTab('grades');
const AcademicInsightsRoute = withAcademicInitialTab('insights');
const AcademicGradebookRoute = withAcademicInitialTab('gradebook');
const AcademicAnalyticsRoute = withAcademicInitialTab('analytics');

function GuardedAttendance(props: any) {
  return (
    <RouteGuard requires={['courses.view', 'courses.attendance']}>
      <AttendanceScreen {...props} />
    </RouteGuard>
  );
}

function GuardedAdminDashboard(props: any) {
  return (
    <SchoolManagementGuard>
      <AdminDashboardScreen {...props} />
    </SchoolManagementGuard>
  );
}

function GuardLearnAdminCourseVerify(props: any) {
  return (
    <SchoolManagementGuard adminOnly>
      <AdminCourseVerifyScreen {...props} />
    </SchoolManagementGuard>
  );
}

function GuardedGradebook(props: any) {
  // 學生：預設成績分頁；授課身分（教師／系所／管理）預設進成績簿，與路由參數 role 脫鉤以免教授、系主管被誤判
  const { isTeacher, isDepartmentHead, isAdmin } = usePermissions();
  const openAsInstructor = isTeacher || isDepartmentHead || isAdmin;
  const mergedParams = {
    ...(props.route?.params ?? {}),
    initialTab: (openAsInstructor ? 'gradebook' : 'grades') as 'gradebook' | 'grades',
  };
  return <AcademicScreen {...props} route={{ ...props.route, params: mergedParams }} />;
}

function GradebookRoute(props: any) {
  const auth = useAuth();
  if (props.route?.params?.sourceSystem === 'workspace') {
    const scope = JSON.stringify([
      auth.user?.uid,
      auth.profile?.schoolId,
      auth.profile?.role,
      props.route?.params?.groupId,
    ]);
    return (
      <RouteGuard requires="courses.view">
        <CourseGradebookScreen key={scope} {...props} />
      </RouteGuard>
    );
  }
  return isDevelopmentDemoSession(auth.user?.uid) && isLmsV2Enabled() ? (
    <CourseGradesV2Screen {...props} />
  ) : (
    <GuardedGradebook {...props} />
  );
}

function GuardedLearningAnalytics(props: any) {
  const mergedParams = { ...(props.route?.params ?? {}), initialTab: 'analytics' as const };
  return (
    <RouteGuard requires={['admin.analytics', 'courses.manage']}>
      <AcademicScreen {...props} route={{ ...props.route, params: mergedParams }} />
    </RouteGuard>
  );
}

/** 僅 catalog 權限的職員／店家不應視為選課學生而進入個人「學業總覽」工作區；與 courses.view gate 對齊。 */
function GuardedAcademicOverview(props: any) {
  return (
    <RouteGuard requires="courses.view" fallback={<AcademicAccessDenied />}>
      <AcademicScreen {...props} />
    </RouteGuard>
  );
}

/** R726/R727：學業總覽首頁同樣依 courses.view；無此權限的工作身分看到「此身分無法開啟學業總覽」。 */
function GuardedAcademicOverviewHome(props: any) {
  return (
    <RouteGuard requires="courses.view" fallback={<AcademicAccessDenied />}>
      <AcademicOverviewAiFirstScreen {...props} />
    </RouteGuard>
  );
}

/** 成績／學業 AI 分頁與學業總覽相同：須具備課程工作區檢視權（與職員僅 catalog 區隔）。 */
function GuardedAcademicGrades(props: any) {
  return (
    <RouteGuard requires="courses.view">
      <AcademicGradesRoute {...props} />
    </RouteGuard>
  );
}

function GuardedAcademicInsights(props: any) {
  return (
    <RouteGuard requires="courses.view">
      <AcademicInsightsRoute {...props} />
    </RouteGuard>
  );
}

/** 畢業學分試算 — 個人選課/畢業進度規劃工具，僅限「學生」身份使用。
 *  教師 / 助教 / 系主任 / 管理員 / 校友 / 訪客一律攔截到友善說明頁,
 *  與 web 端 /credit-planner 行為對齊。
 */
function GuardedCreditAuditLearn(props: any) {
  const { isStudent, displayName } = usePermissions();
  if (isStudent) {
    return <CreditAuditStack {...props} />;
  }
  return <CreditAuditBlockedScreen roleLabel={displayName} navigation={props.navigation} />;
}

function CreditAuditBlockedScreen({
  roleLabel,
  navigation,
}: {
  roleLabel: string;
  navigation: any;
}) {
  // 動態 import 避免在 LearnStack 頂端拉一堆 RN UI module(只在阻擋時才用)
  const { View, Text, Pressable, ScrollView } = require('react-native');
  const { Ionicons } = require('@expo/vector-icons');
  const { theme } = require('../ui/theme');
  return (
    <ScrollView
      contentContainerStyle={{
        padding: 20,
        alignItems: 'center',
        backgroundColor: theme.colors.bg,
      }}
    >
      <View style={{ marginTop: 60, padding: 24, alignItems: 'center', maxWidth: 420 }}>
        <View
          style={{
            width: 80,
            height: 80,
            borderRadius: 24,
            backgroundColor: theme.colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
          }}
        >
          <Ionicons name="school-outline" size={48} color={theme.colors.accent} />
        </View>
        <Text
          style={{
            fontSize: 20,
            fontWeight: '700',
            color: theme.colors.text,
            marginBottom: 8,
            textAlign: 'center',
          }}
        >
          學分試算僅限在校學生使用
        </Text>
        <Text
          style={{
            fontSize: 14,
            color: theme.colors.muted,
            lineHeight: 22,
            textAlign: 'center',
            marginBottom: 24,
          }}
        >
          目前身份為{' '}
          <Text style={{ fontWeight: '700', color: theme.colors.text }}>{roleLabel}</Text>。
        </Text>
        <Pressable
          onPress={() => navigation?.goBack?.()}
          style={{
            paddingHorizontal: 20,
            paddingVertical: 12,
            borderRadius: 12,
            backgroundColor: theme.colors.accent,
          }}
        >
          <Text style={{ color: theme.colors.onAccent, fontWeight: '700', fontSize: 14 }}>
            ← 返回
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

/** 選課助理：學生／教師用課程工作區；職員僅限課綱查詢語意時保留 catalog 唯讀。 */
function GuardedAICourseAdvisor(props: any) {
  return (
    <RouteGuard requires={['courses.view', 'courses.catalog']}>
      <AICourseAdvisorScreen {...props} />
    </RouteGuard>
  );
}

/** 職員／店家／通知 deeplink 進入課程 chip 流時，需具備 courses.view；否則由 RouteGuard 引導至課綱查詢等 fallback */
function guardCourseView(Component: React.ComponentType<any>) {
  return function GuardedCourseWorkspace(props: any) {
    return (
      <RouteGuard requires="courses.view">
        <Component {...props} />
      </RouteGuard>
    );
  };
}

// Keep in-progress coursework mounted when the navigator refreshes its theme or profile.
const GuardedCourseNotes = guardCourseView(CourseNotesScreen);
const GuardedQuizTaking = guardCourseView(QuizTakingScreen);
const GuardedHomeworkSubmit = guardCourseView(HomeworkSubmitScreen);
const GuardedClassCheckIn = guardCourseView(ClassCheckInScreen);
const GuardedAttendanceResult = guardCourseView(AttendanceResultScreen);

function GuardedTeacherGrading(props: any) {
  return (
    <RouteGuard requires={['courses.grade', 'courses.manage']}>
      <TeacherGradingScreen {...props} />
    </RouteGuard>
  );
}

/** 全域角色只決定預設顯示授課；同一個人修習的課程仍可從「修課」進入。 */
function TeachingLearnLanding() {
  const [mode, setMode] = React.useState<TeachingLearningMode>('teaching');
  const modeSwitch = <TeachingLearningSwitch mode={mode} onChange={setMode} />;
  return mode === 'teaching' ? (
    <TeacherTodayScreen modeSwitch={modeSwitch} />
  ) : (
    <LearnAiFirstScreen modeSwitch={modeSwitch} courseScope="enrolled" />
  );
}

function LearnLanding(props: any) {
  const auth = useAuth();
  // While the role is unknown, show the 課務 page's own placeholders rather than Today's.
  if (auth.loading || auth.profileLoading) return <LearnLoadingScreen />;
  // An account/profile mismatch keeps the shared identity check (確認帳號身分).
  if (auth.user && auth.profile?.uid !== auth.user.uid) return <RoleAwareTodayScreen {...props} />;
  const role = resolveDashboardRole(auth.user ? auth.profile : null);
  if (role === 'teacher' || role === 'ta') return <TeachingLearnLanding key={auth.user?.uid} />;
  if (role === 'student' || role === 'club_officer') return <LearnAiFirstScreen />;
  return <RoleWorkspaceScreen key={auth.user?.uid} {...props} role={role} />;
}

/** Opening a teaching task must not route a department/admin back to its own landing.
 * TeacherToday reads only actual course memberships; a display role grants no course access.
 */
function TeachingLanding(props: any) {
  const auth = useAuth();
  if (auth.loading || auth.profileLoading || (auth.user && auth.profile?.uid !== auth.user.uid))
    return <RoleAwareTodayScreen {...props} />;
  const role = resolveDashboardRole(auth.user ? auth.profile : null);
  if (['teacher', 'ta', 'department', 'admin'].includes(role)) return <TeacherTodayScreen />;
  return <LearnLanding {...props} />;
}

export function LearnStack() {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();
  const auth = useAuth();
  const developmentDemo = isDevelopmentDemoSession(auth.user?.uid);
  const lmsV2Enabled = developmentDemo && isLmsV2Enabled();

  // LMS v2:首次進入學習 Tab 時,自動用 demo 帳號登入 Supabase
  // (Production 改用 lmsAuthBridge)
  React.useEffect(() => {
    if (lmsV2Enabled) {
      ensureLmsV2DemoSignIn('student').then((r) => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log('[LMS v2] demo sign-in:', r);
        }
      });
    }
  }, [lmsV2Enabled]);

  return (
    <Stack.Navigator id={undefined} initialRouteName="LearnHome" screenOptions={screenOptions} screenLayout={screenLayout}>
      {/* 課務入口，內容依角色切換 */}
      <Stack.Screen
        name="LearnHome"
        component={LearnLanding}
        options={{ title: '課務', headerShown: false }}
      />
      {/* 保留舊路由名稱作為別名（向後相容 deep link），全部導向新版 landing */}
      <Stack.Screen
        name="CoursesHome"
        component={LearnLanding}
        options={{ title: '課務', headerShown: false }}
      />
      <Stack.Screen
        name="TeachingHub"
        component={TeachingLanding}
        options={{ title: '課務', headerShown: false }}
      />
      <Stack.Screen
        name="AdminDashboard"
        component={GuardedAdminDashboard}
        options={{ title: '管理', headerShown: false }}
      />

      <Stack.Screen
        name="CourseSchedule"
        component={PersonalTimetableScreen}
        options={{ title: '我的課表', headerShown: false }}
      />
      <Stack.Screen
        name="AddCourse"
        component={AddCourseAiFirstScreen}
        options={{ title: '新增課程', headerShown: false }}
      />
      {/* ═══════════════════════════════════════════════════════════
          LMS v2 整批接管:Supabase 連上時,舊路由名沿用但 component 改 V2
          (保留路由名 = CoursesHomeScreen/TodayCockpit 不用改;component 換掉 = 看到新 UI)
          ═══════════════════════════════════════════════════════════ */}
      {/* 課程中樞唯一入口 */}
      <Stack.Screen
        name="CourseHub"
        component={CourseHubAiFirstScreen}
        options={{ title: '課程中樞', headerShown: false }}
      />
      <Stack.Screen
        name="CourseAnnouncements"
        component={guardCourseView(CourseAnnouncementsScreen)}
        options={{ title: '課程公告', headerShown: false }}
      />
      <Stack.Screen
        name="CourseModules"
        component={lmsV2Enabled ? CourseHubV2Screen : guardCourseView(CourseModulesScreen)}
        options={{ title: '課程', headerShown: false }}
      />
      {lmsV2Enabled && (
        <Stack.Screen
          name={COURSE_V2_ROUTES.materials}
          component={CourseMaterialsV2Screen}
          options={{ title: '教材', headerShown: false }}
        />
      )}
      {lmsV2Enabled && (
        <Stack.Screen
          name={COURSE_V2_ROUTES.assignments}
          component={CourseAssignmentsV2Screen}
          options={{ title: '作業', headerShown: false }}
        />
      )}
      {lmsV2Enabled && (
        <Stack.Screen
          name={COURSE_V2_ROUTES.assignmentDetail}
          component={CourseAssignmentDetailV2Screen}
          options={{ title: '繳交作業', headerShown: false }}
        />
      )}
      {lmsV2Enabled && (
        <Stack.Screen
          name={COURSE_V2_ROUTES.quizzes}
          component={CourseQuizzesV2Screen}
          options={{ title: '測驗', headerShown: false }}
        />
      )}
      {lmsV2Enabled && (
        <Stack.Screen
          name={COURSE_V2_ROUTES.announcements}
          component={CourseAnnouncementsV2Screen}
          options={{ title: '公告', headerShown: false }}
        />
      )}
      <Stack.Screen
        name="CourseCatalog"
        component={CourseCatalogScreen}
        options={{ title: '課綱查詢', headerShown: false }}
      />
      <Stack.Screen
        name="TronClassWorkspace"
        getComponent={() => require('./TronClassWorkspaceScreen').TronClassWorkspaceScreen}
        options={{ title: 'TronClass 課務' }}
      />
      <Stack.Screen
        name="QuizCenter"
        component={QuizCenterAiFirstScreen}
        options={{ title: '測驗', headerShown: false }}
      />
      <Stack.Screen
        name="Attendance"
        component={lmsV2Enabled ? CourseLiveV2Screen : GuardedAttendance}
        options={{ title: '課程點名', headerShown: false }}
      />
      <Stack.Screen
        name="AcademicOverview"
        component={GuardedAcademicOverviewHome}
        options={{ title: '學業總覽', headerShown: false }}
      />
      <Stack.Screen
        name="CourseGradebook"
        component={GradebookRoute}
        options={{ title: '成績', headerShown: false }}
      />
      <Stack.Screen
        name="Classroom"
        component={guardCourseView(ClassroomScreen)}
        options={{ title: '課堂互動' }}
      />
      {/* Grades 唯一入口 */}
      <Stack.Screen
        name="Grades"
        component={GradesAiFirstScreen}
        options={{ title: '成績', headerShown: false }}
      />
      <Stack.Screen
        name="GradeRecordDetail"
        component={GradeRecordDetailScreen}
        options={{ title: '成績原始紀錄', headerShown: false }}
      />
      <Stack.Screen
        name="AcademicInsights"
        component={GuardedAcademicInsights}
        options={{ title: '學業分析', headerShown: false }}
      />
      <Stack.Screen
        name="LearningAnalytics"
        component={GuardedLearningAnalytics}
        options={{ title: '學習分析' }}
      />
      <Stack.Screen
        name="CreditAuditStack"
        component={GuardedCreditAuditLearn}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Calendar"
        component={PersonalCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalCalendar"
        component={PersonalCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="StudyPlan"
        component={StudyPlanScreen}
        options={{ title: '讀書計畫', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalImport"
        component={PersonalImportScreen}
        options={{ title: '匯入我的資料', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalTimetable"
        component={PersonalTimetableScreen}
        options={{ title: '我的課表', headerShown: false }}
      />
      {/* 行事曆的「校園」範圍在課務分頁內切換，不跳到今天分頁。 */}
      <Stack.Screen
        name="SmartCalendarScreen"
        component={UnifiedCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="CourseAppeals"
        component={CourseAppealsScreen}
        options={{ title: '課務申訴', headerShown: false }}
      />
      <Stack.Screen
        name="Assignments"
        component={AssignmentsScreen}
        options={{ title: '作業', headerShown: false }}
      />
      <Stack.Screen
        name="GradeFeedback"
        component={GradeFeedbackScreen}
        options={{ title: '評分與回饋', headerShown: false }}
      />
      <Stack.Screen
        name="ShopDock"
        component={ShopDockScreen}
        options={{ title: '店家工作台', headerShown: false }}
      />
      <Stack.Screen
        name="AICourseAdvisor"
        component={GuardedAICourseAdvisor}
        options={{ title: '選課助理' }}
      />
      <Stack.Screen
        name="QuizTaking"
        component={lmsV2Enabled ? CourseQuizTakingV2Screen : GuardedQuizTaking}
        options={{ title: '測驗作答', headerBackButtonMenuEnabled: false }}
      />
      <Stack.Screen
        name="PeerReview"
        component={guardCourseView(PeerReviewScreen)}
        options={{ title: '同儕互評' }}
      />
      <Stack.Screen
        name="AttendanceLive"
        component={guardCourseView(AttendanceLiveScreen)}
        options={{ title: '即時點名', headerShown: false }}
      />
      <Stack.Screen
        name="AttendanceAnalytics"
        component={guardCourseView(AttendanceAnalyticsScreen)}
        options={{ title: '出席分析', headerShown: false }}
      />
      <Stack.Screen
        name="AdminCourseVerify"
        component={GuardLearnAdminCourseVerify}
        options={{ title: '課程認證' }}
      />
      <Stack.Screen
        name="CourseDiscussion"
        component={lmsV2Enabled ? CourseForumV2Screen : guardCourseView(CourseDiscussionScreen)}
        options={{ title: '課程討論', headerShown: false }}
      />
      <Stack.Screen
        name="DiscussionThreadDetail"
        component={
          lmsV2Enabled ? CourseForumTopicV2Screen : guardCourseView(DiscussionThreadDetailScreen)
        }
        options={{ title: '討論串', headerShown: false }}
      />
      <Stack.Screen
        name="CourseMaterialViewer"
        component={guardCourseView(CourseMaterialViewerScreen)}
        options={{ title: '在 APP 內查看', headerShown: false }}
      />
      <Stack.Screen
        name="HomeworkSubmit"
        component={GuardedHomeworkSubmit}
        options={{ title: '繳交作業' }}
      />
      <Stack.Screen
        name="VideoMaterial"
        component={guardCourseView(VideoMaterialScreen)}
        options={{ title: '影片教材', headerShown: false }}
      />
      <Stack.Screen
        name="Survey"
        component={guardCourseView(SurveyScreen)}
        options={{ title: '課程問卷' }}
      />
      <Stack.Screen
        name="PeerReviewSubmit"
        component={guardCourseView(PeerReviewSubmitScreen)}
        options={{ title: '同儕互評' }}
      />
      <Stack.Screen
        name="TeacherGrading"
        component={GuardedTeacherGrading}
        options={{ title: '批改作業' }}
      />
      <Stack.Screen
        name="CourseNotes"
        component={GuardedCourseNotes}
        options={{ title: '課程筆記', headerShown: false }}
      />
      <Stack.Screen
        name="AttendanceMultiMethod"
        component={lmsV2Enabled ? CourseLiveV2Screen : guardCourseView(AttendanceMultiMethodScreen)}
        options={{ title: '課程簽到', headerShown: false }}
      />
      <Stack.Screen
        name="MyQuizScores"
        component={guardCourseView(MyQuizScoresScreen)}
        options={{ title: '我的測驗成績' }}
      />
      <Stack.Screen
        name="MyAttendanceHistory"
        component={guardCourseView(MyAttendanceHistoryScreen)}
        options={{ title: '出席紀錄', headerShown: false }}
      />
      <Stack.Screen
        name="ClassCheckIn"
        component={GuardedClassCheckIn}
        options={{ title: '課堂點名', headerShown: false }}
      />
      <Stack.Screen
        name="AttendanceResult"
        component={GuardedAttendanceResult}
        options={{ title: '點名結果', headerShown: false }}
      />
      <Stack.Screen
        name="LeaveRequest"
        component={LeaveRequestScreen}
        options={{ title: '請假', headerShown: false }}
      />
      <Stack.Screen
        name="RequestProgress"
        component={RequestProgressScreen}
        options={{ title: '申請進度', headerShown: false }}
      />
      <Stack.Screen
        name="CourseScores"
        component={lmsV2Enabled ? CourseGradesV2Screen : guardCourseView(CourseScoresScreen)}
        options={{ title: '課內成績', headerShown: false }}
      />
      <Stack.Screen
        name="TodayCockpit"
        component={RoleAwareTodayScreen}
        options={{ title: '今日', headerShown: false }}
      />
      <Stack.Screen
        name="TeacherCockpit"
        component={TeacherTodayScreen}
        options={{ title: '教學工作', headerShown: false }}
      />
      <Stack.Screen
        name="PomodoroSession"
        component={PomodoroSessionScreen}
        options={{ title: '專注計時', headerTitle: '' }}
      />
      <Stack.Screen
        name="CampusAssistant"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      <Stack.Screen
        name="AIAgentObservatory"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      <Stack.Screen
        name="AIAgentConsole"
        component={CampusAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      <Stack.Screen
        name="StudentOrders"
        component={MyOrdersScreen}
        options={{ title: '🛒 我的訂單', headerShown: false }}
      />
    </Stack.Navigator>
  );
}
