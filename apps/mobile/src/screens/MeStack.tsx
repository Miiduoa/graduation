/* eslint-disable */
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

// 「我」入口：個人資料、課表、訊息、設定
import MeAiFirstScreen from './MeAiFirstScreen';
import MySocialProfileScreen from './MySocialProfileScreen';
import ProfileEditAiFirstScreen from './ProfileEditAiFirstScreen';
import AchievementsAiFirstScreen from './AchievementsAiFirstScreen';
import SettingsAiFirstScreen from './SettingsAiFirstScreen';
import { AgentPerceptionSettingsScreen } from './AgentPerceptionSettingsScreen';
import { NotificationSettingsScreen } from './NotificationSettingsScreen';
import { AssistantPermissionsScreen } from './AssistantPermissionsScreen';
import NotificationsAiFirstScreen from './NotificationsAiFirstScreen';
import { QRCodeScreen } from './QRCodeScreen';
import { GlobalSearchScreen } from './GlobalSearchScreen';
import { WidgetPreviewScreen } from './WidgetPreviewScreen';
import DataFlowDebugScreen from './DataFlowDebugScreen';
import { AdminDashboardScreen } from './AdminDashboardScreen';
import { SchoolManagementGuard } from '../ui/SchoolManagementGuard';
import ShopDockScreen from './ShopDockScreen';
import { ServiceTicketsScreen } from './ServiceTicketsScreen';
import { AdminCourseVerifyScreen } from './AdminCourseVerifyScreen';
import { SSOLoginScreen } from './SSOLoginScreen';
import { GoogleSignInScreen } from './GoogleSignInScreen';
import { LoginMethodsScreen } from './LoginMethodsScreen';
import { NuniWorkspaceScreen } from './NuniWorkspaceScreen';
import SavedScreen from './SavedScreen';
import { NuniTimetableAssistantScreen } from './NuniTimetableAssistantScreen';
import PersonalImportScreen from './PersonalImportScreen';
import { StackTitledPersonalTimetable } from './PersonalTimetableScreen';
import PersonalCalendarScreen from './PersonalCalendarScreen';
import { UnifiedCalendarScreen } from './UnifiedCalendarScreen';
import { DataExportScreen } from './DataExportScreen';
import { AccountDeletionScreen } from './AccountDeletionScreen';
import { BlockedUsersScreen } from './BlockedUsersScreen';
import { SyncStatusScreen } from './SyncStatusScreen';
import { AccessibilitySettingsScreen } from './AccessibilitySettingsScreen';
import { LanguageSettingsScreen } from './LanguageSettingsScreen';
import { BugReportScreen } from './BugReportScreen';
import { ThemePreviewScreen } from './ThemePreviewScreen';
import { FeedbackScreen } from './FeedbackScreen';
import { HelpScreen } from './HelpScreen';
import { AppearanceSettingsScreen } from './AppearanceSettingsScreen';
import { SupportScreen } from './SupportScreen';
import { RecordsHomeScreen } from './RecordsHomeScreen';
import WorkspaceSwitchScreen from './WorkspaceSwitchScreen';
import { DataRightsScreen, PrivacyDataScreen, ServicesAuthorizationScreen } from './PrivacyDataScreen';
import SchoolInfoScreen from './SchoolInfoScreen';
import { PostLoginDebugScreen } from './PostLoginDebugScreen';
import { CreditAuditStack } from './CreditAuditStack';
import { MessagesStack } from './MessagesStack';
import { useThemeMode } from '../state/theme';
import { useOptionalNuniSession } from '../state/nuniSession';
import { useAppStackChrome } from '../components/AppTopBar';
import { RouteGuard } from '../ui/RouteGuard';
import { usePermissions } from '../hooks/usePermissions';
import { AIButton } from '../ui/aiFirst';

const Stack = createNativeStackNavigator<any, undefined>();

// Route-guarded wrappers — 防止直接 deep-link 繞過權限
function GuardedAdminDashboard(props: any) {
  return (
    <SchoolManagementGuard>
      <AdminDashboardScreen {...props} />
    </SchoolManagementGuard>
  );
}

function GuardedAdminCourseVerify(props: any) {
  return (
    <SchoolManagementGuard adminOnly>
      <AdminCourseVerifyScreen {...props} />
    </SchoolManagementGuard>
  );
}

/** 學分／畢業試算 — 個人選課/畢業進度規劃工具,僅限「學生」身份使用。
 *  非學生角色顯示「僅限在校學生使用」攔截頁,與 web /credit-planner 對齊。
 */
function GuardedCreditAuditStack(props: any) {
  const { isStudent, displayName } = usePermissions();
  if (isStudent) {
    return <CreditAuditStack {...props} />;
  }
  return <CreditAuditMeBlockedScreen roleLabel={displayName} navigation={props.navigation} />;
}

