import React from 'react';
import { View } from 'react-native';
import { ActionButton, PageTitle, StatePanel } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { CommonActions, type RouteProp } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useGuestCampusHandoff } from '../app/guestCampusHandoff';
import { schoolRouteTitle } from './guestCampusServices';
import LoginLandingScreen from './LoginLandingScreen';
import {
  PublicConnectHomeScreen,
  PublicLearnHomeScreen,
  PublicTodayHomeScreen,
  SchoolConnectionScreen,
} from './PublicHomeScreens';
import { ExploreScreen } from './ExploreScreen';
import { CampusDirectoryScreen } from './CampusDirectoryScreen';
import { GoogleMapsLikeScreen } from './GoogleMapsLikeScreen';
import BusAiFirstScreen from './BusAiFirstScreen';
import LibraryAiFirstScreen from './LibraryAiFirstScreen';
import LibraryCatalogScreen from './LibraryCatalogScreen';
import SchoolInfoScreen from './SchoolInfoScreen';
import {
  CampusAnnouncementsScreen,
  CampusAnnouncementDetailScreen,
  CampusEventsScreen,
  CampusEventDetailScreen,
} from './CampusContentScreens';
import { SSOLoginScreen } from './SSOLoginScreen';
import { GoogleSignInScreen } from './GoogleSignInScreen';
import { NuniWorkspaceScreen } from './NuniWorkspaceScreen';
import PersonalImportScreen from './PersonalImportScreen';
import { PublicPersonalTimetable } from './PersonalTimetableScreen';
import { PublicPersonalCalendar } from './PersonalCalendarScreen';
import { CourseCatalogScreen } from './CourseCatalogScreen';
import { HealthScreen } from './HealthScreen';
import { DormitoryScreen } from './DormitoryScreen';
import { PlatformLostFoundScreen } from './PlatformLostFoundScreen';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import type { PreAuthStackParamList } from './preAuthTypes';
import { useStackScreenOptions } from '../ui/navigationTheme';
import { AIButton } from '../ui/aiFirst';
import { useNuniSession } from '../state/nuniSession';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { useSchool } from '../state/school';
import { useThemeMode } from '../state/theme';

const Stack = createNativeStackNavigator<PreAuthStackParamList, undefined>();

/** 不需要先選學校就能開啟：分頁首頁、帳號、助理與連接學校的說明。 */
const SCHOOL_INDEPENDENT_ROUTES = new Set<keyof PreAuthStackParamList>([
  'LoginLanding',
  // Device preferences are local and never require a campus selection.
  'DeviceSettings',
  'LanguageSettings',
  'PublicTodayHome',
  'PublicLearnHome',
  'PublicConnectHome',
  'CampusDirectory',
  'SchoolConnection',
  'Explore',
  'AIChat',
  'AssistantAwareness',
  'AssistantMemory',
  'AssistantPermissions',
  'NuniWorkspace',
  'GoogleSignIn',
  'TronClassWorkspace',
  'OralExamDemo',
  'AgentPerceptionSettings',
]);

/** 堆疊的第一頁是分頁首頁：不顯示返回列。 */
function isStackRoot(navigation: { getState: () => { routes: readonly { key: string }[] } }, routeKey: string) {
  return navigation.getState().routes[0]?.key === routeKey;
}

function PublicCareerScreen(props: ServiceScreenProps) {
  const { CareerScreen } = require('./CareerScreen') as typeof import('./CareerScreen');
  return <CareerScreen navigation={props.navigation} />;
}

function PublicSchoolRoute({
  children,
  route,
  onCancel,
}: {
  children: React.ReactNode;
  route: RouteProp<PreAuthStackParamList>;
  onCancel: () => void;
}) {
  useThemeVersion();
  const { school, selectionReady } = useSchool();
  const handoff = useGuestCampusHandoff();
  // When the canonical scope did not remount navigation, this route already resumed in place.
  React.useEffect(() => {
    if (school.id) handoff?.clear();
  }, [school.id, handoff]);
  if (selectionReady === false)
    return (
      <View style={{ flex: 1, gap: 16, padding: 20, backgroundColor: theme.colors.bg }}>
        <PageTitle title="正在讀取選校設定" />
        <StatePanel kind="loading" title="正在讀取上次選擇的學校" testID="school-selection-restoring" />
        <ActionButton label="返回公開首頁" variant="ghost" onPress={onCancel} />
      </View>
    );
  if (school.id) return <>{children}</>;
  return (
    <SchoolBrowsingControl
      destination={{
        title: schoolRouteTitle(route.name),
        onChoose: (schoolId) =>
          handoff?.remember({
            route: { name: route.name, params: route.params },
            schoolId,
          }),
        onCancel: () => {
          handoff?.clear();
          onCancel();
        },
      }}
    />
  );
}

/**
 * 平台帳號與學校帳號各自驗證，與 MeStack 共用同一入口。
 *
 * 公開殼層的四個分頁都用這個堆疊，只有首頁不同（見 PublicTabNavigator）；每個分頁都註冊全部公開頁面，
 * 所以既有畫面裡的 navigate('Map') 等導覽在任何分頁都留在原分頁內。預設首頁 LoginLanding 是「我的」。
 */
export function PreAuthStack({
  initialRouteName = 'LoginLanding',
}: {
  initialRouteName?: keyof PreAuthStackParamList;
} = {}) {
  useThemeMode();
  const screenOptions = useStackScreenOptions();
  const platform = useNuniSession();
  const platformReady =
    !!platform.session && !platform.loading && !platform.error && !platform.pendingLogout;

  return (
    <Stack.Navigator
      initialRouteName={initialRouteName}
      screenLayout={({ children, route, navigation }) =>
        SCHOOL_INDEPENDENT_ROUTES.has(route.name) ? (
          <>{children}</>
        ) : (
          <PublicSchoolRoute
            route={route}
            onCancel={() =>
              navigation.canGoBack()
                ? navigation.goBack()
                : navigation.dispatch(CommonActions.navigate({ name: initialRouteName }))
            }
          >
            {children}
          </PublicSchoolRoute>
        )
      }
      screenOptions={screenOptions}
      id={undefined}
    >
      <Stack.Screen
        name="LoginLanding"
        component={LoginLandingScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="PublicTodayHome" component={PublicTodayHomeScreen} options={{ headerShown: false, title: '今天' }} />
      <Stack.Screen name="PublicLearnHome" component={PublicLearnHomeScreen} options={{ headerShown: false, title: '課務' }} />
      <Stack.Screen name="CampusDirectory" options={{ headerShown: false, title: '校園' }}>
        {(props) => <CampusDirectoryScreen {...props} guest />}
      </Stack.Screen>
      <Stack.Screen name="DeviceSettings" getComponent={() => require('./DeviceSettingsScreen').DeviceSettingsScreen} options={{ headerShown: false }} />
      <Stack.Screen name="LanguageSettings" getComponent={() => require('./LanguageSettingsScreen').LanguageSettingsScreen} options={{ headerShown: false }} />
      <Stack.Screen
        name="PublicConnectHome"
        component={PublicConnectHomeScreen}
        options={({ route, navigation }) => ({
          title: '',
          headerShown: !isStackRoot(navigation, route.key),
        })}
      />
      <Stack.Screen name="SchoolConnection" component={SchoolConnectionScreen} options={{ title: '需要學校連線' }} />
      {/* 「探索」分頁的首頁與學校殼層一樣自帶標題；從其他頁面開啟時沿用原生標題列與返回。 */}
      <Stack.Screen
        name="Explore"
        options={({ route, navigation }) => ({ title: '探索', headerShown: !isStackRoot(navigation, route.key) })}
      >
        {(props) => <ExploreScreen {...props} nativeHeaderShown={!isStackRoot(props.navigation, props.route.key)} />}
      </Stack.Screen>
      <Stack.Screen
        name="AIChat"
        getComponent={() => require('./AssistantHomeScreen').AssistantHomeScreen}
        options={{ title: 'nuni', headerShown: false }}
      />
      <Stack.Screen name="AssistantAwareness"
        getComponent={() => require('./AssistantAccountScreens').AssistantAwarenessScreen}
        options={{ headerShown: false }} />
      <Stack.Screen name="AssistantMemory"
        getComponent={() => require('./AssistantAccountScreens').AssistantMemoryScreen}
        options={{ headerShown: false }} />
      <Stack.Screen name="AssistantPermissions"
        getComponent={() => require('./AssistantPermissionsScreen').AssistantPermissionsScreen}
        options={{ headerShown: false }} />
      {/* 未登入訪客的公開地圖：MapV2 的同一元件在登入後堆疊；訪客堆疊保留 Map 路由
          作為唯一公開地圖入口（2026-12 第二階段僅移除登入後堆疊內重複的 Map 舊路由）。 */}
      <Stack.Screen name="Map" component={GoogleMapsLikeScreen} options={{ headerShown: false }} />
      <Stack.Screen
        name="Library"
        component={LibraryAiFirstScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="LibraryCatalog"
        component={LibraryCatalogScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="StudentCard"
        getComponent={() => require('./StudentCardScreen').default}
        options={{ title: '學生證' }}
      />
      <Stack.Screen
        name="SchoolInfo"
        component={SchoolInfoScreen}
        options={{ title: '' }}
      />
      <Stack.Screen
        name="BusSchedule"
        component={BusAiFirstScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="公告總覽"
        component={CampusAnnouncementsScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="公告詳情"
        component={CampusAnnouncementDetailScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="活動總覽" options={{ headerShown: false }}>
        {(props) => <CampusEventsScreen {...props} publicBrowse />}
      </Stack.Screen>
      <Stack.Screen name="活動詳情" options={{ headerShown: false }}>
        {(props) => <CampusEventDetailScreen {...props} publicBrowse />}
      </Stack.Screen>
      <Stack.Screen
        name="CourseCatalog"
        component={CourseCatalogScreen}
        options={{ title: '課綱查詢' }}
      />
      <Stack.Screen
        name="Health"
        component={HealthScreen}
        options={{ headerShown: false, title: '校園健康' }}
      />
      <Stack.Screen
        name="Dormitory"
        component={DormitoryScreen}
        options={{ headerShown: false, title: '宿舍服務' }}
      />
      <Stack.Screen
        name="Career"
        component={PublicCareerScreen}
        options={{ headerShown: false, title: '職涯' }}
      />
      <Stack.Screen
        name="PlatformLostFound"
        component={PlatformLostFoundScreen}
        options={{ title: '失物招領' }}
      />
      {/* The screens carry their own 30/40 page title; the native bar keeps only the back control. */}
      <Stack.Screen name="SSOLogin" component={SSOLoginScreen} options={{ title: '' }} />
      <Stack.Screen name="GoogleSignIn" component={GoogleSignInScreen} options={{ title: '' }} />
      <Stack.Screen
        name="TronClassWorkspace"
        getComponent={() => require('./TronClassWorkspaceScreen').TronClassWorkspaceScreen}
        options={{ title: 'TronClass 課務' }}
      />
      <Stack.Screen
        name="OralExamDemo"
        getComponent={() => require('./OralExamDemoScreen').default}
        options={{ title: '口試示範工作區' }}
      />
      <Stack.Screen
        name="NuniTimetableAssistant"
        getComponent={() => require('./NuniTimetableAssistantScreen').NuniTimetableAssistantScreen}
        options={{ title: '問 nuni', headerShown: false }}
      />
      <Stack.Screen
        name="AgentPerceptionSettings"
        getComponent={() => require('./AgentPerceptionSettingsScreen').AgentPerceptionSettingsScreen}
        options={{ title: 'nuni 注意到', headerShown: false }}
      />
      <Stack.Screen
        name="PersonalImport"
        component={PersonalImportScreen}
        options={{ title: '匯入我的資料' }}
      />
      <Stack.Screen
        name="PersonalTimetable"
        component={PublicPersonalTimetable}
        options={{ title: '我的課表' }}
      />
      <Stack.Screen
        name="PersonalCalendar"
        component={PublicPersonalCalendar}
        options={{ title: '行事曆' }}
      />
      <Stack.Screen
        name="NuniWorkspace"
        component={NuniWorkspaceScreen}
        options={({ navigation }) => ({
          title: 'nuni',
          headerRight: platformReady
            ? () => (
                <AIButton
                  label="問 nuni"
                  variant="ghost"
                  style={{ minHeight: 44 }}
                  onPress={() => navigation.navigate('NuniTimetableAssistant')}
                />
              )
            : undefined,
        })}
      />
    </Stack.Navigator>
  );
}