function CreditAuditMeBlockedScreen({
  roleLabel,
  navigation,
}: {
  roleLabel: string;
  navigation: any;
}) {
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

/** 成就與 gamification：student/teacher 等有 achievements.view；無權限不透過 deep link 進入。 */
function GuardedAchievementsAiFirst(props: any) {
  return (
    <RouteGuard requires="achievements.view">
      <AchievementsAiFirstScreen {...props} />
    </RouteGuard>
  );
}

export function MeStack({ navigation }: {
  navigation?: { getState: () => { routeNames: readonly string[] } };
} = {}) {
  useThemeMode();
  const { screenOptions, screenLayout } = useAppStackChrome();
  const platform = useOptionalNuniSession();
  const platformReady =
    !!platform?.session && !platform.loading && !platform.error && !platform.pendingLogout;

  return (
    <Stack.Navigator id={undefined} initialRouteName="MeHome" screenOptions={screenOptions} screenLayout={screenLayout}>
      {/* landing 換新版 */}
      <Stack.Screen
        name="MeHome"
        component={MeAiFirstScreen}
        options={{ title: '我的', headerShown: false }}
      />
      <Stack.Screen
        name="ProfileEdit"
        component={ProfileEditAiFirstScreen}
        options={{ title: '編輯個人資料', headerShown: false }}
      />
      <Stack.Screen
        name="MySocialProfile"
        component={MySocialProfileScreen}
        options={{ title: '我的社群', headerShown: false }}
      />
      {/* Sign-in screens render their own page title under the shared top bar. */}
      <Stack.Screen name="SSOLogin" component={SSOLoginScreen} options={{ title: '學校登入', headerShown: false }} />
      <Stack.Screen
        name="GoogleSignIn"
        component={GoogleSignInScreen}
        options={{ title: '使用 Google 登入', headerShown: false }}
      />
      <Stack.Screen
        name="LoginMethods"
        component={LoginMethodsScreen}
        options={{ title: '登入方式', headerShown: false }}
      />
      <Stack.Screen
        name="NuniTimetableAssistant"
        component={NuniTimetableAssistantScreen}
        options={{ title: '課表助理', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalImport"
        component={PersonalImportScreen}
        options={{ title: '匯入我的資料' }}
      />
      <Stack.Screen
        name="PersonalTimetable"
        component={StackTitledPersonalTimetable}
        options={{ title: '我的課表' }}
      />
      {/* 我的課表上方的「校園」「個人」在本分頁內切換，返回回到課表。 */}
      <Stack.Screen
        name="SmartCalendarScreen"
        component={UnifiedCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalCalendar"
        component={PersonalCalendarScreen}
        options={{ title: '行事曆', headerShown: false }}
      />
      <Stack.Screen
        name="NuniWorkspace"
        component={NuniWorkspaceScreen}
        options={({ navigation }) => ({
          title: 'nuni',
          headerRight: platformReady
            ? () => (
                <AIButton
                  label="問課表"
                  variant="ghost"
                  style={{ minHeight: 44 }}
                  onPress={() => navigation.navigate('NuniTimetableAssistant')}
                />
              )
            : undefined,
        })}
      />
      <Stack.Screen name="Saved" component={SavedScreen} options={{ title: '收藏', headerShown: false }} />
      <Stack.Screen
        name="Notifications"
        component={NotificationsAiFirstScreen}
        options={{ title: '通知', headerShown: false }}
      />
      <Stack.Screen
        name="NotificationSettings"
        component={NotificationSettingsScreen}
        options={{ title: '通知設定', headerShown: false }}
      />
      <Stack.Screen
        name="AssistantPermissions"
        component={AssistantPermissionsScreen}
        options={{ title: '助理權限', headerShown: false }}
      />
      <Stack.Screen
        name="StudentCard"
        getComponent={() => require('./StudentCardScreen').default}
        options={{ title: '學生證', headerShown: false }}
      />
      <Stack.Screen
        name="QRCode"
        component={QRCodeScreen}
        options={{ title: 'QR 碼', headerShown: false }}
      />
      <Stack.Screen
        name="MerchantHub"
        component={ShopDockScreen}
        options={{ title: '店家工作台', headerShown: false }}
      />
      {/* 畫面內依本校 membership 與 serviceRoles 守門，與 callable 授權一致。 */}
      <Stack.Screen
        name="ServiceTickets"
        component={ServiceTicketsScreen}
        options={{ title: '設施與工單', headerShown: false }}
      />

      <Stack.Screen
        name="Achievements"
        component={GuardedAchievementsAiFirst}
        options={{ title: '成就與積分', headerShown: false }}
      />
      {/* 以下畫面已於 2026-12 第二階段下導覽，程式碼保留一個版本後再刪：
          CampusGarden / Companion / CompanionCollection / Constellation。 */}
      {__DEV__ ? (
        <Stack.Screen
          name="DataFlowDebug"
          component={DataFlowDebugScreen}
          options={{ title: '🔍 資料流診斷' }}
        />
      ) : null}
      <Stack.Screen
        name="GlobalSearch"
        component={GlobalSearchScreen}
        options={{ title: '搜尋' }}
      />
      {__DEV__ ? (
        <Stack.Screen
          name="WidgetPreview"
          component={WidgetPreviewScreen}
          options={{ title: '小工具' }}
        />
      ) : null}
      <Stack.Screen
        name="CreditAuditStack"
        component={GuardedCreditAuditStack}
        options={{ headerShown: false }}
      />

      <Stack.Screen
        name="Settings"
        component={SettingsAiFirstScreen}
        options={{ title: '設定', headerShown: false }}
      />
      <Stack.Screen
        name="PrivacySettings"
        component={SettingsAiFirstScreen}
        options={{ title: '隱私與資料', headerShown: false }}
      />
      <Stack.Screen
        name="AgentPerceptionSettings"
        component={AgentPerceptionSettingsScreen}
        options={{ title: 'nuni 注意到', headerShown: false }}
      />
      <Stack.Screen
        name="LanguageSettings"
        component={LanguageSettingsScreen}
        options={{ title: '語言設定', headerShown: false }}
      />
      <Stack.Screen
        name="AccessibilitySettings"
        component={AccessibilitySettingsScreen}
        options={{ title: '無障礙設定', headerShown: false }}
      />
      {__DEV__ ? (
        <Stack.Screen
          name="ThemePreview"
          component={ThemePreviewScreen}
          options={{ title: '外觀', headerShown: false }}
        />
      ) : null}

      <Stack.Screen
        name="AppearanceSettings"
        component={AppearanceSettingsScreen}
        options={{ title: '外觀', headerShown: false }}
      />
      <Stack.Screen
        name="SchoolInfo"
        component={SchoolInfoScreen}
        options={{ title: '學校資訊', headerShown: false }}
      />
      <Stack.Screen
        name="PrivacyData"
        component={PrivacyDataScreen}
        options={{ title: '隱私與資料', headerShown: false }}
      />
      <Stack.Screen
        name="DataRights"
        component={DataRightsScreen}
        options={{ title: '申請匯出與刪除資料', headerShown: false }}
      />
      <Stack.Screen
        name="ServicesAuthorization"
        component={ServicesAuthorizationScreen}
        options={{ title: '服務與授權', headerShown: false }}
      />
      <Stack.Screen
        name="Support"
        component={SupportScreen}
        options={{ title: '支援', headerShown: false }}
      />
      <Stack.Screen
        name="RecordsHome"
        component={RecordsHomeScreen}
        options={{ title: '任務與申請紀錄', headerShown: false }}
      />
      <Stack.Screen
        name="WorkspaceSwitch"
        component={WorkspaceSwitchScreen}
        options={{ title: '切換工作', headerShown: false }}
      />
      <Stack.Screen
        name="Help"
        component={HelpScreen}
        options={{ title: '幫助與回饋', headerShown: false }}
      />
      {__DEV__ ? (
        <Stack.Screen
          name="PostLoginDebug"
          component={PostLoginDebugScreen}
          options={{ title: 'Post-login 除錯' }}
        />
      ) : null}
      <Stack.Screen
        name="Feedback"
        component={FeedbackScreen}
        options={{ title: '意見回饋', headerShown: false }}
      />
      <Stack.Screen name="BugReport" component={BugReportScreen} options={{ title: '回報問題' }} />

      <Stack.Screen
        name="DataExport"
        component={DataExportScreen}
        options={{ title: '資料匯出', headerShown: false }}
      />
      <Stack.Screen
        name="AccountDeletion"
        component={AccountDeletionScreen}
        options={{ title: '刪除帳號', headerShown: false }}
      />
      <Stack.Screen
        name="BlockedUsers"
        component={BlockedUsersScreen}
        options={{ title: '已封鎖的對象', headerShown: false }}
      />
      <Stack.Screen
        name="SyncStatus"
        component={SyncStatusScreen}
        options={{ title: '連線與同步' }}
      />

      {/* 🔒 Route-guarded — 非授權使用者即使 deep-link 也會看到拒絕畫面 */}
      <Stack.Screen
        name="AdminDashboard"
        component={GuardedAdminDashboard}
        options={{ title: '校園管理' }}
      />
      <Stack.Screen
        name="AdminCourseVerify"
        component={GuardedAdminCourseVerify}
        options={{ title: '課程認證' }}
      />
      {/* 新分頁已註冊時，不讓相同名稱的舊堆疊攔截跨分頁導覽。 */}
      {!navigation?.getState().routeNames.includes('訊息') && (
        <Stack.Screen
          name="訊息"
          component={MessagesStack}
          options={{ title: '訊息', headerShown: false }}
        />
      )}
    </Stack.Navigator>
  );
}
